import { Injectable, Logger } from '@nestjs/common';
import { env } from '@/config/env';
import { VercelService } from '@/lib/vercel.service';
import { PrismaService } from '@/lib/prisma.service';
import { EncryptionService } from '@/lib/encryption.service';
import { buildProjectDatabaseUrl } from '@/modules/database/database.utils';
import { CoolifyDeployRunner } from './coolify.runner';
import { OpenhostDeployRunner } from './openhost.runner';
import { UnsupportedDockerDeployRunner } from './unsupported-docker.runner';
import {
  DeployParams,
  DeployProvider,
  DeployProviderName,
  DeployResult,
  DomainCheck,
} from './deploy.types';

/**
 * Single entry point for deploying a generated site. Selects the concrete
 * provider from DEPLOY_PROVIDER:
 *   - 'openhost' → self-hosted OpenHost (Coolify fork) via its REST API [DEFAULT]
 *   - 'vercel'  → managed Vercel
 *   - 'docker'  → UNSUPPORTED here (no docker.sock mounted) — fails loudly
 *   - 'coolify' → deprecated stub pointing at 'openhost'
 *
 * The surface mirrors VercelService (checkDomain/deploy/status) so callers can
 * swap to this facade without changes.
 */
@Injectable()
export class DeployService {
  private readonly logger = new Logger(DeployService.name);

  constructor(
    private readonly vercel: VercelService,
    private readonly unsupportedDocker: UnsupportedDockerDeployRunner,
    private readonly coolify: CoolifyDeployRunner,
    private readonly openhost: OpenhostDeployRunner,
    private readonly prisma: PrismaService,
    private readonly encryption: EncryptionService,
  ) {}

  get activeProvider(): DeployProviderName {
    return env().deployProvider;
  }

  get configured(): boolean {
    return this.provider().configured;
  }

  async checkDomain(domain: string): Promise<DomainCheck> {
    return this.provider().checkDomain(domain);
  }

  async deploy(params: DeployParams): Promise<DeployResult> {
    return this.provider().deploy(await this.withProjectDatabaseEnv(params));
  }

  /**
   * When the project has a provisioned managed database, inject its connection
   * string as DATABASE_URL into the deployment env. Also threads the persisted
   * custom domain (set via /api/deploy/custom-domain for self-hosted deploys)
   * into the params so the docker runner can add a Traefik router for it — an
   * explicit params.customDomain always wins. No DB state (or any lookup
   * failure) → params pass through unchanged.
   */
  private async withProjectDatabaseEnv(params: DeployParams): Promise<DeployParams> {
    if (!params.projectId) return params;
    try {
      let next = params;
      if (!next.customDomain) {
        const project = await this.prisma.projects.findUnique({
          where: { id: params.projectId },
          select: { custom_domain: true },
        });
        if (project?.custom_domain) {
          next = { ...next, customDomain: project.custom_domain };
        }
      }
      const db = await this.prisma.project_databases.findUnique({
        where: { project_id: params.projectId },
      });
      if (!db || db.status !== 'active') return next;
      const password = this.encryption.decrypt(db.password_encrypted);
      const platformUrl = process.env.DATABASE_URL;
      if (!password || !platformUrl) return next;
      return {
        ...next,
        env: {
          ...next.env,
          DATABASE_URL: buildProjectDatabaseUrl(platformUrl, db.role_name, password, db.schema_name),
        },
      };
    } catch (err) {
      this.logger.warn(
        `Database env injection skipped for project ${params.projectId}: ` +
          (err instanceof Error ? err.message : String(err)),
      );
      return params;
    }
  }

  async status(deploymentUuid: string, appUuid: string): Promise<Record<string, unknown>> {
    return this.provider().status(deploymentUuid, appUuid);
  }

  private provider(): DeployProvider {
    switch (env().deployProvider) {
      case 'docker':
        // Not supported on this platform (no docker.sock mounted) — fails
        // loudly with a pointer to openhost. See UnsupportedDockerDeployRunner.
        return this.unsupportedDocker;
      case 'coolify':
        return this.coolify;
      case 'openhost':
        return this.openhost;
      case 'vercel':
      default:
        // VercelService exposes the same methods; it just lacks the `name`
        // discriminator, so we adapt it structurally.
        return this.vercel as unknown as DeployProvider;
    }
  }
}
