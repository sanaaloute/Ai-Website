import { SupabaseService } from "../../lib/supabase.service";
import { SandboxStateService } from "../../lib/sandbox-state.service";
import { E2BService } from "../../lib/e2b.service";
import { PrismaService } from "../../lib/prisma.service";
import { AgentJobService } from "../job-queue/agent-job.service";
export interface GenerationsQuery {
    page?: number;
    limit?: number;
    status?: string;
    from?: string;
    to?: string;
}
export interface GenerationRow {
    id: string;
    userId: string;
    projectId?: string | null;
    threadId: string;
    workflow?: string | null;
    status: string;
    error?: string | null;
    summary?: string | null;
    previewUrl?: string | null;
    startedAt: string;
    completedAt?: string | null;
    createdAt: string;
    retryCount?: number;
    durationMs?: number | null;
    modelsUsed?: string[] | null;
    promptTokens?: number | null;
    completionTokens?: number | null;
    totalTokens?: number | null;
}
export interface NodeFailureStat {
    node: string;
    attempts: number;
    failures: number;
    failureRate: number;
}
export declare class AdminAgentService {
    private readonly supabase;
    private readonly agentJobService;
    private readonly sandboxState;
    private readonly e2b;
    private readonly prisma;
    private readonly logger;
    constructor(supabase: SupabaseService, agentJobService: AgentJobService, sandboxState: SandboxStateService, e2b: E2BService, prisma: PrismaService);
    getGenerations(query: GenerationsQuery): Promise<{
        data: GenerationRow[];
        total: number;
        page: number;
        limit: number;
    }>;
    getGenerationMetrics(): Promise<{
        total: number;
        completed: number;
        failed: number;
        avgDurationSeconds: number;
        workflowCounts: Record<string, number>;
        dailyTrend: {
            total: number;
            completed: number;
            failed: number;
            date: string;
        }[];
        successRate: {
            last24h: number | null;
            last7d: number | null;
        };
        avgDurationMs: number;
        p95DurationMs: number;
        avgTotalTokens: number;
        retryRate: number;
        topFailingNodes: NodeFailureStat[];
    }>;
    getQueueMetrics(): Promise<{
        counts: Record<string, number>;
        active: Array<{
            id?: string;
            userId: string;
            sandboxId: string;
            projectId?: string;
            progress: number;
        }>;
        waiting: Array<{
            id?: string;
            userId: string;
            sandboxId: string;
            projectId?: string;
            progress: number;
        }>;
    }>;
    getDeadJobs(query: {
        limit?: number;
        offset?: number;
    }): Promise<{
        data: {
            error: string;
            id: string;
            queue: string;
            job_id: string;
            payload: import(".prisma/client/runtime/client").JsonValue;
            stack: string | null;
            attempts_made: number;
            failed_at: Date;
            requeued_at: Date | null;
        }[];
        total: number;
        limit: number;
        offset: number;
    }>;
    requeueDeadJob(id: string): Promise<{
        success: boolean;
        jobId: string | undefined;
    }>;
    getSandboxInventory(): Promise<{
        total: number;
        healthy: number;
        items: {
            sandboxId: string;
            createdAt: string;
            endAt: string;
            renewing: boolean;
            expiresInMinutes: number;
            healthy: boolean;
        }[];
    }>;
}
