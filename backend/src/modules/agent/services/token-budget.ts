import Redis from 'ioredis';
import { env } from '@/config/env';

/**
 * Per-job token budget (AGENT_TOKEN_BUDGET, default 2,000,000 total tokens).
 *
 * The ai-gateway accumulates usage for every LLM call into the Redis hash
 * `llm:usage:{threadId}` (fields prompt/completion/total) inside the
 * AsyncLocalStorage scope set up by the agent processor. wrapNode reads that
 * hash before each node and short-circuits to finalize once the budget is
 * spent (see graph.ts).
 *
 * This module keeps its OWN lazy Redis connection instead of injecting
 * RedisService: graph dependencies are assembled by hand in agent.service.ts,
 * which is owned by another workstream — a self-contained client keeps this
 * feature confined to files this module owns. One extra connection per
 * backend process; reads are a single HGETALL per node.
 */
let client: Redis | null = null;

function getClient(): Redis {
  if (!client) {
    client = new Redis(env().redisUrl, {
      maxRetriesPerRequest: null,
      enableReadyCheck: true,
    });
  }
  return client;
}

export function agentTokenBudget(): number {
  const parsed = parseInt(process.env.AGENT_TOKEN_BUDGET ?? '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 2_000_000;
}

export interface AccumulatedUsage {
  prompt: number;
  completion: number;
  total: number;
}

/**
 * Read the usage accumulated so far for a job/thread. Returns null when no
 * usage has been recorded yet or when Redis is unreachable — budget
 * enforcement is observability-driven and must never break the graph.
 */
export async function getAccumulatedUsage(scopeKey: string): Promise<AccumulatedUsage | null> {
  try {
    const hash = await getClient().hgetall(`llm:usage:${scopeKey}`);
    if (!hash || Object.keys(hash).length === 0) return null;
    const prompt = parseInt(hash.prompt ?? '0', 10) || 0;
    const completion = parseInt(hash.completion ?? '0', 10) || 0;
    const total = parseInt(hash.total ?? '0', 10) || prompt + completion;
    return { prompt, completion, total };
  } catch {
    return null;
  }
}
