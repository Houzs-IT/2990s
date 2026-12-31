import type { PosTierPrices, SofaPriceTier } from '@2990s/shared';

/** Fictional, local-only data for exercising the real POS screens. Prices use
 * the existing API's sen/RM units. No live identifiers, customer data or URLs. */
export const SIMULATION_STAFF = { id: 'demo-sales', staffCode: 'DEMO', staff_code: 'DEMO', name: 'Demo Sales', role: 'sales', initials: 'DS', color: '#AD461B', showroomId: 'demo-showroom', has_pin: true };
/** The other two sellers of simulation/commission.ts, for the handover's Salesperson. */
export const SIMULATION_COLLEAGUES = [
  { ...SIMULATION_STAFF, id: 'demo-sales-2', staffCode: 'DEMO2', staff_code: 'DEMO2', name: 'Second Seller', initials: 'SS' },
  { ...SIMULATION_STAFF, id: 'demo-sales-3', staffCode: 'DEMO3', staff_code: 'DEMO3', name: 'Floor Lead', initials: 'FL' },
];
export const DEMO_PWP_CODE = 'PWP-DEMO-BED';
const timestamp = '2026-09-01T00:00:00.000Z';
const fabricCodes = {
  CG: ['CG-001', 'CG-002', 'CG-003', 'CG-004'],
  EZ: Array.from({ length: 12 }, (_, i) => `EZ${String(i + 1).padStart(3, '0')}`),
  BF: Array.from({ length: 18 }, (_, i) => `BF-${String(i + 1).padStart(2, '0')}`).filter((x) => x !== 'BF-15'),
  LHL: ['LHL-01', 'LHL-02'],
  LFL: ['LFL-01', 'LFL-02'],
};
/** The level sofas in each fabric sell at. As in production, ordinary fabrics are
 *  Price 2, where the usual prices are, and full leather is kept as PRICE_4,
 *  which the screens call Price 5. */
export const fabricSofaTier = (code: string): SofaPriceTier =>
  code.startsWith('LFL') ? 'PRICE_4' : code.startsWith('LHL') ? 'PRICE_3' : 'PRICE_2';
