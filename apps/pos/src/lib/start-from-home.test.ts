import { describe, expect, it, vi } from 'vitest';
import { analyzeSofa, computeSofaPrice, groupSofas } from '@2990s/shared';
import { sofaModelOf, type FabricColourRow, type FabricLibraryRow, type MfgCatalogApiRow } from '@2990s/shared/pos/catalogue';
import { sofaPricingAt } from '@2990s/shared/pos/sofa-offer';
import { sofaTierOfFabric } from '@2990s/shared/pos/sofa-price-tiers';
import { comboToEngine } from '@2990s/shared/pos/sofa-tier-charges';
import { canStart, homeSofaText, readStartQuery, startFrom, startQuery, type HomeSofa, type SofaToday } from '@2990s/shared/pos/start-from-home';
import { combos, fabricColours, fabricSofaTier, fabrics as fabricRows, maintenance, models, products } from '../simulation/fixtures';
import { cellsFromComboModules } from './sofa-combo-cells';

vi.mock('./queries', () => ({}));
vi.mock('./products/sofa-combos-queries', () => ({}));
import { fabricOf } from './start-from-home';

const fabrics = fabricRows as FabricLibraryRow[];
const colours = (fabricColours as FabricColourRow[]).map((c) => ({ ...c, sofaPriceTier: fabricSofaTier(c.colourId) }));
const rowsOf = (id: string) => products.filter((p) => p.model_id === id) as unknown as MfgCatalogApiRow[];
/** A Model of the practice version, as Choose layout reads it. */
function today(name: string, over: Partial<SofaToday> = {}): SofaToday {
  const model = models.find((m) => m.name === name)!;
  const accessories = ((model.allowed_options as { sofa_accessories?: string[] }).sofa_accessories ?? []).map((id) => ({ id, rows: rowsOf(id) }));
  return { name, model: sofaModelOf(model as never, rowsOf(model.id), accessories, maintenance), combos: combos.filter((c) => c.baseModel === name).map((c) => comboToEngine(c as never)), fabrics, colours, ...over };
}
const sofa = (parts: string, seatSize: string, fabricCode?: string, colour?: string) => ({ parts: parts.split(' '), seatSize, fabricCode, colour });
const begin = (name: string, s: ReturnType<typeof sofa>, over?: Partial<SofaToday>) => {
  const start = startFrom(s, today(name, over));
  return start.ok ? { depth: start.depth, cells: start.cells.map((c) => c.moduleId), colour: start.colour?.colourId ?? null, note: start.note } : start.why;
};
const todo = (name: string, s: HomeSofa & { parts: string[]; seatSize: string }, over?: Partial<SofaToday>) => { const start = startFrom(s, today(name, over)); return start.ok && start.todo; };

