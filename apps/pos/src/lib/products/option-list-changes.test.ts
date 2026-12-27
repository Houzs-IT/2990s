import { describe, expect, it } from 'vitest';
import { historyOf } from '../../components/products/phone/option-list-history';
import type { MaintenanceConfig, MaintenanceHistoryRow } from './mfg-products-queries';
import { addOption, editOption, laterSaves, removeOption, renamesIn, savesOf, savesOfDraft, stopOf, versionsOf, type ListVersions } from './option-list-changes';
import { nameToKeep, optionName, optionTitle, optionValues, sizeToKeep, sizeWords } from './option-lists';

/* The option lists are saved as one block, with a version that may wait for a later day.
   What is checked here: which versions a change writes, and that nothing else in them moves. */
const LISTS = {
  divanHeights: [
    { value: '8"', priceSen: 1200 },
    { value: '10"', priceSen: 5000, costSen: 4100, sellingPriceSen: 19000 },
    { value: '16"', priceSen: 0, sellingPriceSen: 39000, active: false },
  ],
  legHeights: [{ value: 'No Leg', priceSen: 0 }], totalHeights: [], specials: [], sofaLegHeights: [], sofaSpecials: [],
  gaps: ['4"', { value: '5"', active: false }, '6"'],
  sofaSizes: ['24', '28', 'Flat'],
  bedframeSizes: ['K', 'Q'], mattressSizes: ['K'], sizeLabels: { K: { label: '6FT' } },
  sofaCompartments: ['1A(LHF)', 'CNR'],
  sofaCompartmentMeta: { CNR: { imageKey: 'sofa-compartments/CNR/a.jpg', description: 'Corner', defaultPriceCenti: 12300 } },
  brandings: ['HILTON'],
} as unknown as MaintenanceConfig;
const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const at = (config: MaintenanceConfig, name = '10"') => config.divanHeights.find((o) => o.value === name);
const TODAY = '2026-12-27';

const nothingWaits: ListVersions = { now: LISTS, waiting: [] };
/** On 1 Jan the 10″ goes to 290 and a gap is added; on 1 Feb a leg gets a price too. */
const january = { ...editOption(LISTS, 'divanHeights', '10"', { sellingPriceSen: 29000 }), gaps: [...LISTS.gaps, '7"'] };
const february = editOption(january, 'legHeights', 'No Leg', { sellingPriceSen: 1000 });
const twoWait: ListVersions = {
  now: LISTS,
  waiting: [{ day: '2027-01-01', config: january, waiting: true, ids: ['old', 'jan'] }, { day: '2027-02-01', config: february, waiting: true, ids: ['feb'] }],
};

