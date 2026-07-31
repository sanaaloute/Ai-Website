export interface VercelDeployResult {
    ok: boolean;
    appUuid?: string;
    deploymentUuid?: string;
    domainUrl?: string;
    projectUrl?: string;
    isUpdate?: boolean;
    requestId?: string;
    error?: string;
}
export interface VercelDnsRecord {
    type: 'A' | 'CNAME';
    name: string;
    value: string;
}
export declare class VercelService {
    private readonly logger;
    get configured(): boolean;
    checkDomain(domain: string): Promise<{
        available: boolean;
        message: string;
        conflictProjectName: string | null;
    }>;
    deploy(params: {
        repoUrl: string;
        projectName: string;
        customDomain?: string;
        projectId?: string;
        env?: Record<string, string>;
    }): Promise<VercelDeployResult>;
    status(deploymentUuid: string, appUuid: string): Promise<Record<string, unknown>>;
    addDomain(projectId: string, domain: string): Promise<{
        success: boolean;
        error?: string;
    }>;
    verifyDomain(projectId: string, domain: string): Promise<{
        success: boolean;
        verified: boolean;
        error?: string;
    }>;
    getDomainConfig(domain: string): Promise<{
        success: boolean;
        misconfigured?: boolean;
        records: VercelDnsRecord[];
        error?: string;
    }>;
    private findOrCreateProject;
    private upsertProjectEnv;
    private mapDeploymentStatus;
    private mapAppStatus;
    parseRepoFullName(repoUrl: string): string | null;
    private deriveProjectName;
    private sanitizeProjectName;
    private ensureUrl;
    private url;
    private headers;
}
