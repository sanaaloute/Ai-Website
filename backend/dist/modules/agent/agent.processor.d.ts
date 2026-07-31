import { WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { AgentService } from "./agent.service";
import { AgentJobService, AgentJobData } from "../job-queue/agent-job.service";
import { RateLimitService } from "../../common/guards/rate-limit.service";
import { PrismaService } from "../../lib/prisma.service";
import { RedisService } from "../../lib/redis.service";
export declare class AgentProcessor extends WorkerHost {
    private readonly agentService;
    private readonly agentJobService;
    private readonly rateLimitService;
    private readonly prisma;
    private readonly redis;
    private readonly logger;
    private readonly pendingOutcomes;
    constructor(agentService: AgentService, agentJobService: AgentJobService, rateLimitService: RateLimitService, prisma: PrismaService, redis: RedisService);
    process(job: Job<AgentJobData>): Promise<{
        status: string;
        previewUrl?: string | null;
        error?: string;
    }>;
    private failJob;
    onFailed(job: Job<AgentJobData> | undefined, error: Error): Promise<void>;
    private recordDeadJob;
    private flushGenerationMetrics;
    onStalled(job: Job<AgentJobData> | undefined): void;
}
