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
const WORKER_CONCURRENCY = parseInt(process.env.AGENT_WORKER_CONCURRENCY || '4', 10);
let AgentProcessor = AgentProcessor_1 = class AgentProcessor extends bullmq_1.WorkerHost {
    constructor(agentService, agentJobService, rateLimitService, prisma, redis) {
        super();
        this.agentService = agentService;
        this.agentJobService = agentJobService;
        this.rateLimitService = rateLimitService;
        this.prisma = prisma;
        this.redis = redis;
        this.logger = new common_1.Logger(AgentProcessor_1.name);
        this.pendingOutcomes = new Map();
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
        const runStartedAt = Date.now();
        const nodeStats = {};
        let lastEventAt = runStartedAt;
        let lastNode;
        let budgetExhausted = false;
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
                    const eventAt = Date.now();
                    if (event.type === 'status' && typeof event.data.status === 'string') {
                        const stage = event.data.status;
                        const stat = (nodeStats[stage] ??= { attempts: 0, failures: 0, durationMs: 0 });
                        stat.attempts += 1;
                        stat.durationMs += eventAt - lastEventAt;
                        lastNode = stage;
                    }
                    if (lastNode && ((event.type === 'review' && event.data.passed === false) || event.type === 'error')) {
                        nodeStats[lastNode].failures += 1;
                    }
                    if (event.data?.budgetExhausted === true) {
                        budgetExhausted = true;
                    }
                    lastEventAt = eventAt;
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
                await Promise.allSettled(usageScope.pending);
                await this.flushGenerationMetrics(threadId, {
                    status: 'cancelled',
                    retryCount: job.attemptsMade,
                    nodeStats,
                    durationMs: Date.now() - runStartedAt,
                });
                this.pendingOutcomes.delete(job.id);
                this.logger.log(`Agent job ${job.id} cancelled by user`);
                return { status: 'cancelled' };
            }
            if (jobTimedOut) {
                await this.failJob(job, userId, `Agent job timed out after ${(0, env_1.env)().agentJobTimeoutMs}ms`, publisher);
            }
            await Promise.allSettled(usageScope.pending);
            await this.flushGenerationMetrics(threadId, {
                status: budgetExhausted ? 'budget_exhausted' : 'completed',
                retryCount: job.attemptsMade,
                nodeStats,
                durationMs: Date.now() - runStartedAt,
            });
            this.pendingOutcomes.delete(job.id);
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
            this.pendingOutcomes.set(job.id, {
                status: budgetExhausted || /\bbudget\b/i.test(message) ? 'budget_exhausted' : 'failed',
                error: message,
                retryCount: job.attemptsMade,
                nodeStats,
                durationMs: Date.now() - runStartedAt,
            });
            return await this.failJob(job, userId, message, publisher);
        }
    }
    async failJob(job, userId, message, publisher) {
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
            await this.rateLimitService.releaseConcurrentGeneration(userId, job.id);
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
            const outcome = this.pendingOutcomes.get(job.id) ?? {};
            this.pendingOutcomes.delete(job.id);
            await this.flushGenerationMetrics(job.data.threadId ?? `agent-job-${job.id}`, {
                ...outcome,
                status: outcome.status ?? (/\bbudget\b/i.test(error.message) ? 'budget_exhausted' : 'failed'),
                error: outcome.error ?? error.message,
                retryCount: outcome.retryCount ?? Math.max(0, job.attemptsMade - 1),
            });
            void this.rateLimitService.releaseConcurrentGeneration(job.data.userId, job.id);
        }
        else {
            this.logger.warn(`Agent job ${job.id} failed on attempt ${job.attemptsMade}/${maxAttempts} — will retry: ${error.message}`);
        }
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
    async flushGenerationMetrics(threadId, outcome) {
        try {
            const key = `llm:usage:${threadId}`;
            const client = this.redis.getClient();
            const hash = await client.hgetall(key);
            const promptTokens = parseInt(hash?.prompt ?? '0', 10) || 0;
            const completionTokens = parseInt(hash?.completion ?? '0', 10) || 0;
            const totalTokens = parseInt(hash?.total ?? '0', 10) || promptTokens + completionTokens;
            const modelsUsed = typeof hash?.models === 'string' && hash.models
                ? hash.models.split(',').map((m) => m.trim()).filter(Boolean)
                : undefined;
            const data = {};
            if (totalTokens > 0) {
                data.prompt_tokens = promptTokens;
                data.completion_tokens = completionTokens;
                data.total_tokens = totalTokens;
            }
            if (outcome?.status)
                data.status = outcome.status;
            if (outcome?.error !== undefined)
                data.error = outcome.error;
            if (outcome?.retryCount !== undefined)
                data.retry_count = outcome.retryCount;
            if (outcome?.durationMs !== undefined)
                data.duration_ms = outcome.durationMs;
            if (outcome?.nodeStats && Object.keys(outcome.nodeStats).length > 0) {
                data.node_stats = outcome.nodeStats;
            }
            if (modelsUsed?.length)
                data.models_used = modelsUsed;
            if (Object.keys(data).length === 0)
                return;
            const generation = await this.prisma.project_generations.findFirst({
                where: { thread_id: threadId },
                orderBy: { created_at: 'desc' },
                select: { id: true },
            });
            if (generation) {
                await this.prisma.project_generations.update({
                    where: { id: generation.id },
                    data,
                });
            }
            else {
                this.logger.warn(`flushGenerationMetrics: no project_generations row for thread ${threadId}`);
            }
            if (totalTokens > 0)
                await client.del(key);
        }
        catch (e) {
            this.logger.warn(`flushGenerationMetrics failed for thread ${threadId}: ${e instanceof Error ? e.message : String(e)}`);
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