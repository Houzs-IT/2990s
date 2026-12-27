import { describe, expect, it } from 'vitest';
import { modelActiveAfter, modelShownInPos, skusToShelve, sofasDecide, sofasOffering } from './show-in-pos';

const on = (id: string) => ({ id, pos_active: true });
const off = (id: string) => ({ id, pos_active: false });
const oneShot = (id: string) => ({ id, pos_active: false, one_shot: true });

describe('Show in POS on a single-SKU Model', () => {
  it('reads Off for a new product: Model active, its SKU not on the shelf', () => {
    expect(modelShownInPos(true, [off('s1')])).toBe(false);
    expect(modelShownInPos(true, [on('s1')])).toBe(true);
    // a SKU from before pos_active was sent reads as on
    expect(modelShownInPos(true, [{ id: 's1' }])).toBe(true);
  });

  it('reads Off for a Model switched off the old way, whatever its SKUs say', () => {
    expect(modelShownInPos(false, [on('s1')])).toBe(false);
    expect(modelShownInPos(false, [])).toBe(false);
  });

  it('reads On while any SKU is on the shelf, and ignores one-shot SKUs', () => {
    expect(modelShownInPos(true, [off('s1'), on('s2')])).toBe(true);
    expect(modelShownInPos(true, [off('s1'), oneShot('s2')])).toBe(false);
    expect(modelShownInPos(true, [oneShot('s2')])).toBe(true);
    expect(modelShownInPos(true, [])).toBe(true);
  });

  it('switching on shelves every SKU that is off, never a one-shot', () => {
    expect(skusToShelve([off('s1'), on('s2'), oneShot('s3')], true)).toEqual(['s1']);
    expect(skusToShelve([off('s1'), on('s2'), oneShot('s3')], false)).toEqual(['s2']);
    expect(skusToShelve([on('s1')], true)).toEqual([]);
  });

  it('switching on re-activates the Model; off leaves it active while it has a SKU to hide', () => {
    expect(modelActiveAfter(false, [on('s1')], true)).toBe(true);
    expect(modelActiveAfter(true, [on('s1')], false)).toBe(true);
    expect(modelActiveAfter(true, [], false)).toBe(false);
    expect(modelActiveAfter(true, [oneShot('s1')], false)).toBe(false);
  });
});

// Owner 2026-12-25: a piece turned on for a sofa can be added to that sofa,
// with nothing else to switch on.
describe('a Sofa Accessory on the sofa: the sofas decide', () => {
  const accessory = { category: 'FABRIC_ACCESSORY', active: true };

  it('has no switch of its own while it goes on the sofa', () => {
    expect(sofasDecide(accessory, {})).toBe(true);
    expect(sofasDecide(accessory, { placement: { role: 'lumbar' } })).toBe(true);
    // sold on its own, the switch is back
    expect(sofasDecide(accessory, { on_sofa: false })).toBe(false);
    // so it is on an inactive Model: only the switch brings that one back
    expect(sofasDecide({ ...accessory, active: false }, {})).toBe(false);
    expect(sofasDecide({ category: 'ACCESSORY', active: true }, {})).toBe(false);
  });

  it('names the active sofas that tick it', () => {
    const models = [
      { name: '8212', category: 'SOFA', active: true, allowed_options: { sofa_accessories: ['sb03', 'bc07'] } },
      { name: '8213', category: 'SOFA', active: true, allowed_options: { sofa_accessories: ['bc07', 'lp'] } },
      { name: 'OLD', category: 'SOFA', active: false, allowed_options: { sofa_accessories: ['bc07'] } },
      { name: 'BC07', category: 'FABRIC_ACCESSORY', active: true, allowed_options: {} },
    ];
    expect(sofasOffering('bc07', models).map((m) => m.name)).toEqual(['8212', '8213']);
    expect(sofasOffering('bc06', models)).toEqual([]);
  });
});