describe('a change to an option list', () => {
  it('writes one version when nothing waits, and moves only what was changed', () => {
    const kept = copy(LISTS);
    const saves = savesOf(nothingWaits, TODAY, 'divanHeights', (c) => editOption(c, 'divanHeights', '10"', { sellingPriceSen: 20000 }));
    expect(saves).toHaveLength(1);
    expect(saves[0]!.effectiveFrom).toBe(TODAY);
    expect(at(saves[0]!.config)).toEqual({ value: '10"', priceSen: 5000, costSen: 4100, sellingPriceSen: 20000 });
    expect({ ...saves[0]!.config, divanHeights: null }).toEqual({ ...LISTS, divanHeights: null });
    expect([at(saves[0]!.config, '8"'), at(saves[0]!.config, '16"')]).toEqual([LISTS.divanHeights[0], LISTS.divanHeights[2]]);
    expect(LISTS).toEqual(kept);
  });

  it('goes into every version that waits, the last day first and its own day at the end', () => {
    const saves = savesOf(twoWait, TODAY, 'divanHeights', (c) => editOption(c, 'divanHeights', '8"', { sellingPriceSen: 9000 }));
    expect(saves.map((s) => s.effectiveFrom)).toEqual(['2027-02-01', '2027-01-01', TODAY]);
    expect(saves.map((s) => at(s.config, '8"')?.sellingPriceSen)).toEqual([9000, 9000, 9000]);
    // What waits there stays: the other price, the gap and the leg.
    expect(saves.map((s) => at(s.config)?.sellingPriceSen)).toEqual([29000, 29000, 19000]);
    expect(saves.map((s) => s.config.gaps.length)).toEqual([4, 4, 3]);
    expect({ ...saves[0]!.config, divanHeights: null }).toEqual({ ...february, divanHeights: null });
  });

  it('leaves the price of a later day as it was planned when only today’s changes', () => {
    const saves = savesOf(twoWait, TODAY, 'divanHeights', (c) => editOption(c, 'divanHeights', '10"', { sellingPriceSen: 20000 }));
    expect(saves).toEqual([{ effectiveFrom: TODAY, config: editOption(LISTS, 'divanHeights', '10"', { sellingPriceSen: 20000 }) }]);
  });

  it('for a later day is made to the lists as they will be on that day', () => {
    const saves = savesOf(twoWait, '2027-01-15', 'divanHeights', (c) => editOption(c, 'divanHeights', '10"', { sellingPriceSen: 35000 }));
    expect(saves.map((s) => s.effectiveFrom)).toEqual(['2027-02-01', '2027-01-15']);
    expect(saves[1]!.config).toEqual(editOption(january, 'divanHeights', '10"', { sellingPriceSen: 35000 }));
    expect(saves[0]!.config).toEqual(editOption(february, 'divanHeights', '10"', { sellingPriceSen: 35000 }));
  });

  it('renames an entry everywhere and keeps the price that waits for it', () => {
    const saves = savesOf(twoWait, TODAY, 'divanHeights', (c) => editOption(c, 'divanHeights', '10"', { name: '10.5"' }), { from: '10"', to: '10.5"' });
    expect(saves.map((s) => [at(s.config), at(s.config, '10.5"')?.sellingPriceSen, at(s.config, '10.5"')?.costSen])).toEqual([
      [undefined, 29000, 4100], [undefined, 29000, 4100], [undefined, 19000, 4100],
    ]);
    expect(saves[1]!.config.divanHeights.map((o) => o.value)).toEqual(['8"', '10.5"', '16"']);
  });

  it('puts a new entry last and takes a removed one out, in each of them', () => {
    const add = savesOf(twoWait, TODAY, 'gaps', (c) => addOption(c, 'gaps', { name: '9"' }));
    expect(add.map((s) => s.config.gaps)).toEqual([
      [...LISTS.gaps, '7"', '9"'], [...LISTS.gaps, '7"', '9"'], [...LISTS.gaps, '9"'],
    ]);
    const priced = savesOf(nothingWaits, TODAY, 'divanHeights', (c) => addOption(c, 'divanHeights', { name: '18"', sellingPriceSen: 49000 }));
    expect(priced[0]!.config.divanHeights.at(-1)).toEqual({ value: '18"', priceSen: 0, sellingPriceSen: 49000 });
    const gone = savesOf(twoWait, TODAY, 'divanHeights', (c) => removeOption(c, 'divanHeights', '10"'));
    expect(gone.map((s) => at(s.config))).toEqual([undefined, undefined, undefined]);
    expect(gone[0]!.config.legHeights).toEqual(february.legHeights);
  });

  it('finds what is still missing when a save failed halfway', () => {
    const change = (c: MaintenanceConfig) => editOption(c, 'divanHeights', '8"', { sellingPriceSen: 9000 });
    const [feb] = savesOf(twoWait, TODAY, 'divanHeights', change);
    const again: ListVersions = { now: LISTS, waiting: [twoWait.waiting[0]!, { ...twoWait.waiting[1]!, config: feb!.config }] };
    expect(savesOf(again, TODAY, 'divanHeights', change).map((s) => s.effectiveFrom)).toEqual(['2027-01-01', TODAY]);
  });

  it('keeps an entry that is off off, and a plain one plain', () => {
    const [save] = savesOf(nothingWaits, TODAY, 'gaps', (c) => editOption(c, 'gaps', '5"', { name: '5.5"' }));
    expect(save!.config.gaps).toEqual(['4"', { value: '5.5"', active: false }, '6"']);
    const [other] = savesOf(nothingWaits, TODAY, 'gaps', (c) => editOption(c, 'gaps', '4"', { name: '4.5"' }));
    expect(other!.config.gaps).toEqual(['4.5"', { value: '5"', active: false }, '6"']);
  });

  it('switches one off, and on again, in versions that have more in the list', () => {
    const first = (entry: MaintenanceConfig['gaps'][number]) => (c: MaintenanceConfig) => ({ ...c, gaps: [entry, ...c.gaps.slice(1)] });
    const off = { value: '4"', active: false };
    expect(savesOf(twoWait, TODAY, 'gaps', first(off)).map((s) => s.config.gaps)).toEqual([
      [off, ...LISTS.gaps.slice(1), '7"'], [off, ...LISTS.gaps.slice(1), '7"'], [off, ...LISTS.gaps.slice(1)],
    ]);
    const isOff: ListVersions = { now: first(off)(LISTS), waiting: twoWait.waiting.map((w) => ({ ...w, config: first(off)(w.config) })) };
    expect(savesOf(isOff, TODAY, 'gaps', first('4"')).map((s) => s.config.gaps)).toEqual([january.gaps, january.gaps, LISTS.gaps]);
  });

  it('gives an entry under its new name the words each version had for it', () => {
    const planned: ListVersions = { now: LISTS, waiting: [{ day: '2027-01-01', config: { ...LISTS, sizeLabels: { K: { label: '6FT', dimensions: '183X200CM' } } }, waiting: true, ids: ['a'] }] };
    const [later, today] = savesOf(planned, TODAY, 'bedframeSizes', (c) => editOption(c, 'bedframeSizes', 'K', { name: 'KING', words: { label: '6FT', dimensions: '183X190CM' } }), { from: 'K', to: 'KING' });
    expect(later!.config.bedframeSizes).toEqual(['KING', 'Q']);
    expect(later!.config.sizeLabels).toEqual({ K: { label: '6FT', dimensions: '183X200CM' }, KING: { label: '6FT', dimensions: '183X200CM' } });
    expect(today!.config.sizeLabels).toEqual({ K: { label: '6FT' }, KING: { label: '6FT', dimensions: '183X190CM' } });
  });

  it('writes the words beside a list and leaves what the phone does not show', () => {
    const [size] = savesOf(nothingWaits, TODAY, 'bedframeSizes', (c) => editOption(c, 'bedframeSizes', 'K', { words: { dimensions: '183X200CM' } }));
    expect(size!.config.sizeLabels).toEqual({ K: { label: '6FT', dimensions: '183X200CM' } });
    const [corner] = savesOf(nothingWaits, TODAY, 'sofaCompartments', (c) => editOption(c, 'sofaCompartments', 'CNR', { words: { description: 'Corner, 95 cm' } }));
    expect(corner!.config.sofaCompartmentMeta).toEqual({ CNR: { imageKey: 'sofa-compartments/CNR/a.jpg', description: 'Corner, 95 cm', defaultPriceCenti: 12300 } });
  });

  it('brings a new photo into the versions that wait', () => {
    const photo = (key: string) => ({ ...LISTS, sofaCompartmentMeta: { CNR: { ...LISTS.sofaCompartmentMeta!.CNR, imageKey: key } } });
    const saves = laterSaves(twoWait, TODAY, 'sofaCompartments', LISTS, photo('sofa-compartments/CNR/b.jpg'));
    expect(saves.map((s) => s.config.sofaCompartmentMeta!.CNR)).toEqual([
      { imageKey: 'sofa-compartments/CNR/b.jpg', description: 'Corner', defaultPriceCenti: 12300 },
      { imageKey: 'sofa-compartments/CNR/b.jpg', description: 'Corner', defaultPriceCenti: 12300 },
    ]);
  });

  it('refuses a name that is there already, and one that someone else took out', () => {
    expect(() => addOption(LISTS, 'brandings', { name: 'Hilton' })).toThrow('HILTON is already in the list.');
    expect(() => editOption(LISTS, 'divanHeights', '8"', { name: '10"' })).toThrow('10″ is already in the list.');
    expect(() => editOption(LISTS, 'divanHeights', '12"', { sellingPriceSen: 1 })).toThrow('12″ is no longer in the list.');
  });
});