export const moduleCodes = ['1A(LHF)', '1A(RHF)', '1B(LHF)', '1B(RHF)', '1NA', '1S', '2A(LHF)', '2A(RHF)', '2NA', 'CNR', 'STOOL'];
const lengthCodes = ['7FT', '6FT', '5FT', '4FT', 'CURVE'];
const lengthPrices = [329000, 299000, 259000, 229000, 349000];
// NORDA is on at three seat sizes and priced unevenly, as 9081 was (owner
// 2026-12-25, lib/sofa-offer.ts): everything at 30", only the 2S at 36", and at
// 26" the 1A and 2A only as a set. Its canvas offers just that.
const nordaPrices: Record<string, Record<string, number>> = {
  '1NA': { '30': 139000 }, '2S': { '26': 269000, '30': 279000, '36': 299000 },
  '1A(LHF)': { '30': 159000 }, '1A(RHF)': { '30': 159000 }, '2A(LHF)': { '30': 289000 }, '2A(RHF)': { '30': 289000 },
  'L(LHF)': { '30': 209000 }, 'L(RHF)': { '30': 209000 },
};
const gaps = Array.from({ length: 17 }, (_, i) => `${i + 4}`);
const legs = ['No Leg', '1', '2', '4'];
const divans = ['4', '5', '6', '8', '10', '12', '14', '16'];
const commonModel = { active: true, branding: '2990', created_at: timestamp, updated_at: timestamp, photo_url: null, default_free_gifts: [] };
export const models = [
  { ...commonModel, id: 'demo-model-booqit', name: 'BOOQIT', model_code: 'BOOQIT', category: 'SOFA', description: 'Modular comfort, arranged your way.', allowed_options: { compartments: moduleCodes, sizes: ['24', '28'], fabrics: [...fabricCodes.CG, ...fabricCodes.EZ, ...fabricCodes.LHL, ...fabricCodes.LFL], leg_heights: ['6'], specials: ['SOFA-FULL', 'PACK-BACK'], sofa_accessories: ['demo-model-back-cushion', 'demo-model-sand-back', 'demo-model-long-pillow', 'demo-model-arm'] } },
  { ...commonModel, id: 'demo-model-akka', name: 'AKKA-FIRM', model_code: 'AKKA-FIRM', category: 'MATTRESS', description: 'Firm support. Queen, King and Super King sizes.', allowed_options: { sizes: ['Q', 'K', 'SK'], thickness: '31' } },
  { ...commonModel, id: 'demo-model-aria', name: 'ARIA', model_code: 'ARIA', category: 'BEDFRAME', description: 'Choose your fabric, gap, legs and divan height.', allowed_options: { sizes: ['Q', 'K', 'SK'], fabrics: [...fabricCodes.BF, ...fabricCodes.LHL, ...fabricCodes.LFL], gaps, leg_heights: legs, divan_heights: divans, specials: ['DIVAN-COVER', 'HB-COVER', 'DRAWER-L', 'DRAWER-R', 'DRAWER-F', 'HB-STRAIGHT'] } },
  { ...commonModel, id: 'demo-model-protector-k', name: 'King waterproof mattress protector', model_code: 'PROTECTOR-K', category: 'ACCESSORY', description: 'Waterproof protection for a King mattress', allowed_options: {} },
  { ...commonModel, id: 'demo-model-protector-q', name: 'Queen waterproof mattress protector', model_code: 'PROTECTOR-Q', category: 'ACCESSORY', description: 'Waterproof protection for a Queen mattress', allowed_options: {} },
  { ...commonModel, id: 'demo-model-pillow', name: 'Contour pillow', model_code: 'CONTOUR-PILLOW', category: 'ACCESSORY', description: 'Supportive contour pillow', allowed_options: {} },
  // Houzs's Sofa Accessory category (FABRIC_ACCESSORY) — one SKU per model,
  // offered on BOOQIT's canvas (lib/sofa-accessories.ts).
  { ...commonModel, id: 'demo-model-back-cushion', name: 'Back cushion', model_code: 'DEMO-BC', category: 'FABRIC_ACCESSORY', description: 'Loose back cushion in the sofa fabric', allowed_options: { placement: { role: 'back' } } },
  { ...commonModel, id: 'demo-model-sand-back', name: 'Sand back', model_code: 'DEMO-SB', category: 'FABRIC_ACCESSORY', description: 'Firm support behind a back cushion', allowed_options: { placement: { role: 'back-support' } } },
  { ...commonModel, id: 'demo-model-arm', name: 'Arm rest', model_code: 'DEMO-AR', category: 'FABRIC_ACCESSORY', description: 'Clip-on arm for an armless end', allowed_options: { placement: { role: 'arm', armWidthCm: 20 } } },
  // A bare base sold by overall length, like 8210 (7FT / 6FT / 5FT / 4FT) and
  // 8212, which adds one with round corners (CURVE):
  // no back and no arms of its own — cushions, sand backs and arms are added.
  { ...commonModel, id: 'demo-model-linea', name: 'LINEA', model_code: 'LINEA', category: 'SOFA', description: 'One base, chosen by length.', allowed_options: { compartments: lengthCodes, sizes: ['24', '28'], fabrics: fabricCodes.CG, leg_heights: ['6'], sofa_accessories: ['demo-model-back-cushion', 'demo-model-sand-back', 'demo-model-arm'] } },
  // A Sofa Accessory switched off "On the sofa": sold on its own from the
  // catalogue, in a colour picked on its page. Priced to the sen.
  { ...commonModel, id: 'demo-model-square-pillow', name: 'Square pillow', model_code: 'DEMO-SP', category: 'FABRIC_ACCESSORY', description: 'Scatter pillow in a sofa fabric', allowed_options: { on_sofa: false } },
  // Just added in Houzs: company 2's new single-SKU products start off the
  // tablet (Houzs scm/lib/new-sku-pos-active.ts) until Modular's Show in POS
  // turns them on (lib/products/show-in-pos.ts).
  { ...commonModel, id: 'demo-model-throw', name: 'Throw blanket', model_code: 'DEMO-TB', category: 'ACCESSORY', description: 'Knitted throw for the sofa', allowed_options: {} },
  // The same for a Sofa Accessory — off the tablet's shelf, nothing set on its
  // card. BOOQIT ticks it, and that is all its canvas asks.
  { ...commonModel, id: 'demo-model-long-pillow', name: 'Long pillow (12"x24")', model_code: 'DEMO-LP', category: 'FABRIC_ACCESSORY', description: 'Lumbar pillow in the sofa fabric', allowed_options: {} },
  { ...commonModel, id: 'demo-model-norda', name: 'NORDA', model_code: 'NORDA', category: 'SOFA', description: 'Three seat sizes, not all of them priced.', allowed_options: { compartments: Object.keys(nordaPrices), sizes: ['26', '30', '36'], fabrics: fabricCodes.CG, leg_heights: ['6'] } },
];
const sku = (id: string, code: string, name: string, category: string, modelIndex: number, price: number, size: string | null = null, pwp: number | null = null) => ({
  id, code, name, category, model_id: models[modelIndex]!.id, base_model: models[modelIndex]!.model_code, description: models[modelIndex]!.description ?? 'Fictional demonstration product', branding: '2990', size_code: size, size_label: size === 'K' ? 'King · 183×190 cm' : size === 'Q' ? 'Queen · 152×190 cm' : size === 'SK' ? '200X200CM' : null,
  sell_price_sen: price, pwp_price_sen: pwp, pos_tier_prices: {} as PosTierPrices, base_price_sen: null, price1_sen: null, seat_height_prices: null as null | Array<{ height: string; tier: string; sellingPriceSen: number }>, included_addons: [], default_free_gifts: [], retail_product_id: null, status: 'ACTIVE', pos_active: true, unit_m3_milli: 0, sku_code: code, sub_assemblies: null, pieces: null, default_variants: null, updated_at: timestamp, product_models: models[modelIndex]!,
});
const modulePrices = [199000, 199000, 199000, 199000, 149000, 199000, 299000, 299000, 249000, 149000, 99000];
export const products = [
  // Full leather (Price 5) costs RM 1,000 more a module. Half leather has no
  // price, so no sofa is sold in it.
  ...moduleCodes.map((code, i) => ({ ...sku(`mfg-demo-booqit-${i}`, `BOOQIT-${code}`, `BOOQIT ${code}`, 'SOFA', 0, modulePrices[i]!), seat_height_prices: ['24', '28'].flatMap((height) => [
    { height, tier: 'PRICE_2', sellingPriceSen: modulePrices[i]! },
    { height, tier: 'PRICE_4', sellingPriceSen: modulePrices[i]! + 100000 },
  ]) })),
  sku('mfg-demo-akka-k', 'AKKA-FIRM MATT (K)', '2990 AKKA-FIRM MATTRESS (183X190X31CM)', 'MATTRESS', 1, 299000, 'K'),
  sku('mfg-demo-akka-q', 'AKKA-FIRM MATT (Q)', '2990 AKKA-FIRM MATTRESS (152X190X31CM)', 'MATTRESS', 1, 299000, 'Q'),
  sku('mfg-demo-akka-sk', 'AKKA-FIRM MATT (SK)', '2990 AKKA-FIRM MATTRESS (200X200X31CM)', 'MATTRESS', 1, 499000, 'SK'),
  // Full leather has a price on the King only, and half leather on neither.
  { ...sku('mfg-demo-aria-k', 'ARIA-(K)', 'ARIA BEDFRAME KING', 'BEDFRAME', 2, 299000, 'K', 149000), pos_tier_prices: { PRICE_4: { sellingPriceSen: 459000, pwpPriceSen: 249000 } } as PosTierPrices },
  sku('mfg-demo-aria-q', 'ARIA-(Q)', 'ARIA BEDFRAME QUEEN', 'BEDFRAME', 2, 299000, 'Q', 149000),
  sku('mfg-demo-aria-sk', 'ARIA-(SK)', 'ARIA BEDFRAME 200X200CM', 'BEDFRAME', 2, 399000, 'SK'),
  sku('mfg-demo-protector-k', 'PROTECTOR-K', 'King waterproof mattress protector', 'ACCESSORY', 3, 15900),
  sku('mfg-demo-protector-q', 'PROTECTOR-Q', 'Queen waterproof mattress protector', 'ACCESSORY', 4, 15900),
  sku('mfg-demo-pillow', 'CONTOUR-PILLOW', 'Contour pillow', 'ACCESSORY', 5, 9900),
  sku('mfg-demo-back-cushion', 'DEMO-BC', 'Back cushion', 'FABRIC_ACCESSORY', 6, 13500),
  sku('mfg-demo-sand-back', 'DEMO-SB', 'Sand back', 'FABRIC_ACCESSORY', 7, 16050),
  sku('mfg-demo-arm', 'DEMO-AR', 'Arm rest', 'FABRIC_ACCESSORY', 8, 8000),
  ...lengthCodes.map((code, i) => ({ ...sku(`mfg-demo-linea-${i}`, `LINEA-${code}`, `LINEA ${code}`, 'SOFA', 9, lengthPrices[i]!), seat_height_prices: ['24', '28'].map((height) => ({ height, tier: 'PRICE_2', sellingPriceSen: lengthPrices[i]! })) })),
  sku('mfg-demo-square-pillow', 'DEMO-SP', 'Square pillow', 'FABRIC_ACCESSORY', 10, 3950),
  { ...sku('mfg-demo-throw', 'DEMO-TB', 'Throw blanket', 'ACCESSORY', 11, 12900), pos_active: false },
  { ...sku('mfg-demo-long-pillow', 'DEMO-LP', 'Long pillow (12"x24")', 'FABRIC_ACCESSORY', 12, 9500), pos_active: false },
  // No flat price, as on live: a sofa module is priced by seat size only.
  ...Object.entries(nordaPrices).map(([code, bySeat], i) => ({ ...sku(`mfg-demo-norda-${i}`, `NORDA-${code}`, `NORDA ${code}`, 'SOFA', 13, 0), seat_height_prices: Object.entries(bySeat).map(([height, sellingPriceSen]) => ({ height, tier: 'PRICE_2', sellingPriceSen })) })),
];
export const categories = [['sofa', 'Sofas', 'sofa'], ['mattress', 'Mattresses', 'bed-double'], ['bedframe', 'Bedframes', 'bed'], ['accessory', 'Accessories', 'package']].map(([id, label, icon], sortOrder) => ({ id, label, icon, tbc: false, sortOrder }));
export const fabrics = [['CG', 'CG', 'PRICE_1'], ['EZ', 'EZ', 'PRICE_2'], ['BF', 'BF', 'PRICE_1'], ['LHL', 'NAPPA-HL', 'PRICE_1'], ['LFL', 'NAPPA-FL', 'PRICE_1']].map(([id, label, tier], sortOrder) => ({ id, label, tier: 'standard', defaultSurcharge: 0, active: true, sortOrder, sofaTier: tier, bedframeTier: tier }));
const colours = ['#e5dfd1', '#c5b9a8', '#8c9291', '#5e6565', '#a39883', '#e6ddd0', '#b8c4b7', '#8b9ea1', '#b7aa9f', '#6e7674', '#747578', '#444c53'];
export const fabricColours = Object.entries(fabricCodes).flatMap(([fabricId, codes]) => codes.map((colourId, sortOrder) => ({ fabricId, colourId, label: ['Pearl', 'Sand', 'Stone', 'Grey'][sortOrder % 4], swatchHex: colours[sortOrder % colours.length], active: true, sortOrder })));
const option = (value: string, sellingPriceSen = 0) => ({ value, sellingPriceSen, priceSen: 0, active: true });
export const maintenance = {
  gaps, legHeights: legs.map((v) => option(v)), divanHeights: divans.map((v) => option(v, Math.max(0, Number(v) - 8) / 2 * 12500)), totalHeights: [], specials: [], sofaSpecials: [], sofaLegHeights: [option('6')],
  // As many as production lists, and in its order: a screen that cannot fit them
  // all shows it here. The Models still sell 24 and 28.
  sofaSizes: ['24', '26', '28', '30', '32', '35', '37', 'Flat', 'DEFAULT', '25', '33', '36', '43', '20'],
  // The master pool also carries the chaise ends, so the Marketing component
  // builder shows its 1-Seater / 2-Seater / Chaise groups. No fixture Model
  // ticks them, so the configurator's own palette is unchanged. LINEA's
  // length codes carry a description and no photo, as production's 8210
  // rows do, so their art comes from the bundled seed.
  sofaCompartments: [...moduleCodes, 'L(LHF)', 'L(RHF)', ...lengthCodes], mattressSizes: ['Q', 'K', 'SK'], bedframeSizes: ['Q', 'K', 'SK'], brandings: ['2990'], supplierCategories: [],
  sofaCompartmentMeta: Object.fromEntries([
    ...moduleCodes.map((code) => [code, { description: code === 'CNR' ? 'Corner' : code === 'STOOL' ? 'Ottoman' : code }]),
    ...lengthCodes.map((code) => [code, { description: 'SOFA LINEA' }]),
  ]),
};
/** Without the 200 × 200, as Houzs sends it: withSuperKing (lib/queries.ts) adds it. */
export const sizeLibrary = [{ id: 'queen', label: 'Queen', widthCm: 152, lengthCm: 190, sortOrder: 0 }, { id: 'king', label: 'King', widthCm: 183, lengthCm: 190, sortOrder: 1 }];
const booqitCombos = [
  { id: 'demo-combo-corner', label: '1B(LHF) + CNR + 2A(RHF)', modules: [['1B(LHF)'], ['CNR'], ['2A(RHF)']], tierPrices: { PRICE_4: { sellingPricesByHeight: { '24': 549000, '28': 549000 }, pwpPricesByHeight: {} } } },
  { id: 'demo-combo-straight', label: '1A(LHF) + 1NA + 1A(RHF)', modules: [['1A(LHF)'], ['1NA'], ['1A(RHF)']] },
].map((c) => ({ ...c, baseModel: 'BOOQIT', tier: 'PRICE_2' as const, customerId: null, pricesByHeight: {}, sellingPricesByHeight: { '24': 299000, '28': 299000 }, pwpPricesByHeight: { '24': 199000, '28': 199000 }, effectiveFrom: '2020-01-01', deletedAt: null, notes: '', createdAt: timestamp, updatedAt: timestamp, createdBy: null }));
/** NORDA's 1A + 2A, priced together at 26" and not one by one. */
export const combos = [...booqitCombos, {
  ...booqitCombos[1]!, id: 'demo-combo-norda', label: 'NORDA 1A + 2A', baseModel: 'NORDA',
  modules: [['1A(LHF)', '1A(RHF)'], ['2A(LHF)', '2A(RHF)']], sellingPricesByHeight: { '26': 349000 }, pwpPricesByHeight: {},
}];
export const quickPicks = booqitCombos.map((c, sortOrder) => ({ id: `pick-${c.id}`, baseModel: 'BOOQIT', label: c.label, modules: c.modules, depth: '28', sortOrder, createdAt: timestamp, createdBy: null }));
export const specialAddons = [
  ['SOFA-FULL', 'Sofa Full Fabric', 25000, 'SOFA'], ['PACK-BACK', 'Separate Backrest Packing', 25000, 'SOFA'],
  ['DIVAN-COVER', 'Divan Fully Cover', 12500, 'BEDFRAME'], ['HB-COVER', 'HB Fully Cover', 12500, 'BEDFRAME'],
  ['DRAWER-L', 'Left Drawer', 25000, 'BEDFRAME'], ['DRAWER-R', 'Right Drawer', 25000, 'BEDFRAME'], ['DRAWER-F', 'Front Drawer', 25000, 'BEDFRAME'], ['HB-STRAIGHT', 'HB Straight', 25000, 'BEDFRAME'],
].map(([code, label, sellingPriceSen, category], sortOrder) => ({ id: `demo-special-${code}`, code, label, sellingPriceSen, soDescription: label, costPriceSen: 0, categories: [category], optionGroups: [],
  // Detect by compartment: full fabric costs more on a sofa with a corner.
  compartmentPrices: code === 'SOFA-FULL' ? [{ compartment: 'CNR', sellingPriceSen: 40000 }] : [],
  active: true, sortOrder }));
