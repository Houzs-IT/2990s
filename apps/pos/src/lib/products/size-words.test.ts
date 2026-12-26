import { describe, expect, it } from 'vitest';
import type { MfgProductRow } from './mfg-products-queries';
import { sizeMeasureOf, sizeNameOf } from './size-words';

const sku = (size_code: string | null, name = '', size_label: string | null = null) => ({ size_code, size_label, name }) as MfgProductRow;

describe('a size in words', () => {
  it('has the name customers use', () => {
    expect(['K', 'Q', 'SS', 'S'].map((c) => sizeNameOf(sku(c)))).toEqual(['King', 'Queen', 'Super Single', 'Single']);
    expect(sizeNameOf(sku('SK'))).toBe('200 × 200');
    expect(sizeNameOf(sku('SP'))).toBe('220 × 220');
    expect(sizeNameOf(sku(null, 'X', '16" x 16"'))).toBe('16" x 16"');
    expect(sizeNameOf(sku('XL', 'X', 'Extra large'))).toBe('Extra large');
  });

  it('has its measurements: a mattress says its thickness in its name', () => {
    expect(sizeMeasureOf(sku('K', 'ARIA BEDFRAME 6FT'))).toBe('6 ft · 183 × 190 cm');
    expect(sizeMeasureOf(sku('SS', 'ARIA BEDFRAME 3.5FT'))).toBe('3.5 ft · 107 × 190 cm');
    expect(sizeMeasureOf(sku('K', 'CARRES FORTE MATTRESS (183X190X31CM)'))).toBe('183 × 190 × 31 cm');
    expect(sizeMeasureOf(sku('SK', 'ARIA BEDFRAME 200X200CM'))).toBe('200 × 200 cm');
    expect(sizeMeasureOf(sku(null, 'Pillow'))).toBe('');
  });

  it('follows what Maintenance says about it', () => {
    const config = { sizeLabels: { K: { dimensions: '180X200CM' }, SK: { label: '200X210CM' } } };
    expect(sizeMeasureOf(sku('K'), config)).toBe('6 ft · 180 × 200 cm');
    expect(sizeNameOf(sku('SK'), config)).toBe('200 × 210');
  });
});
