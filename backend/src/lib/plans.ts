/**
 * Subscription plan catalog — single source of truth for tiers, limits and
 * feature gating. Prices are in XOF (FCFA BCEAO) and charged server-side via
 * YengaPay Mobile Money as prepaid plan periods (30 or 365 days). Mobile Money
 * does not use silent card auto-debit: each renewal is confirmed by the user.
 *
 * Unsubscribed users fall into the free `trial` tier.
 */
export type PlanId = 'trial' | 'basic' | 'standard' | 'pro';
export const PLAN_CURRENCY = 'XOF' as const;

export type PlanFeature =
  | 'github_push'
  | 'db_integration'
  | 'deploy'
  | 'custom_domain'
  | 'templates'
  | 'yengapay_payments';

export interface PlanLimits {
  /** null = unlimited */
  generationsPerMonth: number | null;
  /** Lifetime generation cap, never reset. null = no lifetime cap. */
  generationsLifetime: number | null;
  /** null = unlimited */
  sandboxSecondsPerMonth: number | null;
  /** null = unlimited */
  maxProjects: number | null;
  /**
   * New projects a user may create per month (counted in
   * `user_usage.projects_created` for the current "YYYY-MM" period).
   * Independent of `maxProjects` (the total live-project cap).
   * null = unlimited.
   */
  projectsPerMonth: number | null;
  /**
   * Monthly AI token allowance (prompt + completion tokens) summed from
   * `project_generations.total_tokens`. Applies to every user — all AI calls
   * run on platform-owned provider keys, so every generation is platform-billed.
   * null = unlimited.
   */
  tokensPerMonth: number | null;
}

/**
 * Synthetic `user_usage.period` bucket for lifetime (non-monthly) counters.
 * Fits the Char(7) column and never collides with a real "YYYY-MM" period.
 */
export const LIFETIME_USAGE_PERIOD = '0000-00';

export interface PlanDef {
  id: PlanId;
  label: string;
  /** Price in XOF / FCFA (monthly / yearly). 0 = free tier. */
  priceMonthly: number;
  priceYearly: number;
  features: PlanFeature[];
  limits: PlanLimits;
}

export const FEATURE_LABELS: Record<PlanFeature, string> = {
  github_push: 'Push to GitHub',
  db_integration: 'Database integration',
  deploy: 'Publication en un clic',
  custom_domain: 'Nom de domaine personnalisé',
  templates: 'Modèles professionnels locaux',
  yengapay_payments: 'Paiements Mobile Money (YengaPay)',
};

/** Smallest paid plan that unlocks each feature (for upgrade prompts). */
export const FEATURE_REQUIRED_PLAN: Record<PlanFeature, PlanId> = {
  github_push: 'basic',
  db_integration: 'pro',
  deploy: 'basic',
  custom_domain: 'standard',
  templates: 'basic',
  yengapay_payments: 'basic',
};

const HOUR = 3600;

/**
 * Monthly AI token allowances per plan (prompt + completion tokens).
 * Named constants so finance/product can tune them in one place.
 */
export const TRIAL_TOKENS_PER_MONTH = 500_000;
export const BASIC_TOKENS_PER_MONTH = 3_000_000;
export const STANDARD_TOKENS_PER_MONTH = 10_000_000;
export const PRO_TOKENS_PER_MONTH = 30_000_000;

/**
 * New-project creations allowed per month per plan. Named constants so
 * finance/product can tune them in one place. null = unlimited.
 */
export const TRIAL_PROJECTS_PER_MONTH = 1;
export const BASIC_PROJECTS_PER_MONTH = 3;
export const STANDARD_PROJECTS_PER_MONTH = 10;
export const PRO_PROJECTS_PER_MONTH: number | null = null;