/* The tablet: Edit opens all the lists as they are today, and Save sends every change at once. */
describe('what the tablet saves', () => {
  const price = (config: MaintenanceConfig, name: string, sen: number) => editOption(config, 'divanHeights', name, { sellingPriceSen: sen });

  it('is the draft as it stands when nothing waits, and nothing when nothing was changed', () => {
    const draft = { ...price(LISTS, '8"', 9000), gaps: ['6"', '4"', '9"'], brandings: [] };
    expect(savesOfDraft(nothingWaits, TODAY, LISTS, draft)).toEqual([{ effectiveFrom: TODAY, config: draft }]);
    expect(savesOfDraft(twoWait, TODAY, LISTS, copy(LISTS))).toEqual([]);
  });

  it('leaves a list nobody touched as it is, odd entries and all', () => {
    const twice = { ...LISTS, gaps: ['4"', '4"', '6"', ''] };
    const waits: ListVersions = { now: LISTS, waiting: [{ day: '2027-01-01', config: twice, waiting: true, ids: ['a'] }] };
    expect(savesOfDraft(waits, TODAY, LISTS, price(LISTS, '8"', 9000))[0]!.config.gaps).toBe(twice.gaps);
  });

  it('goes into every version that waits, for all the lists that were changed', () => {
    const draft = { ...price(LISTS, '8"', 9000), sofaSizes: ['24', '28', '30', 'Flat'], brandings: ['HILTON', '2990S'] };
    const saves = savesOfDraft(twoWait, TODAY, LISTS, draft);
    expect(saves.map((s) => s.effectiveFrom)).toEqual(['2027-02-01', '2027-01-01', TODAY]);
    expect(saves[0]!.config).toEqual({ ...price(february, '8"', 9000), sofaSizes: draft.sofaSizes, brandings: draft.brandings });
    expect(saves[1]!.config).toEqual({ ...price(january, '8"', 9000), sofaSizes: draft.sofaSizes, brandings: draft.brandings });
    expect(saves[2]!.config).toEqual(draft);
  });

  it('counts before what already waits for the same day, and leaves the rest of that day', () => {
    const [, first] = savesOfDraft(twoWait, '2027-01-01', LISTS, price(LISTS, '10"', 35000));
    expect(first).toEqual({ effectiveFrom: '2027-01-01', config: price(january, '10"', 35000) });
    const saves = savesOfDraft(twoWait, '2027-01-15', LISTS, price(LISTS, '8"', 9000));
    expect(saves).toEqual([
      { effectiveFrom: '2027-02-01', config: price(february, '8"', 9000) }, { effectiveFrom: '2027-01-15', config: price(january, '8"', 9000) },
    ]);
  });

  it('keeps what someone else saved while the draft was open', () => {
    const now = { ...price(LISTS, '16"', 41000), brandings: ['HILTON', 'SEALY'] };
    const [save] = savesOfDraft({ now, waiting: [] }, TODAY, LISTS, { ...price(LISTS, '8"', 9000), brandings: ['HILTON', '2990S'] });
    expect(save!.config).toEqual({ ...price(price(LISTS, '16"', 41000), '8"', 9000), brandings: ['HILTON', 'SEALY', '2990S'] });
  });

  it('brings a new order and a new name into a version that has another price', () => {
    const [ten, eight, sixteen] = [LISTS.divanHeights[1]!, LISTS.divanHeights[0]!, LISTS.divanHeights[2]!];
    const moved = savesOfDraft(twoWait, TODAY, LISTS, { ...LISTS, divanHeights: [ten, eight, sixteen] });
    expect(moved.map((s) => s.config.divanHeights.map((o) => [o.value, o.sellingPriceSen]))).toEqual([
      [['10"', 29000], ['8"', undefined], ['16"', 39000]], [['10"', 29000], ['8"', undefined], ['16"', 39000]], [['10"', 19000], ['8"', undefined], ['16"', 39000]],
    ]);
    const draft = { ...LISTS, divanHeights: [eight, { ...ten, value: '10.5"' }, sixteen] };
    expect(renamesIn('divanHeights', LISTS, draft)).toEqual([{ from: '10"', to: '10.5"' }]);
    expect(savesOfDraft(twoWait, TODAY, LISTS, draft).map((s) => at(s.config, '10.5"')?.sellingPriceSen)).toEqual([29000, 29000, 19000]);
  });

  it('takes an entry out everywhere, and one put in stays where it was put', () => {
    const saves = savesOfDraft(twoWait, TODAY, LISTS, { ...LISTS, gaps: ['3"', '4"', '6"'] });
    expect(saves.map((s) => s.config.gaps)).toEqual([['3"', '4"', '6"', '7"'], ['3"', '4"', '6"', '7"'], ['3"', '4"', '6"']]);
  });

  it('has nothing left to rename when Houzs has renamed a compartment in every version', () => {
    const named = (config: MaintenanceConfig, description?: string): MaintenanceConfig => ({
      ...config, sofaCompartments: ['1A(LHF)', 'CORNER'], sofaCompartmentMeta: { CORNER: { ...LISTS.sofaCompartmentMeta!.CNR, ...(description ? { description } : {}) } },
    });
    const after: ListVersions = { now: named(LISTS), waiting: twoWait.waiting.map((w) => ({ ...w, config: named(w.config) })) };
    expect(savesOfDraft(after, TODAY, LISTS, named(LISTS))).toEqual([]);
    expect(savesOfDraft(after, TODAY, LISTS, named(LISTS, 'Corner, 95 cm')).map((s) => s.config.sofaCompartmentMeta!.CORNER!.description)).toEqual(['Corner, 95 cm', 'Corner, 95 cm', 'Corner, 95 cm']);
  });
});