describe('a home’s sofa that is sold today', () => {
  it.each([
    ['NORDA', sofa('2A(LHF) L(RHF)', '30', 'CG-002')], ['NORDA', sofa('L(LHF) 2A(RHF)', '30', 'CG-003')],
    // At this size the two have one price together, and none alone.
    ['NORDA', sofa('1A(LHF) 2A(RHF)', '26', 'CG-001')], ['BOOQIT', sofa('1B(LHF) CNR 2A(RHF)', '28', 'EZ009')], ['BOOQIT', sofa('1A(LHF) 1NA 1A(RHF)', '24', 'CG-002')],
    // Full leather, at a level of its own.
    ['BOOQIT', sofa('2A(LHF) 1A(RHF)', '28', 'LFL-01')], ['LINEA', sofa('7FT', '28', 'CG-003')],
  ])('goes on the canvas as it stands, at the price of the same one laid out by hand: %s %o', (name, s) => {
    const now = today(name);
    const start = startFrom(s, now);
    if (!start.ok) throw new Error(start.why);
    expect([start.depth, start.cells.map((c) => c.moduleId), start.colour?.colourId, start.note]).toEqual([s.seatSize, s.parts, s.fabricCode, '']);
    const price = (cells: typeof start.cells) => computeSofaPrice(cells, start.depth, sofaPricingAt(now.model, now.combos, start.depth, sofaTierOfFabric(start.colour, fabrics, colours))).total;
    const byHand = price(cellsFromComboModules(s.parts.map((p) => [p]), start.depth));
    expect(byHand).toBeGreaterThan(0);
    expect(price(start.cells)).toBe(byHand);
  });

  it('keeps the layout and the size when the fabric is not sold any more, and leaves the fabric open', () => {
    expect(begin('NORDA', sofa('2A(LHF) L(RHF)', '30', 'EZ005', 'EZ005 Clay'))).toEqual({ depth: '30', cells: ['2A(LHF)', 'L(RHF)'], colour: null, note: 'EZ005 Clay is not sold for NORDA now.' });
    // On, but with no price in it.
    expect(begin('BOOQIT', sofa('2A(LHF) 2A(RHF)', '28', 'LHL-01', 'LHL-01 Pearl'))).toMatchObject({ colour: null, note: 'BOOQIT has no price in LHL-01 Pearl at this size.' });
    // Switched off for everybody.
    expect(begin('NORDA', sofa('2S', '30', 'CG-002'), { colours: colours.map((c) => ({ ...c, active: c.colourId !== 'CG-002' })) })).toMatchObject({ colour: null, note: 'CG-002 is not sold for NORDA now.' });
    // Nobody knows which it was: there is nothing to say of it.
    expect(begin('NORDA', sofa('2S', '30'))).toMatchObject({ colour: null, note: '' });
  });

  it('finds the fabric by its name where the code was not sent, and never calls it not sold on a name alone', () => {
    expect(begin('NORDA', sofa('2S', '30', undefined, 'CG-002 Sand'))).toMatchObject({ colour: 'CG-002', note: '' });
    expect(begin('NORDA', sofa('2S', '30', undefined, 'Sand'))).toMatchObject({ colour: null, note: '' });
    expect(begin('NORDA', sofa('2S', '30', 'EZ005', 'Clay'))).toMatchObject({ colour: null, note: 'EZ005 Clay is not sold for NORDA now.' });
  });

  it('goes by the name where a series was numbered anew, and never puts another colour on', () => {
    const { model } = today('NORDA');
    const row = (n: string, label: string, cardName: string): FabricColourRow => ({ fabricId: 'BROWNIE', colourId: `BROWNIE-${n}`, label, cardName, swatchHex: null, sortOrder: 0, active: true });
    const brownie = [row('01', 'Cream', 'HOME-01 Cream'), row('02', 'empty', 'HOME-02 empty'), row('03', 'Sand', 'HOME-02 Sand'), row('06', 'Caramel', 'HOME-05 Caramel'), row('07', 'Forest', 'HOME-06 Forest')];
    const now = {
      model: { ...model, fabricIds: [...model.fabricIds, 'BROWNIE-01', 'BROWNIE-03', 'BROWNIE-06', 'BROWNIE-07'] },
      fabrics: [...fabrics, { ...fabrics.find((f) => f.id === 'CG')!, id: 'BROWNIE', label: 'BROWNIE' }], colours: [...colours, ...brownie],
    };
    const found = (code: string, colour?: string) => { const s = begin('NORDA', sofa('2S', '30', code, colour), now); return typeof s === 'string' ? s : [s.colour, s.note]; };
    expect([found('BROWNIE-01', 'Cream'), found('BROWNIE-01', 'HOME-01 Cream'), found('BROWNIE-06', 'Caramel'), found('BROWNIE-06')]).toEqual([['BROWNIE-01', ''], ['BROWNIE-01', ''], ['BROWNIE-06', ''], ['BROWNIE-06', '']]);
    // From before: 06 was Forest, and 02 was Sand.
    expect([found('BROWNIE-06', 'Forest'), found('BROWNIE-06', 'HOME-06 Forest'), found('BROWNIE-02', 'Sand')]).toEqual([['BROWNIE-07', ''], ['BROWNIE-07', ''], ['BROWNIE-03', '']]);
    expect(found('BROWNIE-06', 'Plum')).toEqual([null, 'BROWNIE-06 Plum is not sold for NORDA now.']);
  });

  it('knows a sofa made in one size by either of its names', () => {
    const { model } = today('NORDA');
    const one = { ...model, sizes: ['DEFAULT'], sellingRows: model.sellingRows.map((r) => ({ ...r, seatHeightPrices: [{ height: 'DEFAULT', tier: 'PRICE_2' as const, sellingPriceSen: 279000 }] })) };
    expect(begin('NORDA', sofa('2S', 'Flat', 'CG-002'), { model: one })).toMatchObject({ depth: 'DEFAULT', colour: 'CG-002' });
    // One in inches is never taken for it.
    expect(begin('NORDA', sofa('2S', '28', 'CG-002'), { model: one })).toMatch(/^28″ is not sold for NORDA now\./);
  });

  it('stands a stool in front as a piece of its own, and says what the order cannot tell', () => {
    const start = startFrom(sofa('2A(LHF) 1A(RHF) STOOL', '28', 'CG-002'), today('BOOQIT'));
    if (!start.ok) throw new Error(start.why);
    const groups = groupSofas(start.cells, start.depth);
    expect(groups.map((g) => [g.map((c) => c.moduleId).join('+'), analyzeSofa(g, start.depth).closed])).toEqual([['2A(LHF)+1A(RHF)', true], ['STOOL', true]]);
    // Of two lengths, whether one was turned is in the photo, not in the order.
    expect(todo('LINEA', sofa('7FT 6FT', '24', 'CG-004'))).toBe('It stands in a row here: turn one end if it is an L in the photo.');
    expect([todo('LINEA', sofa('7FT', '24')), todo('NORDA', sofa('2A(LHF) L(RHF)', '30')), todo('BOOQIT', sofa('1B(LHF) CNR 2A(RHF)', '28'))]).toEqual(['', '', '']);
    const { model } = today('BOOQIT');
    const withHeadrest = { ...model, compartments: [...model.compartments, { code: 'HEADREST', normalizedCode: 'HEADREST', label: '', priceSen: 1, imageKey: undefined, group: 'Accessory' as const }] };
    const s = sofa('1A(LHF) 1A(RHF) HEADREST', '28');
    expect([begin('BOOQIT', s, { model: withHeadrest }), todo('BOOQIT', s, { model: withHeadrest })]).toEqual([expect.objectContaining({ cells: ['1A(LHF)', '1A(RHF)'] }), 'Put its headrest on.']);
  });

  it('leaves cushions that a set comes with to be added on the canvas', () => {
    const set = (modelId: string) => ({ combos: [{ ...today('NORDA').combos[0]!, accessories: [{ modelId, qty: 4 }] }] });
    const s = sofa('1A(LHF) 2A(RHF)', '26', 'CG-001');
    const { model } = today('NORDA');
    const withCushions = { ...model, accessories: [{ modelId: 'cushion', productId: 'p', code: 'BC', name: 'Back cushion', priceSen: 100, role: 'back' as const, armWidthCm: 20 }] };
    expect(begin('NORDA', s, { ...set('cushion'), model: withCushions })).toMatchObject({ cells: s.parts, colour: 'CG-001' });
    // The sofa does not take that cushion any more, so the set cannot be made.
    expect(begin('NORDA', s, set('cushion'))).toBe('26″ has no price for NORDA. Use Choose layout to pick another size.');
  });
});

