export interface User {
  id: string;
  name: string;
  email: string;
  avatar?: string;
  plan: "Free" | "Basic" | "Pro" | "Enterprise";
  status: "Active" | "Inactive" | "Suspended";
  joinDate: string;
  lastActive: string;
  loginFrequency?: number;
  appUsageCount?: number;
}

export interface Project {
  id: string;
  name: string;
  description: string;
  status: "Draft" | "Published" | "Archived";
  createdAt: string;
  updatedAt: string;
  deployments: number;
  stars: number;
  forks: number;
  language: string;
  framework: string;
}

export interface UserActivityItem {
  id: string;
  action: string;
  details: string;
  timestamp: string;
}

export interface UserDetail extends User {
  phone?: string;
  company?: string;
  location?: string;
  role?: string;
  bio?: string;
  subscriptionHistory: SubscriptionHistoryItem[];
  behaviorStats: {
    loginFrequency: number;
    appUsageCount: number;
    avgSessionDuration: number;
    lastLoginIp: string;
  };
  projects: Project[];
  recentActivity: UserActivityItem[];
}

export interface SubscriptionHistoryItem {
  id: string;
  plan: string;
  startDate: string;
  endDate: string;
  status: string;
  amount: number;
}

export interface Subscription {
  id: string;
  userId: string;
  userName: string;
  userEmail: string;
  plan: "Basic" | "Pro" | "Enterprise";
  startDate: string;
  renewalDate: string | null;
  paymentMethod: string;
  status: "Active" | "Canceled" | "Past Due";
  amount: number;
}

export interface StatsOverview {
  totalUsers: number;
  totalUsersChange: number;
  activeSubscriptions: number;
  activeSubscriptionsChange: number;
  mrr: number;
  mrrChange: number;
  churnRate: number;
  churnRateChange: number;
  signupsTrend: TrendPoint[];
  revenueTrend: TrendPoint[];
  planDistribution: PlanDistributionItem[];
  userStatusDistribution: StatusDistributionItem[];
}

export interface TrendPoint {
  date: string;
  value: number;
}

export interface PlanDistributionItem {
  name: string;
  value: number;
}

export interface StatusDistributionItem {
  name: string;
  value: number;
}

export interface BehaviorData {
  dau: TrendPoint[];
  wau: TrendPoint[];
  featureUsage: FeatureUsageItem[];
  engagementHeatmap: EngagementHeatmapCell[];
  topUsers: TopUser[];
}

export interface FeatureUsageItem {
  feature: string;
  count: number;
}

export interface EngagementHeatmapCell {
  day: string;
  hour: number;
  value: number;
}

export interface TopUser {
  id: string;
  name: string;
  email: string;
  sessions: number;
  actions: number;
}

export interface ActivityLog {
  id: string;
  admin: string;
  action: string;
  target: string;
  timestamp: string;
}

export interface PaginatedResponse<T> {
  data: T[];
  total: number;
  page: number;
  limit: number;
}

export interface Generation {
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
}

export interface NodeFailureStat {
  node: string;
  attempts: number;
  failures: number;
  failureRate: number;
}

export interface GenerationMetrics {
  total: number;
  completed: number;
  failed: number;
  avgDurationSeconds: number;
  workflowCounts: Record<string, number>;
  dailyTrend: Array<{ date: string; total: number; completed: number; failed: number }>;
  successRate: { last24h: number | null; last7d: number | null };
  avgDurationMs: number;
  p95DurationMs: number;
  avgTotalTokens: number;
  retryRate: number;
  topFailingNodes: NodeFailureStat[];
}

export interface QueueJob {
  id?: string;
  userId: string;
  sandboxId: string;
  projectId?: string;
  progress: number;
}

export interface QueueMetrics {
  counts: Record<string, number>;
  active: QueueJob[];
  waiting: QueueJob[];
}

// Dead-letter queue rows are serialized straight from prisma agent_dead_jobs,
// so field names stay snake_case.
export interface DeadJob {
  id: string;
  job_id: string;
  queue: string;
  payload: unknown;
  error: string;
  stack?: string | null;
  attempts_made: number;
  failed_at: string;
  requeued_at?: string | null;
}

export interface DeadJobListResponse {
  data: DeadJob[];
  total: number;
  limit: number;
  offset: number;
}

export interface SandboxInventoryItem {
  sandboxId: string;
  createdAt: string;
  endAt: string;
  renewing: boolean;
  expiresInMinutes: number;
  healthy: boolean;
}

export interface SandboxInventory {
  total: number;
  healthy: number;
  items: SandboxInventoryItem[];
}

// ─── AI Providers ───────────────────────────────────────────────────

export type AiProviderId = "tokenfree" | "openrouter" | "ollama_cloud" | "kie_ai";

export type AiKeySource = "db" | "env";

export interface AiProviderConfig {
  id: AiProviderId;
  label: string;
  baseUrl: string;
  hasKey: boolean;
  keyPreview: string | null;
  keySource: AiKeySource | null;
  priority: number;
  models: string[];
  defaultModels: string[];
}

export interface AiProvidersResponse {
  success: boolean;
  providers: AiProviderConfig[];
}

export interface AiProviderKeyResponse {
  success: boolean;
  keyPreview: string;
  keySource: "db";
  validated: boolean;
  validationWarning?: string;
}

export interface AiProviderPriorityResponse {
  success: boolean;
  order: string[];
}

export interface AiProviderModelsResponse {
  success: boolean;
  models: string[];
}

export type AiTaskRole = "reasoning" | "code" | "review" | "fast";

export interface AiRoleModels {
  reasoning: string[];
  code: string[];
  review: string[];
  fast: string[];
}

export interface AiRoleModelsResponse {
  success: boolean;
  roles: AiRoleModels;
  sources: Partial<Record<AiTaskRole, "db" | "default">>;
}

export interface AiRoleModelsSaveResponse {
  success: boolean;
  models: string[];
}
