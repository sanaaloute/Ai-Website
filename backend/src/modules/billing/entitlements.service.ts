import { Injectable, Logger, HttpException, HttpStatus } from '@nestjs/common';
import { SupabaseService } from '@/lib/supabase.service';
import { PrismaService } from '@/lib/prisma.service';
import { RedisService } from '@/lib/redis.service';
import {
  FEATURE_LABELS,
  FEATURE_REQUIRED_PLAN,
  LIFETIME_USAGE_PERIOD,
  PLANS,
  PlanDef,
  PlanFeature,
  PlanId,
  planFromSubscription,
  planHasFeature,
} from '@/lib/plans';

export type PlanQuota = 'generations' | 'sandbox_hours' | 'projects' | 'tokens';

export interface EntitlementUsage {
  generations: number;
  sandboxSeconds: number;
  projects: number;
  /** New projects created in the current month (user_usage.projects_created). */
  projectsCreatedThisMonth: number;
  /** AI tokens (prompt + completion) consumed in the current month. */
  tokens: number;
}

export interface Entitlements {
  plan: PlanId;
  planLabel: string;
  features: PlanFeature[];
  limits: PlanDef['limits'];
  usage: EntitlementUsage;
  /** Convenience copies for the frontend usage meter. */
  tokensUsedThisMonth: number;
  tokenAllowance: number | null;
  projectsCreatedThisMonth: number;
  projectsPerMonth: number | null;
}

/**
 * Thrown (HTTP 402) when a user's plan does not allow an action. The frontend
 * recognizes `code: 'PLAN_LIMIT'` and opens the upgrade dialog.
 */
export class PlanLimitException extends HttpException {
  constructor(params: {
    feature?: PlanFeature;
    quota?: PlanQuota;
    requiredPlan: PlanId;
    lifetime?: boolean;
    /** Overrides the default "…requires the X plan" message. */
    message?: string;
  }) {
    const { feature, quota, requiredPlan, lifetime, message } = params;
    const what = feature
      ? FEATURE_LABELS[feature]
      : lifetime
        ? `Your lifetime ${quota?.replace('_', ' ')} limit`
        : `Your monthly ${quota?.replace('_', ' ')} limit`;
    super(
      {
        success: false,
        code: 'PLAN_LIMIT',
        feature: feature ?? null,
        quota: quota ?? null,
        requiredPlan,
        message: message ?? `${what} requires the ${PLANS[requiredPlan].label} plan. Upgrade to continue.`,
      },
      HttpStatus.PAYMENT_REQUIRED,
    );
  }
}

/** Redis cache TTL (seconds) for the on-demand monthly token sum. */
const TOKEN_USAGE_CACHE_TTL_SECONDS = 60;

/**
 * Resolves a user's plan, enforces feature gates and tracks monthly usage
 * (generations + sandbox seconds + projects created) in the `user_usage`
 * table.
 *
 * Token usage is NOT written to `user_usage` (no tokens column); it is
 * computed on demand by summing `project_generations.total_tokens` for the
 * current month and cached in Redis for 60s (`usage:tokens:{userId}:{period}`).
 */
@Injectable()
export class EntitlementsService {
  private readonly logger = new Logger(EntitlementsService.name);

