import { HttpException } from '@nestjs/common';
import { SupabaseService } from "../../lib/supabase.service";
import { PrismaService } from "../../lib/prisma.service";
import { RedisService } from "../../lib/redis.service";
import { PlanDef, PlanFeature, PlanId } from "../../lib/plans";
export type PlanQuota = 'generations' | 'sandbox_hours' | 'projects' | 'tokens';
export interface EntitlementUsage {
    generations: number;
    sandboxSeconds: number;
    projects: number;
    tokens: number;
}
export interface Entitlements {
    plan: PlanId;
    planLabel: string;
    features: PlanFeature[];
    limits: PlanDef['limits'];
    usage: EntitlementUsage;
    tokensUsedThisMonth: number;
    tokenAllowance: number | null;
}
export declare class PlanLimitException extends HttpException {
    constructor(params: {
        feature?: PlanFeature;
        quota?: PlanQuota;
        requiredPlan: PlanId;
        lifetime?: boolean;
        message?: string;
    });
}
export declare class EntitlementsService {
    private readonly supabase;
    private readonly prisma;
    private readonly redis;
    private readonly logger;
    constructor(supabase: SupabaseService, prisma: PrismaService, redis: RedisService);
    private currentPeriod;
    private currentMonthStartUtc;
    getPlan(userId: string): Promise<PlanId>;
    getMonthlyTokensUsed(userId: string): Promise<number | null>;
    private hasOwnProviderKeys;
    assertTokenBudget(userId: string, plan?: PlanId): Promise<void>;
    getUsage(userId: string, plan?: PlanId): Promise<EntitlementUsage>;
    getEntitlements(userId: string): Promise<Entitlements>;
    assertFeature(userId: string, feature: PlanFeature): Promise<void>;
    assertCanCreateProject(userId: string): Promise<void>;
    consumeGeneration(userId: string): Promise<void>;
    addSandboxSeconds(userId: string, seconds: number): Promise<void>;
    sandboxSecondsRemaining(userId: string): Promise<number>;
    assertSandboxTimeAvailable(userId: string): Promise<void>;
}
