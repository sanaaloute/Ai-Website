import { Injectable, Logger } from '@nestjs/common';
import { createHash, generateKeyPairSync, KeyObject } from 'node:crypto';
import { env } from '@/config/env';
import { OpenhostService, OpenHostTarget } from '@/lib/openhost.service';
import { GithubService } from '@/lib/github.service';
import { PrismaService } from '@/lib/prisma.service';
import { RESERVED_SUBDOMAINS } from './docker.runner';
import {
  DeployParams,
  DeployProvider,
  DeployResult,
  DomainCheck,
} from './deploy.types';

/** Convert an ed25519 public KeyObject to OpenSSH `ssh-ed25519 AAAA...` format. */
export function toOpenSshEd25519(publicKey: KeyObject): string {
  // SPKI for ed25519 is a fixed 12-byte algorithm prefix + the 32-byte raw key.
  const der = publicKey.export({ format: 'der', type: 'spki' });
  const raw = der.subarray(der.length - 32);
  const type = Buffer.from('ssh-ed25519');
  const len = (n: number) => {
    const b = Buffer.alloc(4);
    b.writeUInt32BE(n);
    return b;
  };
  const blob = Buffer.concat([len(type.length), type, len(raw.length), raw]);
  return `ssh-ed25519 ${blob.toString('base64')}`;
}

/**
 * OpenHost deployment provider: builds and runs user sites on a self-hosted
 * OpenHost (Coolify fork) instance over its REST API (see API_DEPLOYMENT_GUIDE.md).
 *
 * Deploy is REPO-BASED: OpenHost clones the project's GitHub repository itself
 * (build_pack nixpacks by default), so the project must have been pushed to
 * GitHub first. Public repos use /applications/public; private repos fall back
 * to /applications/private-deploy-key with a generated ed25519 deploy key added
 * to the repo via the user's GitHub OAuth token.
 *
 * Idempotency: once projects.openhost_app_uuid is set, deploys update the app's
 * domains + envs and trigger a redeploy instead of recreating the application.
 */
@Injectable()
export class OpenhostDeployRunner implements DeployProvider {
  readonly name = 'openhost' as const;
  private readonly logger = new Logger(OpenhostDeployRunner.name);

  constructor(
    private readonly openhost: OpenhostService,
    private readonly github: GithubService,
    private readonly prisma: PrismaService,
  ) {}

  get configured(): boolean {
    return this.openhost.configured;
  }

