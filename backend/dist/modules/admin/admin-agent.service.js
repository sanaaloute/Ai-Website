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
var AdminAgentService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.AdminAgentService = void 0;
const common_1 = require("@nestjs/common");
const crypto_1 = require("crypto");
const supabase_service_1 = require("../../lib/supabase.service");
const sandbox_state_service_1 = require("../../lib/sandbox-state.service");
const e2b_service_1 = require("../../lib/e2b.service");
const prisma_service_1 = require("../../lib/prisma.service");
const agent_job_service_1 = require("../job-queue/agent-job.service");
let AdminAgentService = AdminAgentService_1 = class AdminAgentService {
    constructor(supabase, agentJobService, sandboxState, e2b, prisma) {
        this.supabase = supabase;
        this.agentJobService = agentJobService;
        this.sandboxState = sandboxState;
        this.e2b = e2b;
        this.prisma = prisma;
        this.logger = new common_1.Logger(AdminAgentService_1.name);
    }
    async getGenerations(query) {
        const page = Math.max(1, query.page ?? 1);
        const limit = Math.min(100, Math.max(1, query.limit ?? 20));
        const from = (page - 1) * limit;
        const to = from + limit - 1;
        let dbQuery = this.supabase.admin
            .from('project_generations')
            .select('*', { count: 'exact' })
            .order('created_at', { ascending: false })
            .range(from, to);
        if (query.status) {
            dbQuery = dbQuery.eq('status', query.status);
        }
        if (query.from) {
            dbQuery = dbQuery.gte('created_at', query.from);
        }
        if (query.to) {
            dbQuery = dbQuery.lte('created_at', query.to);
        }
        const { data, error, count } = await dbQuery;
        if (error) {
            this.logger.error(`getGenerations error: ${error.message}`);
            throw new Error(`Failed to fetch generations: ${error.message}`);
        }
        const rows = (data ?? []).map((r) => ({
            id: r.id,
            userId: r.user_id,
            projectId: r.project_id,
            threadId: r.thread_id,
            workflow: r.workflow,
            status: r.status,
            error: r.error,
            summary: r.summary,
            previewUrl: r.preview_url,
            startedAt: r.started_at,
            completedAt: r.completed_at,
            createdAt: r.created_at,
            retryCount: r.retry_count,
            durationMs: r.duration_ms,
            modelsUsed: r.models_used,
            promptTokens: r.prompt_tokens != null ? Number(r.prompt_tokens) : null,
            completionTokens: r.completion_tokens != null ? Number(r.completion_tokens) : null,
            totalTokens: r.total_tokens != null ? Number(r.total_tokens) : null,
        }));
        return {
            data: rows,
            total: count ?? 0,
            page,
            limit,
        };
    }
    async getGenerationMetrics() {
        const now = new Date();
        const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();
        const { data: rows, error } = await this.supabase.admin
            .from('project_generations')
            .select('status, workflow, started_at, completed_at, created_at, retry_count, node_stats, duration_ms, total_tokens')
            .gte('created_at', thirtyDaysAgo);
        if (error) {
            this.logger.error(`getGenerationMetrics error: ${error.message}`);
            throw new Error(`Failed to fetch generation metrics: ${error.message}`);
        }
        const total = rows?.length ?? 0;
        const completed = rows?.filter((r) => r.status === 'completed').length ?? 0;
        const failed = rows?.filter((r) => r.status === 'failed').length ?? 0;
        let totalDurationMs = 0;
        let completedCount = 0;
        for (const r of rows ?? []) {
            if (r.status === 'completed' && r.started_at && r.completed_at) {
                const duration = new Date(r.completed_at).getTime() - new Date(r.started_at).getTime();
                if (duration > 0) {
                    totalDurationMs += duration;
                    completedCount++;
                }
            }
        }
        const avgDurationSeconds = completedCount > 0 ? Math.round(totalDurationMs / completedCount / 1000) : 0;
        const workflowCounts = {};
        for (const r of rows ?? []) {
            const key = r.workflow || 'unknown';
            workflowCounts[key] = (workflowCounts[key] ?? 0) + 1;
        }
        const dailyCounts = {};
        for (let i = 29; i >= 0; i--) {
            const d = new Date(now.getTime() - i * 24 * 60 * 60 * 1000);
            const key = d.toISOString().split('T')[0];
            dailyCounts[key] = { total: 0, completed: 0, failed: 0 };
        }
        for (const r of rows ?? []) {
            const key = new Date(r.created_at).toISOString().split('T')[0];
            if (!dailyCounts[key])
                continue;
            dailyCounts[key].total++;
            if (r.status === 'completed')
                dailyCounts[key].completed++;
            if (r.status === 'failed')
                dailyCounts[key].failed++;
        }
        const TERMINAL_STATUSES = new Set(['completed', 'failed', 'cancelled', 'budget_exhausted']);
        const createdSince = (ms) => (rows ?? []).filter((r) => new Date(r.created_at).getTime() >= now.getTime() - ms);
        const successRateFor = (list) => {
            const terminal = (list ?? []).filter((r) => TERMINAL_STATUSES.has(r.status));
            if (terminal.length === 0)
                return null;
            const succeeded = terminal.filter((r) => r.status === 'completed').length;
            return Math.round((succeeded / terminal.length) * 1000) / 10;
        };
        const durations = [];
        let tokenSum = 0;
        let tokenCount = 0;
        let retriedCount = 0;
        const nodeAgg = {};
        for (const r of rows ?? []) {
            const duration = typeof r.duration_ms === 'number' && r.duration_ms > 0
                ? r.duration_ms
                : r.started_at && r.completed_at
                    ? new Date(r.completed_at).getTime() - new Date(r.started_at).getTime()
                    : null;
            if (duration !== null && duration > 0)
                durations.push(duration);
            const tokens = Number(r.total_tokens ?? 0);
            if (tokens > 0) {
                tokenSum += tokens;
                tokenCount++;
            }
            if ((r.retry_count ?? 0) > 0)
                retriedCount++;
            const stats = r.node_stats;
            if (stats && typeof stats === 'object') {
                for (const [node, s] of Object.entries(stats)) {
                    const agg = (nodeAgg[node] ??= { attempts: 0, failures: 0 });
                    agg.attempts += s?.attempts ?? 0;
                    agg.failures += s?.failures ?? 0;
                }
            }
        }
        durations.sort((a, b) => a - b);
        const avgDurationMs = durations.length
            ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length)
            : 0;
        const p95DurationMs = durations.length
            ? durations[Math.min(durations.length - 1, Math.ceil(0.95 * durations.length) - 1)]
            : 0;
        const topFailingNodes = Object.entries(nodeAgg)
            .map(([node, v]) => ({
            node,
            attempts: v.attempts,
            failures: v.failures,
            failureRate: v.attempts > 0 ? Math.round((v.failures / v.attempts) * 1000) / 10 : 0,
        }))
            .filter((n) => n.failures > 0)
            .sort((a, b) => b.failures - a.failures)
            .slice(0, 10);
        return {
            total,
            completed,
            failed,
            avgDurationSeconds,
            workflowCounts,
            dailyTrend: Object.entries(dailyCounts).map(([date, values]) => ({ date, ...values })),
            successRate: {
                last24h: successRateFor(createdSince(24 * 60 * 60 * 1000)),
                last7d: successRateFor(createdSince(7 * 24 * 60 * 60 * 1000)),
            },
            avgDurationMs,
            p95DurationMs,
            avgTotalTokens: tokenCount > 0 ? Math.round(tokenSum / tokenCount) : 0,
            retryRate: total > 0 ? Math.round((retriedCount / total) * 1000) / 10 : 0,
            topFailingNodes,
        };
    }
    async getQueueMetrics() {
        return this.agentJobService.getQueueMetrics();
    }
    async getDeadJobs(query) {
        const rawLimit = query.limit ?? 20;
        const rawOffset = query.offset ?? 0;
        const limit = Number.isFinite(rawLimit) ? Math.min(100, Math.max(1, rawLimit)) : 20;
        const offset = Number.isFinite(rawOffset) ? Math.max(0, rawOffset) : 0;
        const [rows, total] = await Promise.all([
            this.prisma.agent_dead_jobs.findMany({
                orderBy: { failed_at: 'desc' },
                take: limit,
                skip: offset,
            }),
            this.prisma.agent_dead_jobs.count(),
        ]);
        return {
            data: rows,
            total,
            limit,
            offset,
        };
    }
    async requeueDeadJob(id) {
        const dead = await this.prisma.agent_dead_jobs.findUnique({ where: { id } });
        if (!dead) {
            throw new common_1.NotFoundException('Dead job not found');
        }
        const job = await this.agentJobService.enqueue(dead.payload, (0, crypto_1.randomUUID)());
        await this.prisma.agent_dead_jobs.update({
            where: { id },
            data: { requeued_at: new Date() },
        });
        this.logger.log(`Requeued dead job ${dead.job_id} as job ${job.id}`);
        return { success: true, jobId: job.id };
    }
    async getSandboxInventory() {
        const infos = await this.sandboxState.listSandboxInfos();
        const now = Date.now();
        const items = await Promise.all(infos.map(async (entry) => {
            let healthy = false;
            try {
                const data = await this.e2b.ensureAlive(entry.sandboxId);
                healthy = !!data;
            }
            catch (e) {
                healthy = false;
            }
            const endAt = entry.info.endAt ? new Date(entry.info.endAt).getTime() : 0;
            const expiresInMinutes = endAt > now ? Math.round((endAt - now) / 60000) : 0;
            return {
                sandboxId: entry.sandboxId,
                createdAt: entry.info.createdAt,
                endAt: entry.info.endAt,
                renewing: entry.info.renewing ?? false,
                expiresInMinutes,
                healthy,
            };
        }));
        return {
            total: items.length,
            healthy: items.filter((i) => i.healthy).length,
            items,
        };
    }
};
exports.AdminAgentService = AdminAgentService;
exports.AdminAgentService = AdminAgentService = AdminAgentService_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [supabase_service_1.SupabaseService,
        agent_job_service_1.AgentJobService,
        sandbox_state_service_1.SandboxStateService,
        e2b_service_1.E2BService,
        prisma_service_1.PrismaService])
], AdminAgentService);
//# sourceMappingURL=admin-agent.service.js.map