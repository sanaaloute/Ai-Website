import { z } from 'zod';
import { parseStructuredOutput } from './structured-output.service';

describe('parseStructuredOutput', () => {
  it('parses a clean JSON object', () => {
    const result = parseStructuredOutput('{"name": "site", "pages": 3}');
    expect(result).toEqual({ ok: true, value: { name: 'site', pages: 3 } });
  });

  it('parses JSON wrapped in markdown fences', () => {
    const result = parseStructuredOutput('```json\n{"name": "site"}\n```');
    expect(result).toEqual({ ok: true, value: { name: 'site' } });
  });

  it('parses JSON preceded by a <think> block', () => {
    const raw = '<think>Let me reason about the shape first...</think>\n{"a": 1}';
    expect(parseStructuredOutput(raw)).toEqual({ ok: true, value: { a: 1 } });
  });

  it('recovers JSON after an unterminated <think> block ate the closing tag', () => {
    const raw = '<think>reasoning without end {"a": 1}';
    expect(parseStructuredOutput(raw)).toEqual({ ok: true, value: { a: 1 } });
  });

  it('extracts the first balanced object when prose surrounds it', () => {
    const raw = 'Here is the plan: {"a": 1} Hope this helps!';
    expect(parseStructuredOutput(raw)).toEqual({ ok: true, value: { a: 1 } });
  });

  it('repairs trailing commas', () => {
    const result = parseStructuredOutput('{"a": 1, "b": [1, 2,],}');
    expect(result).toEqual({ ok: true, value: { a: 1, b: [1, 2] } });
  });

  it('repairs single-quoted strings', () => {
    const result = parseStructuredOutput("{'name': 'My Site'}");
    expect(result).toEqual({ ok: true, value: { name: 'My Site' } });
  });

  it('repairs a truncated tail by closing open strings and brackets', () => {
    const result = parseStructuredOutput('{"name": "site", "files": ["a.ts", "b.ts"');
    expect(result).toEqual({ ok: true, value: { name: 'site', files: ['a.ts', 'b.ts'] } });
  });

  it('accepts a value that satisfies the zod schema', () => {
    const schema = z.object({ name: z.string() });
    const result = parseStructuredOutput('{"name": "site"}', { schema });
    expect(result).toEqual({ ok: true, value: { name: 'site' } });
  });

  it('returns ok:false when the parsed value fails the zod schema', () => {
    const schema = z.object({ name: z.string() });
    const result = parseStructuredOutput('{"name": 5}', { schema });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('schema validation failed');
  });

  it('returns ok:false for output containing no JSON at all', () => {
    const result = parseStructuredOutput('I cannot help with that request.');
    expect(result.ok).toBe(false);
    // With no braces in the output the raw text is parse-attempted and its
    // SyntaxError surfaces as the error message.
    if (!result.ok) expect(result.error).toMatch(/not valid JSON|no JSON found/);
  });

  it('returns ok:false for empty output', () => {
    const result = parseStructuredOutput('   ');
    expect(result).toEqual({ ok: false, error: 'empty output' });
  });
});
