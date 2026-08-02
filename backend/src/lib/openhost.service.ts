import { Injectable, Logger } from '@nestjs/common';
import { env } from '@/config/env';

function timeoutSignal(ms: number): AbortSignal {
  return (AbortSignal as unknown as { timeout: (ms: number) => AbortSignal }).timeout(ms);
}

/** Uniform result shape, mirroring VercelService's `{ success, error }` returns. */
export interface OpenHostResult<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
}

export interface OpenHostTarget {
  projectUuid: string;
  environmentUuid: string;
  serverUuid: string;
}

export interface CreateAppArgs {
  projectUuid: string;
  serverUuid: string;
  environmentUuid: string;
  name: string;
  /** Public HTTPS clone URL, or `git@host:owner/repo.git` for deploy-key apps. */
  gitRepository: string;
  gitBranch?: string;
  buildPack?: string;
  portsExposes?: string;
  /** Comma-separated URLs, e.g. `https://app.example.com,https://www.example.com`. */
  domains?: string;
  description?: string;
}

/** Single platform project/environment all AI-Website sites are deployed into. */
const PLATFORM_PROJECT = 'ai-website-sites';
const PLATFORM_ENVIRONMENT = 'production';

/**
 * Typed client for the OpenHost (self-hosted Coolify fork) REST API.
 * Auth is a Laravel Sanctum Bearer token scoped to the root team; the base URL
 * defaults to the in-network service address `http://openhost:8080`.
 *
 * Project/environment/server UUIDs are resolved lazily and cached in memory;
 * on a cache miss (e.g. after a restart) they are found-or-created via the API,
 * so the cache is self-healing and needs no persistence.
 */
@Injectable()
export class OpenhostService {
  private readonly logger = new Logger(OpenhostService.name);
  private readonly projectUuidByName = new Map<string, string>();
  private readonly environmentUuidByKey = new Map<string, string>();

  get configured(): boolean {
    return !!env().openhostApiToken;
  }

  async listServers(): Promise<OpenHostResult<Array<{ uuid?: string; name?: string; ip?: string }>>> {
    return this.request('GET', '/servers');
  }

  /** Find-or-create the platform project (default 'ai-website-sites') by name. */
  async ensureProject(name: string = PLATFORM_PROJECT): Promise<OpenHostResult<{ uuid: string }>> {
    const cached = this.projectUuidByName.get(name);
    if (cached) return { success: true, data: { uuid: cached } };

    const listed = await this.request<Array<{ uuid?: string; name?: string }>>('GET', '/projects');
    if (!listed.success) return { success: false, error: listed.error };
    const existing = (listed.data ?? []).find((p) => p.name === name);
    if (existing?.uuid) {
      this.projectUuidByName.set(name, existing.uuid);
      return { success: true, data: { uuid: existing.uuid } };
    }

    const created = await this.request<{ uuid?: string }>('POST', '/projects', {
      name,
      description: 'AI-Website deployed sites',
    });
    if (!created.success || !created.data?.uuid) {
      return { success: false, error: created.error ?? 'OpenHost create project did not return a uuid' };
    }
    this.projectUuidByName.set(name, created.data.uuid);
    return { success: true, data: { uuid: created.data.uuid } };
  }

  /** Find-or-create an environment (default 'production') inside a project. */
  async ensureEnvironment(
    projectUuid: string,
    name: string = PLATFORM_ENVIRONMENT,
  ): Promise<OpenHostResult<{ uuid: string }>> {
    const cacheKey = `${projectUuid}:${name}`;
    const cached = this.environmentUuidByKey.get(cacheKey);
    if (cached) return { success: true, data: { uuid: cached } };

    const listed = await this.request<Array<{ uuid?: string; name?: string }>>(
      'GET',
      `/projects/${encodeURIComponent(projectUuid)}/environments`,
    );
    if (!listed.success) return { success: false, error: listed.error };
    const existing = (listed.data ?? []).find((e) => e.name === name);
    if (existing?.uuid) {
      this.environmentUuidByKey.set(cacheKey, existing.uuid);
      return { success: true, data: { uuid: existing.uuid } };
    }

    const created = await this.request<{ uuid?: string }>(
      'POST',
      `/projects/${encodeURIComponent(projectUuid)}/environments`,
      { name },
    );
    if (!created.success || !created.data?.uuid) {
      return { success: false, error: created.error ?? 'OpenHost create environment did not return a uuid' };
    }
    this.environmentUuidByKey.set(cacheKey, created.data.uuid);
    return { success: true, data: { uuid: created.data.uuid } };
  }

  /**
   * Resolve the deploy target: the platform project + production environment +
   * the first configured server (the seeded localhost server in the standard
   * setup). The server/destination must already exist in OpenHost.
   */
  async ensureTarget(): Promise<OpenHostResult<OpenHostTarget>> {
    const project = await this.ensureProject();
    if (!project.success || !project.data) return { success: false, error: project.error };
    const environment = await this.ensureEnvironment(project.data.uuid);
    if (!environment.success || !environment.data) return { success: false, error: environment.error };
    const servers = await this.listServers();
    if (!servers.success) return { success: false, error: servers.error };
    // Prefer a reachable+usable server; fall back to any (OpenHost's seeded
    // localhost may be briefly unreachable right after install).
    const all = (servers.data ?? []).filter((s) => s.uuid);
    const server =
      all.find((s) => (s as { is_reachable?: boolean }).is_reachable && (s as { is_usable?: boolean }).is_usable) ??
      all[0];
    if (!server?.uuid) {
      return {
        success: false,
        error: 'OpenHost has no servers configured. Add/validate a server in the OpenHost dashboard first.',
      };
    }
    return {
      success: true,
      data: { projectUuid: project.data.uuid, environmentUuid: environment.data.uuid, serverUuid: server.uuid },
    };
  }