  async checkDomain(domain: string): Promise<DomainCheck> {
    const slug = this.sanitize(domain.replace(/^https?:\/\//, '').split('.')[0] || domain);
    if (this.isReserved(slug)) {
      return {
        available: false,
        message: 'This subdomain is reserved by the platform',
        conflictProjectName: slug,
      };
    }
    return { available: true, message: 'Domain is available', conflictProjectName: null };
  }

  async deploy(params: DeployParams): Promise<DeployResult> {
    const requestId = `openhost-${Date.now()}`;
    const slug = this.sanitize(params.projectName);
    // Uniqueness: two projects whose names sanitize to the same slug would
    // collide on OpenHost (409 "Domain conflicts detected") — suffix with a
    // project-id fragment so every project gets a distinct host.
    const uniqueSlug = params.projectId
      ? `${slug}-${params.projectId.replace(/-/g, '').slice(0, 6)}`
      : slug;
    // A persisted/requested custom domain is routed alongside the default
    // <slug>.<DEPLOY_BASE_DOMAIN> host; the site's canonical URL prefers it.
    const customDomain = (params.customDomain ?? '').replace(/^https?:\/\//, '').replace(/\/.*$/, '') || undefined;
    const baseDomain = `${uniqueSlug}.${env().deployBaseDomain}`;
    const baseUrl = `${this.useTls(baseDomain) ? 'https' : 'http'}://${baseDomain}`;
    const customUrl = customDomain
      ? `${this.useTls(customDomain) ? 'https' : 'http'}://${customDomain}`
      : undefined;
    const domains = customUrl ? `${baseUrl},${customUrl}` : baseUrl;
    const domainUrl = customUrl ?? baseUrl;

    if (!this.configured) {
      return {
        ok: false,
        requestId,
        error:
          'OpenHost deploy is not configured. Set OPENHOST_API_URL and OPENHOST_API_TOKEN ' +
          '(see API_DEPLOYMENT_GUIDE.md), or use another DEPLOY_PROVIDER.',
      };
    }
    if (this.isReserved(slug)) {
      return { ok: false, requestId, error: `The subdomain "${slug}" is reserved by the platform.` };
    }
    if (!params.repoUrl) {
      return {
        ok: false,
        requestId,
        error: 'Deploying to OpenHost requires a GitHub repository. Push your project to GitHub first, then deploy again.',
      };
    }

    const siteEnv: Record<string, string> = {
      NODE_ENV: 'production',
      JWT_SECRET: this.siteSecret(slug),
      NEXT_PUBLIC_APP_URL: domainUrl,
      NEXT_PUBLIC_SITE_NAME: params.projectName,
      ...(params.env ?? {}),
    };

    try {
      // Idempotent redeploy: the app already exists in OpenHost → refresh its
      // domains + envs and trigger a new deployment instead of recreating it.
      const existingUuid = params.projectId ? await this.lookupAppUuid(params.projectId) : null;
      if (existingUuid) {
        const domRes = await this.openhost.updateDomains(existingUuid, domains);
        if (!domRes.success) {
          this.logger.warn(`openhost domain update for ${existingUuid} failed (non-fatal): ${domRes.error}`);
        }
        const envRes = await this.openhost.setEnvs(existingUuid, siteEnv);
        if (!envRes.success) throw new Error(envRes.error);
        const dep = await this.openhost.deploy(existingUuid);
        if (!dep.success) throw new Error(dep.error);
        return {
          ok: true,
          appUuid: existingUuid,
          deploymentUuid: dep.data?.deploymentUuid,
          domainUrl,
          projectUrl: domainUrl,
          isUpdate: true,
          requestId,
        };
      }

      // First deploy: resolve the platform project/environment/server, create
      // the application (public repo, or private via a deploy key), then set
      // envs and trigger the deployment.
      const target = await this.openhost.ensureTarget();
      if (!target.success || !target.data) throw new Error(target.error);

      const appUuid = await this.createApplication(params, uniqueSlug, domains, target.data);
      const envRes = await this.openhost.setEnvs(appUuid, siteEnv);
      if (!envRes.success) throw new Error(envRes.error);
      const dep = await this.openhost.deploy(appUuid);
      if (!dep.success) throw new Error(dep.error);

      return {
        ok: true,
        appUuid,
        deploymentUuid: dep.data?.deploymentUuid,
        domainUrl,
        projectUrl: domainUrl,
        isUpdate: false,
        requestId,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`openhost deploy error: ${message}`);
      return { ok: false, error: message, requestId };
    }
  }

  async status(deploymentUuid: string, appUuid: string): Promise<Record<string, unknown>> {
    if (!this.configured) {
      return { success: false, app: { uuid: appUuid }, latestDeployment: { uuid: deploymentUuid } };
    }
    const res = await this.openhost.getApplication(appUuid);
    if (!res.success || !res.data) {
      return { success: false, app: { uuid: appUuid }, latestDeployment: { uuid: deploymentUuid } };
    }
    // OpenHost app statuses look like 'running', 'starting', 'restarting',
    // 'exited:...', 'stopped' — map them onto the shared status shape.
    const raw = (res.data.status ?? '').toLowerCase();
    const appStatus = raw.includes('running')
      ? 'running'
      : raw.includes('start') || raw.includes('restart')
        ? 'starting'
        : raw.includes('exit') || raw.includes('stop') || raw.includes('dead')
          ? 'stopped'
          : 'starting';
    const depStatus = appStatus === 'running' ? 'finished' : appStatus === 'stopped' ? 'failed' : 'building';
    return {
      success: true,
      app: { uuid: appUuid, status: appStatus },
      latestDeployment: { uuid: deploymentUuid, status: depStatus },
    };
  }

  /**
   * Create the OpenHost application for a repo. Public repos go through
   * /applications/public; when the repo is known to be private (or public app
   * creation fails and we have a GitHub token) we fall back to a deploy key.
   */
  private async createApplication(
    params: DeployParams,
    slug: string,
    domains: string,
    target: OpenHostTarget,
  ): Promise<string> {
    const baseArgs = {
      projectUuid: target.projectUuid,
      serverUuid: target.serverUuid,
      environmentUuid: target.environmentUuid,
      name: slug,
      gitBranch: 'main',
      domains,
      description: `AI-Website site ${slug}`,
    };
    const isPrivate = await this.isPrivateRepo(params);
    if (!isPrivate) {
      const created = await this.openhost.createPublicApp({ ...baseArgs, gitRepository: params.repoUrl });
      if (created.success && created.data) return created.data.uuid;
      if (!params.githubToken) throw new Error(created.error);
      this.logger.warn(
        `openhost public app creation failed (${created.error}); falling back to the private deploy-key flow`,
      );
    }
    return this.createPrivateKeyApplication(params, slug, baseArgs);
  }

  /**
   * Private-repo flow: generate an ed25519 keypair, register the public half as
   * a read-only deploy key on the GitHub repo (user's OAuth token), store the
   * private half in OpenHost and create the app from the SSH clone URL.
   */
  private async createPrivateKeyApplication(
    params: DeployParams,
    slug: string,
    baseArgs: Omit<Parameters<OpenhostService['createPrivateKeyApp']>[0], 'gitRepository' | 'privateKeyUuid'>,
  ): Promise<string> {
    if (!params.githubToken) {
      throw new Error(
        'This repository is private. Connect your GitHub account (or make the repository public) to deploy it to OpenHost.',
      );
    }
    const fullName = this.github.parseRepoFullName(params.repoUrl);
    if (!fullName) throw new Error(`Could not parse GitHub repo from ${params.repoUrl}`);

    const pair = generateKeyPairSync('ed25519');
    const added = await this.github.addDeployKey(
      params.githubToken,
      fullName,
      toOpenSshEd25519(pair.publicKey),
      `openhost-${slug}`,
    );
    if (!added.ok) throw new Error(added.error);

    const privatePem = pair.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
    const key = await this.openhost.createPrivateKey(`ai-website-${slug}`, privatePem);
    if (!key.success || !key.data) throw new Error(key.error);

    const created = await this.openhost.createPrivateKeyApp({
      ...baseArgs,
      gitRepository: `git@github.com:${fullName}.git`,
      privateKeyUuid: key.data.uuid,
    });
    if (!created.success || !created.data) throw new Error(created.error);
    return created.data.uuid;
  }

  /** Repo visibility via the user's GitHub token; defaults to public. */
  private async isPrivateRepo(params: DeployParams): Promise<boolean> {
    if (!params.githubToken) return false;
    const info = await this.github.getProject(params.githubToken, params.repoUrl);
    return info.ok && info.project.visibility === 'private';
  }

  private async lookupAppUuid(projectId: string): Promise<string | null> {
    try {
      const project = await this.prisma.projects.findUnique({
        where: { id: projectId },
        select: { openhost_app_uuid: true },
      });
      return project?.openhost_app_uuid ?? null;
    } catch (err) {
      this.logger.warn(
        `openhost_app_uuid lookup failed for project ${projectId}: ` +
          (err instanceof Error ? err.message : String(err)),
      );
      return null;
    }
  }

  private isReserved(slug: string): boolean {
    return RESERVED_SUBDOMAINS.has(slug);
  }

  private useTls(domain: string): boolean {
    // localhost / *.localhost / 127.0.0.1 can't get a public Let's Encrypt
    // cert, so serve them over plain HTTP (same rule as the docker runner).
    return !/(^|\.)localhost$/.test(domain) && domain !== '127.0.0.1';
  }

  private siteSecret(slug: string): string {
    // Stable across redeploys (so sessions survive a rebuild) but unique per site.
    return createHash('sha256').update(`${slug}:${env().adminJwtSecret}`).digest('hex');
  }

  // Same slug rules as DockerDeployRunner so site URLs are consistent across
  // providers.
  private sanitize(name: string): string {
    const lowered = name.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-');
    const trimmed = lowered.replace(/^-+|-+$/g, '').slice(0, 60);
    return trimmed || 'site';
  }
}
