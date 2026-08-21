import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AiGatewayService } from '@/lib/ai-gateway.service';
import {
  AiPlatformConfigService,
  MODEL_ROLES,
  ModelRole,
  isModelRole,
} from '@/lib/ai-platform-config.service';
import { EncryptionService } from '@/lib/encryption.service';
import { ProviderId, getProvider, isProviderId, listProviders, previewKey } from '@/lib/llm-providers';
import { PrismaService } from '@/lib/prisma.service';

/** Public provider view — NEVER contains a raw API key. */
export interface AdminProviderInfo {
  id: ProviderId;
  label: string;
  baseUrl: string;
  hasKey: boolean;
  keyPreview: string | null;
  keySource: 'db' | 'env' | null;
  priority: number;
  models: string[];
  defaultModels: string[];
}

export interface AdminRoleModels {
  models: string[];
  source: 'db' | 'default';
}

/** Trim, drop empties, dedupe. */
function normalizeModels(models: string[]): string[] {
  return Array.from(new Set(models.map((m) => m.trim()).filter(Boolean)));
}

/**
 * Admin-dashboard management of the platform AI configuration: provider API
 * keys (encrypted at rest with the shared EncryptionService), failover
 * priority, per-provider model lists, and per-task-role model lists. Every
 * write is followed by an AiPlatformConfigService.refresh() so the local
 * process picks it up immediately; other processes converge within the
 * config snapshot TTL (~30s). When a DB override is cleared, the env/registry
 * default takes over again automatically.
 */
