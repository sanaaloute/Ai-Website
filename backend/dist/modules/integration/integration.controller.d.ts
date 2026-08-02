import { Request, Response } from 'express';
import { User } from "../../types";
import { GithubService } from "../../lib/github.service";
import { DeployService } from "../../lib/deploy/deploy.service";
import { VercelService } from "../../lib/vercel.service";
import { IntegrationTokenService } from "../../lib/integration-token.service";
import { E2BService } from "../../lib/e2b.service";
import { IdempotencyService } from "../../lib/idempotency.service";
import { SupabaseService } from "../../lib/supabase.service";
import { ProjectService } from "../project/project.service";
import { EntitlementsService } from "../billing/entitlements.service";
export declare class IntegrationController {
    private readonly github;
    private readonly deploy;
    private readonly vercel;
    private readonly tokens;
    private readonly e2b;
    private readonly supabase;
    private readonly idempotency;
    private readonly projectService;
    private readonly entitlements;
    private readonly logger;
    constructor(github: GithubService, deploy: DeployService, vercel: VercelService, tokens: IntegrationTokenService, e2b: E2BService, supabase: SupabaseService, idempotency: IdempotencyService, projectService: ProjectService, entitlements: EntitlementsService);
    private cookieOptions;
    authorize(next: string, res: Response): void;
    callback(code: string, state: string, req: Request, res: Response): Promise<void | Response<any, Record<string, any>>>;
    githubStatus(user: User, res: Response): Promise<Response<any, Record<string, any>>>;
    githubPush(user: User, body: {
        repoName?: string;
        files?: Array<{
            path: string;
            content: string;
        }>;
        aiWebsiteProjectId?: string;
    }): Promise<import("@/lib/github.service").PushResult>;
    githubDisconnect(user: User, res: Response): Promise<{
        success: boolean;
        disconnected: boolean;
    }>;
    deployProvider(): Promise<{
        success: boolean;
        provider: "vercel" | "docker" | "coolify" | "openhost";
    }>;
    checkDomain(domain: string): Promise<{
        available: boolean;
        message: string;
        conflictProjectName: string | null;
        success: boolean;
    }>;
    deploySite(user: User, body: {
        repoUrl?: string;
        projectName?: string;
        customDomain?: string;
        projectId?: string;
        idempotencyKey?: string;
    }): Promise<{
        provider: import("../../lib/deploy/deploy.types").DeployProviderName;
        ok: boolean;
        appUuid?: string;
        deploymentUuid?: string;
        domainUrl?: string;
        projectUrl?: string;
        isUpdate?: boolean;
        requestId?: string;
        error?: string;
    }>;
    vercelStatus(deploymentUuid: string, appUuid: string): Promise<Record<string, unknown>>;
    addCustomDomain(user: User, body: {
        projectId?: string;
        domain?: string;
    }): Promise<{
        success: boolean;
        domain: string;
        records: import("@/lib/vercel.service").VercelDnsRecord[];
        misconfigured: boolean;
    }>;
    verifyCustomDomain(user: User, body: {
        projectId?: string;
        domain?: string;
    }): Promise<{
        success: boolean;
        domain: string;
        verified: boolean;
    }>;
    deployAddCustomDomain(user: User, body: {
        projectId?: string;
        domain?: string;
    }): Promise<{
        success: boolean;
        domain: string;
        records: import("@/lib/vercel.service").VercelDnsRecord[];
        misconfigured: boolean;
    }>;
    deployVerifyCustomDomain(user: User, body: {
        projectId?: string;
        domain?: string;
    }): Promise<{
        success: boolean;
        domain: string;
        verified: boolean;
    }>;
    connectUserSupabase(user: User, sandboxId: string, body: {
        supabaseUrl?: string;
        supabaseAnonKey?: string;
    }): Promise<{
        success: boolean;
        message: string;
    }>;
    userSupabaseStatus(sandboxId: string): Promise<{
        connected: boolean;
        supabaseUrl: string | null;
    }>;
    disconnectUserSupabase(sandboxId: string): Promise<{
        success: boolean;
        message: string;
    }>;
    private parseCookie;
    private parseCustomDomain;
    private resolveVercelProjectId;
    private addVercelCustomDomain;
    private verifyVercelCustomDomain;
    private resolveSitePublicIp;
    private resolveGithubTokens;
}
