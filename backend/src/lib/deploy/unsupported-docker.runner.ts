import { Injectable, Logger } from '@nestjs/common';
import {
  DeployParams,
  DeployProvider,
  DeployResult,
  DomainCheck,
} from './deploy.types';

/**
 * DEPLOY_PROVIDER=docker is NOT supported on this platform.
 *
 * The historical same-server docker runner (DockerDeployRunner) built user-site
 * containers via a mounted host Docker socket and routed them with Traefik.
 * The compose stack deliberately does not mount /var/run/docker.sock, so that
 * runner cannot work here — self-hosted deploys go through OpenHost instead
 * (DEPLOY_PROVIDER=openhost, the default). This stub exists so a leftover
 * DEPLOY_PROVIDER=docker config fails loudly instead of failing obscurely at
 * container-build time.
 */
@Injectable()
export class UnsupportedDockerDeployRunner implements DeployProvider {
  readonly name = 'docker' as const;
  private readonly logger = new Logger(UnsupportedDockerDeployRunner.name);

  get configured(): boolean {
    return false;
  }

  async checkDomain(_domain: string): Promise<DomainCheck> {
    return { available: true, message: 'Docker provider unsupported; domain appears available', conflictProjectName: null };
  }

  async deploy(params: DeployParams): Promise<DeployResult> {
    const requestId = `docker-unsupported-${Date.now()}`;
    this.logger.warn(
      `docker.deploy(${params.projectName}) called, but DEPLOY_PROVIDER=docker is not supported ` +
        `on this platform — use DEPLOY_PROVIDER=openhost`,
    );
    return {
      ok: false,
      requestId,
      error:
        'DEPLOY_PROVIDER=docker is not supported on this platform (no Docker socket is mounted). ' +
        'Use DEPLOY_PROVIDER=openhost for self-hosted deploys.',
    };
  }

  async status(deploymentUuid: string, appUuid: string): Promise<Record<string, unknown>> {
    return { success: false, app: { uuid: appUuid }, latestDeployment: { uuid: deploymentUuid } };
  }
}