export const addons = [
  { id: 'dispose-mattress', label: 'Dispose old mattress', description: 'Remove one old mattress', price: 100, kind: 'qty', serviceSku: 'SVC-DISPOSE-MATTRESS', perFloorItem: null },
  { id: 'dispose-bedframe', label: 'Dispose old bedframe', description: 'Remove one old bedframe', price: 100, kind: 'qty', serviceSku: 'SVC-DISPOSE-BEDFRAME', perFloorItem: null },
  { id: 'lift-carry', label: 'Staircase carry', description: 'First 2 floors included', price: 0, kind: 'floors_items', serviceSku: 'SVC-LIFT-CARRY', perFloorItem: 100 },
].map((a, sortOrder) => ({ ...a, icon: 'package', category: 'service', unit: 'item', defaultQty: 1, stock: null, enabled: true, showAtHandover: true, sortOrder }));
export const deliveryFees = { baseFee: 250, crossCategoryFee: 125, mattressBedframeLeadDays: 14, sofaLeadDays: 30 };
export const tierFees = { sofaTier2Delta: 125, sofaTier3Delta: 250, bedframeTier2Delta: 125, bedframeTier3Delta: 250 };
export const modelGifts = [{ modelId: 'demo-model-akka', modelName: 'AKKA-FIRM', modelCode: 'AKKA-FIRM', category: 'MATTRESS', updatedAt: timestamp, gifts: [
  { giftProductId: 'mfg-demo-protector-k', qty: 1, campaignName: 'Sleep essentials', condition: { scope: 'variant' as const, sizeCodes: ['K'] } },
  { giftProductId: 'mfg-demo-protector-q', qty: 1, campaignName: 'Sleep essentials', condition: { scope: 'variant' as const, sizeCodes: ['Q'] } },
  { giftProductId: 'mfg-demo-pillow', qty: 2, campaignName: 'Sleep essentials' },
] }];
export const pwpRules = [{ id: 'demo-pwp-rule', triggerCategory: 'MATTRESS', triggerEligibleModelIds: ['demo-model-akka'], triggerComboIds: [], triggerSizeCodes: [], triggerCompartments: [], rewardCategory: 'BEDFRAME', eligibleRewardModelIds: ['demo-model-aria'], rewardComboIds: [], rewardSizeCodes: [], rewardCompartments: [], qtyPerTrigger: 1, type: 'pwp', active: true, createdAt: timestamp, updatedAt: timestamp }];
export const demoPwp = { code: DEMO_PWP_CODE, ruleId: 'demo-pwp-rule', rewardCategory: 'BEDFRAME', eligibleRewardModelIds: ['demo-model-aria'], rewardComboIds: [], type: 'pwp', status: 'AVAILABLE', cartLineKey: null as string | null, triggerItemCode: null as string | null, sourceDocNo: null as string | null, customerId: null as string | null };
export const demoRewardCodes = [demoPwp,
  { ...demoPwp, code: 'PWP-DEMO-SOFA', ruleId: 'demo-pwp-sofa-rule', rewardCategory: 'SOFA', eligibleRewardModelIds: ['demo-model-booqit'], rewardComboIds: booqitCombos.map((c) => c.id) },
  { ...demoPwp, code: 'PROMO-DEMO-MATT', ruleId: 'demo-promo-rule', rewardCategory: 'MATTRESS', eligibleRewardModelIds: ['demo-model-akka'], type: 'promo' },
];
export const freeItemCampaigns = [{ id: 'demo-free-pillow', name: 'Demo complimentary sleep accessory', active: true, maxFreeQty: 2, eligible: models.filter((m) => m.category === 'ACCESSORY').map((m) => ({ scope: 'model' as const, modelId: m.id })) }];
const dropdowns: Record<string, string[]> = { customer_type: ['NEW', 'EXISTING'], building_type: ['Condo', 'Landed', 'Apartment'], relationship: ['Spouse', 'Parent', 'Sibling', 'Friend'], payment_method: ['Cash', 'Merchant', 'Online', 'Installment'], payment_merchant: ['GHL', 'MBB', 'PBB', 'HLB'], online_type: ['Bank Transfer', 'TNG', 'Cheque'], installment_plan: ['One-off', '3 months', '6 months', '12 months'], venue: ['Demo Showroom'] };
export const dropdownOptions = Object.fromEntries(Object.entries(dropdowns).map(([category, values]) => [category, values.map((value, sortOrder) => ({ id: `demo-${category}-${sortOrder}`, category, value, label: value === 'Online' ? 'Bank transfer' : value, active: true, sortOrder }))]));
export const venues = [
  { id: 'demo-venue', name: 'Demo Showroom', address: '1 Demo Lane, 47300 Petaling Jaya, Selangor', city: 'Petaling Jaya', state: 'Selangor', active: true, created_at: timestamp },
  { id: 'demo-venue-atrium', name: 'Demo Mall Atrium', address: 'Ground floor atrium, 47500 Subang Jaya, Selangor', city: 'Subang Jaya', state: 'Selangor', active: true, created_at: timestamp },
];
/* A fictional roadshow, running around the day the simulation loads. An order
   sold at its venue is linked to it, as Houzs's fair link does on create. */
