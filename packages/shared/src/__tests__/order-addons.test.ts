import { describe, expect, it } from 'vitest';
import { orderAddonAmount, orderAddonCharge } from '../pos/order-addons';

describe('an order add-on', () => {
  it('keeps its amount in one place when it goes by the floor, in another when not', () => {
    expect(orderAddonCharge('floors_items', 100)).toEqual({ kind: 'floors_items', price: 0, perFloorItem: 100 });
    expect(orderAddonCharge('qty', 80)).toEqual({ kind: 'qty', price: 80, perFloorItem: null });
    expect(orderAddonCharge('flat', 80)).toEqual({ kind: 'flat', price: 80, perFloorItem: null, unit: null });
  });

  it('reads the amount from where it is kept', () => {
    expect(orderAddonAmount({ kind: 'floors_items', price: 0, perFloorItem: 100 })).toBe(100);
    expect(orderAddonAmount({ kind: 'floors_items', price: 5, perFloorItem: null })).toBe(0);
    expect(orderAddonAmount({ kind: 'qty', price: 80, perFloorItem: null })).toBe(80);
  });
});