describe('cancelling a change that waits', () => {
  it('deletes the version when it holds nothing else, the row that counts last', () => {
    const only: ListVersions = { now: LISTS, waiting: [{ day: '2027-01-01', config: copy(editOption(LISTS, 'gaps', '4"', { name: '3"' })), waiting: true, ids: ['first', 'last'] }] };
    expect(stopOf(only, '2027-01-01', 'gaps')).toEqual({ saves: [], drop: ['first', 'last'] });
  });

  it('keeps what the other lists change that day, and what starts after it', () => {
    const { saves, drop } = stopOf(twoWait, '2027-01-01', 'divanHeights');
    expect(drop).toEqual([]);
    expect(saves.map((s) => s.effectiveFrom)).toEqual(['2027-02-01', '2027-01-01']);
    expect(saves.map((s) => at(s.config)?.sellingPriceSen)).toEqual([19000, 19000]);
    expect(saves[1]!.config).toEqual({ ...LISTS, gaps: january.gaps });
    expect(saves[0]!.config.legHeights).toEqual(february.legHeights);
  });

  it('says so when it has started already', () => {
    expect(() => stopOf(nothingWaits, TODAY, 'gaps')).toThrow('already started');
  });
});

describe('History', () => {
  const row = (id: string, effectiveFrom: string, config: MaintenanceConfig, createdAt = `${effectiveFrom}T01:00:00Z`): MaintenanceHistoryRow =>
    ({ id, scope: 'master', config, effectiveFrom, notes: '', createdAt, createdBy: null, isPending: effectiveFrom > TODAY });

  it('tells what changed on each day, the last save of a day counting', () => {
    const december = addOption(editOption(LISTS, 'divanHeights', '10"', { sellingPriceSen: 29000 }), 'divanHeights', { name: '11"', sellingPriceSen: 29000 });
    const rows = [
      row('d', '2027-01-01', removeOption(december, 'divanHeights', '8"')),
      row('b', '2026-12-15', editOption(LISTS, 'divanHeights', '10"', { sellingPriceSen: 55500 }), '2026-12-15T01:00:00Z'),
      row('c', '2026-12-15', december, '2026-12-15T02:00:00Z'),
      row('x', '2026-12-20', { ...december, gaps: [] }), // another list: nothing to tell here
      row('a', '2026-01-01', LISTS),
    ];
    expect(historyOf(rows, 'divanHeights')).toEqual([
      { id: '2027-01-01', day: '2027-01-01', waiting: true, changes: [{ what: '8″', was: '–', now: 'Removed' }] },
      { id: '2026-12-15', day: '2026-12-15', waiting: false, changes: [{ what: '10″', was: '190', now: '290' }, { what: '11″', was: '–', now: '290' }] },
    ]);
    expect(versionsOf(rows).map((v) => [v.day, v.ids])).toEqual([['2026-01-01', ['a']], ['2026-12-15', ['b', 'c']], ['2026-12-20', ['x']], ['2027-01-01', ['d']]]);
  });

  it('tells a new name, on and off, and the words of a size', () => {
    const next = {
      ...editOption(editOption(LISTS, 'gaps', '4"', { name: '3"' }), 'bedframeSizes', 'K', { words: { dimensions: '183X200CM' } }),
    };
    next.gaps = next.gaps.map((g) => (typeof g === 'object' ? g.value : g));
    const rows = [row('a', '2026-01-01', LISTS), row('b', '2026-12-01', next)];
    expect(historyOf(rows, 'gaps')[0]!.changes).toEqual([{ what: 'Name', was: '4″', now: '3″' }, { what: '5″', was: 'Off', now: 'On' }]);
    expect(historyOf(rows, 'bedframeSizes')[0]!.changes).toEqual([{ what: 'K, size', was: '183 × 190 cm', now: '183 × 200 cm' }]);
  });
});

