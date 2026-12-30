import { Injectable, Logger } from '@nestjs/common';
import { env } from '@/config/env';
import { EncryptionService } from '@/lib/encryption.service';
import { AiCredential, ProviderId, getProvider, isProviderId, listProviders } from '@/lib/llm-providers';
import { PrismaService } from '@/lib/prisma.service';

export type ModelRole = 'reasoning' | 'code' | 'review' | 'fast';

export const MODEL_ROLES: readonly ModelRole[] = ['reasoning', 'code', 'review', 'fast'];

export function isModelRole(value: unknown): value is ModelRole {
  return typeof value === 'string' && (MODEL_ROLES as readonly string[]).includes(value);
}

export type KeySource = 'db' | 'env' | null;

export interface AiProviderConfig {
  id: ProviderId;
  /** Effective decrypted API key — NEVER log this. Undefined when no key is configured. */
  apiKey?: string;
  keySource: KeySource;
  /** Effective model list: DB override when set, else the registry default. */
  models: string[];
  /** Failover position (1 = first): DB override when set, else AI_PROVIDER_PRIORITY. */
  priority: number;
}

/** Env vars holding the platform-owned API key for each provider (bootstrap fallback). */
const PROVIDER_KEY_ENV: Record<ProviderId, string> = {
  afrikia: 'AFRIKIA_API_KEY',
  tokenfree: 'TOKENFREE_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
  ollama_cloud: 'OLLAMA_CLOUD_API_KEY',
  kie_ai: 'KIE_AI_API_KEY',
};

const DEFAULT_PRIORITY: ProviderId[] = ['tokenfree', 'openrouter', 'ollama_cloud', 'kie_ai', 'afrikia'];

/** How often sync reads revalidate the DB snapshot in the background. */
const SNAPSHOT_TTL_MS = 30_000;

interface ProviderOverride {
  /** Decrypted DB key — NEVER log this. Undefined when absent/undecryptable. */
  apiKey?: string;
  priority: number | null;
  models: string[] | null;
}

/** Raw DB overrides (decrypted); merged with env/registry defaults at read time. */
interface Snapshot {
  providers: Map<ProviderId, ProviderOverride>;
  roleModels: Partial<Record<ModelRole, string[]>>;
}

const EMPTY_SNAPSHOT: Snapshot = { providers: new Map(), roleModels: {} };

function readEnvKey(id: ProviderId): string | undefined {
  const value = process.env[PROVIDER_KEY_ENV[id]];
  return value !== undefined && value !== '' ? value : undefined;
}

/** Normalize a JSON column into a clean model list; null when not a usable list. */
function sanitizeModels(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const models = Array.from(
    new Set(value.filter((m): m is string => typeof m === 'string').map((m) => m.trim()).filter(Boolean)),
  );
  return models.length > 0 ? models : null;
}

/**
 * Effective platform AI configuration: admin-dashboard overrides stored in
 * Postgres (`platform_ai_provider_configs` / `platform_ai_role_models`) merged
 * over the bootstrap defaults from env (provider keys, AI_PROVIDER_PRIORITY,
 * AI_MODEL_*) and the static provider registry (`llm-providers.ts`).
 *
 * Reads are SYNCHRONOUS from an in-memory snapshot so hot paths (model
 * resolution, gateway candidate building) never block on Postgres:
 *  - the first read before any load returns env/registry defaults and kicks
 *    off a background load;
 *  - reads older than SNAPSHOT_TTL_MS trigger a background revalidation, so
 *    worker processes pick up admin writes within ~30s;
 *  - `refresh()` forces an immediate reload (called after admin writes);
 *  - `ensureReady()` awaits the initial load (used by the AI gateway before
 *    building request candidates).
 *
 * Fail-open: any DB error keeps the last snapshot (or the defaults) — a
 * Postgres hiccup must never break generation. Raw API keys are only ever
 * held decrypted in memory and are never logged.
 */
@Injectable()
export class AiPlatformConfigService {
  private readonly logger = new Logger(AiPlatformConfigService.name);

