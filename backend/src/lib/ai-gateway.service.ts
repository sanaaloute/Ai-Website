import { Injectable, Logger } from '@nestjs/common';
import { AsyncLocalStorage } from 'async_hooks';
import { env } from '@/config/env';
import { SearchPlan, FilePlanEntry, PromptContent, normalizePromptContent, promptToString, buildPromptContent } from '@/types';
import { ToolDefinition, ToolCall } from '@/modules/agent/tools/tool-definitions';
import type { ToolExecutionResult } from '@/modules/agent/tools/tool-executor';
import { AiCredential, AiKeyInput, ProviderId, getProvider } from '@/lib/llm-providers';
import { CancelledError, isCancellation, throwIfCancelled } from '@/lib/cancellation';
import { parseToolArguments } from '@/lib/json-repair';
import { RedisService } from '@/lib/redis.service';
import { ProviderBreakerService } from '@/lib/provider-breaker.service';
import { AiPlatformConfigService } from '@/lib/ai-platform-config.service';

/**
 * Per-job token-usage accumulation scope. The agent processor wraps each job's
 * graph run in this scope (see agent.processor.ts); logUsage() then increments
 * the Redis hash `llm:usage:{threadId}` for every LLM call made anywhere
 * inside the run, without threading a job id through every graph node.
 * `pending` tracks the fire-and-forget Redis writes so the processor can drain
 * them before flushing the totals to project_generations.
 */
export interface LlmUsageScope {
  jobId?: string;
  threadId?: string;
  pending: Promise<void>[];
}

export const llmUsageScope = new AsyncLocalStorage<LlmUsageScope>();

const LLM_USAGE_KEY = (scopeKey: string) => `llm:usage:${scopeKey}`;
const LLM_USAGE_TTL_SECONDS = 24 * 60 * 60;

/** A concrete request target: one provider + key + the models to try on it. */
interface AiCandidate {
  provider: ProviderId;
  apiKey: string;
  baseUrl: string;
  extraHeaders?: Record<string, string>;
  models: string[];
}

/** Optional per-call generation parameters (see ModelResolverService.generationParams). */
export interface GenerationOptions {
  temperature?: number;
  maxTokens?: number;
  /** Afrikia/llama.cpp reasoning control ("none" disables thinking tokens). */
  reasoningEffort?: 'none' | 'low' | 'high';
  /** Label attached to usage/cost log lines (usually the calling node type). */
  label?: string;
}

/** Token accounting reported by the provider (stream_options.include_usage). */
interface TokenUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
}

interface ExtractedChunk {
  code?: string;
  path?: string;
}

/**
 * Extracts the code content and file path from a partial JSON tool-arguments
 * string incrementally. This lets us stream just the code being written, and
 * announce the target file, instead of raw JSON to the frontend.
 */
class CodeContentExtractor {
  private buffer = '';
  private emittedCodeLength = 0;
  private inCodeField = false;
  private pathEmitted = false;

  append(argumentsChunk: string): ExtractedChunk {
    this.buffer += argumentsChunk;
    const result: ExtractedChunk = {};

    // Try to announce the target file as soon as its path appears.
    if (!this.pathEmitted) {
      const pathMatch = this.buffer.match(/"(path|file_path)"\s*:\s*"([^"]*)"/);
      if (pathMatch) {
        try {
          result.path = JSON.parse(`"${pathMatch[2]}"`) as string;
          this.pathEmitted = true;
        } catch {
          // Partial escape — wait for more chunks.
        }
      }
    }

    if (!this.inCodeField) {
      // Look for the start of a code-bearing field: "content":"...
      const match = this.buffer.match(/"(content|newText|replace|new_string)"\s*:\s*"(.*)$/s);
      if (!match) return result;
      this.inCodeField = true;
      this.buffer = match[2];
      this.emittedCodeLength = 0;
    }

    // Find the end of the JSON string: an unescaped quote followed by , or }
    // This regex is intentionally conservative; it may miss the exact end if
    // escaped quotes are present, but the next chunk will correct it.
    const endMatch = this.buffer.match(/(?<!\\)"(?=,|})/);
    const candidate = endMatch ? this.buffer.slice(0, endMatch.index) : this.buffer;

    try {
      // JSON.parse expects the string to be wrapped in quotes.
      const unescaped = JSON.parse(`"${candidate}"`) as string;
      if (unescaped.length > this.emittedCodeLength) {
        const next = unescaped.slice(this.emittedCodeLength);
        this.emittedCodeLength = unescaped.length;
        result.code = next;
      }
    } catch {
      // Partial escape sequence or incomplete string — wait for more chunks.
    }
    return result;
  }
}

@Injectable()
export class AiGatewayService {
  private readonly logger = new Logger(AiGatewayService.name);

  private static readonly NON_STREAMING_LLM_TIMEOUT_MS = 2 * 60 * 1000; // 2 minutes
  private static readonly VALIDATION_LLM_TIMEOUT_MS = 30 * 1000; // 30 seconds

  constructor(
    private readonly redis: RedisService,
    private readonly breaker: ProviderBreakerService,
    private readonly aiConfig: AiPlatformConfigService,
  ) {}

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /**
   * Afrikia's llama.cpp slots are ~16k tokens each (65,536 context / 4 slots).
   * Keep prompts within a safe character budget (~12k tokens) without ever
   * orphaning a tool result from its assistant tool_call message.
   */
  private fitAfrikiaMessages(messages: unknown[]): unknown[] {
    if (!Array.isArray(messages) || messages.length === 0) return messages;
    const maxChars = Number(process.env.AFRIKIA_CONTEXT_CHARS || 42_000);

    const messageChars = (msg: unknown): number => {
      if (!msg || typeof msg !== 'object') return 0;
      const m = msg as { content?: unknown };
      if (typeof m.content === 'string') return m.content.length;
      if (Array.isArray(m.content)) {
        return m.content.reduce((sum, part) => {
          if (part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string') {
            return sum + ((part as { text: string }).text.length);
          }
          return sum;
        }, 0);
      }
      return 0;
    };

    const cloned = messages.map((msg) => {
      if (!msg || typeof msg !== 'object') return msg;
      const m = msg as Record<string, unknown>;
      if (typeof m.content === 'string' && m.content.length > 8_000 && m.role !== 'assistant') {
        return { ...m, content: `${m.content.slice(0, 4_000)}\n...[truncated]...\n${m.content.slice(-4_000)}` };
      }
      return { ...m };
    });

    let total = cloned.reduce<number>((sum, m) => sum + messageChars(m), 0);
    if (total <= maxChars) return cloned;

    const head: unknown[] = [];
    for (const m of cloned) {
      if ((m as { role?: string }).role === 'system' && head.length < 2) head.push(m);
    }
    const headSet = new Set(head);
    const tail: unknown[] = [];
    for (let i = cloned.length - 1; i >= 0 && total > 0; i--) {
      const m = cloned[i];
      if (headSet.has(m)) continue;
      const c = messageChars(m);
      if (total - c < maxChars * 0.35 && tail.length > 0) break;
      tail.unshift(m);
      total -= c;
    }
    while (tail.length > 1 && (tail[0] as { role?: string }).role === 'tool') {
      tail.shift();
    }
    return [...head, ...tail];
  }

