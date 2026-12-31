import { describe, expect, it, vi } from 'vitest';
import { MFG_SIZE_CODE_TO_LIB, POS_PICKABLE_SIZE_CODES, sizeIdToMfgCode, sizesOf, type MfgCatalogApiRow } from '@2990s/shared/pos/catalogue';
import { sizeLabel } from '@2990s/shared/pos/rule-targets';
import { withSuperKing } from './queries';

vi.mock('./apiClient', () => ({}));

const row = (size_code: string, sell_price_sen: number, over: object = {}) =>
  ({ id: size_code, code: `X (${size_code})`, name: size_code, category: 'MATTRESS', size_code, sell_price_sen, pwp_price_sen: null, status: 'ACTIVE', pos_active: true, ...over }) as unknown as MfgCatalogApiRow;

describe('the 200 × 200 (SK)', () => {
  it('is a size a product is sold in, at its own price', () => {
    const sizes = sizesOf([row('K', 299000), row('SK', 499000)], { sizes: ['K', 'SK'] });
    expect(sizes.find((s) => s.sizeId === 'super-king')).toMatchObject({ active: true, price: 4990, pwpPrice: null });
    expect(sizes.find((s) => s.sizeId === 'king')).toMatchObject({ price: 2990 });
  });
  it('is not offered where Modular does not tick it', () => {
    expect(sizesOf([row('K', 299000), row('SK', 499000)], { sizes: ['K'] }).filter((s) => s.active).map((s) => s.sizeId)).toEqual(['king']);
  });
  it('goes there and back between the cart and the SKU', () => {
    for (const [code, id] of Object.entries(MFG_SIZE_CODE_TO_LIB)) expect(sizeIdToMfgCode(id)).toBe(code);
    expect(POS_PICKABLE_SIZE_CODES.has('SK')).toBe(true);
    expect(POS_PICKABLE_SIZE_CODES.has('SP')).toBe(false);
    expect(sizeLabel('SK')).toBe('Super King');
  });
  it('is added to Houzs’s list of sizes once, and gives way to Houzs’s own', () => {
    const king = { id: 'king', label: 'King', widthCm: 183, lengthCm: 190, sortOrder: 4 };
    expect(withSuperKing([king]).map((r) => [r.id, r.widthCm, r.lengthCm])).toEqual([['king', 183, 190], ['super-king', 200, 200]]);
    const own = { ...king, id: 'super-king', label: 'From Houzs' };
    expect(withSuperKing([king, own])).toEqual([king, own]);
  });
});
