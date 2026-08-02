import { VercelService } from "../vercel.service";
import { PrismaService } from "../prisma.service";
import { EncryptionService } from "../encryption.service";
import { CoolifyDeployRunner } from './coolify.runner';
import { OpenhostDeployRunner } from './openhost.runner';
import { UnsupportedDockerDeployRunner } from './unsupported-docker.runner';
import { DeployParams, DeployProviderName, DeployResult, DomainCheck } from './deploy.types';
export declare class DeployService {
    private readonly vercel;
    private readonly unsupportedDocker;
    private readonly coolify;
    private readonly openhost;
    private readonly prisma;
    private readonly encryption;
    private readonly logger;
    constructor(vercel: VercelService, unsupportedDocker: UnsupportedDockerDeployRunner, coolify: CoolifyDeployRunner, openhost: OpenhostDeployRunner, prisma: PrismaService, encryption: EncryptionService);
    get activeProvider(): DeployProviderName;
    get configured(): boolean;
    checkDomain(domain: string): Promise<DomainCheck>;
    deploy(params: DeployParams): Promise<DeployResult>;
    private withProjectDatabaseEnv;
    status(deploymentUuid: string, appUuid: string): Promise<Record<string, unknown>>;
    private provider;
}