  private snapshot: Snapshot | null = null;
  private loading: Promise<void> | null = null;
  private lastLoadedAt = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: EncryptionService,
  ) {}

  /**
   * Await the current/initial snapshot load. Used by the AI gateway before
   * building candidates so the first request after boot already sees DB
   * overrides. Resolves even when the DB is unreachable (fail-open).
   */
  async ensureReady(): Promise<void> {
    if (this.snapshot && Date.now() - this.lastLoadedAt <= SNAPSHOT_TTL_MS) return;
    await this.refresh();
  }

  /**
   * Force an immediate reload from Postgres. Always starts a fresh load
   * (rather than joining an in-flight one): callers invoke refresh() right
   * after a DB write, and a load that started before that write could miss it.
   */
  async refresh(): Promise<void> {
    this.loading = this.load().finally(() => {
      this.loading = null;
    });
    await this.loading;
  }

  /** Effective per-provider config, sorted by failover priority. */
  getProviderConfigs(): AiProviderConfig[] {
    return this.effectiveProviders().map(({ eligible: _eligible, ...config }) => config);
  }

  /** Effective model list for one provider (DB override or registry default). */
  getProviderModels(id: ProviderId): string[] {
    return this.snapshotOrEmpty().providers.get(id)?.models ?? getProvider(id).models;
  }

  /** Union of every provider's effective models — supplements AI_ALLOWED_MODELS. */
  getAllProviderModels(): string[] {
    return Array.from(new Set(this.effectiveProviders().flatMap((p) => p.models)));
  }

  /**
   * Ordered credentials for LLM calls: priority order, filtered to providers
   * with a configured key (DB override or env). Providers left out of
   * AI_PROVIDER_PRIORITY are skipped unless the admin gave them a DB priority.
   */
  getCredentials(): AiCredential[] {
    const out: AiCredential[] = [];
    for (const p of this.effectiveProviders()) {
      if (p.apiKey && p.eligible) out.push({ provider: p.id, apiKey: p.apiKey });
    }
    return out;
  }

  /** Effective model list per agent role (DB override or env-derived default). */
  getRoleModels(): Record<ModelRole, string[]> {
    const snapshot = this.snapshotOrEmpty();
    const defaults = this.defaultRoleModels();
    return {
      reasoning: snapshot.roleModels.reasoning ?? defaults.reasoning,
      code: snapshot.roleModels.code ?? defaults.code,
      review: snapshot.roleModels.review ?? defaults.review,
      fast: snapshot.roleModels.fast ?? defaults.fast,
    };
  }

  /** Only the roles with an explicit DB override (used to report `source`). */
  getRoleModelOverrides(): Partial<Record<ModelRole, string[]>> {
    return { ...this.snapshotOrEmpty().roleModels };
  }

  private async load(): Promise<void> {
    try {
      const [providerRows, roleRows] = await Promise.all([
        this.prisma.platform_ai_provider_configs.findMany(),
        this.prisma.platform_ai_role_models.findMany(),
      ]);

      const providers = new Map<ProviderId, ProviderOverride>();
      for (const row of providerRows) {
        if (!isProviderId(row.provider)) continue;
        providers.set(row.provider, {
          apiKey: this.decryptKey(row.provider, row.api_key_enc),
          priority: row.priority,
          models: sanitizeModels(row.models),
        });
      }

      const roleModels: Partial<Record<ModelRole, string[]>> = {};
      for (const row of roleRows) {
        if (!isModelRole(row.role)) continue;
        const models = sanitizeModels(row.models);
        if (models) roleModels[row.role] = models;
      }

      this.snapshot = { providers, roleModels };
    } catch (err) {
      this.logger.warn(
        `Could not load admin AI platform config from DB — keeping previous config: ` +
          (err instanceof Error ? err.message : String(err)),
      );
    } finally {
      // Also stamp failures: a down database must not be hammered on every read.
      this.lastLoadedAt = Date.now();
    }
  }

  /**
   * Decrypt a stored key. Only `enc:v1:` payloads are accepted — a plaintext
   * value in the column is ignored (never returned) so raw keys cannot leak
   * into runtime config through a hand-edited row.
   */
  private decryptKey(provider: string, stored: string | null): string | undefined {
    if (!stored) return undefined;
    if (!stored.startsWith(EncryptionService.PREFIX)) {
      this.logger.warn(
        `Ignoring non-encrypted api_key_enc for provider "${provider}" (expected ${EncryptionService.PREFIX} payload)`,
      );
      return undefined;
    }
    const plain = this.encryption.decrypt(stored);
    if (!plain) {
      this.logger.warn(`Could not decrypt stored API key for provider "${provider}" — falling back to env key`);
      return undefined;
    }
    return plain;
  }

  /** Current snapshot; triggers a background (re)load when absent or stale. */
  private snapshotOrEmpty(): Snapshot {
    if (this.snapshot && Date.now() - this.lastLoadedAt <= SNAPSHOT_TTL_MS) {
      return this.snapshot;
    }
    if (!this.loading) {
      this.loading = this.load().finally(() => {
        this.loading = null;
      });
    }
    return this.snapshot ?? EMPTY_SNAPSHOT;
  }

  /** Provider order from AI_PROVIDER_PRIORITY (unknown entries ignored), or the default order. */
  private envPriority(): ProviderId[] {
    const raw = process.env.AI_PROVIDER_PRIORITY;
    if (!raw || !raw.trim()) return DEFAULT_PRIORITY;
    const seen = new Set<string>();
    const out: ProviderId[] = [];
    for (const entry of raw.split(',')) {
      const id = entry.trim();
      // A priority list without a single valid entry is treated as unset —
      // an operator typo must not silently disable every provider.
      if (!id || !isProviderId(id) || seen.has(id)) continue;
      seen.add(id);
      out.push(id);
    }
    return out.length > 0 ? out : DEFAULT_PRIORITY;
  }

  /** Env/registry-derived default model sequence per role (pre-allowlist). */
  private defaultRoleModels(): Record<ModelRole, string[]> {
    const e = env();
    const primaries: Record<ModelRole, string> = {
      reasoning: e.aiModelReasoning,
      code: e.aiModelCode,
      review: e.aiModelReview,
      fast: e.aiModelFast,
    };
    const build = (role: ModelRole): string[] =>
      Array.from(new Set([primaries[role], e.aiDefaultModel, ...e.aiAllowedModels].filter(Boolean)));
    return {
      reasoning: build('reasoning'),
      code: build('code'),
      review: build('review'),
      fast: build('fast'),
    };
  }

  private effectiveProviders(): Array<AiProviderConfig & { eligible: boolean }> {
    const snapshot = this.snapshotOrEmpty();
    const envOrder = this.envPriority();
    const entries = listProviders().map((p) => {
      const override = snapshot.providers.get(p.id);
      const envKey = readEnvKey(p.id);
      const apiKey = override?.apiKey ?? envKey;
      const envIdx = envOrder.indexOf(p.id);
      return {
        id: p.id,
        apiKey,
        keySource: (override?.apiKey ? 'db' : envKey ? 'env' : null) as KeySource,
        models: override?.models ?? p.models,
        priority: override?.priority ?? (envIdx >= 0 ? envIdx + 1 : envOrder.length + 1),
        eligible: override?.priority != null || envIdx >= 0,
      };
    });
    // Stable sort: ties keep registry order.
    entries.sort((a, b) => a.priority - b.priority);
    return entries;
  }
}