@Injectable()
export class AdminAiService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: EncryptionService,
    private readonly aiGateway: AiGatewayService,
    private readonly aiConfig: AiPlatformConfigService,
  ) {}

  /** All known providers with their effective config, in failover priority order. */
  async listProviders(): Promise<AdminProviderInfo[]> {
    await this.aiConfig.ensureReady();
    return this.aiConfig.getProviderConfigs().map((c) => this.providerInfo(c.id));
  }

  /** Store (or replace) a provider API key, encrypted at rest. */
  async setProviderKey(providerId: string, apiKey: string) {
    const provider = this.requireProvider(providerId);
    const trimmed = apiKey.trim();
    if (!trimmed) {
      throw new BadRequestException('apiKey must not be empty');
    }

    // Hard-reject only when the provider definitively refused the key
    // (401/403 on every model); transient gateway problems save with a warning.
    const validation = await this.aiGateway.validateApiKey(trimmed, provider);
    if (validation.authFailure) {
      throw new BadRequestException(
        `The provider rejected this API key (authentication failed). ${validation.warning ?? ''}`.trim(),
      );
    }

    const encrypted = this.encryption.encrypt(trimmed);
    await this.prisma.platform_ai_provider_configs.upsert({
      where: { provider },
      create: { provider, api_key_enc: encrypted },
      update: { api_key_enc: encrypted },
    });
    await this.aiConfig.refresh();
    return { ...this.providerInfo(provider), validationWarning: validation.warning };
  }

  /** Clear the DB key override; the env key (when set) takes over again. */
  async clearProviderKey(providerId: string): Promise<AdminProviderInfo> {
    const provider = this.requireProvider(providerId);
    await this.prisma.platform_ai_provider_configs.updateMany({
      where: { provider },
      data: { api_key_enc: null },
    });
    await this.aiConfig.refresh();
    return this.providerInfo(provider);
  }

  /** Set the failover order: every known provider exactly once, stored 1..N. */
  async setPriority(order: string[]): Promise<AdminProviderInfo[]> {
    const known = listProviders().map((p) => p.id);
    const cleaned = order.map((id) => id.trim());
    const valid =
      cleaned.length === known.length && known.every((id) => cleaned.filter((c) => c === id).length === 1);
    if (!valid) {
      throw new BadRequestException(
        `order must contain each known provider exactly once: ${known.join(', ')}`,
      );
    }
    await this.prisma.$transaction(
      cleaned.map((id, idx) =>
        this.prisma.platform_ai_provider_configs.upsert({
          where: { provider: id },
          create: { provider: id, priority: idx + 1 },
          update: { priority: idx + 1 },
        }),
      ),
    );
    await this.aiConfig.refresh();
    return this.listProviders();
  }

  /** Override a provider's model list. */
  async setProviderModels(providerId: string, models: string[]): Promise<AdminProviderInfo> {
    const provider = this.requireProvider(providerId);
    const cleaned = normalizeModels(models);
    if (cleaned.length === 0) {
      throw new BadRequestException('models must contain at least one non-empty model name');
    }
    await this.prisma.platform_ai_provider_configs.upsert({
      where: { provider },
      create: { provider, models: cleaned },
      update: { models: cleaned },
    });
    await this.aiConfig.refresh();
    return this.providerInfo(provider);
  }

  /** Revert a provider's model list to the registry default. */
  async clearProviderModels(providerId: string): Promise<AdminProviderInfo> {
    const provider = this.requireProvider(providerId);
    await this.prisma.platform_ai_provider_configs.updateMany({
      where: { provider },
      data: { models: Prisma.DbNull },
    });
    await this.aiConfig.refresh();
    return this.providerInfo(provider);
  }

  /** Effective model list per agent role, with its source. */
  async getRoleModels(): Promise<Record<ModelRole, AdminRoleModels>> {
    await this.aiConfig.ensureReady();
    const effective = this.aiConfig.getRoleModels();
    const overrides = this.aiConfig.getRoleModelOverrides();
    return Object.fromEntries(
      MODEL_ROLES.map((role) => [
        role,
        { models: effective[role], source: overrides[role] ? ('db' as const) : ('default' as const) },
      ]),
    ) as Record<ModelRole, AdminRoleModels>;
  }

  /** Override the model list for one agent role. */
  async setRoleModels(roleId: string, models: string[]): Promise<AdminRoleModels> {
    const role = this.requireRole(roleId);
    const cleaned = normalizeModels(models);
    if (cleaned.length === 0) {
      throw new BadRequestException('models must contain at least one non-empty model name');
    }
    await this.prisma.platform_ai_role_models.upsert({
      where: { role },
      create: { role, models: cleaned },
      update: { models: cleaned },
    });
    await this.aiConfig.refresh();
    return { models: cleaned, source: 'db' };
  }

  /** Revert one agent role to the env/default model resolution. */
  async clearRoleModels(roleId: string): Promise<AdminRoleModels> {
    const role = this.requireRole(roleId);
    await this.prisma.platform_ai_role_models.deleteMany({ where: { role } });
    await this.aiConfig.refresh();
    return { models: this.aiConfig.getRoleModels()[role], source: 'default' };
  }

  /** Public view of one provider from the current config snapshot. */
  private providerInfo(id: ProviderId): AdminProviderInfo {
    const registry = getProvider(id);
    const config = this.aiConfig.getProviderConfigs().find((c) => c.id === id);
    return {
      id,
      label: registry.label,
      baseUrl: registry.baseUrl,
      hasKey: !!config?.apiKey,
      keyPreview: config?.apiKey ? previewKey(config.apiKey) : null,
      keySource: config?.keySource ?? null,
      priority: config?.priority ?? 0,
      models: config?.models ?? registry.models,
      defaultModels: registry.models,
    };
  }

  private requireProvider(id: string): ProviderId {
    if (!isProviderId(id)) {
      throw new BadRequestException(
        `Unknown AI provider "${id}". Known providers: ${listProviders().map((p) => p.id).join(', ')}`,
      );
    }
    return id;
  }

  private requireRole(id: string): ModelRole {
    if (!isModelRole(id)) {
      throw new BadRequestException(`Unknown role "${id}". Known roles: ${MODEL_ROLES.join(', ')}`);
    }
    return id;
  }
}