  private buildChatBody(
    provider: ProviderId,
    model: string,
    messages: unknown[],
    defaultTemperature: number,
    opts?: GenerationOptions,
    extra?: Record<string, unknown>,
  ): Record<string, unknown> {
    const isAfrikia = provider === 'afrikia';
    const requestedMaxTokens = opts?.maxTokens;
    const maxTokens = isAfrikia
      ? Math.min(requestedMaxTokens ?? 4096, 6144)
      : requestedMaxTokens;
    return {
      model,
      messages: isAfrikia ? this.fitAfrikiaMessages(messages) : messages,
      temperature: opts?.temperature ?? defaultTemperature,
      ...(maxTokens !== undefined ? { max_tokens: maxTokens } : {}),
      ...(isAfrikia ? { reasoning_effort: opts?.reasoningEffort ?? 'none' } : {}),
      ...extra,
    };
  }

  private createAbortSignal(timeoutMs: number): AbortSignal {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    // Prevent unhandled abort errors from keeping the process alive
    controller.signal.addEventListener('abort', () => clearTimeout(timeout), { once: true });
    return controller.signal;
  }

  private logUsage(label: string | undefined, candidate: AiCandidate, model: string, usage?: TokenUsage): void {
    if (!usage) return; // provider did not report usage for this call
    this.logger.log(
      `[llm-usage] ${label ?? 'llm'} ${candidate.provider}/${model} ` +
        `prompt=${usage.prompt_tokens ?? '?'} completion=${usage.completion_tokens ?? '?'} total=${usage.total_tokens ?? '?'}`,
    );
    // Structured one-liner for cost analysis (no payload content).
    this.logger.debug(
      `[llm-call] provider=${candidate.provider} model=${model} ` +
        `prompt=${usage.prompt_tokens ?? '?'} completion=${usage.completion_tokens ?? '?'}`,
    );
    const scope = llmUsageScope.getStore();
    const scopeKey = scope?.threadId ?? scope?.jobId;
    if (scope && scopeKey) {
      scope.pending.push(this.accumulateUsage(scopeKey, usage, `${candidate.provider}/${model}`));
    }
  }

