/**
 * LLM gateways (TokenFree's streaming translation observed in production)
 * sometimes emit raw control characters — newlines, tabs — inside JSON string
 * literals in streamed tool-call arguments, which strict JSON.parse rejects
 * ("Bad control character in string literal"). Escape them in place,
 * string-context aware, so otherwise-valid arguments parse.
 */
export function sanitizeJsonControlChars(raw: string): string {
  let out = '';
  let inString = false;
  let escaped = false;
  for (const ch of raw) {
    if (escaped) {
      escaped = false;
      out += ch;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      out += ch;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      out += ch;
      continue;
    }
    if (inString) {
      if (ch === '\n') { out += '\\n'; continue; }
      if (ch === '\r') { out += '\\r'; continue; }
      if (ch === '\t') { out += '\\t'; continue; }
      const code = ch.charCodeAt(0);
      if (code < 0x20) { out += '\\u' + code.toString(16).padStart(4, '0'); continue; }
    }
    out += ch;
  }
  return out;
}

/**
 * Strict JSON.parse of tool-call arguments, with one repair pass over
 * in-string control characters. Throws only when the arguments are genuinely
 * malformed (e.g. truncated mid-string by a max_tokens cut).
 */
export function parseToolArguments(raw: string): Record<string, unknown> {
  try {
    return JSON.parse(raw || '{}');
  } catch {
    return JSON.parse(sanitizeJsonControlChars(raw || '{}'));
  }
}