export const PLANS: Record<PlanId, PlanDef> = {
  trial: {
    id: 'trial',
    label: 'Trial',
    priceMonthly: 0,
    priceYearly: 0,
    features: [],
    limits: {
      generationsPerMonth: null,
      generationsLifetime: 3,
      sandboxSecondsPerMonth: 10 * HOUR,
      maxProjects: 1,
      projectsPerMonth: TRIAL_PROJECTS_PER_MONTH,
      tokensPerMonth: TRIAL_TOKENS_PER_MONTH,
    },
  },
  basic: {
    id: 'basic',
    label: 'Essentiel',
    priceMonthly: 5_000,
    priceYearly: 50_000,
    features: ['github_push', 'deploy', 'templates', 'yengapay_payments'],
    limits: {
      generationsPerMonth: 15,
      generationsLifetime: null,
      sandboxSecondsPerMonth: 50 * HOUR,
      maxProjects: 3,
      projectsPerMonth: BASIC_PROJECTS_PER_MONTH,
      tokensPerMonth: BASIC_TOKENS_PER_MONTH,
    },
  },
  standard: {
    id: 'standard',
    label: 'Entreprise',
    priceMonthly: 15_000,
    priceYearly: 150_000,
    features: ['github_push', 'deploy', 'templates', 'custom_domain', 'yengapay_payments'],
    limits: {
      generationsPerMonth: 60,
      generationsLifetime: null,
      sandboxSecondsPerMonth: 150 * HOUR,
      maxProjects: null,
      projectsPerMonth: STANDARD_PROJECTS_PER_MONTH,
      tokensPerMonth: STANDARD_TOKENS_PER_MONTH,
    },
  },
  pro: {
    id: 'pro',
    label: 'Business',
    priceMonthly: 35_000,
    priceYearly: 350_000,
    features: ['github_push', 'db_integration', 'deploy', 'custom_domain', 'templates', 'yengapay_payments'],
    limits: {
      generationsPerMonth: null,
      generationsLifetime: null,
      sandboxSecondsPerMonth: 400 * HOUR,
      maxProjects: null,
      projectsPerMonth: PRO_PROJECTS_PER_MONTH,
      tokensPerMonth: PRO_TOKENS_PER_MONTH,
    },
  },
};

export const PAID_PLAN_IDS: PlanId[] = ['basic', 'standard', 'pro'];

export function isPlanId(value: unknown): value is PlanId {
  return typeof value === 'string' && value in PLANS;
}

/**
 * Resolve a user's effective plan from their subscription columns.
 * Any unsubscribed (or unrecognized) user gets the free trial tier.
 */
export function planFromSubscription(subscribed: boolean | null | undefined, subscriptionType: string | null | undefined): PlanId {
  if (subscribed && isPlanId(subscriptionType) && subscriptionType !== 'trial') {
    return subscriptionType;
  }
  return 'trial';
}

export function planHasFeature(plan: PlanId, feature: PlanFeature): boolean {
  return PLANS[plan].features.includes(feature);
}

/** Rank for "is plan X at least plan Y" comparisons. */
export const PLAN_RANK: Record<PlanId, number> = { trial: 0, basic: 1, standard: 2, pro: 3 };

/**
 * Rough USD list prices per 1M tokens for the default TokenFree models.
 * ESTIMATES ONLY — approximate public prices as of mid-2026, not reconciled
 * against provider invoices; good enough for cost reporting, not for billing.
 */
export interface ModelCostPerMTok {
  prompt: number;
  completion: number;
}

export const MODEL_COST_PER_MTOK_USD: Record<string, ModelCostPerMTok> = {
  'kimi-k2.5': { prompt: 0.6, completion: 2.5 },
  'qwen-max': { prompt: 1.6, completion: 6.4 },
  // Local Afrikia inference has zero per-token API fee (electricity/compute tracked separately).
  'nemotron-3.5-bolt-e4b': { prompt: 0, completion: 0 },
  'qwen2.5-7b': { prompt: 0, completion: 0 },
  'qwen3-vl-30b': { prompt: 0, completion: 0 },
};

/** Fallback rates for models missing from MODEL_COST_PER_MTOK_USD. */
export const DEFAULT_MODEL_COST_PER_MTOK_USD: ModelCostPerMTok = { prompt: 1.0, completion: 4.0 };

/**
 * Estimate the USD cost of one generation. Reporting utility for Phase 3
 * billing reports; unknown models use DEFAULT_MODEL_COST_PER_MTOK_USD.
 */
export function estimateCostUsd(model: string, promptTokens: number, completionTokens: number): number {
  const rates = MODEL_COST_PER_MTOK_USD[model] ?? DEFAULT_MODEL_COST_PER_MTOK_USD;
  return (promptTokens * rates.prompt + completionTokens * rates.completion) / 1_000_000;
}
