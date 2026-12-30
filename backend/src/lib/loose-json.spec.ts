import { parseLooseJsonObject } from './loose-json';

describe('parseLooseJsonObject', () => {
  it('parses clean JSON and JSON inside markdown fences with prose', () => {
    expect(parseLooseJsonObject('{"ok":true}')?.ok).toBe(true);
    const wrapped = 'Voici le résultat :\n```json\n{"brandName":"Karité d’Or","items":[{"name":"Beurre","priceXof":3500}]}\n```\nBon courage !';
    const parsed = parseLooseJsonObject(wrapped);
    expect(parsed?.brandName).toBe('Karité d’Or');
    expect((parsed?.items as Array<{ priceXof: number }>)[0].priceXof).toBe(3500);
  });

  it('handles trailing commas and single quotes with French apostrophes', () => {
    const messy = `{
      'brandName': 'L'artisan du Faso',
      'tagline': 'Fait main à Ouagadougou',
      'items': [
        { 'name': 'Pagne "Faso" Dan Fani', 'priceXof': 15000, },
      ],
    }`;
    const parsed = parseLooseJsonObject(messy);
    expect(parsed).not.toBeNull();
    expect(parsed?.brandName).toBe("L'artisan du Faso");
    expect(parsed?.tagline).toBe('Fait main à Ouagadougou');
    expect((parsed?.items as Array<{ priceXof: number }>).length).toBe(1);
  });

  it('handles unescaped inner double quotes inside strings', () => {
    const raw = '{"brandName":"Sahel","tagline":"Le beurre "pur" du Faso","items":[{"name":"Karité","priceXof":3000}]}';
    const parsed = parseLooseJsonObject(raw);
    expect(parsed?.brandName).toBe('Sahel');
    expect((parsed?.items as Array<{ priceXof: number }>)[0].priceXof).toBe(3000);
  });

  it('salvages truncated JSON by closing open strings and brackets', () => {
    const cut = '{"brandName":"Test","items":[{"name":"Item A","priceXof":5000},{"name":"Item B tronqu';
    const parsed = parseLooseJsonObject(cut);
    expect(parsed).not.toBeNull();
    expect(parsed?.brandName).toBe('Test');
    expect(Array.isArray(parsed?.items)).toBe(true);
  });
});
