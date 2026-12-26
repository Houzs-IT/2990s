import { describe, expect, it, vi } from 'vitest';
import { NO_BULK_EDITS, bulkModelOf, setBulkEdits, toggleBulkEdit, type BulkEditKey } from '../../../lib/products/modular-bulk';
import type { MaintenanceConfig } from '../../../lib/products/mfg-products-queries';
import type { ProductModelRow } from '../../../lib/products/product-models-queries';
import type { Product } from '../../../lib/products/products-list';
import { NO_CHANGES, canPutBack, countChanges, modularContext, modularView, neededOf, type ModularChanges } from './ModularChanges';
import { inchLabels } from './ModularWindows';

vi.mock('../../../lib/apiClient', () => ({ IS_HOUZS: true }));
vi.mock('../../../lib/queries', () => ({}));

const cfg = { sofaSizes: ['24', '28'], sofaCompartments: ['1A(LHF)', '1NA', 'STOOL'], sofaLegHeights: [{ value: '4"' }], mattressSizes: ['K', 'Q'] } as unknown as MaintenanceConfig;
const row = (id: string, category: string, allowed_options: object): ProductModelRow =>
  ({ id, name: id, model_code: id.toUpperCase(), category, active: true, allowed_options }) as unknown as ProductModelRow;
const piece = (id: string, role: string): Product =>
  ({ id, name: id, category: 'FABRIC_ACCESSORY', model: row(id, 'FABRIC_ACCESSORY', { placement: { role } }), skus: [{ id: `sku-${id}`, model_id: id, pos_active: false }] }) as unknown as Product;
const ctx = modularContext([piece('cushion', 'back'), piece('arm', 'arm')], cfg);

const booqit = bulkModelOf(
  row('booqit', 'SOFA', { sizes: ['24'], compartments: ['1A(LHF)', 'STOOL'], leg_heights: [], fabrics: ['EM-01', 'EM-02'], sofa_accessories: ['cushion'], sofa_accessories_needed: ['back'] }),
  ['1A(LHF)', '1NA'].map((c) => ({ id: c, code: `BOOQIT-${c}`, pos_active: true })),
);
const tap = (...keys: BulkEditKey[]): ModularChanges => ({ edits: keys.reduce((edits, key) => toggleBulkEdit([booqit], edits, key, ctx), NO_BULK_EDITS) });
const chip = (pool: 'sizes' | 'compartments' | 'fabrics' | 'sofa_accessories', value: string): BulkEditKey => ({ kind: 'chip', pool, value });
const count = (changes: ModularChanges) => countChanges(modularView(booqit, changes, ctx), ctx, (colour) => colour.slice(0, 2));

describe('changes on one product, before they are saved', () => {
  it('counts each option that is different, and none once it is put back', () => {
    expect(count(NO_CHANGES)).toBe(0);
    expect(count(tap(chip('sizes', '28'), chip('compartments', '1NA')))).toBe(2);
    expect(count(tap(chip('sizes', '28'), chip('sizes', '28')))).toBe(0);
    expect(count({ edits: NO_BULK_EDITS, arms: true })).toBe(1);
  });

  it('counts a fabric series once, however many of its colours changed', () => {
    const colours = ['EM-01', 'EM-02', 'HL-01'].map((value) => chip('fabrics', value));
    expect(count({ edits: setBulkEdits([booqit], NO_BULK_EDITS, colours.slice(0, 2), false, ctx) })).toBe(1);
    expect(count(tap(...colours))).toBe(2);
  });

  it('takes a kind off Needed to order with the last accessory of that kind', () => {
    const { after } = modularView(booqit, tap(chip('sofa_accessories', 'cushion')), ctx);
    expect(neededOf(after, ctx)).toEqual([]);
    expect(count(tap(chip('sofa_accessories', 'cushion')))).toBe(2);
  });

  it('puts an accessory that is ticked on the POS with the sofa', () => {
    expect(modularView(booqit, tap(chip('sofa_accessories', 'arm')), ctx).offShelf).toEqual(['sku-cushion', 'sku-arm']);
  });

  it('keeps where an accessory goes beside its other settings', () => {
    const arm = bulkModelOf(row('arm', 'FABRIC_ACCESSORY', { placement: { role: 'back' }, on_sofa: true }), []);
    expect(modularView(arm, { edits: NO_BULK_EDITS, placement: { role: 'arm', armWidthCm: 18 } }, ctx).after).toMatchObject({ placement: { role: 'arm', armWidthCm: 18 }, on_sofa: true });
  });
});

describe('whether Undo can put it all back', () => {
  it('is no for a module without an SKU: on again, Houzs would make one without a price', () => {
    expect(canPutBack(modularView(booqit, tap(chip('compartments', '1A(LHF)')), ctx))).toBe(true);
    expect(canPutBack(modularView(booqit, tap(chip('compartments', 'STOOL')), ctx))).toBe(false);
  });
  it('is no for the first sizes ticked on a mattress: the others leave the POS and nothing brings them back', () => {
    const mattress = (sizes: string[]) => bulkModelOf(row('akka', 'MATTRESS', { sizes }), []);
    const king = { edits: { ...NO_BULK_EDITS, chips: { sizes: { K: true } } } };
    expect(canPutBack(modularView(mattress([]), king, ctx))).toBe(false);
    expect(canPutBack(modularView(mattress(['Q']), king, ctx))).toBe(true);
  });
});

it('writes inches one way, and keeps two that would look the same apart', () => {
  expect([...inchLabels(['4', '6"', "8''", '2.5', 'Flat', 'DEFAULT']).values()]).toEqual(['4″', '6″', '8″', '2.5″', 'Flat', 'DEFAULT']);
  expect([...inchLabels(['4', '4"', '6']).values()]).toEqual(['4', '4"', '6″']);
});