  /** Create an application from a PUBLIC git repository (no credentials). */
  async createPublicApp(args: CreateAppArgs): Promise<OpenHostResult<{ uuid: string }>> {
    return this.createApp('/applications/public', args);
  }

  /** Create an application from a private repository using an SSH deploy key. */
  async createPrivateKeyApp(args: CreateAppArgs & { privateKeyUuid: string }): Promise<OpenHostResult<{ uuid: string }>> {
    const { privateKeyUuid, ...rest } = args;
    return this.createApp('/applications/private-deploy-key', rest, { private_key_uuid: privateKeyUuid });
  }

  /** Store an SSH private key in OpenHost (used as a git deploy key). */
  async createPrivateKey(name: string, privateKey: string): Promise<OpenHostResult<{ uuid: string }>> {
    const res = await this.request<{ uuid?: string }>('POST', '/security/keys', {
      name,
      description: 'AI-Website git deploy key',
      private_key: privateKey,
    });
    if (!res.success || !res.data?.uuid) {
      return { success: false, error: res.error ?? 'OpenHost create private key did not return a uuid' };
    }
    return { success: true, data: { uuid: res.data.uuid } };
  }

  /**
   * Bulk create/update env vars on an application. NEXT_PUBLIC_* vars are
   * inlined by `next build`, so they must also be build-time; everything else
   * (secrets like DATABASE_URL) stays runtime-only, out of the client bundle.
   */
  async setEnvs(uuid: string, envVars: Record<string, string>): Promise<OpenHostResult> {
    const data = Object.entries(envVars).map(([key, value]) => ({
      key,
      value,
      is_runtime: true,
      is_buildtime: key.startsWith('NEXT_PUBLIC_'),
    }));
    if (!data.length) return { success: true };
    return this.request('PATCH', `/applications/${encodeURIComponent(uuid)}/envs/bulk`, { data });
  }

  /**
   * Update an application's domains (comma-separated URLs) so a custom domain
   * added after the first deploy is routed on the next one. Verified against
   * the OpenHost build: PATCH /applications/{uuid} accepts `domains`
   * (comma-separated URL list, stored as fqdn) — see
   * openhost/app/Http/Controllers/Api/ApplicationsController.php update_by_uuid.
   * Callers should treat a failure as non-fatal (logged, not thrown).
   */
  async updateDomains(uuid: string, domains: string): Promise<OpenHostResult> {
    return this.request('PATCH', `/applications/${encodeURIComponent(uuid)}`, { domains });
  }

  /** Trigger a deployment via the generic /deploy endpoint. */
  async deploy(uuid: string): Promise<OpenHostResult<{ deploymentUuid?: string }>> {
    const res = await this.request<{
      deployment_uuid?: string;
      deployments?: Array<{ deployment_uuid?: string }>;
    }>('POST', '/deploy', { uuid });
    if (!res.success) return { success: false, error: res.error };
    const deploymentUuid = res.data?.deployments?.[0]?.deployment_uuid ?? res.data?.deployment_uuid;
    return { success: true, data: { deploymentUuid } };
  }

  async getApplication(uuid: string): Promise<OpenHostResult<{ uuid?: string; status?: string; fqdn?: string }>> {
    return this.request('GET', `/applications/${encodeURIComponent(uuid)}`);
  }

  async deleteApplication(uuid: string): Promise<OpenHostResult> {
    return this.request('DELETE', `/applications/${encodeURIComponent(uuid)}`);
  }

  private createApp(
    path: string,
    args: CreateAppArgs,
    extra: Record<string, unknown> = {},
  ): Promise<OpenHostResult<{ uuid: string }>> {
    return this.request<{ uuid: string }>('POST', path, {
      project_uuid: args.projectUuid,
      server_uuid: args.serverUuid,
      environment_uuid: args.environmentUuid,
      name: args.name,
      description: args.description,
      git_repository: args.gitRepository,
      git_branch: args.gitBranch ?? 'main',
      build_pack: args.buildPack ?? 'nixpacks',
      ports_exposes: args.portsExposes ?? '3000',
      domains: args.domains,
      // Envs are injected (setEnvs) before the deployment is triggered, so the
      // app must NOT deploy itself on creation.
      instant_deploy: false,
      ...extra,
    }).then((res) => {
      if (!res.success || !res.data?.uuid) {
        return { success: false, error: res.error ?? 'OpenHost create application did not return a uuid' };
      }
      return { success: true, data: { uuid: res.data.uuid } };
    });
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<OpenHostResult<T>> {
    if (!this.configured) {
      return { success: false, error: 'OpenHost is not configured (missing OPENHOST_API_TOKEN)' };
    }
    try {
      const res = await fetch(this.url(path), {
        method,
        headers: this.headers(),
        signal: timeoutSignal(30_000),
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await res.text();
      let data: unknown;
      try {
        data = text ? JSON.parse(text) : undefined;
      } catch {
        data = undefined;
      }
      if (!res.ok) {
        const detail =
          (data as { message?: string } | undefined)?.message ?? (text && !text.startsWith('<') ? text : '');
        return {
          success: false,
          error: `OpenHost ${method} ${path} failed: ${res.status}${detail ? ` ${String(detail).slice(0, 500)}` : ''}`,
        };
      }
      return { success: true, data: data as T };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`OpenHost ${method} ${path} error: ${message}`);
      return { success: false, error: message };
    }
  }

  private url(path: string): string {
    const base = env().openhostApiUrl.replace(/\/+$/, '');
    return `${base}/api/v1${path}`;
  }

  private headers(): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `Bearer ${env().openhostApiToken}`,
    };
  }
}