  constructor(
    private readonly supabase: SupabaseService,
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  /** Current UTC month bucket, e.g. "2026-07". */
  private currentPeriod(): string {
    const d = new Date();
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  }

  /** Start of the current UTC month, for range queries on project_generations. */
  private currentMonthStartUtc(): Date {
    const d = new Date();
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
  }

  async getPlan(userId: string): Promise<PlanId> {
    const { data } = await this.supabase.admin
      .from('users')
      .select('subscribed, subscription_type')
      .eq('id', userId)
      .single();
    if (data?.subscribed && data?.subscription_type && data.subscription_type !== 'trial') {
      // Prepaid YengaPay periods expire at current_period_end. Guard with
      // optional access so lightweight unit-test mocks without `subscriptions`
      // keep their original behavior.
      try {
        const subDelegate = (this.prisma as unknown as {
          subscriptions?: { findFirst?: (args: unknown) => Promise<{ current_period_end?: Date | null; cancel_at_period_end?: boolean | null } | null> };
          users?: { updateMany?: (args: unknown) => Promise<unknown> };
        }).subscriptions;
        if (subDelegate?.findFirst) {
          const now = new Date();
          const activeSub = await subDelegate.findFirst({
            where: { user_id: userId, status: 'active', OR: [{ current_period_end: null }, { current_period_end: { gt: now } }] },
            orderBy: { current_period_end: 'desc' },
          });
          if (!activeSub) {
            await (this.prisma as unknown as {
              users?: { updateMany?: (args: unknown) => Promise<unknown> };
            }).users?.updateMany?.({
              where: { id: userId },
              data: { subscribed: false, subscription_type: 'trial', updated_at: now },
            });
            return 'trial';
          }
        }
      } catch {
        // Do not lock paying users out on a transient lookup error.
      }
    }
    return planFromSubscription(data?.subscribed, data?.subscription_type);
  }

  /**
   * AI tokens consumed in the current month, summed on demand from
   * `project_generations.total_tokens` (uses the user_id-leading index
   * `idx_project_generations_user_project`) and cached in Redis for 60s.
   *
   * Returns null when the lookup fails (DB error) — callers must treat null
   * as "unknown" and fail open (see assertTokenBudget for the rationale).
   */
  async getMonthlyTokensUsed(userId: string): Promise<number | null> {
    const cacheKey = `usage:tokens:${userId}:${this.currentPeriod()}`;
    try {
      const cached = await this.redis.getClient().get(cacheKey);
      if (cached !== null) return Number(cached);
    } catch (e) {
      // Cache outage must not break usage reads; fall through to the DB sum.
      this.logger.warn(`Token usage cache read failed: ${e instanceof Error ? e.message : String(e)}`);
    }
    try {
      const rows = await this.prisma.$queryRaw<{ total: bigint | number | null }[]>`
        SELECT COALESCE(SUM(total_tokens), 0)::bigint AS total
        FROM project_generations
        WHERE user_id = ${userId}::uuid AND created_at >= ${this.currentMonthStartUtc()}
      `;
      const total = Number(rows[0]?.total ?? 0);
      try {
        await this.redis.getClient().set(cacheKey, String(total), 'EX', TOKEN_USAGE_CACHE_TTL_SECONDS);
      } catch (e) {
        this.logger.warn(`Token usage cache write failed: ${e instanceof Error ? e.message : String(e)}`);
      }
      return total;
    } catch (e) {
      this.logger.warn(`Monthly token usage lookup failed for user ${userId}: ${e instanceof Error ? e.message : String(e)}`);
      return null;
    }
  }

  /**
   * Throw 402 PLAN_LIMIT (quota: 'tokens') when the user's monthly token
   * allowance is exhausted. The allowance applies to every user: BYOK was
   * removed, so all generations run on platform-owned keys and are
   * platform-billed.
   *
   * FAIL OPEN on lookup errors: a Redis/DB hiccup must not block paying
   * users, so when usage cannot be determined we log a warning and allow.
   */
  async assertTokenBudget(userId: string, plan?: PlanId): Promise<void> {
    const resolvedPlan = plan ?? (await this.getPlan(userId));
    const allowance = PLANS[resolvedPlan].limits.tokensPerMonth;
    if (allowance === null) return;

    const used = await this.getMonthlyTokensUsed(userId);
    if (used === null) return; // lookup failed — fail open (already logged)
    if (used >= allowance) {
      const requiredPlan: PlanId =
        resolvedPlan === 'trial' ? 'basic' : resolvedPlan === 'basic' ? 'standard' : resolvedPlan === 'standard' ? 'pro' : 'pro';
      throw new PlanLimitException({
        quota: 'tokens',
        requiredPlan,
        message: 'Monthly AI token allowance exhausted',
      });
    }
  }

  async getUsage(userId: string, plan?: PlanId): Promise<EntitlementUsage> {
    const resolvedPlan = plan ?? (await this.getPlan(userId));
    const period = this.currentPeriod();
    const hasLifetimeGenerations = PLANS[resolvedPlan].limits.generationsLifetime !== null;
    const [monthRow, lifetimeRow, projectsRes, tokens] = await Promise.all([
      this.prisma.user_usage.findUnique({
        where: { user_id_period: { user_id: userId, period } },
      }),
      hasLifetimeGenerations
        ? this.prisma.user_usage.findUnique({
            where: { user_id_period: { user_id: userId, period: LIFETIME_USAGE_PERIOD } },
          })
        : null,
      this.supabase.admin
        .from('projects')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', userId),
      // Fail open to 0: a broken token lookup must not break the whole usage read.
      this.getMonthlyTokensUsed(userId).then((t) => t ?? 0),
    ]);
    return {
      generations: hasLifetimeGenerations
        ? (lifetimeRow?.generations ?? 0)
        : (monthRow?.generations ?? 0),
      sandboxSeconds: Number(monthRow?.sandbox_seconds ?? 0),
      projects: projectsRes.count ?? 0,
      projectsCreatedThisMonth: monthRow?.projects_created ?? 0,
      tokens,
    };
  }

  async getEntitlements(userId: string): Promise<Entitlements> {
    const plan = await this.getPlan(userId);
    const usage = await this.getUsage(userId, plan);
    const def = PLANS[plan];
    return {
      plan,
      planLabel: def.label,
      features: def.features,
      limits: def.limits,
      usage,
      tokensUsedThisMonth: usage.tokens,
      tokenAllowance: def.limits.tokensPerMonth,
      projectsCreatedThisMonth: usage.projectsCreatedThisMonth,
      projectsPerMonth: def.limits.projectsPerMonth,
    };
  }

  /** Throw 402 PLAN_LIMIT when the user's plan lacks a feature. */
  async assertFeature(userId: string, feature: PlanFeature): Promise<void> {
    const plan = await this.getPlan(userId);
    if (!planHasFeature(plan, feature)) {
      throw new PlanLimitException({ feature, requiredPlan: FEATURE_REQUIRED_PLAN[feature] });
    }
  }

  /**
   * Throw 402 when the user may not create another project: either the plan's
   * total live-project cap (`maxProjects`) is reached, or the monthly
   * creation quota (`projectsPerMonth`) is exhausted.
   *
   * The monthly quota is enforced with an atomic check-and-increment on
   * `user_usage.projects_created` (same INSERT…ON CONFLICT…WHERE pattern as
   * consumeGeneration): the counter is consumed here, before the project row
   * is inserted, so concurrent saves cannot both slip past the limit.
   */
  async assertCanCreateProject(userId: string): Promise<void> {
    const plan = await this.getPlan(userId);
    const limits = PLANS[plan].limits;

    // Total cap: count the user's live projects.
    if (limits.maxProjects !== null) {
      const usage = await this.getUsage(userId, plan);
      if (usage.projects >= limits.maxProjects) {
        throw new PlanLimitException({
          quota: 'projects',
          requiredPlan: 'standard',
          message: `Project limit reached — the ${PLANS[plan].label} plan allows ${limits.maxProjects} project${limits.maxProjects === 1 ? '' : 's'} in total. Delete a project or upgrade to continue.`,
        });
      }
    }

    const monthlyLimit = limits.projectsPerMonth;
    if (monthlyLimit === null) return;

    // Atomic check-and-increment: the UPDATE only applies while under the
    // monthly limit; zero rows returned means the quota is exhausted.
    const period = this.currentPeriod();
    const rows = await this.prisma.$queryRaw<{ projects_created: number }[]>`
      INSERT INTO user_usage (user_id, period, projects_created)
      VALUES (${userId}::uuid, ${period}, 1)
      ON CONFLICT (user_id, period)
      DO UPDATE SET projects_created = user_usage.projects_created + 1
      WHERE user_usage.projects_created < ${monthlyLimit}
      RETURNING projects_created
    `;
    if (rows.length === 0) {
      throw new PlanLimitException({
        quota: 'projects',
        requiredPlan: plan === 'trial' ? 'basic' : plan === 'basic' ? 'standard' : 'pro',
        message: `Monthly project creation limit reached — the ${PLANS[plan].label} plan allows ${monthlyLimit} new project${monthlyLimit === 1 ? '' : 's'} per month. Upgrade to continue.`,
      });
    }
  }

  /**
   * Atomically consume one generation from the user's quota. Plans with a
   * lifetime cap (`generationsLifetime`) are counted in a single non-expiring
   * bucket; other plans use the current-month bucket. Throws 402 PLAN_LIMIT
   * when the quota is exhausted. Unlimited plans (`generationsPerMonth: null`
   * and no lifetime cap) are still counted for stats.
   *
   * Also enforces the monthly AI token allowance (assertTokenBudget) before
   * the generation counter is consumed.
   */
  async consumeGeneration(userId: string): Promise<void> {
    const plan = await this.getPlan(userId);
    await this.assertTokenBudget(userId, plan);
    const limits = PLANS[plan].limits;
    const isLifetime = limits.generationsLifetime !== null;
    const limit = limits.generationsLifetime ?? limits.generationsPerMonth;
    const period = isLifetime ? LIFETIME_USAGE_PERIOD : this.currentPeriod();

    if (limit === null) {
      await this.prisma.user_usage.upsert({
        where: { user_id_period: { user_id: userId, period } },
        create: { user_id: userId, period, generations: 1 },
        update: { generations: { increment: 1 } },
      });
      return;
    }

    // Atomic check-and-increment: the UPDATE only applies while under the
    // limit; zero rows returned means the quota is exhausted.
    const rows = await this.prisma.$queryRaw<{ generations: number }[]>`
      INSERT INTO user_usage (user_id, period, generations)
      VALUES (${userId}::uuid, ${period}, 1)
      ON CONFLICT (user_id, period)
      DO UPDATE SET generations = user_usage.generations + 1
      WHERE user_usage.generations < ${limit}
      RETURNING generations
    `;
    if (rows.length === 0) {
      throw new PlanLimitException({
        quota: 'generations',
        requiredPlan: plan === 'trial' ? 'basic' : 'standard',
        lifetime: isLifetime,
      });
    }
  }

  /** Accumulate sandbox runtime (seconds) into the user's current month. */
  async addSandboxSeconds(userId: string, seconds: number): Promise<void> {
    if (!Number.isFinite(seconds) || seconds <= 0) return;
    const period = this.currentPeriod();
    const amount = BigInt(Math.round(seconds));
    await this.prisma.user_usage.upsert({
      where: { user_id_period: { user_id: userId, period } },
      create: { user_id: userId, period, sandbox_seconds: amount },
      update: { sandbox_seconds: { increment: amount } },
    });
  }

  /** Seconds of sandbox time left this month; Infinity for unlimited plans. */
  async sandboxSecondsRemaining(userId: string): Promise<number> {
    const plan = await this.getPlan(userId);
    const limit = PLANS[plan].limits.sandboxSecondsPerMonth;
    if (limit === null) return Infinity;
    const usage = await this.getUsage(userId, plan);
    return Math.max(0, limit - usage.sandboxSeconds);
  }

  /** Throw 402 when the user's monthly sandbox hours are exhausted. */
  async assertSandboxTimeAvailable(userId: string): Promise<void> {
    const remaining = await this.sandboxSecondsRemaining(userId);
    if (remaining <= 0) {
      const plan = await this.getPlan(userId);
      throw new PlanLimitException({ quota: 'sandbox_hours', requiredPlan: plan === 'pro' ? 'pro' : 'standard' });
    }
  }
}
