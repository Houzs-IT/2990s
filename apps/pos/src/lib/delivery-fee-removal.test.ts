import { describe, expect, it } from 'vitest';
import { deliveryFeeRemovalNote, planDeliveryFeeRemoval, removableDeliveryFee } from './delivery-fee-removal';

const sum = (m: Record<string, number>) => Object.values(m).reduce((s, v) => s + v, 0);

describe('removing the delivery fee', () => {
  it('takes base and cross-category, whatever the settings charge', () => {
    expect(removableDeliveryFee({ base: 250, crossCategory: 0 })).toBe(250);
    expect(removableDeliveryFee({ base: 500, crossCategory: 125 })).toBe(625);
  });

  it('product 3,780, fee 250: the product drops to 3,530', () => {
    const plan = planDeliveryFeeRemoval(250, [{ key: 'a', lineTotalCenti: 378_000 }])!;
    expect(plan.removedRM).toBe(250);
    expect(378_000 - plan.discountByLineKey.a!).toBe(353_000);
  });

  it('splits over several products to the exact sen and skips free lines', () => {
    const plan = planDeliveryFeeRemoval(250, [
      { key: 'a', lineTotalCenti: 299_000 },
      { key: 'b', lineTotalCenti: 49_000 },
      { key: 'gift', lineTotalCenti: 0 },
    ])!;
    expect(sum(plan.discountByLineKey)).toBe(25_000);
    expect(plan.discountByLineKey.gift ?? 0).toBe(0);
  });

  it('adds to a voucher without taking any line below zero', () => {
    const plan = planDeliveryFeeRemoval(
      250,
      [{ key: 'a', lineTotalCenti: 50_000 }, { key: 'b', lineTotalCenti: 30_000 }],
      { a: 50_000 },
    )!;
    expect(plan.discountByLineKey).toEqual({ a: 50_000, b: 25_000 });
  });

  it('refuses when the products are worth less than the fee, or there is no fee', () => {
    expect(planDeliveryFeeRemoval(250, [{ key: 'a', lineTotalCenti: 24_900 }])).toBeNull();
    expect(planDeliveryFeeRemoval(0, [{ key: 'a', lineTotalCenti: 299_000 }])).toBeNull();
  });

  it('records who removed it', () => {
    expect(deliveryFeeRemovalNote(250, 'Elvis')).toBe('Delivery fee RM 250 removed at POS by Elvis. Discounted from products.');
    expect(deliveryFeeRemovalNote(500, null)).toBe('Delivery fee RM 500 removed at POS. Discounted from products.');
  });
});