  /**
   * Best-effort accumulation of one call's token counts into the per-job Redis
   * hash. The processor drains `scope.pending` and flushes the totals (plus the
   * per-model call counters, which become `project_generations.models_used`)
   * when the job reaches a terminal state. Failures here must never break
   * generation — usage accounting is observability only.
   */
  private async accumulateUsage(scopeKey: string, usage: TokenUsage, modelTag?: string): Promise<void> {
    try {
      const key = LLM_USAGE_KEY(scopeKey);
      const pipeline = this.redis.getClient().pipeline();
      if (usage.prompt_tokens) pipeline.hincrby(key, 'prompt', usage.prompt_tokens);
      if (usage.completion_tokens) pipeline.hincrby(key, 'completion', usage.completion_tokens);
      if (usage.total_tokens) pipeline.hincrby(key, 'total', usage.total_tokens);
      if (modelTag) pipeline.hincrby(key, `model:${modelTag}`, 1);
      pipeline.expire(key, LLM_USAGE_TTL_SECONDS);
      await pipeline.exec();
    } catch (e) {
      this.logger.warn(`Failed to accumulate llm usage for ${scopeKey}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /**
   * Watchdog for streaming LLM calls. Streaming requests previously had no
   * timeout at all: a hung provider SSE connection would occupy a worker slot
   * forever. Two guards, both env-configurable:
   *  - idle: abort when no SSE chunk arrives for `aiStreamIdleTimeoutMs`
   *    (reset on every chunk; suspended while a tool call runs inside the
   *    stream, since no chunks arrive during that time).
   *  - total: hard ceiling at `aiStreamTotalTimeoutMs` for the whole call.
   * Caller cancellation is forwarded unchanged and stays distinguishable from
   * a watchdog timeout via the `timedOut` flag (an AbortError alone is not
   * enough — `isCancellation` matches AbortError, which would misclassify a
   * timeout as a user cancel and skip failover to the next model).
   */
  private createStreamWatchdog(callerSignal?: AbortSignal) {
    const controller = new AbortController();
    const idleMs = env().aiStreamIdleTimeoutMs;
    const totalMs = env().aiStreamTotalTimeoutMs;
    let timedOut: 'idle' | 'total' | null = null;
    let idleTimer: ReturnType<typeof setTimeout> | undefined;

    const armIdle = () => {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        timedOut = 'idle';
        controller.abort();
      }, idleMs);
    };
    const totalTimer = setTimeout(() => {
      timedOut = 'total';
      controller.abort();
    }, totalMs);
    armIdle();

    if (callerSignal) {
      if (callerSignal.aborted) {
        controller.abort();
      } else {
        callerSignal.addEventListener('abort', () => controller.abort(), { once: true });
      }
    }

    return {
      signal: controller.signal,
      /** Reset the idle timer — call on every received chunk. */
      ping: armIdle,
      /** Pause the idle timer while a tool call runs inside the stream. */
      suspend: () => clearTimeout(idleTimer),
      stop: () => {
        clearTimeout(idleTimer);
        clearTimeout(totalTimer);
      },
      get timedOut() {
        return timedOut;
      },
    };
  }

  /**
   * Normalize the (model, apiKey) pair into an ordered list of request
   * candidates. When the caller passes several credentials (the user's
   * providers, active first), each credential becomes a candidate and the
   * retry loops fall through them in order — that is the cross-provider
   * fallback. A plain string key (or no key) targets the legacy TokenFree
   * gateway, preserving the previous behavior.
   *
   * The caller's model list is intersected with each provider's effective
   * models (admin override when set, else registry default — see
   * AiPlatformConfigService); when nothing matches (e.g. TokenFree model
   * names sent to an OpenAI candidate), the provider's own effective models
   * are used.
   */
  private normalizeCandidates(model: string | string[], apiKey?: AiKeyInput): AiCandidate[] {
    const models = Array.isArray(model) ? model : [model];
    const creds: AiCredential[] = !apiKey
      ? []
      : typeof apiKey === 'string'
        ? [{ provider: 'tokenfree', apiKey }]
        : Array.isArray(apiKey)
          ? apiKey
          : [apiKey];
    if (creds.length === 0) creds.push({ provider: 'tokenfree', apiKey: '' });

    return creds.map((cred) => {
      const provider = getProvider(cred.provider);
      const providerModels = this.aiConfig.getProviderModels(cred.provider);
      const intersection = models.filter((m) => providerModels.includes(m));
      return {
        provider: cred.provider,
        apiKey: cred.apiKey,
        baseUrl: provider.baseUrl,
        extraHeaders: provider.extraHeaders,
        models: intersection.length > 0 ? intersection : providerModels,
      };
    });
  }

  /**
   * Drops candidates whose provider circuit is currently open (see
   * ProviderBreakerService), preserving the original failover order for the
   * rest. If every provider is open the original list is returned — trying a
   * degraded provider beats failing the generation without any attempt.
   */
  private async skipOpenProviders(candidates: AiCandidate[]): Promise<AiCandidate[]> {
    const open = await Promise.all(candidates.map((c) => this.breaker.isOpen(c.provider)));
    if (open.every(Boolean)) return candidates;
    const skipped = candidates.filter((_, idx) => open[idx]).map((c) => c.provider);
    if (skipped.length > 0) {
      this.logger.warn(`circuit breaker open — skipping providers: ${skipped.join(', ')}`);
    }
    return candidates.filter((_, idx) => !open[idx]);
  }

  async *chat(
    prompt: PromptContent,
    model: string | string[],
    apiKey?: AiKeyInput,
  ): AsyncGenerator<Record<string, unknown>> {
    // Make sure the admin-config snapshot has been loaded at least once so DB
    // overrides apply from the very first request (fail-open: resolves even
    // when the DB is unreachable; at most one reload per snapshot TTL).
    await this.aiConfig.ensureReady();
    const candidates = await this.skipOpenProviders(this.normalizeCandidates(model, apiKey));

    const errors: string[] = [];

    for (const candidate of candidates) {
      const url = `${candidate.baseUrl}/chat/completions`;
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${candidate.apiKey}`,
        Accept: 'text/event-stream',
        ...candidate.extraHeaders,
      };

      let countedFailure = false;
      for (const [i, m] of candidate.models.entries()) {
      const watchdog = this.createStreamWatchdog();
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers,
          signal: watchdog.signal,
          body: JSON.stringify(
            this.buildChatBody(
              candidate.provider,
              m,
              [{ role: 'user', content: normalizePromptContent(prompt) }],
              0.7,
              undefined,
              { stream: true },
            ),
          ),
        });

        if (!res.ok || !res.body) {
          const text = await res.text();
          errors.push(`${candidate.provider}/${m}: ${text.slice(0, 200)}`);
          // 5xx, 429 and broken responses count toward the provider's circuit
          // breaker; other 4xx mean a bad key/request, not a provider outage.
          if (res.ok || res.status >= 500 || res.status === 429) countedFailure = true;
          if (res.status === 503 || res.status === 429) {
            await this.sleep(500 * (i + 1));
          }
          continue;
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          watchdog.ping();
          buffer += decoder.decode(value, { stream: true });

          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';

          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith(':')) continue;
            if (!trimmed.startsWith('data:')) continue;
            const data = trimmed.slice(5).trim();
            if (data === '[DONE]') {
              await this.breaker.recordSuccess(candidate.provider);
              return;
            }

            try {
              const parsed = JSON.parse(data);
              const delta = parsed.choices?.[0]?.delta;
              const content = delta?.content;
              if (typeof content === 'string' && content.length > 0) {
                yield { content };
              }
            } catch {
              // Ignore malformed SSE chunks
            }
          }
        }

