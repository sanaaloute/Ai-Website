import { Injectable, Logger } from '@nestjs/common';
import { env } from '@/config/env';
import {
  DeployParams,
  DeployProvider,
  DeployResult,
  DomainCheck,
} from './deploy.types';

/**
 * Coolify deployment provider (extension point, DEPRECATED).
 *
 * The maintained Coolify-API provider in this codebase is OpenHost — a Coolify
 * fork with the same /api/v1 surface — implemented in OpenhostDeployRunner and
 * activated with DEPLOY_PROVIDER=openhost. This stub remains only so existing
 * DEPLOY_PROVIDER=coolify configs fail loudly with a pointer to 'openhost'
 * instead of silently deploying nowhere.
 *
 * For self-hosted deploys, use DEPLOY_PROVIDER=openhost (the maintained
 * Coolify-API provider implemented in OpenhostDeployRunner).
 */
@Injectable()
export class CoolifyDeployRunner implements DeployProvider {
  readonly name = 'coolify' as const;
  private readonly logger = new Logger(CoolifyDeployRunner.name);

  get configured(): boolean {
    return !!env().coolifyUrl && !!env().coolifyToken;
  }

  async checkDomain(domain: string): Promise<DomainCheck> {
    if (!this.configured) {
      return { available: true, message: 'Coolify not configured; domain appears available', conflictProjectName: null };
    }
    // Implement against your Coolify version, e.g. GET /api/v1/applications and
    // match on `domains`/`fqdn`. Returning available=true keeps the flow moving.
    this.logger.debug(`coolify.checkDomain(${domain}) — implement against your Coolify API`);
    return { available: true, message: 'Coolify checkDomain not implemented', conflictProjectName: null };
  }

  async deploy(params: DeployParams): Promise<DeployResult> {
    const requestId = `coolify-${Date.now()}`;
    this.logger.warn(
      `coolify.deploy(${params.projectName}) called, but the coolify provider is a deprecated stub — ` +
        `use DEPLOY_PROVIDER=openhost`,
    );
    return {
      ok: false,
      requestId,
      error:
        'The coolify deploy provider is a deprecated stub. The maintained self-hosted Coolify-API ' +
        'provider is OpenHost: set DEPLOY_PROVIDER=openhost with OPENHOST_API_URL/OPENHOST_API_TOKEN ' +
        '(see API_DEPLOYMENT_GUIDE.md), or use DEPLOY_PROVIDER=docker.',
    };
  }

  async status(deploymentUuid: string, appUuid: string): Promise<Record<string, unknown>> {
    if (!this.configured) {
      return { success: false, app: { uuid: appUuid }, latestDeployment: { uuid: deploymentUuid } };
    }
    // Implement: GET {base}/api/v1/deployments/{deploymentUuid} and map readyState.
    return { success: false, app: { uuid: appUuid }, latestDeployment: { uuid: deploymentUuid } };
  }
}