describe('how an entry is written', () => {
  it('shows inches with their mark, and keeps a new one as the rest of its list is', () => {
    expect([optionName('gaps', '10"'), optionName('sofaSizes', '24'), optionName('sofaSizes', 'Flat'), optionName('brandings', '2990')]).toEqual(['10″', '24″', 'Flat', '2990']);
    expect([nameToKeep('gaps', ' 11 ', ['10"']), nameToKeep('gaps', '6.5″', ['10"', 'No Leg']), nameToKeep('sofaSizes', '40"', ['24', 'Flat']), nameToKeep('legHeights', 'Iron Leg', ['4"'])]).toEqual(['11"', '6.5"', '40', 'Iron Leg']);
    expect(nameToKeep('totalHeights', '20″', [])).toBe('20"');
  });

  it('writes a size as people do and keeps it as the names of SKUs have it', () => {
    expect([sizeWords('183X190CM'), sizeWords('6FT')]).toEqual(['183 × 190 cm', '6FT']);
    expect([sizeToKeep('183 × 200 cm'), sizeToKeep('200x200'), sizeToKeep('6.5FT')]).toEqual(['183X200CM', '200X200CM', '6.5FT']);
  });

  it('never gives the cost of an option', () => {
    expect(optionValues(LISTS, 'divanHeights', '8"')).toEqual({ name: '8"', active: true, sellingPriceSen: null, label: '', dimensions: '', description: '' });
    expect(optionTitle('divanHeights', { name: '10"', label: '' })).toBe('Divan 10″');
    expect(optionTitle('legHeights', { name: 'No Leg', label: '' })).toBe('No Leg');
    expect(optionTitle('bedframeSizes', { name: 'K', label: '6FT' })).toBe('K · 6FT');
  });
});