describe('one that is not sold now', () => {
  it('says what it is, and puts nothing in its place', () => {
    expect(begin('NORDA', sofa('2A(LHF) L(RHF)', '36', 'CG-004'))).toBe('36″ has no price for NORDA. Use Choose layout to pick another size.');
    expect(begin('NORDA', sofa('2S 1NA', '36', 'CG-004'))).toBe('1NA has no price for NORDA at this size. Use Choose layout to pick another size.');
    expect(begin('NORDA', sofa('2S', '28', 'CG-004'))).toBe('28″ is not sold for NORDA now. Use Choose layout to pick another size.');
    expect(begin('BOOQIT', sofa('2A(LHF) L(RHF)', '28', 'CG-004'))).toBe('L(RHF) is not sold for BOOQIT now. Use Choose layout to pick another layout.');
    expect(begin('BOOQIT', sofa('7FT L(RHF) 7FT', '28'))).toBe('7FT and L(RHF) are not sold for BOOQIT now. Use Choose layout to pick another layout.');
  });
});

it('needs the compartments and one seat size', () => {
  expect([canStart(undefined), canStart({}), canStart({ parts: [], seatSize: '28' }), canStart({ parts: ['2S'] }), canStart({ parts: ['2S'], seatSize: '24/28' }), canStart({ parts: ['2S'], seatSize: '28' })]).toEqual([false, false, false, false, false, true]);
});

it('goes to Choose layout in the address, whole', () => {
  const s: HomeSofa = { parts: ['2A(LHF)', 'CNR', '1A(P)(RHF)'], seatSize: '28', fabricCode: 'EM-05', colour: 'EM-05 Rosewood & Oak' };
  expect(readStartQuery(new URLSearchParams(startQuery(s)))).toEqual(s);
  expect(readStartQuery(new URLSearchParams(startQuery({ parts: ['2S'], seatSize: 'Flat' })))).toEqual({ parts: ['2S'], seatSize: 'Flat', fabricCode: undefined, colour: undefined });
  expect(readStartQuery(new URLSearchParams('edit=x'))).toBeNull();
  expect(homeSofaText(s)).toBe('2A + CNR + 1A(P), 28″, EM-05 Rosewood & Oak');
  expect(homeSofaText({ parts: ['2S'], seatSize: 'DEFAULT' })).toBe('2S');
});

it('chooses the fabric as a tap on it does: under the series the Fabrics table gives it', () => {
  const now = today('NORDA');
  const start = startFrom(sofa('2S', '30', 'CG-002'), now);
  expect(fabricOf(start, now, [{ fabric_code: 'CG-002', series: 'EMBRACE' }])).toEqual({
    fabricId: 'CG', colourId: 'CG-002', fabricLabel: 'EMBRACE', colourLabel: 'CG-002 Sand', colourHex: '#c5b9a8', surcharge: 0, sofaTier: 'PRICE_1', bedframeTier: 'PRICE_1',
  });
  expect(fabricOf(startFrom(sofa('2S', '30', 'EZ005'), now), now, [])).toBeNull();
  expect(fabricOf({ ok: false, why: '' }, now, [])).toBeNull();
});
