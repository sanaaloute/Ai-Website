import { z } from 'zod';
import type { GraphDependencies } from '../graph';
import type { AiCredential } from '@/lib/llm-providers';

/**
 * Pure structured-output utilities shared by the agent nodes. Intentionally
 * NOT an @Injectable — no DI state, so nodes import the functions directly and
 * agent.module.ts needs no registration.
 */

export interface StructuredOutputOptions<T> {
  /** Optional zod schema; when present the parsed value must satisfy it. */
  schema?: z.ZodType<T>;
  /** Alternative plain validator (return the value, or null when invalid). */
  validate?: (value: unknown) => T | null;
}

export type StructuredOutputResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

/** Strip markdown fences and <think>/<thinking> blocks around the payload. */
function stripNoise(raw: string): string {
  return raw
    .replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '')
    .replace(/<think(?:ing)?>[\s\S]*$/i, '') // unterminated thinking block
    .replace(/```[a-z]*\s*/gi, '')
    .trim();
}

/**
 * Return the first balanced JSON object/array in `text`. When the output is
 * truncated (no matching closer), return the tail from the first opener so the
 * repair pass can try to close it.
 */
function extractBalancedJson(text: string): string | null {
  const start = text.search(/[{[]/);
  if (start === -1) return null;
  const stack: string[] = [];
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '{' || ch === '[') {
      stack.push(ch === '{' ? '}' : ']');
    } else if (ch === '}' || ch === ']') {
      if (stack[stack.length - 1] === ch) {
        stack.pop();
        if (!stack.length) return text.slice(start, i + 1);
      }
    }
  }
  return text.slice(start);
}

/**
 * Best-effort repair of common LLM malformations: single-quoted strings,
 * unescaped newlines/tabs inside strings, trailing commas, mismatched closers,
 * and truncated tails (close the open string and any open braces/brackets).
 */
function repairJson(input: string): string {
  let out = '';
  const stack: string[] = [];
  let inString = false;
  let quote = '';
  let escaped = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inString) {
      if (escaped) {
        out += ch;
        escaped = false;
        continue;
      }
      if (ch === '\\') {
        if (quote === "'" && input[i + 1] === "'") {
          // Escaped quote in a single-quoted string: emit a bare apostrophe
          // (valid inside the normalized double-quoted string) and stay open.
          out += "'";
          i++;
          continue;
        }
        out += ch;
        escaped = true;
        continue;
      }
      if (ch === quote) {
        out += '"';
        inString = false;
        continue;
      }
      if (ch === '\n') {
        out += '\\n';
        continue;
      }
      if (ch === '\r') {
        out += '\\r';
        continue;
      }
      if (ch === '\t') {
        out += '\\t';
        continue;
      }
      if (quote === "'" && ch === '"') {
        out += '\\"';
        continue;
      }
      out += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inString = true;
      quote = ch;
      out += '"';
      continue;
    }
    if (ch === '{' || ch === '[') {
      stack.push(ch === '{' ? '}' : ']');
      out += ch;
      continue;
    }
    if (ch === '}' || ch === ']') {
      // Drop mismatched closers; only emit when they close the current opener.
      if (stack[stack.length - 1] === ch) {
        stack.pop();
        out += ch;
      }
      continue;
    }
    if (ch === ',') {
      // Trailing comma: skip when the next non-space char is a closer.
      let j = i + 1;
      while (j < input.length && /\s/.test(input[j])) j++;
      if (input[j] === '}' || input[j] === ']') continue;
      out += ch;
      continue;
    }
    out += ch;
  }
  if (inString) out += '"';
  let trimmed = out.replace(/[\s,]+$/, '');
  if (trimmed.endsWith(':')) trimmed += ' null';
  while (stack.length) trimmed += stack.pop();
  return trimmed;
}

function validateValue<T>(value: unknown, opts: StructuredOutputOptions<T>): StructuredOutputResult<T> {
  if (opts.schema) {
    const result = opts.schema.safeParse(value);
    return result.success
      ? { ok: true, value: result.data }
      : { ok: false, error: `schema validation failed: ${result.error.issues[0]?.message ?? 'invalid'}` };
  }
  if (opts.validate) {
    const validated = opts.validate(value);
    return validated === null
      ? { ok: false, error: 'custom validation failed' }
      : { ok: true, value: validated };
  }
  return { ok: true, value: value as T };
}

/**
 * Parse LLM output into a structured value. Tries, in order: the stripped
 * text, the first balanced JSON object/array inside it, and repaired versions
 * of both. When a zod schema (or validator) is given, the first candidate that
 * parses AND validates wins.
 */
export function parseStructuredOutput<T = Record<string, unknown>>(
  raw: string,
  opts: StructuredOutputOptions<T> = {},
): StructuredOutputResult<T> {
  if (!raw || !raw.trim()) return { ok: false, error: 'empty output' };

  const cleaned = stripNoise(raw);
  const extracted = extractBalancedJson(cleaned);
  const candidates: Array<string | null> = [
    cleaned,
    extracted,
    repairJson(cleaned),
    extracted ? repairJson(extracted) : null,
  ];
  if (!extracted) {
    // stripNoise drops an unterminated <think> block to the end of the output;
    // when that truncation also ate the JSON, retry from the raw text with
    // only the fence/tag markers removed.
    const markersOnly = raw
      .replace(/```[a-z]*\s*/gi, '')
      .replace(/<\/?think(?:ing)?>/gi, '')
      .trim();
    const fallback = extractBalancedJson(markersOnly);
    if (fallback) candidates.push(fallback, repairJson(fallback));
  }

  let lastError = 'no JSON found in output';
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      return validateValue(JSON.parse(candidate), opts);
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e);
    }
  }
  return { ok: false, error: lastError };
}

/**
 * Build the messages for a one-shot repair re-ask: the original instruction,
 * the parse error, and the malformed output (capped to limit token cost).
 */
export function buildRepairMessages(
  instruction: string,
  raw: string,
  error: string,
): Array<{ role: string; content: string }> {
  return [
    {
      role: 'system',
      content:
        'You repair malformed LLM output. Respond with ONLY the corrected JSON object matching the requested shape — no markdown fences, no commentary.',
    },
    {
      role: 'user',
      content: `${instruction}\n\nThe previous output failed to parse (${error}). Return the same content as valid JSON only.\n\nMalformed output:\n${raw.slice(0, 4000)}`,
    },
  ];
}

/**
 * One in-node repair re-ask after a parse failure. Uses the review role (the
 * calling nodes run on reasoning) via a cheap non-streaming call, so repaired
 * text is never streamed to the user. Never throws — a gateway error is just
 * another { ok: false }, leaving the node's normal fallback path intact.
 */
export async function attemptJsonRepair<T = Record<string, unknown>>(
  deps: GraphDependencies,
  aiCredentials: AiCredential[] | undefined,
  instruction: string,
  raw: string,
  error: string,
): Promise<StructuredOutputResult<T>> {
  try {
    const repairedText = await deps.aiGateway.chatCompletions(
      buildRepairMessages(instruction, raw, error),
      deps.modelResolver.resolveSequence('reviewer'),
      aiCredentials,
    );
    return parseStructuredOutput<T>(repairedText);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
