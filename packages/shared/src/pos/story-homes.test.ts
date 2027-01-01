import { describe, expect, it } from 'vitest';
import cases from './story-homes.cases.json';
import { EVERY_HOME, colourName, coloursOf, forCustomers, homeCaption, homeRows, homesFor, shapesOf } from './story-homes';
import { canOpen, emptyContent, isPhotosOnly, isReady, type StoryContent, type StoryHome } from './story-model';

const homes = cases.homes.map((h, i): StoryHome => ({ no: i + 1, photo: { key: `product-stories/${h.id}.jpg`, kind: 'image' }, area: '', lay: '', say: '', ok: true, okBy: null, okAt: null, ...h }));
const home = (id: string) => homes.find((h) => h.id === id)!;
const idOf = (list: Array<{ id: string; name: string }>, name: string) => (name ? list.find((x) => x.name === name)!.id : '');

describe('the cases that Marketing View answers too', () => {
  it('has the shapes and the colours there are photos of, in the order they stand', () => {
    expect(shapesOf(homes).map((x) => [x.name, x.count])).toEqual(cases.shapes);
    expect(coloursOf(homes).map((x) => [x.name, x.count])).toEqual(cases.colours);
  });
  it.each(cases.shown)('shows $why', ({ shape, colour, homes: want, note }) => {
    const shown = homesFor(homes, { shape: idOf(shapesOf(homes), shape), colour: idOf(coloursOf(homes), colour) });
    expect([shown.homes.map((h) => h.id).join(''), shown.note(shown.homes[0]!)]).toEqual([want, note]);
  });
  it.each(Object.entries(cases.rows))('says what is known of home %s, and nothing of what is not', (id, want) => {
    expect(homeRows(home(id))).toEqual(want);
  });
  it.each(Object.entries(cases.customers))('tells a customer no town and no month of home %s', (id, want) => {
    expect(homeRows(forCustomers(home(id)))).toEqual(want);
  });
});

it('calls a colour what its card in the showroom does, and keeps two apart that had one code after the other', () => {
  expect([['BROWNIE-01', 'HOME-01 Cream'], ['EM-05', 'EM-05 Rosewood'], ['EM-05', 'Rosewood'], ['MONZA FL 113', 'FULL LEATHER 113'], ['BF-11', ''], ['', 'Sand']]
    .map(([fabricCode, colour]) => colourName({ fabricCode, colour }))).toEqual(['HOME-01 Cream', 'EM-05 Rosewood', 'EM-05 Rosewood', 'FULL LEATHER 113', 'BF-11', 'Sand']);
  // Brownie was numbered anew: 06 was Forest, and is Caramel.
  const of = (id: string, fabricCode: string, colour: string): StoryHome => ({ ...home('a'), id, facts: { shape: 'L-shape', fabricCode, colour } });
  const brown = [of('old', 'BROWNIE-06', 'HOME-06 Forest'), of('caramel', 'BROWNIE-06', 'HOME-05 Caramel'), of('new', 'BROWNIE-07', 'HOME-06 Forest')];
  expect(coloursOf(brown).map((x) => [x.name, x.count])).toEqual([['HOME-06 Forest', 2], ['HOME-05 Caramel', 1]]);
  expect(homesFor(brown, { shape: '', colour: 'home-06 forest' }).homes.map((h) => h.id)).toEqual(['old', 'new']);
  // Nearest to Caramel where there is none: the same series, whatever its number is called.
  const near = [of('rose', 'EM-05', 'EM-05 Rosewood'), of('forest', 'BROWNIE-07', 'HOME-06 Forest')];
  expect(homesFor([...near, { ...brown[1]!, facts: { ...brown[1]!.facts, shape: 'Corner' } }], { shape: 'l-shape', colour: 'home-05 caramel' }).homes.map((h) => h.id)).toEqual(['forest', 'rose']);
});

it('leaves nothing to choose where every photo is of the same', () => {
  expect([shapesOf([home('a'), home('b')]), coloursOf([home('a'), home('f')]), shapesOf([]), coloursOf([home('e')])]).toEqual([[], [], [], []]);
  // One without a shape is under All alone.
  expect(shapesOf([home('a'), home('e')])).toEqual([{ id: 'l-shape', name: 'L-shape', count: 1 }]);
});

it('goes on as All when the last of what was chosen is taken down', () => {
  const left = homes.filter((h) => h.id !== 'd' && h.id !== 'f');
  const moss = { shape: '', colour: idOf(coloursOf(homes), 'KN09 Moss') };
  expect(homesFor(left, moss).homes).toEqual(left);
  expect(homesFor(left, { ...moss, shape: 'corner' }).homes).toEqual(left);
  expect(homesFor(left, { shape: 'l-shape', colour: moss.colour }).homes.map((h) => h.id)).toEqual(['a', 'b', 'g']);
  expect(homesFor([], moss).homes).toEqual([]);
  expect(homesFor(homes, EVERY_HOME).homes).toEqual(homes);
});

it('sends out nothing that is not named: a field added later stays here', () => {
  const sent = forCustomers({ ...home('a'), okBy: 'Mei', okAt: '2027-01-01', facts: { ...home('a').facts, parts: ['2A(LHF)', 'L(RHF)'], leg: '6"', orderNo: 'SO-1' } as never });
  expect(JSON.stringify(sent)).not.toMatch(/Petaling|2026|2027|Mei|SO-1|LHF|leg/);
  expect(homeCaption(sent)).toBe('2A + L, 28″, EM-05 Rosewood, Condo');
});

it('opens a product told by its photos alone, and does not call its story ready', () => {
  const c = (over: Partial<StoryContent>): StoryContent => ({ ...emptyContent(), ...over });
  const words = { id: 'x', name: 'About', h: '', t: 'Words', f: '', two: false, b1: '', b2: '', m: null, p1: null };
  const says = (x: StoryContent) => [isReady(x), isPhotosOnly(x), canOpen(x)];
  expect(says(c({ homes }))).toEqual([false, true, true]);
  expect(says(c({ homes, items: [words] }))).toEqual([true, false, true]);
  expect(says(c({ homes, homesOn: false }))).toEqual([false, false, false]);
  expect(says(c({ homes: homes.map((h) => ({ ...h, ok: false })) }))).toEqual([false, false, false]);
  expect(says(c({ homes, draft: true }))).toEqual([false, false, false]);
});
