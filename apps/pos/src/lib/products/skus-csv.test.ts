import { describe, expect, it } from 'vitest';
import type { MfgProductRow } from './mfg-products-queries';
import type { Product } from './products-list';
import { csvCells, readPriceList, skusCsvFile } from './skus-csv';
import { bodyOf } from './sku-prices';

const sku = (id: string, code: string, over: Partial<MfgProductRow> = {}) => ({
  id, code, name: `${code}, "new"`, category: '', description: null, base_model: code.split('-')[0], size_label: null, unit_m3_milli: 1250, status: 'ACTIVE', branding: '2990',
  sell_price_sen: null, pwp_price_sen: 0, base_price_sen: 77_700, seat_height_prices: null, ...over,
}) as MfgProductRow;
const product = (category: string, skus: MfgProductRow[], sizes?: string[]) =>
  ({ id: category, name: category, code: null, category, photoUrl: null, model: sizes ? { active: true, allowed_options: { sizes } } : null, skus }) as unknown as Product;
/** Prices with the cost beside them, as Houzs keeps them. */
const seat = (height: string, tier: string, sellingPriceSen: number) => ({ height, tier, priceSen: 77_700, sellingPriceSen });
const PRODUCTS = [
  product('SOFA', [
    sku('arm', '2376-1A(LHF)', { seat_height_prices: [seat('24', 'PRICE_2', 149_000), seat('24', 'PRICE_4', 299_050)] as never }),
    sku('stool', '2376-STOOL'),
  ], ['24', '30']),
  product('BEDFRAME', [sku('king', 'HILTON-(K)', { size_label: '6FT', sell_price_sen: 169_000, pwp_price_sen: 149_000, pos_tier_prices: { PRICE_4: { sellingPriceSen: 299_000 } } })]),
  product('MATTRESS', [sku('akka', 'AKKA-K', { sell_price_sen: 299_000, pwp_price_sen: 199_000 })]),
];
const SEATS = ['24', '26', '30', 'Flat', 'DEFAULT'];
const read = (text: string) => readPriceList(text, PRODUCTS, SEATS);
const file = async () => csvCells(await skusCsvFile(PRODUCTS).text());

describe('the price list as a file', () => {
  it('has a line for each SKU and each seat size, with every level by its name and no cost', async () => {
    const [head, ...lines] = await file();
    const cell = (line: string[] | undefined, column: string) => line?.[head!.indexOf(column)];
    expect(head!.slice(7, 21)).toEqual(['Price', 'PWP price', 'P1', 'P2', 'P3 (HL)', 'P4 (HTL)', 'P5 (FL)', 'P6 (FTL)', 'PWP P1', 'PWP P2', 'PWP P3 (HL)', 'PWP P4 (HTL)', 'PWP P5 (FL)', 'PWP P6 (FTL)']);
    expect(lines.map((l) => [cell(l, 'Code'), cell(l, 'Seat size'), cell(l, 'Price'), cell(l, 'P2'), cell(l, 'P4 (HTL)'), cell(l, 'P5 (FL)'), cell(l, 'PWP P2')])).toEqual([
      ['2376-1A(LHF)', '24', '', '1490', '', '2990.5', ''],
      ['2376-1A(LHF)', '30', '', '', '', '', ''],
      ['2376-STOOL', '24', '', '', '', '', ''],
      ['2376-STOOL', '30', '', '', '', '', ''],
      ['HILTON-(K)', '', '', '1690', '', '2990', '1490'],
      ['AKKA-K', '', '2990', '', '', '', ''],
    ]);
    expect([cell(lines[0], 'Name'), cell(lines[0], 'Unit (m³)')]).toEqual(['2376-1A(LHF), "new"', '1.25']);
    expect(lines.flat().join()).not.toContain('777');
  });

  it('changes nothing when it comes back as it went out', async () => {
    expect(read(await skusCsvFile(PRODUCTS).text())).toEqual({ changes: [], moves: [], problems: [] });
  });
});

