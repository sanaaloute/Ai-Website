import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { SupabaseService } from '@/lib/supabase.service';
import { SandboxStateService } from '@/lib/sandbox-state.service';
import { E2BService } from '@/lib/e2b.service';
import { PrismaService } from '@/lib/prisma.service';
import { AgentJobService, AgentJobData } from '@/modules/job-queue/agent-job.service';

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

@Injectable()
export class AdminAgentService {
  private readonly logger = new Logger(AdminAgentService.name);

  constructor(
    private readonly supabase: SupabaseService,
    private readonly agentJobService: AgentJobService,
    private readonly sandboxState: SandboxStateService,
    private readonly e2b: E2BService,
    private readonly prisma: PrismaService,
  ) {}

  async getGenerations(query: GenerationsQuery) {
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

    const rows: GenerationRow[] = (data ?? []).map((r) => ({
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

    const workflowCounts: Record<string, number> = {};
    for (const r of rows ?? []) {
      const key = r.workflow || 'unknown';
      workflowCounts[key] = (workflowCounts[key] ?? 0) + 1;
    }

    const dailyCounts: Record<string, { total: number; completed: number; failed: number }> = {};
    for (let i = 29; i >= 0; i--) {
      const d = new Date(now.getTime() - i * 24 * 60 * 60 * 1000);
      const key = d.toISOString().split('T')[0];
      dailyCounts[key] = { total: 0, completed: 0, failed: 0 };
    }
    for (const r of rows ?? []) {
      const key = new Date(r.created_at).toISOString().split('T')[0];
      if (!dailyCounts[key]) continue;
      dailyCounts[key].total++;
      if (r.status === 'completed') dailyCounts[key].completed++;
      if (r.status === 'failed') dailyCounts[key].failed++;
    }

    // ---- Quality observability (additive) ----
    // Success rate is computed over terminal rows only ('started' rows are
    // still in flight). Percentages are 0-100 with one decimal, null when the
    // window has no terminal generations.
    const TERMINAL_STATUSES = new Set(['completed', 'failed', 'cancelled', 'budget_exhausted']);
    const createdSince = (ms: number) =>
      (rows ?? []).filter((r) => new Date(r.created_at).getTime() >= now.getTime() - ms);
    const successRateFor = (list: typeof rows): number | null => {
      const terminal = (list ?? []).filter((r) => TERMINAL_STATUSES.has(r.status));
      if (terminal.length === 0) return null;
      const succeeded = terminal.filter((r) => r.status === 'completed').length;
      return Math.round((succeeded / terminal.length) * 1000) / 10;
    };

    const durations: number[] = [];
    let tokenSum = 0;
    let tokenCount = 0;
    let retriedCount = 0;
    const nodeAgg: Record<string, { attempts: number; failures: number }> = {};
    for (const r of rows ?? []) {
      const duration =
        typeof r.duration_ms === 'number' && r.duration_ms > 0
          ? r.duration_ms
          : r.started_at && r.completed_at
            ? new Date(r.completed_at).getTime() - new Date(r.started_at).getTime()
            : null;
      if (duration !== null && duration > 0) durations.push(duration);

      const tokens = Number(r.total_tokens ?? 0);
      if (tokens > 0) {
        tokenSum += tokens;
        tokenCount++;
      }
      if ((r.retry_count ?? 0) > 0) retriedCount++;

      const stats = r.node_stats as Record<string, { attempts?: number; failures?: number }> | null;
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
    const topFailingNodes: NodeFailureStat[] = Object.entries(nodeAgg)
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

  /**
   * Lists dead-lettered agent jobs (attempts exhausted), newest first.
   */
  async getDeadJobs(query: { limit?: number; offset?: number }) {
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

  /**
   * Re-enqueues a dead-lettered job's payload into the agent-jobs queue under a
   * NEW BullMQ job id (the old one is kept in the payload's session data), and
   * stamps requeued_at on the dead-job row.
   */
  async requeueDeadJob(id: string) {
    const dead = await this.prisma.agent_dead_jobs.findUnique({ where: { id } });
    if (!dead) {
      throw new NotFoundException('Dead job not found');
    }

    const job = await this.agentJobService.enqueue(dead.payload as unknown as AgentJobData, randomUUID());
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

    const items = await Promise.all(
      infos.map(async (entry) => {
        let healthy = false;
        try {
          const data = await this.e2b.ensureAlive(entry.sandboxId);
          healthy = !!data;
        } catch (e) {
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
      }),
    );

    return {
      total: items.length,
      healthy: items.filter((i) => i.healthy).length,
      items,
    };
  }
}
