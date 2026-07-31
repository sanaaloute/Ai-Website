"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var AgentProcessor_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.AgentProcessor = void 0;
const bullmq_1 = require("@nestjs/bullmq");
const common_1 = require("@nestjs/common");
const agent_service_1 = require("./agent.service");
const agent_job_service_1 = require("../job-queue/agent-job.service");
const rate_limit_service_1 = require("../../common/guards/rate-limit.service");
const prisma_service_1 = require("../../lib/prisma.service");
const redis_service_1 = require("../../lib/redis.service");
const ai_gateway_service_1 = require("../../lib/ai-gateway.service");
const env_1 = require("../../config/env");
const cancellation_1 = require("../../lib/cancellation");
const WORKER_CONCURRENCY = parseInt(process.env.AGENT_WORKER_CONCURRENCY ?? '4', 10);
let AgentProcessor = AgentProcessor_1 = class AgentProcessor extends bullmq_1.WorkerHost {
    constructor(agentService, agentJobService, rateLimitService, prisma, redis) {
        super();
        this.agentService = agentService;
        this.agentJobService = agentJobService;
        this.rateLimitService = rateLimitService;
        this.prisma = prisma;
        this.redis = redis;
        this.logger = new common_1.Logger(AgentProcessor_1.name);
    }
    async process(job) {
        const { userId, sandboxId, projectId, threadId: threadIdParam, resume, resumeReview, chatHistory, prompt } = job.data;
        this.logger.log(`Processing agent job ${job.id} for user ${userId}, sandbox ${sandboxId}`);
        const publisher = async (event) => {
            await this.agentJobService.publishEvent(job.id, event);
        };
        const threadId = threadIdParam ?? `agent-job-${job.id}`;
        const options = {
            userId,
            prompt: prompt ?? '',
            sandboxId,
            projectId,
            threadId,
            resume: resume || job.attemptsMade > 0,
            chatHistory,
            resumeReview,
        };
        const usageScope = { jobId: job.id, threadId, pending: [] };
        let cancellationPoller;
        let jobTimeout;
        let jobTimedOut = false;
        try {
            let finalPreviewUrl = null;
            let finalResponse = '';
            let wasCancelled = false;
            await this.agentJobService.clearCancellation(job.id);
            const abortController = new AbortController();
            cancellationPoller = setInterval(async () => {
                if (await this.agentJobService.isCancelled(job.id)) {
                    abortController.abort();
                }
            }, 500);
            jobTimeout = setTimeout(() => {
                jobTimedOut = true;
                this.logger.error(`Agent job ${job.id} exceeded AGENT_JOB_TIMEOUT_MS (${(0, env_1.env)().agentJobTimeoutMs}ms) — aborting`);
                abortController.abort(new cancellation_1.JobTimeoutError(`Agent job timed out after ${(0, env_1.env)().agentJobTimeoutMs}ms`));
            }, (0, env_1.env)().agentJobTimeoutMs);
            options.signal = abortController.signal;
            await ai_gateway_service_1.llmUsageScope.run(usageScope, async () => {
                for await (const event of this.agentService.stream(options, publisher)) {
                    if (await this.agentJobService.isCancelled(job.id)) {
                        wasCancelled = true;
                        break;
                    }
                    if (event.type === 'preview') {
                        finalPreviewUrl = typeof event.data.url === 'string' ? event.data.url : null;
                    }
                    if (event.type === 'done') {
                        finalResponse = event.data.finalResponse ?? '';
                    }
                }
            });
            if (cancellationPoller)
                clearInterval(cancellationPoller);
            if (jobTimeout)
                clearTimeout(jobTimeout);
            if (wasCancelled) {
                const cancelEvent = { type: 'error', data: { message: 'Cancelled by user' } };
                const doneEvent = { type: 'done', data: {} };
                await publisher(cancelEvent);
                await publisher(doneEvent);
                await this.rateLimitService.releaseConcurrentGeneration(userId, job.id);
                this.logger.log(`Agent job ${job.id} cancelled by user`);
                return { status: 'cancelled' };
            }
            if (jobTimedOut) {
                await this.failJob(job, userId, `Agent job timed out after ${(0, env_1.env)().agentJobTimeoutMs}ms`, publisher);
            }
            await Promise.allSettled(usageScope.pending);
            await this.flushTokenUsage(threadId);
            await job.updateProgress({ status: 'completed', previewUrl: finalPreviewUrl, finalResponse });
            await this.rateLimitService.releaseConcurrentGeneration(userId, job.id);
            return { status: 'completed', previewUrl: finalPreviewUrl };
        }
        catch (e) {
            if (cancellationPoller)
                clearInterval(cancellationPoller);
            if (jobTimeout)
                clearTimeout(jobTimeout);
            await Promise.allSettled(usageScope.pending);
            const message = jobTimedOut
                ? `Agent job timed out after ${(0, env_1.env)().agentJobTimeoutMs}ms`
                : e instanceof Error ? e.message : String(e);
            this.logger.error(`Agent job ${job.id} failed: ${message}`);
            return await this.failJob(job, userId, message, publisher);
        }
    }
    async failJob(job, userId, message, publisher) {
        await this.rateLimitService.releaseConcurrentGeneration(userId, job.id);
        const maxAttempts = job.opts.attempts ?? 1;
        if (job.attemptsMade < maxAttempts) {
            await publisher({
                type: 'status',
                data: {
                    status: 'retrying',
                    message: `${message} — resuming from checkpoint (attempt ${job.attemptsMade + 1}/${maxAttempts})...`,
                },
            });
        }
        else {
            await publisher({ type: 'error', data: { message } });
        }
        throw new Error(message);
    }
    async onFailed(job, error) {
        if (!job) {
            this.logger.error(`Agent job failed: ${error.message}`);
            return;
        }
        const maxAttempts = job.opts.attempts ?? 1;
        if (job.attemptsMade >= maxAttempts) {
            this.logger.error(`Agent job ${job.id} failed permanently: ${error.message}`);
            this.logger.error(`[dlq] agent job ${job.id} dead-lettered after ${job.attemptsMade} attempt(s) ` +
                `(user ${job.data.userId}, sandbox ${job.data.sandboxId}): ${error.message}`);
            await this.recordDeadJob(job, error);
            await this.flushTokenUsage(job.data.threadId ?? `agent-job-${job.id}`);
        }
        else {
            this.logger.warn(`Agent job ${job.id} failed on attempt ${job.attemptsMade}/${maxAttempts} — will retry: ${error.message}`);
        }
        void this.rateLimitService.releaseConcurrentGeneration(job.data.userId, job.id);
    }
    async recordDeadJob(job, error) {
        try {
            await this.prisma.agent_dead_jobs.create({
                data: {
                    job_id: job.id ?? 'unknown',
                    queue: agent_job_service_1.AGENT_JOB_QUEUE,
                    payload: job.data,
                    error: error.message,
                    stack: error.stack ?? null,
                    attempts_made: job.attemptsMade,
                },
            });
        }
        catch (e) {
            this.logger.error(`Failed to record dead job ${job.id}: ${e instanceof Error ? e.message : String(e)}`);
        }
    }
    async flushTokenUsage(threadId) {
        try {
            const key = `llm:usage:${threadId}`;
            const client = this.redis.getClient();
            const hash = await client.hgetall(key);
            const promptTokens = parseInt(hash?.prompt ?? '0', 10) || 0;
            const completionTokens = parseInt(hash?.completion ?? '0', 10) || 0;
            const totalTokens = parseInt(hash?.total ?? '0', 10) || promptTokens + completionTokens;
            if (totalTokens <= 0)
                return;
            const generation = await this.prisma.project_generations.findFirst({
                where: { thread_id: threadId },
                orderBy: { created_at: 'desc' },
                select: { id: true },
            });
            if (generation) {
                await this.prisma.project_generations.update({
                    where: { id: generation.id },
                    data: {
                        prompt_tokens: promptTokens,
                        completion_tokens: completionTokens,
                        total_tokens: totalTokens,
                    },
                });
            }
            else {
                this.logger.warn(`flushTokenUsage: no project_generations row for thread ${threadId}`);
            }
            await client.del(key);
        }
        catch (e) {
            this.logger.warn(`flushTokenUsage failed for thread ${threadId}: ${e instanceof Error ? e.message : String(e)}`);
        }
    }
    onStalled(job) {
        if (job) {
            this.logger.warn(`Agent job ${job.id} stalled — releasing concurrency slot`);
            void this.rateLimitService.releaseConcurrentGeneration(job.data.userId, job.id);
        }
    }
};
exports.AgentProcessor = AgentProcessor;
__decorate([
    (0, bullmq_1.OnWorkerEvent)('failed'),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Error]),
    __metadata("design:returntype", Promise)
], AgentProcessor.prototype, "onFailed", null);
__decorate([
    (0, bullmq_1.OnWorkerEvent)('stalled'),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], AgentProcessor.prototype, "onStalled", null);
exports.AgentProcessor = AgentProcessor = AgentProcessor_1 = __decorate([
    (0, bullmq_1.Processor)(agent_job_service_1.AGENT_JOB_QUEUE, {
        concurrency: WORKER_CONCURRENCY,
        limiter: {
            max: 10,
            duration: 1000,
        },
    }),
    __metadata("design:paramtypes", [agent_service_1.AgentService,
        agent_job_service_1.AgentJobService,
        rate_limit_service_1.RateLimitService,
        prisma_service_1.PrismaService,
        redis_service_1.RedisService])
], AgentProcessor);
//# sourceMappingURL=agent.processor.js.map