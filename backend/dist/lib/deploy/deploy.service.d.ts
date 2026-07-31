import { VercelService } from "../vercel.service";
import { PrismaService } from "../prisma.service";
import { EncryptionService } from "../encryption.service";
import { DockerDeployRunner } from './docker.runner';
import { CoolifyDeployRunner } from './coolify.runner';
import { DeployParams, DeployProviderName, DeployResult, DomainCheck } from './deploy.types';
export declare class DeployService {
    private readonly vercel;
    private readonly docker;
    private readonly coolify;
    private readonly prisma;
    private readonly encryption;
    private readonly logger;
    constructor(vercel: VercelService, docker: DockerDeployRunner, coolify: CoolifyDeployRunner, prisma: PrismaService, encryption: EncryptionService);
    get activeProvider(): DeployProviderName;
    get configured(): boolean;
    checkDomain(domain: string): Promise<DomainCheck>;
    deploy(params: DeployParams): Promise<DeployResult>;
    private withProjectDatabaseEnv;
    status(deploymentUuid: string, appUuid: string): Promise<Record<string, unknown>>;
    private provider;
}
