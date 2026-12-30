import { sanitizeJsonControlChars } from './json-repair';

/**
 * Extract and parse the first JSON object from an LLM response that may include
 * markdown fences, prose before/after, trailing commas, single-quoted strings,
 * unescaped inner quotes, control characters, or truncated endings.
 *
 * Designed for small local models (7B–14B) where strict JSON.parse is brittle.
 */
export function parseLooseJsonObject(rawInput: string): Record<string, unknown> | null {
  const raw = (rawInput || '').replace(/^﻿/, '');
  if (!raw.trim()) return null;

  const candidates: string[] = [];
  const fenceRe = /```(?:json|JSON)?\s*([\s\S]*?)```/g;
  let m: RegExpExecArray | null;
  while ((m = fenceRe.exec(raw)) !== null) candidates.push(m[1]);
  candidates.push(raw);

  for (const candidate of candidates) {
    const start = candidate.indexOf('{');
    if (start < 0) continue;
    // Try direct strict parse on each balanced slice first (clean output fast path).
    const slices = balancedObjectSlices(candidate, start);
    for (const slice of slices) {
      const cleaned = slice.trim().replace(/,\s*([}\]])/g, '$1');
      try {
        const parsed = JSON.parse(sanitizeJsonControlChars(cleaned));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
      } catch {
        // Try stronger repair below.
      }
      try {
        const repaired = repairJsonStructure(slice);
        const parsed = JSON.parse(repaired);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
      } catch {
        // Next slice / next candidate.
      }
    }
  }
  return null;
}

function balancedObjectSlices(candidate: string, start: number): string[] {
  const slices: string[] = [];
  let depth = 0;
  let inStr: string | null = null;
  let escaped = false;
  for (let i = start; i < candidate.length; i++) {
    const ch = candidate[i];
    if (inStr) {
      if (escaped) { escaped = false; continue; }
      if (ch === '\\') { escaped = true; continue; }
      if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === '"' || ch === "'") { inStr = ch; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        slices.push(candidate.slice(start, i + 1));
        const nextStart = candidate.indexOf('{', i + 1);
        if (nextStart < 0) break;
        start = nextStart;
        i = nextStart - 1;
        depth = 0;
      }
    }
  }
  // Always include from first `{` to end (handles truncated unclosed output).
  slices.push(candidate.slice(start));
  return slices;
}

const CLOSING_AFTER_QUOTE = new Set([',', '}', ']', ':', undefined]);

function repairJsonStructure(input: string): string {
  let out = '';
  const stack: string[] = [];
  let inStr: string | null = null;

  const nextNonSpace = (fromIdx: number): string | undefined => {
    for (let k = fromIdx + 1; k < input.length; k++) {
      const c = input[k];
      if (!/\s/.test(c)) return c;
    }
    return undefined;
  };

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];

    if (inStr) {
      if (ch === '\\') {
        // Lookahead to keep valid JSON escape sequences (\n, \t, \", \\, \uXXXX) intact.
        const nxt = input[i + 1];
        if (nxt && ('"\\/bfnrtu'.includes(nxt))) {
          out += '\\' + nxt;
          i++;
          continue;
        }
        out += '\\\\';
        continue;
      }
      if (ch === inStr) {
        const nxt = nextNonSpace(i);
        // Treat quote as closing ONLY when followed by a JSON structural token or EOF.
        // Fixes French apostrophes (l'artisanat) and inner quotes ("pur" de karité).
        if (nxt === undefined || CLOSING_AFTER_QUOTE.has(nxt) || nxt === '}' || nxt === ']' || nxt === ',' || nxt === ':') {
          inStr = null;
          out += '"';
          continue;
        }
        // Inner apostrophe inside single-quoted string needs no escape in JSON;
        // inner double quote inside double-quoted string must be escaped.
        out += inStr === "'" ? "'" : '\\"';
        continue;
      }
      if (ch === '"') {
        // A double quote inside a single-quoted string must be escaped for JSON.
        out += '\\"';
        continue;
      }
      if (ch === '\n') { out += '\\n'; continue; }
      if (ch === '\r') { out += '\\r'; continue; }
      if (ch === '\t') { out += '\\t'; continue; }
      const code = ch.charCodeAt(0);
      if (code < 0x20) { out += '\\u' + code.toString(16).padStart(4, '0'); continue; }
      out += ch;
      continue;
    }

    // Outside string
    if (ch === '/' && input[i + 1] === '/') {
      while (i < input.length && input[i + 1] !== '\n') i++;
      continue;
    }
    if (ch === '/' && input[i + 1] === '*') {
      const end = input.indexOf('*/', i + 2);
      i = end < 0 ? input.length : end + 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inStr = ch;
      out += '"';
      continue;
    }
    if (ch === '{') { stack.push('}'); out += ch; continue; }
    if (ch === '[') { stack.push(']'); out += ch; continue; }
    if (ch === '}' || ch === ']') {
      if (stack[stack.length - 1] === ch) stack.pop();
      // Drop trailing comma immediately before closer
      out = out.replace(/,\s*$/, '');
      out += ch;
      continue;
    }
    if (ch === ',') {
      // Skip trailing comma if closer comes next
      const nxt = nextNonSpace(i);
      if (nxt === '}' || nxt === ']') continue;
      out += ch;
      continue;
    }
    if (/\b(True|False|None)\b/.test(ch + input.slice(i + 1, i + 5))) {
      const rest = input.slice(i, i + 5);
      if (rest.startsWith('True')) { out += 'true'; i += 3; continue; }
      if (rest.startsWith('False')) { out += 'false'; i += 4; continue; }
      if (rest.startsWith('None')) { out += 'null'; i += 3; continue; }
    }
    out += ch;
  }

  if (inStr) out += '"';
  out = out.replace(/,\s*$/, '');
  while (stack.length > 0) out += stack.pop();
  return out;
}
