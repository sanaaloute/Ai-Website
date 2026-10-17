import { parseToolArguments, sanitizeJsonControlChars } from './json-repair';

const NL = String.fromCharCode(10);
const TAB = String.fromCharCode(9);

describe('json-repair', () => {
  it('parses clean JSON unchanged', () => {
    expect(parseToolArguments('{"path":"a.txt","content":"hi"}')).toEqual({ path: 'a.txt', content: 'hi' });
  });

  it('defaults empty arguments to an empty object', () => {
    expect(parseToolArguments('')).toEqual({});
  });

  it('repairs raw newlines and tabs inside string literals', () => {
    const raw = `{"path":"a.txt","content":"line1${NL}line2${TAB}!"}`;
    expect(parseToolArguments(raw)).toEqual({ path: 'a.txt', content: `line1${NL}line2${TAB}!` });
  });

  it('leaves already-escaped sequences alone', () => {
    const raw = '{"content":"a\\nb"}';
    expect(parseToolArguments(raw)).toEqual({ content: `a${NL}b` });
  });

  it('does not treat escaped quotes as string boundaries', () => {
    const raw = `{"content":"say \\"hi\\"${NL}bye"}`;
    expect(parseToolArguments(raw)).toEqual({ content: `say "hi"${NL}bye` });
  });

  it('does not escape structural whitespace outside strings', () => {
    const pretty = `{${NL}  "path": "a.txt"${NL}}`;
    expect(sanitizeJsonControlChars(pretty)).toBe(pretty);
  });

  it('still throws on genuinely truncated arguments', () => {
    expect(() => parseToolArguments('{"content":"unterminated')).toThrow();
  });
});