const myDay = (offsetDays: number) => new Date(Date.now() + 8 * 3_600_000 + offsetDays * 86_400_000).toISOString().slice(0, 10);
export const demoEvents = [
  { projectId: 9001, venue: 'Demo Mall Atrium', organizer: 'Demo Home Fair', solo: false, brand: '2990', startDate: myDay(-2), endDate: myDay(7) },
];
export const localities = [{ state: 'Selangor', city: 'Petaling Jaya', postcode: '47300' }, { state: 'Selangor', city: 'Shah Alam', postcode: '40000' }, { state: 'Kuala Lumpur', city: 'Kuala Lumpur', postcode: '50000' }, { state: 'Johor', city: 'Johor Bahru', postcode: '80000' }, { state: 'Pulau Pinang', city: 'George Town', postcode: '10000' }];
export const demoCustomer = { debtorName: 'Demo Customer', phone: '+60120000000', email: 'demo@example.test', customerType: 'NEW', address1: '1 Demo Lane', address2: '', city: 'Petaling Jaya', postcode: '47300', customerState: 'Selangor', buildingType: 'Landed', emergencyContactName: 'Demo Contact', emergencyContactPhone: '+60120000001', emergencyContactRelationship: 'Spouse', customerId: 'demo-customer', race: 'Chinese', birthday: '1990-01-01', gender: 'Male', lastDocNo: 'DEMO-SO-0000', lastOrderAt: timestamp };
export const campaigns = [{ id: 'demo-home-100', name: 'DEMO HOME RM100', valueCenti: 10000, stockTotal: 100, stockUsed: 0, remaining: 100, minPurchaseQty: 1, maxPerOrder: 1, terms: 'Local demonstration voucher. RM100 off eligible products.', active: true, createdAt: timestamp, updatedAt: timestamp }];
