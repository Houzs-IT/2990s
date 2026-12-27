import { describe, expect, it } from 'vitest';
import { pricedElsewhere } from './service-prices';

const of = (code: string, category = 'SERVICE') => pricedElsewhere({ code, category }, [{ id: 'sofa', serviceSku: 'SVC-DISPOSE-SOFA' }, { id: 'dispose-mattress', serviceSku: null }])?.name ?? null;

describe('where a Service SKU gets its price', () => {
  it('is the Delivery fee page for every delivery fee', () => {
    expect(['SVC-DELIVERY', 'SVC-DELIVERY-CROSS', 'SVC-DELIVERY-ADD'].map((c) => of(c))).toEqual(['Delivery fee', 'Delivery fee', 'Delivery fee']);
  });

  it('is Order Add-ons for the SKU of an add-on, the floors of the carry and the general one', () => {
    expect(['SVC-DISPOSE-SOFA', 'SVC-DISPOSE-MATTRESS', 'SVC-LIFT-CARRY', 'SVC-LIFT-CARRY-F3', 'SVC-ADDON'].map((c) => of(c))).toEqual(Array(5).fill('Order Add-ons'));
  });

  it('is SKU Master for the others', () => {
    expect([of('STORAGE CHARGES'), of('SVC-TRANS.CHARGES'), of('SVC-DELIVERY', 'ACCESSORY')]).toEqual([null, null, null]);
  });
});