describe('reading one', () => {
  it('takes the prices that differ: blank stays, 0 takes it away, and each SKU is saved once', () => {
    const { changes, moves, problems } = read([
      'Code,Seat size,Price,P2,P4 (HTL),P5 (FL),PWP P5 (FL)',
      '2376-1A(LHF),24,,"1,590",RM 2490,0,',
      '2376-1a(lhf),30",,1690.50,,,',
      'HILTON-(K),,,1690,,3190,2490',
      'AKKA-K,,2890,,,,',
      ',,,,,,',
    ].join('\n'));
    expect(problems).toEqual([]);
    expect(moves).toEqual([
      { what: '2376-1A(LHF) · 24″ · P2', was: 149_000, now: 159_000 }, { what: '2376-1A(LHF) · 24″ · P4 (HTL)', was: null, now: 249_000 },
      { what: '2376-1A(LHF) · 24″ · P5 (FL)', was: 299_050, now: null }, { what: '2376-1A(LHF) · 30″ · P2', was: null, now: 169_050 },
      { what: 'HILTON-(K) · P5 (FL)', was: 299_000, now: 319_000 }, { what: 'HILTON-(K) · PWP P5 (FL)', was: null, now: 249_000, pwp: true },
      { what: 'AKKA-K', was: 299_000, now: 289_000 },
    ]);
    expect(changes).toHaveLength(3);
    // What goes to Houzs: a sofa's whole list with its costs, a bedframe's one level.
    expect(bodyOf(changes[0]!, PRODUCTS[0]!.skus[0]!)).toMatchObject({ seatHeightPrices: [
      seat('24', 'PRICE_2', 159_000), { ...seat('24', 'PRICE_4', 0), sellingPriceSen: null }, { height: '24', tier: 'PRICE_HTL', sellingPriceSen: 249_000 }, { height: '30', tier: 'PRICE_2', sellingPriceSen: 169_050 },
    ] });
    expect(bodyOf(changes[1]!, PRODUCTS[1]!.skus[0]!)).toEqual({ posTierPrices: { PRICE_4: { sellingPriceSen: 319_000, pwpPriceSen: 249_000 } }, was: { posTierPrices: { PRICE_4: { sellingPriceSen: 299_000 } } } });
    expect(bodyOf(changes[2]!, PRODUCTS[2]!.skus[0]!)).toEqual({ sellPriceSen: 289_000, was: { sellPriceSen: 299_000 } });
  });

  it('leaves out what it cannot read, and says which line and why', () => {
    const { moves, problems } = read([
      'Code,Seat size,Price,P2', '9999-1A,24,,100', '2376-STOOL,29,,100', '2376-STOOL,,,100', '2376-STOOL,24,,990', '2376-STOOL,24"",,1090',
      '2376-STOOL,30,,"4990,50"', '2376-STOOL,26,,-5', '2376-1A(LHF),26,900,', 'AKKA-K,,,2990', ',,,55',
    ].join('\n'));
    expect(moves).toEqual([{ what: '2376-STOOL · 24″ · P2', was: null, now: 99_000 }]);
    expect(problems).toEqual([
      'Line 2: there is no SKU 9999-1A.', 'Line 3: there is no seat size 29 for 2376-STOOL.', 'Line 4: it needs a seat size for 2376-STOOL.',
      'Line 6: 2376-STOOL · 24″ is in the file twice. Only the first line is read.', 'Line 7: “4990,50” is not a price (2376-STOOL · 30″, P2).', 'Line 8: “-5” is not a price (2376-STOOL · 26″, P2).',
      'Line 9: 2376-1A(LHF) · 26″ takes no “Price”. A sofa’s prices go under P1 to P6, and its PWP prices are on its combos.', 'Line 10: AKKA-K takes no “P2”. It has one price, under “Price”.', 'Line 11 has no code.',
    ]);
  });

  // Full leather was P4 until 2026-12-27: read as half thick it would sell at the wrong price.
  it('refuses a file whose levels are not today’s, and one that is no price list', () => {
    expect(() => read('Code,Seat size,P4,P2\n2376-STOOL,24,5990,990')).toThrow('The column “P4” is not in today’s price list, so nothing was read.');
    expect(() => read('code,name,sell_price_sen\nAKKA-K,Akka,299000')).toThrow('“sell_price_sen”');
    expect(() => read('Name,Price\nAkka,2990')).toThrow('no Code column');
    expect(() => read('Code,Name\nAKKA-K,Akka')).toThrow('no prices in it');
  });

  it('reads what Excel saves with ; or tabs, its marks and its quotes', () => {
    expect(csvCells('\uFEFFCode;Name\r\nA;"x; ""y""\nz"\r\n')).toEqual([['Code', 'Name'], ['A', 'x; "y"\nz'], ['']]);
    expect(csvCells('Code\tPrice\nA\t1,990')).toEqual([['Code', 'Price'], ['A', '1,990']]);
  });
});