        // Stream completed successfully; do not try fallback models.
        await this.breaker.recordSuccess(candidate.provider);
        return;
      } catch (err) {
        if (watchdog.timedOut) {
          const msg = `stream ${watchdog.timedOut} timeout`;
          errors.push(`${candidate.provider}/${m}: ${msg}`);
          this.logger.warn(`chat model ${candidate.provider}/${m} ${msg} — failing over`);
        } else {
          errors.push(`${candidate.provider}/${m}: ${err instanceof Error ? err.message : String(err)}`);
        }
        countedFailure = true;
      } finally {
        watchdog.stop();
      }
      }
      if (countedFailure) await this.breaker.recordFailure(candidate.provider);
    }

    throw new Error(`All chat models failed: ${errors.join('; ')}`);
  }

  async chatCompletions(
    messages: Array<{ role: string; content: string | unknown[] }>,
    model: string | string[],
    apiKey?: AiKeyInput,
  ): Promise<string> {
    // Make sure the admin-config snapshot has been loaded at least once so DB
    // overrides apply from the very first request (fail-open: resolves even
    // when the DB is unreachable; at most one reload per snapshot TTL).
    await this.aiConfig.ensureReady();
    const candidates = await this.skipOpenProviders(this.normalizeCandidates(model, apiKey));

    const errors: string[] = [];

    for (const candidate of candidates) {
      const url = `${candidate.baseUrl}/chat/completions`;
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${candidate.apiKey}`,
        ...candidate.extraHeaders,
      };

      let countedFailure = false;
      for (const [i, m] of candidate.models.entries()) {
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers,
          signal: this.createAbortSignal(AiGatewayService.NON_STREAMING_LLM_TIMEOUT_MS),
          body: JSON.stringify(
            this.buildChatBody(candidate.provider, m, messages, 0.7, undefined, { stream: false }),
          ),
        });

        if (!res.ok) {
          const text = await res.text();
          errors.push(`${candidate.provider}/${m}: HTTP ${res.status} ${text.slice(0, 200)}`);
          this.logger.warn(`chatCompletions model ${candidate.provider}/${m} failed: HTTP ${res.status} ${text.slice(0, 200)}`);
          // 5xx and 429 count toward the circuit breaker; other 4xx do not.
          if (res.status >= 500 || res.status === 429) countedFailure = true;
          if (res.status === 503 || res.status === 429) {
            await this.sleep(500 * (i + 1));
          }
          continue;
        }

        const text = await res.text();
        await this.breaker.recordSuccess(candidate.provider);
        return this.extractContent(text) || text;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        errors.push(`${candidate.provider}/${m}: ${msg}`);
        this.logger.warn(`chatCompletions model ${candidate.provider}/${m} error: ${msg}`);
        countedFailure = true;
      }
      }
      if (countedFailure) await this.breaker.recordFailure(candidate.provider);
    }

    this.logger.error(`All chatCompletions models failed: ${errors.join('; ')}`);
    throw new Error(`All models failed: ${errors.join('; ')}`);
  }

  async chatCompletionsStream(
    messages: Array<{ role: string; content: string | unknown[] }>,
    model: string | string[],
    apiKey?: AiKeyInput,
    onToken?: (token: string) => void | Promise<void>,
    signal?: AbortSignal,
    opts?: GenerationOptions,
  ): Promise<string> {
    // Make sure the admin-config snapshot has been loaded at least once so DB
    // overrides apply from the very first request (fail-open: resolves even
    // when the DB is unreachable; at most one reload per snapshot TTL).
    await this.aiConfig.ensureReady();
    const candidates = await this.skipOpenProviders(this.normalizeCandidates(model, apiKey));

    const errors: string[] = [];

    for (const candidate of candidates) {
      const url = `${candidate.baseUrl}/chat/completions`;
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${candidate.apiKey}`,
        Accept: 'text/event-stream',
        ...candidate.extraHeaders,
      };

      let countedFailure = false;
      for (const [i, m] of candidate.models.entries()) {
      const watchdog = this.createStreamWatchdog(signal);
      try {
        throwIfCancelled(signal);
        const res = await fetch(url, {
          method: 'POST',
          headers,
          signal: watchdog.signal,
          body: JSON.stringify(
            this.buildChatBody(candidate.provider, m, messages, 0.7, opts, {
              stream: true,
              stream_options: { include_usage: true },
            }),
          ),
        });

        if (!res.ok || !res.body) {
          const text = await res.text();
          errors.push(`${candidate.provider}/${m}: HTTP ${res.status} ${text.slice(0, 200)}`);
          this.logger.warn(`chatCompletionsStream model ${candidate.provider}/${m} failed: HTTP ${res.status} ${text.slice(0, 200)}`);
          // 5xx, 429 and broken responses count toward the circuit breaker.
          if (res.ok || res.status >= 500 || res.status === 429) countedFailure = true;
          if (res.status === 503 || res.status === 429) {
            await this.sleep(500 * (i + 1));
          }
          continue;
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let fullText = '';
        let usage: TokenUsage | undefined;

        while (true) {
          throwIfCancelled(signal);
          const { done, value } = await reader.read();
          if (done) break;
          watchdog.ping();
          buffer += decoder.decode(value, { stream: true });

          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';

          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith(':')) continue;
            if (!trimmed.startsWith('data:')) continue;
            const data = trimmed.slice(5).trim();
            if (data === '[DONE]') continue;

            try {
              const parsed = JSON.parse(data);
              if (parsed.usage) usage = parsed.usage as TokenUsage;
              const token = parsed.choices?.[0]?.delta?.content;
              if (typeof token === 'string') {
                fullText += token;
                if (onToken) {
                  try {
                    await onToken(token);
                  } catch (tokenErr) {
                    this.logger.warn(`chatCompletionsStream onToken error: ${tokenErr instanceof Error ? tokenErr.message : String(tokenErr)}`);
                  }
                }
              }
            } catch {
              // Ignore malformed SSE chunks
            }
          }
        }

        await this.breaker.recordSuccess(candidate.provider);
        this.logUsage(opts?.label, candidate, m, usage);
        return fullText;
      } catch (err) {
        if (watchdog.timedOut) {
          const msg = `stream ${watchdog.timedOut} timeout`;
          errors.push(`${candidate.provider}/${m}: ${msg}`);
          this.logger.warn(`chatCompletionsStream model ${candidate.provider}/${m} ${msg} — failing over`);
          countedFailure = true;
        } else if (isCancellation(err) || signal?.aborted) {
          throw isCancellation(err) ? err : new CancelledError();
        } else {
          const msg = err instanceof Error ? err.message : String(err);
          errors.push(`${candidate.provider}/${m}: ${msg}`);
          this.logger.warn(`chatCompletionsStream model ${candidate.provider}/${m} error: ${msg}`);
          countedFailure = true;
        }
      } finally {
        watchdog.stop();
      }
      }
      if (countedFailure) await this.breaker.recordFailure(candidate.provider);
    }

    this.logger.error(`All chatCompletionsStream models failed: ${errors.join('; ')}`);
    throw new Error(`All models failed: ${errors.join('; ')}`);
  }

  async chatCompletionsWithToolsStream(
    messages: Array<{ role: string; content: string | null; tool_call_id?: string; name?: string; tool_calls?: ToolCall[] }>,
    tools: ToolDefinition[],
    model: string | string[],
    apiKey?: AiKeyInput,
    onToken?: (token: string, kind: 'thinking' | 'code') => void | Promise<void>,
    onToolCall?: (toolCall: ToolCall) => Promise<ToolExecutionResult>,
    onFileStart?: (path: string) => void | Promise<void>,
    signal?: AbortSignal,
    opts?: GenerationOptions,
  ): Promise<{ content: string | null; toolCalls: ToolCall[]; toolResults: ToolExecutionResult[] }> {
    // Make sure the admin-config snapshot has been loaded at least once so DB
    // overrides apply from the very first request (fail-open: resolves even
    // when the DB is unreachable; at most one reload per snapshot TTL).
    await this.aiConfig.ensureReady();
    const candidates = await this.skipOpenProviders(this.normalizeCandidates(model, apiKey));

    const errors: string[] = [];

    for (const candidate of candidates) {
      const url = `${candidate.baseUrl}/chat/completions`;
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${candidate.apiKey}`,
        Accept: 'text/event-stream',
        ...candidate.extraHeaders,
      };

      let countedFailure = false;
      for (const [i, m] of candidate.models.entries()) {
      const watchdog = this.createStreamWatchdog(signal);
      try {
        throwIfCancelled(signal);
        const res = await fetch(url, {
          method: 'POST',
          headers,
          signal: watchdog.signal,
          body: JSON.stringify(
            this.buildChatBody(candidate.provider, m, messages, 0.3, opts, {
              tools,
              tool_choice: 'auto',
              stream: true,
              stream_options: { include_usage: true },
            }),
          ),
        });

        if (!res.ok || !res.body) {
          const text = await res.text();
          errors.push(`${candidate.provider}/${m}: HTTP ${res.status} ${text.slice(0, 200)}`);
          this.logger.warn(`chatCompletionsWithToolsStream model ${candidate.provider}/${m} failed: HTTP ${res.status} ${text.slice(0, 200)}`);
          // 5xx, 429 and broken responses count toward the circuit breaker.
          if (res.ok || res.status >= 500 || res.status === 429) countedFailure = true;
          if (res.status === 503 || res.status === 429) {
            await this.sleep(500 * (i + 1));
          }
          continue;
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let content = '';
        let usage: TokenUsage | undefined;
        const toolCallsAccum: Record<number, { id?: string; type?: string; name?: string; arguments?: string }> = {};
        const codeExtractors: Record<number, CodeContentExtractor> = {};
        let currentToolIndex = -1;
        let currentToolName = '';
        const toolResults: ToolExecutionResult[] = [];
        const codeWritingTools = new Set(['write_file', 'edit_file', 'search_replace']);
        // Set when a tool call's accumulated arguments fail JSON.parse (e.g. a
        // response truncated by max_tokens) — the candidate must fail over
        // instead of feeding broken tool calls into the agent loop.
        let invalidToolArgs = false;

        const finalizeToolCall = async (idx: number): Promise<void> => {
          const accum = toolCallsAccum[idx];
          if (!accum || !accum.id || accum.type !== 'function' || !accum.name) {
            return;
          }
          const toolCall: ToolCall = {
            id: accum.id,
            type: 'function',
            function: {
              name: accum.name,
              arguments: accum.arguments ?? '',
            },
          };
          // Never execute a tool call whose arguments don't parse — a response
          // truncated by max_tokens arrives as valid SSE but broken JSON, and
          // some gateways still report finish_reason "tool_calls" for it.
          try {
            parseToolArguments(toolCall.function.arguments);
          } catch {
            invalidToolArgs = true;
            this.logger.warn(
              `chatCompletionsWithToolsStream ${candidate.provider}/${m}: invalid tool arguments for ${toolCall.function.name} (${toolCall.function.arguments.length} chars) — skipping execution, will fail over`,
            );
            toolResults.push({
              toolCallId: toolCall.id,
              name: toolCall.function.name,
              content: 'Error: truncated or invalid tool arguments',
              success: false,
            });
            return;
          }
          if (onToolCall) {
            // A tool call can run for minutes (e.g. run_command) during which
            // no SSE chunks arrive — suspend the idle watchdog or it would
            // abort healthy streams mid-tool.
            watchdog.suspend();
            try {
              const result = await onToolCall(toolCall);
              toolResults.push(result);
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              this.logger.warn(`onToolCall error for ${toolCall.function.name}: ${msg}`);
              toolResults.push({
                toolCallId: toolCall.id,
                name: toolCall.function.name,
                content: `Error: ${msg}`,
                success: false,
              });
            } finally {
              watchdog.ping();
            }
          }
        };

        while (true) {
          throwIfCancelled(signal);
          const { done, value } = await reader.read();
          if (done) break;
          watchdog.ping();
          buffer += decoder.decode(value, { stream: true });

          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';

          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith(':')) continue;
            if (!trimmed.startsWith('data:')) continue;
            const data = trimmed.slice(5).trim();
            if (data === '[DONE]') continue;

            try {
              const parsed = JSON.parse(data);
              if (parsed.usage) usage = parsed.usage as TokenUsage;
              if (parsed.choices?.[0]?.finish_reason === 'length') {
                this.logger.warn(`chatCompletionsWithToolsStream ${candidate.provider}/${m}: response truncated by max_tokens (finish_reason=length)`);
              }
              const delta = parsed.choices?.[0]?.delta;

              if (typeof delta?.content === 'string') {
                content += delta.content;
                if (onToken) {
                  try {
                    // Plain content deltas are the model's reasoning/narration
                    // ("thinking"), as opposed to code extracted from tool args.
                    await onToken(delta.content, 'thinking');
                  } catch (tokenErr) {
                    this.logger.warn(`chatCompletionsWithToolsStream onToken error: ${tokenErr instanceof Error ? tokenErr.message : String(tokenErr)}`);
                  }
                }
              }

              if (Array.isArray(delta?.tool_calls)) {
                for (const tc of delta.tool_calls as Array<{
                  index?: number;
                  id?: string;
                  type?: string;
                  function?: { name?: string; arguments?: string };
                }>) {
                  const idx = typeof tc.index === 'number' ? tc.index : 0;
                  if (idx !== currentToolIndex) {
                    if (currentToolIndex >= 0) {
                      await finalizeToolCall(currentToolIndex);
                    }
                    currentToolIndex = idx;
                    currentToolName = tc.function?.name || '';
                    if (!codeExtractors[idx]) {
                      codeExtractors[idx] = new CodeContentExtractor();
                    }
                  }
                  if (!toolCallsAccum[idx]) {
                    toolCallsAccum[idx] = {};
                  }
                  const accum = toolCallsAccum[idx];
                  if (tc.id) accum.id = tc.id;
                  if (tc.type) accum.type = tc.type;
                  if (tc.function?.name) {
                    accum.name = tc.function.name;
                    currentToolName = tc.function.name;
                  }
                  if (typeof tc.function?.arguments === 'string') {
                    // Stream code-writing tool arguments so the frontend can show
                    // code being generated in real time. We extract just the code
                    // content (not the surrounding JSON) before forwarding tokens.
                    if (codeWritingTools.has(currentToolName)) {
                      const extractor = codeExtractors[idx] ?? new CodeContentExtractor();
                      codeExtractors[idx] = extractor;
                      const { code: codeToken, path: filePath } = extractor.append(tc.function.arguments);
                      if (filePath && onFileStart) {
                        try {
                          await onFileStart(filePath);
                        } catch (startErr) {
                          this.logger.warn(`chatCompletionsWithToolsStream onFileStart error: ${startErr instanceof Error ? startErr.message : String(startErr)}`);
                        }
                      }
                      if (codeToken && onToken) {
                        try {
                          // If the model sent a large chunk at once, split it so the
                          // frontend renders incrementally instead of jumping.
                          const CHUNK_SIZE = 80;
                          if (codeToken.length <= CHUNK_SIZE) {
                            await onToken(codeToken, 'code');
                          } else {
                            for (let i = 0; i < codeToken.length; i += CHUNK_SIZE) {
                              await onToken(codeToken.slice(i, i + CHUNK_SIZE), 'code');
                              // Yield to the event loop so the network stack can
                              // flush the SSE chunk to the frontend.
                              await this.sleep(0);
                            }
                          }
                        } catch (tokenErr) {
                          this.logger.warn(`chatCompletionsWithToolsStream onToken error: ${tokenErr instanceof Error ? tokenErr.message : String(tokenErr)}`);
                        }
                      }
                    }
                    accum.arguments = (accum.arguments ?? '') + tc.function.arguments;
                  }
                }
              }
            } catch {
              // Ignore malformed SSE chunks
            }
          }
        }

        if (currentToolIndex >= 0) {
          await finalizeToolCall(currentToolIndex);
        }

        const toolCalls: ToolCall[] = Object.values(toolCallsAccum)
          .filter((tc) => tc.id && tc.type === 'function' && tc.name)
          .map((tc) => ({
            id: tc.id as string,
            type: 'function',
            function: {
              name: tc.name as string,
              arguments: tc.arguments ?? '',
            },
          }));

        await this.breaker.recordSuccess(candidate.provider);
        this.logUsage(opts?.label, candidate, m, usage);
        if (invalidToolArgs) {
          // Throwing here routes through the candidate failover below instead
          // of returning broken tool calls into the agent loop.
          throw new Error('truncated tool-call arguments');
        }
        return { content: content || null, toolCalls, toolResults };
      } catch (err) {
        if (watchdog.timedOut) {
          const msg = `stream ${watchdog.timedOut} timeout`;
          errors.push(`${candidate.provider}/${m}: ${msg}`);
          this.logger.warn(`chatCompletionsWithToolsStream model ${candidate.provider}/${m} ${msg} — failing over`);
          countedFailure = true;
        } else if (isCancellation(err) || signal?.aborted) {
          throw isCancellation(err) ? err : new CancelledError();
        } else {
          const msg = err instanceof Error ? err.message : String(err);
          errors.push(`${candidate.provider}/${m}: ${msg}`);
          this.logger.warn(`chatCompletionsWithToolsStream model ${candidate.provider}/${m} error: ${msg}`);
          countedFailure = true;
        }
      } finally {
        watchdog.stop();
      }
      }
      if (countedFailure) await this.breaker.recordFailure(candidate.provider);
    }

    this.logger.error(`All chatCompletionsWithToolsStream models failed: ${errors.join('; ')}`);
    throw new Error(`All models failed: ${errors.join('; ')}`);
  }

  async chatCompletionsWithTools(
    messages: Array<{ role: string; content: string | null; tool_call_id?: string; name?: string; tool_calls?: ToolCall[] }>,
    tools: ToolDefinition[],
    model: string | string[],
    apiKey?: AiKeyInput,
  ): Promise<{ content: string | null; toolCalls: ToolCall[] }> {
    // Make sure the admin-config snapshot has been loaded at least once so DB
    // overrides apply from the very first request (fail-open: resolves even
    // when the DB is unreachable; at most one reload per snapshot TTL).
    await this.aiConfig.ensureReady();
    const candidates = await this.skipOpenProviders(this.normalizeCandidates(model, apiKey));

    const errors: string[] = [];

    for (const candidate of candidates) {
      const url = `${candidate.baseUrl}/chat/completions`;
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${candidate.apiKey}`,
        ...candidate.extraHeaders,
      };

      let countedFailure = false;
      for (const [i, m] of candidate.models.entries()) {
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers,
          signal: this.createAbortSignal(AiGatewayService.NON_STREAMING_LLM_TIMEOUT_MS),
          body: JSON.stringify(
            this.buildChatBody(candidate.provider, m, messages, 0.3, undefined, {
              tools,
              tool_choice: 'auto',
              stream: false,
            }),
          ),
        });

        if (!res.ok) {
          const text = await res.text();
          errors.push(`${candidate.provider}/${m}: HTTP ${res.status} ${text.slice(0, 200)}`);
          this.logger.warn(`chatCompletionsWithTools model ${candidate.provider}/${m} failed: HTTP ${res.status} ${text.slice(0, 200)}`);
          // 5xx and 429 count toward the circuit breaker; other 4xx do not.
          if (res.status >= 500 || res.status === 429) countedFailure = true;
          if (res.status === 503 || res.status === 429) {
            await this.sleep(500 * (i + 1));
          }
          continue;
        }

        const data = await res.json();
        const message = data.choices?.[0]?.message;
        const content = message?.content ?? null;
        const toolCalls = Array.isArray(message?.tool_calls)
          ? (message.tool_calls as ToolCall[]).filter((tc) => tc.type === 'function')
          : [];
        await this.breaker.recordSuccess(candidate.provider);
        return { content, toolCalls };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        errors.push(`${candidate.provider}/${m}: ${msg}`);
        this.logger.warn(`chatCompletionsWithTools model ${candidate.provider}/${m} error: ${msg}`);
        countedFailure = true;
      }
      }
      if (countedFailure) await this.breaker.recordFailure(candidate.provider);
    }

    this.logger.error(`All chatCompletionsWithTools models failed: ${errors.join('; ')}`);
    throw new Error(`All models failed: ${errors.join('; ')}`);
  }

  async validateApiKey(apiKey: string, providerId: ProviderId = 'tokenfree'): Promise<{ valid: boolean; warning: string | null; authFailure: boolean }> {
    const provider = getProvider(providerId);
    // Try the configured default model first (TokenFree only), then fall back through the provider's approved models.
    const models = providerId === 'tokenfree'
      ? Array.from(new Set([env().aiDefaultModel, ...provider.models].filter(Boolean)))
      : provider.models;
    const errors: string[] = [];
    const statuses: number[] = [];
    for (const [i, model] of models.entries()) {
      try {
        const res = await fetch(`${provider.baseUrl}/chat/completions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}`, ...provider.extraHeaders },
          signal: this.createAbortSignal(AiGatewayService.VALIDATION_LLM_TIMEOUT_MS),
          body: JSON.stringify({ model, messages: [{ role: 'user', content: 'Hi' }], max_tokens: 1 }),
        });
        if (res.ok) return { valid: true, warning: null, authFailure: false };
        statuses.push(res.status);
        const text = await res.text();
        errors.push(`${model}: ${res.status} ${text.slice(0, 120)}`);
        if (res.status === 503 || res.status === 429) {
          await this.sleep(500 * (i + 1));
        }
      } catch (err) {
        errors.push(`${model}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    // When every model rejected the key with 401/403 the key itself is
    // definitively invalid. Anything else (5xx, timeouts, network errors) is
    // treated as a transient gateway problem so callers can avoid blocking
    // users during an upstream outage.
    const authFailure =
      statuses.length === models.length && statuses.every((s) => s === 401 || s === 403);
    return { valid: false, warning: `AI gateway validation failed: ${errors.join('; ')}`, authFailure };
  }

  async analyzeEditIntent(
    prompt: PromptContent,
    manifest?: Record<string, unknown>,
    model: string | string[] = env().aiDefaultModel,
    apiKey?: AiKeyInput,
  ): Promise<SearchPlan> {
    const system = `You are a code search planner. Given the user's edit request and an optional project manifest, produce a JSON search plan.

Output format (JSON only):
{
  "edit_type": "style|content|component|structure",
  "reasoning": "brief reasoning",
  "search_terms": ["term1", "term2"],
  "regex_patterns": ["regex1"],
  "file_types_to_search": [".tsx", ".css"],
  "expected_matches": 3,
  "fallback_search": "term"
}`;
    const user = buildPromptContent(`Request: `, prompt);
    const text = await this.chatCompletions(this.buildMessages(system, user), model, apiKey);
    const parsed = this.extractJson(text) as Record<string, unknown> | null;
    if (parsed && typeof parsed === 'object' && 'edit_type' in parsed) {
      return {
        edit_type: String(parsed.edit_type ?? 'content'),
        reasoning: String(parsed.reasoning ?? `User wants to: ${prompt}`),
        search_terms: Array.isArray(parsed.search_terms) ? parsed.search_terms.map(String) : promptToString(prompt).split(' ').slice(0, 4),
        regex_patterns: Array.isArray(parsed.regex_patterns) ? parsed.regex_patterns.map(String) : ['[A-Za-z]+'],
        file_types_to_search: Array.isArray(parsed.file_types_to_search) ? parsed.file_types_to_search.map(String) : ['.tsx', '.css'],
        expected_matches: typeof parsed.expected_matches === 'number' ? parsed.expected_matches : 3,
        fallback_search: String(parsed.fallback_search ?? promptToString(prompt)),
      };
    }
    return {
      edit_type: promptToString(prompt).toLowerCase().includes('color') ? 'style' : 'content',
      reasoning: `User wants to: ${promptToString(prompt)}`,
      search_terms: promptToString(prompt).split(' ').slice(0, 4),
      regex_patterns: ['[A-Za-z]+'],
      file_types_to_search: ['.tsx', '.css'],
      expected_matches: 3,
      fallback_search: promptToString(prompt),
    };
  }

  async generateComponent(
    section: Record<string, unknown>,
    tokens?: Record<string, unknown>,
    model: string | string[] = env().aiDefaultModel,
    apiKey?: AiKeyInput,
  ): Promise<{ code: string }> {
    const system = `You are a React + TypeScript expert. Generate a single self-contained functional component using Tailwind CSS.
Return only the code inside a TypeScript code block (tsx). No explanations.`;
    const user = `Section: ${JSON.stringify(section)}\n\nDesign tokens: ${JSON.stringify(tokens ?? {})}`;
    const text = await this.chatCompletions(this.buildMessages(system, user), model, apiKey);
    const code = this.extractCodeBlock(text) || text.trim();
    return { code };
  }

  async generatePage(
    page: Record<string, unknown>,
    sections: Array<Record<string, unknown>>,
    model: string | string[] = env().aiDefaultModel,
    apiKey?: AiKeyInput,
  ): Promise<{ code: string }> {
    const system = `You are a React + TypeScript expert. Generate a single Next.js/React page component that imports and renders the provided sections.
Return only the code inside a TypeScript code block (tsx). No explanations.`;
    const user = `Page: ${JSON.stringify(page)}\n\nSections: ${JSON.stringify(sections ?? [])}`;
    const text = await this.chatCompletions(this.buildMessages(system, user), model, apiKey);
    const code = this.extractCodeBlock(text) || text.trim();
    return { code };
  }

  async designTokens(
    spec?: Record<string, unknown>,
    model: string | string[] = env().aiDefaultModel,
    apiKey?: AiKeyInput,
  ): Promise<Record<string, unknown>> {
    const system = `You are a design-system expert. Given a brand spec, return a JSON design-tokens object with this shape:
{
  "theme": "string",
  "colors": { "primary": "#hex", "secondary": "#hex", "background": "#hex", "text": "#hex" },
  "radius": { "sm": "string", "md": "string", "lg": "string" },
  "shadows": { "sm": "string", "md": "string", "lg": "string" },
  "typography": { "heading": "string", "body": "string" }
}
Return JSON only.`;
    const user = `Spec: ${JSON.stringify(spec ?? {})}`;
    const text = await this.chatCompletions(this.buildMessages(system, user), model, apiKey);
    const parsed = this.extractJson(text) as Record<string, unknown> | null;
    if (parsed && typeof parsed === 'object') {
      return parsed;
    }
    return {
      theme: (spec?.brand as string)?.toLowerCase() ?? 'default',
      colors: { primary: '#3b82f6', secondary: '#64748b', background: '#ffffff', text: '#111827' },
      radius: { sm: '0.25rem', md: '0.5rem', lg: '1rem' },
      shadows: { sm: '0 1px 2px 0 rgb(0 0 0 / 0.05)', md: '0 4px 6px -1px rgb(0 0 0 / 0.1)', lg: '0 10px 15px -3px rgb(0 0 0 / 0.1)' },
      typography: { heading: 'Inter, sans-serif', body: 'Inter, sans-serif' },
    };
  }

  async summarizeSpec(
    prompt: PromptContent,
    model: string | string[] = env().aiDefaultModel,
    apiKey?: AiKeyInput,
  ): Promise<Record<string, unknown>> {
    const system = `You are a product manager. Summarize the user's website request into a JSON spec with this exact shape:
{
  "project_type": "web_app|landing_page|blog|ecommerce",
  "title": "string",
  "tagline": "string",
  "target_audience": "string",
  "core_features": ["feature1"],
  "pages": [{ "name": "Home", "route": "/" }],
  "brand_tone": "string",
  "color_preferences": "string",
  "constraints": []
}
Return JSON only.`;
    const user = buildPromptContent(`Request: `, prompt);
    const text = await this.chatCompletions(this.buildMessages(system, user), model, apiKey);
    const parsed = this.extractJson(text) as Record<string, unknown> | null;
    if (parsed && typeof parsed === 'object') {
      return parsed;
    }
    return {
      project_type: 'web_app',
      title: promptToString(prompt).slice(0, 40),
      tagline: 'Generated by AI-Website',
      target_audience: 'developers',
      core_features: ['landing page', 'contact form'],
      pages: [{ name: 'Home', route: '/' }],
      brand_tone: 'professional',
      color_preferences: 'modern',
      constraints: [],
    };
  }

  async uiUxBlueprint(
    spec?: Record<string, unknown>,
    model: string | string[] = env().aiDefaultModel,
    apiKey?: AiKeyInput,
  ): Promise<Record<string, unknown>> {
    const system = `You are a UX architect. Given a project spec, return a JSON blueprint with this shape:
{
  "pages": [
    { "name": "Home", "sections": [{ "name": "Hero", "type": "hero" }] }
  ]
}
Return JSON only.`;
    const user = `Spec: ${JSON.stringify(spec ?? {})}`;
    const text = await this.chatCompletions(this.buildMessages(system, user), model, apiKey);
    const parsed = this.extractJson(text) as Record<string, unknown> | null;
    if (parsed && typeof parsed === 'object' && 'pages' in parsed) {
      return parsed;
    }
    const pages = (spec?.pages as number) ?? 1;
    return {
      pages: Array.from({ length: pages }).map((_, i) => ({
        name: i === 0 ? 'Home' : `Page ${i + 1}`,
        sections: [{ name: 'Hero', type: 'hero' }],
      })),
    };
  }

  async filePlan(
    spec?: Record<string, unknown>,
    blueprint?: Record<string, unknown>,
    model: string | string[] = env().aiDefaultModel,
    apiKey?: AiKeyInput,
  ): Promise<{ files: FilePlanEntry[] }> {
    const system = `You are a software architect. Given a project spec and UI blueprint, produce a JSON file plan with this exact shape:
{
  "files": [
    { "path": "src/App.tsx", "purpose": "Main entry" }
  ]
}
Return JSON only.`;
    const user = `Spec: ${JSON.stringify(spec ?? {})}\n\nBlueprint: ${JSON.stringify(blueprint ?? {})}`;
    const text = await this.chatCompletions(this.buildMessages(system, user), model, apiKey);
    const parsed = this.extractJson(text) as Record<string, unknown> | null;
    if (parsed && typeof parsed === 'object' && Array.isArray(parsed.files)) {
      return {
        files: parsed.files
          .filter((f: unknown) => f && typeof f === 'object' && 'path' in (f as object))
          .map((f: unknown) => ({ path: String((f as FilePlanEntry).path), purpose: String((f as FilePlanEntry).purpose ?? '') })),
      };
    }
    const title = (spec?.title as string) ?? 'Project';
    const pages = ((blueprint?.pages as Record<string, unknown>[]) ?? []).map((p) => String(p.name));
    return {
      files: [
        { path: 'src/App.tsx', purpose: `Main entry for ${title}` },
        ...pages.map((name) => ({ path: `src/pages/${name}.tsx`, purpose: `${name} page` })),
      ],
    };
  }

  private buildMessages(
    system: string,
    user: PromptContent,
  ): Array<{ role: string; content: string | unknown[] }> {
    return [
      { role: 'system', content: system },
      { role: 'user', content: normalizePromptContent(user) },
    ];
  }

  private extractContent(text: string): string | null {
    if (!text || !text.trim().startsWith('{')) return null;
    try {
      const data = JSON.parse(text);
      const choices = data.choices;
      if (Array.isArray(choices) && choices.length > 0) {
        const message = choices[0].message;
        if (message?.content) return message.content;
        const delta = choices[0].delta;
        if (delta?.content) return delta.content;
      }
    } catch {
      // ignore
    }
    return null;
  }

  private extractJson(text: string): unknown {
    try {
      return JSON.parse(text);
    } catch {
      // fall through
    }
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start !== -1 && end !== -1 && end > start) {
      try {
        return JSON.parse(text.slice(start, end + 1));
      } catch {
        // fall through
      }
    }
    return null;
  }

  private extractCodeBlock(text: string): string | null {
    const match = text.match(/```(?:tsx?|jsx?|javascript|typescript)?\n?([\s\S]*?)\n?```/);
    return match ? match[1].trim() : null;
  }
}
