import { describe, it, expect, vi } from 'vitest';

// supabase singleton reads VITE_SUPABASE_URL/KEY at module load — mock it so
// the marshalling helpers under test can be imported in a bare vitest env.
// The mutation itself isn't covered by this suite (network-dependent); we
// exercise only the pure cart→SO-item transforms.
vi.mock('./supabase', () => ({ supabase: { auth: { getSession: vi.fn() } } }));

import { cartLineToSoItem, cartLinesToSoItems, pickSoItemCode, pickSoSkuName, describePosHandoffError, buildDeliveryFeeCartInputs, posHandoffIdempotencyKey, soProcessingDatePayload } from './pos-handover-so';
import { sofaAccessoryConfig, type CartLine, type CartConfig } from '../state/cart';
import type { CatalogProduct, SpecialDeliveryFeeRow } from './queries';

const product = (over: Partial<CatalogProduct> = {}): CatalogProduct => ({
  id: 'prod-1',
  sku: 'SKU-001',
  name: 'Tanah Modular Sofa',
  detail: null,
  size_display: null,
  img_key: null,
  thumb_key: null,
  pricing_kind: 'sofa_build',
  flat_price: null,
  recliner_upgrade_price: null,
  stock: 0,
  low_at: 0,
  visible: true,
  category: { id: 'sofa', label: 'Sofa', icon: 'sofa', tbc: false },
  series: null,
  ...over,
});

describe('cartLineToSoItem — Sofa Accessory', () => {
  const accessory = (over: Partial<CartConfig> = {}): CartLine => ({
    key: 'cfg-sofa~m-bc06~CG~CG-002',
    qty: 2,
    config: {
      kind: 'flat',
      productId: 'mfg-bc06',
      productName: 'BACK CUSHION 06',
      category: 'FABRIC_ACCESSORY',
      modelId: 'm-bc06',
      accessoryOfKey: 'cfg-sofa',
      accessoryPerSofa: 2,
      fabricId: 'CG',
      fabricLabel: 'CG',
      colourId: 'CG-002',
      colourLabel: 'Sand',
      colourHex: '#c5b9a8',
      total: 135.35,
      summary: 'Sofa accessory · CG / Sand',
      ...over,
    } as CartConfig,
  });

  it('books Houzs\'s own group, the exact sen price and only the fabric keys', () => {
    const item = cartLineToSoItem(accessory(), new Map(), 'BC06');
    expect(item.itemCode).toBe('BC06');
    expect(item.itemGroup).toBe('fabric_accessory');
    expect(item.qty).toBe(2);
    expect(item.unitPriceCenti).toBe(13535);
    expect(item.variants).toEqual({
      fabricId: 'CG', fabricLabel: 'CG', colourId: 'CG-002', fabricCode: 'CG-002', colourLabel: 'Sand', colourHex: '#c5b9a8',
    });
  });

  it('keeps the colour open (KIV) when the sofa has only a series', () => {
    const item = cartLineToSoItem(accessory({ colourId: undefined, colourLabel: undefined, colourHex: undefined } as Partial<CartConfig>), new Map(), 'BC06');
    expect(item.variants).toEqual({ fabricId: 'CG', fabricLabel: 'CG' });
  });

  it('links combo pieces even with fabric pending without sending a trusted free-price marker', () => {
    const item = cartLineToSoItem(accessory({
      accessoryPieceIds: ['piece-1', 'piece-2'], accessoryIncludedInCombo: true,
      total: 0, fabricId: undefined, fabricLabel: undefined, colourId: undefined,
      colourLabel: undefined, colourHex: undefined,
    }), new Map(), 'BC06');
    expect(item.unitPriceSen).toBe(0);
    expect(item.variants).toEqual({ sofaAccessoryOfKey: 'cfg-sofa', sofaAccessoryPieceIds: ['piece-1', 'piece-2'] });
  });

  it('sends the parent piece identities and attachments for authoritative combo verification', () => {
    const item = cartLineToSoItem({ key: 'cfg-sofa', qty: 2, config: {
      kind: 'sofa', productId: 'sofa', productName: 'Sofa', total: 2990, summary: '',
      cells: [{ id: 'c', moduleId: '7FT', x: 0, y: 0, rot: 0 }],
      accessories: [{ id: 'piece-1', modelId: 'bc06', cellId: 'c', slot: 0 }],
    } }, new Map(), '8210-7FT');
    expect(item.cartLineKey).toBe('cfg-sofa');
    expect(item.variants?.sofaAccessories).toEqual([{ id: 'piece-1', modelId: 'bc06', cellId: 'c' }]);
  });

  it('books a piece sold on its own the same way — its own qty, its fabric, the price to the sen', () => {
    const line: CartLine = {
      key: 'cfg-pillow',
      qty: 3,
      config: sofaAccessoryConfig({
        modelId: 'm-sp', productId: 'mfg-sp', name: 'SOFA SQUARE PILLOW-M', unitPriceSen: 3950,
        fabric: { fabricId: 'CG', colourId: 'CG-004', fabricLabel: 'CG', colourLabel: 'CG-004 Grey', colourHex: null },
      }),
    };
    const item = cartLineToSoItem(line, new Map(), 'SQUARE PILLOW-M');
    expect([item.itemGroup, item.qty, item.unitPriceCenti]).toEqual(['fabric_accessory', 3, 3950]);
    expect(item.variants).toEqual({ fabricId: 'CG', fabricLabel: 'CG', colourId: 'CG-004', fabricCode: 'CG-004', colourLabel: 'CG-004 Grey' });
    // fabric to confirm: no fabric keys at all, the Fabrics axis stays open
    const unpicked = { ...line, config: sofaAccessoryConfig({ modelId: 'm-sp', productId: 'mfg-sp', name: 'SOFA SQUARE PILLOW-M', unitPriceSen: 3950, fabric: null }) };
    expect(cartLineToSoItem(unpicked, new Map(), 'SQUARE PILLOW-M').variants).toBeNull();
  });
});

describe('cartLineToSoItem', () => {
  it('maps a sofa Quick-Pick (bundleId) line', () => {
    const line: CartLine = {
      key: 'cfg-abc',
      qty: 1,
      config: {
        kind: 'sofa',
        productId: 'prod-1',
        productName: 'Tanah Modular Sofa',
        bundleId: 'bundle-3l',
        depth: '39',
        fabricId: 'fab-velvet',
        fabricLabel: 'Velvet',
        colourId: 'clr-sand',
        colourLabel: 'Sand',
        colourHex: '#D2B48C',
        total: 5980,
        summary: '3+L · Bundle · Velvet/Sand',
      },
    };
    const items = cartLinesToSoItems([line], [product()]);
    expect(items).toHaveLength(1);
    const item = items[0]!;
    expect(item.itemCode).toBe('SKU-001');
    expect(item.itemGroup).toBe('sofa');
    expect(item.qty).toBe(1);
    // Whole-MYR → sen
    expect(item.unitPriceCenti).toBe(598000);
    expect(item.discountCenti).toBe(0);
    expect(item.variants).toMatchObject({
      bundleId: 'bundle-3l',
      fabricLabel: 'Velvet',
      colourLabel: 'Sand',
      summary: '3+L · Bundle · Velvet/Sand',
    });
  });

  /* Campaign voucher shares (migration 0212) ride in on discountCenti, keyed by
     cart line key. Omitting the map must leave every line at 0 — the TBC-probe
     caller in Handover.tsx relies on that, and it was the hardcoded behaviour
     before vouchers existed. */
  it('applies a voucher share to the matching cart line only', () => {
    const line: CartLine = {
      key: 'cfg-a',
      qty: 1,
      config: {
        kind: 'flat', productId: 'p1', productName: 'Accessory', total: 500, summary: 'Accessory',
      } as CartLine['config'],
    };
    const other: CartLine = { ...line, key: 'cfg-b' };

    const items = cartLinesToSoItems([line, other], [product()], undefined, { 'cfg-a': 12_345 });
    expect(items[0]!.discountCenti).toBe(12_345);
    expect(items[1]!.discountCenti).toBe(0);
  });

  it('leaves every line at 0 when no voucher map is passed', () => {
    const line: CartLine = {
      key: 'cfg-a',
      qty: 1,
      config: {
        kind: 'flat', productId: 'p1', productName: 'Accessory', total: 500, summary: 'Accessory',
      } as CartLine['config'],
    };
    expect(cartLinesToSoItems([line], [product()])[0]!.discountCenti).toBe(0);
  });

  // Fabric optional at Add-to-Cart (Loo 2026-06-11) — a sofa line whose
  // customer hasn't confirmed the fabric serializes WITHOUT fabricId /
  // fabricCode / colourId, so the SO lands with the fabric axis open and the
  // Processing-date 409 gate (so-variant-rule) holds it until it's filled.
  it('sofa without fabric (confirm later) omits fabric keys from variants', () => {
    const line: CartLine = {
      key: 'cfg-nofab',
      qty: 1,
      config: {
        kind: 'sofa',
        productId: 'prod-1',
        productName: 'Tanah Modular Sofa',
        bundleId: 'bundle-3l',
        depth: '39',
        total: 5980,
        summary: '3+L · Bundle',
      },
    };
    const item = cartLinesToSoItems([line], [product()])[0]!;
    expect(item.itemGroup).toBe('sofa');
    expect(item.variants).toMatchObject({ bundleId: 'bundle-3l', depth: '39' });
    expect(item.variants).not.toHaveProperty('fabricId');
    expect(item.variants).not.toHaveProperty('fabricCode');
    expect(item.variants).not.toHaveProperty('colourId');
  });

  // Colour KIV (Loo 2026-06-12) — the customer commits to the fabric SERIES
  // (the tier add-on is already in the line total) but confirms the colour
  // later. The SO line must carry fabricId/fabricLabel (the server prices the
  // tier Δ from fabricId) and NO colourId/fabricCode, so so-variant-rule keeps
  // the Fabrics axis open until the My-orders fill-in.
  it('sofa with fabric committed but colour KIV sends fabricId without fabricCode', () => {
    const line: CartLine = {
      key: 'cfg-kiv',
      qty: 1,
      config: {
        kind: 'sofa',
        productId: 'prod-1',
        productName: 'Tanah Modular Sofa',
        bundleId: 'bundle-3l',
        depth: '39',
        fabricId: 'fab-ez',
        fabricLabel: 'EZ',
        fabricTierDelta: 125,
        total: 6105,
        summary: '3+L · Bundle · EZ/Colour KIV',
      },
    };
    const item = cartLinesToSoItems([line], [product()])[0]!;
    expect(item.variants).toMatchObject({ fabricId: 'fab-ez', fabricLabel: 'EZ' });
    expect(item.variants).not.toHaveProperty('fabricCode');
    expect(item.variants).not.toHaveProperty('colourId');
    expect(item.variants).not.toHaveProperty('colourLabel');
  });

  // Delivery-fee fix (2026-06-03): a mattress size line must classify as
  // 'mattress' from its own config.category even when the catalog is empty
  // (production `products` is empty + the size SKU id isn't a catalog card).
  // Previously it fell to 'others' → 0 delivery fee + wrong revenue bucket.
  it('classifies a mattress size line from config.category with an empty catalog', () => {
    const line: CartLine = {
      key: 'cfg-matt',
      qty: 1,
      config: {
        kind: 'size',
        productId: 'mfg-akka-k',
        productName: '2990 AKKA-FIRM MATTRESS (King)',
        sizeId: 'king',
        modelId: 'model-akka',
        category: 'MATTRESS',
        total: 2990,
        summary: 'King',
      },
    };
    expect(cartLinesToSoItems([line], [])[0]!.itemGroup).toBe('mattress');
  });

  it('defaults an unclassifiable size line to mattress', () => {
    const line: CartLine = {
      key: 'cfg-size-bare',
      qty: 1,
      config: { kind: 'size', productId: 'x', productName: 'X', sizeId: 'queen', total: 1000, summary: 'Queen' },
    };
    expect(cartLinesToSoItems([line], [])[0]!.itemGroup).toBe('mattress');
  });

  it('maps a sofa Custom Build (cells) line — cells + depth survive', () => {
    const line: CartLine = {
      key: 'cfg-cells',
      qty: 2,
      config: {
        kind: 'sofa',
        productId: 'prod-1',
        productName: 'Tanah Modular Sofa',
        cells: [
          { id: 'cell-1', label: '1A(LHF)', x: 0, y: 0 } as any,
          { id: 'cell-2', label: '2A(RHF)', x: 1, y: 0 } as any,
        ],
        depth: '39',
        seatUpgradeLabel: 'Power recliner',
        seatUpgradeFootrest: true,
        total: 7980,
        summary: '1A(LHF) + 2A(RHF)',
      },
    };
    const items = cartLinesToSoItems([line], [product()]);
    expect(items[0]!.variants).toMatchObject({
      depth: '39',
      seatUpgradeLabel: 'Power recliner',
      seatUpgradeFootrest: true,
    });
    expect((items[0]!.variants as any).cells).toHaveLength(2);
  });

  it('sofa description = Model name + compartment codes, ordered left-to-right', () => {
    const sofa = product({ id: 'sofa-1', name: 'Lyyar' });
    const line: CartLine = {
      key: 'cfg-codes',
      qty: 1,
      config: {
        kind: 'sofa',
        productId: 'sofa-1',
        productName: 'Lyyar',
        // intentionally out of order — must sort by x (then y)
        cells: [
          { moduleId: '2A(RHF)', x: 2, y: 0, rot: 0 } as any,
          { moduleId: '1A(LHF)', x: 0, y: 0, rot: 0 } as any,
          { moduleId: '1NA', x: 1, y: 0, rot: 0 } as any,
        ],
        depth: '24',
        total: 5980,
        summary: '',
      },
    };
    const item = cartLineToSoItem(line, new Map([['sofa-1', sofa]]));
    expect(item.description).toBe('Lyyar · 1A(LHF) + 1NA + 2A(RHF)');
  });

  it('sofa with no cells (bundle preset) keeps just the Model name', () => {
    const sofa = product({ id: 'sofa-2', name: 'Annsa' });
    const line: CartLine = {
      key: 'cfg-bundle',
      qty: 1,
      config: { kind: 'sofa', productId: 'sofa-2', productName: 'Annsa', bundleId: 'b-3L', total: 4990, summary: '3+L' },
    };
    const item = cartLineToSoItem(line, new Map([['sofa-2', sofa]]));
    expect(item.description).toBe('Annsa');
  });

  it('maps a bedframe line — all variant labels snapshot', () => {
    const bedframeProduct = product({
      id: 'prod-bf',
      sku: 'BF-001',
      name: 'Rumah Bedframe',
      pricing_kind: 'bedframe_build',
      category: { id: 'bedframe', label: 'Bedframe', icon: 'bed', tbc: false },
    });
    const line: CartLine = {
      key: 'cfg-bf',
      qty: 1,
      config: {
        kind: 'bedframe',
        productId: 'prod-bf',
        productName: 'Rumah Bedframe',
        sizeId: 'size-queen',
        colourId: 'clr-sand',
        colourLabel: 'Sand',
        colourHex: '#D2B48C',
        gapId: 'gap-6',
        gapLabel: '6"',
        legHeightId: 'leg-4',
        legHeightLabel: '4"',
        divanHeightId: 'divan-8',
        divanHeightLabel: '8"',
        totalHeightId: 'th-12',
        totalHeightLabel: '12"',
        specialIds: ['special-power-outlet'],
        specialLabels: ['Power outlet'],
        total: 3990,
        summary: 'Queen · Sand · Gap 6" · Leg 4"',
      },
    };
    const item = cartLineToSoItem(line, new Map([[bedframeProduct.id, bedframeProduct]]));
    expect(item.itemCode).toBe('BF-001');
    expect(item.itemGroup).toBe('bedframe');
    expect(item.unitPriceCenti).toBe(399000);
    expect(item.variants).toMatchObject({
      sizeId: 'size-queen',
      colourLabel: 'Sand',
      legHeightLabel: '4"',
      gapLabel: '6"',
      divanHeightLabel: '8"',
      totalHeightLabel: '12"',
      specialLabels: ['Power outlet'],
    });
    // The server validates + prices height/gap variants by their human LABEL
    // (`4"`), not the slug id (`leg-4`). Sending the id 409'd as
    // variant_not_allowed on Models with a restricted leg/divan/total pool.
    expect(item.variants).toMatchObject({
      legHeight: '4"',
      divanHeight: '8"',
      totalHeight: '12"',
      gap: '6"',
    });
  });

  // Fabric optional at Add-to-Cart (Loo 2026-06-11, same as sofa) — a bedframe
  // line whose customer hasn't confirmed the fabric serializes WITHOUT
  // colourId / fabricId / fabricCode, so the SO lands with the fabric axis
  // open and the Processing-date 409 gate (so-variant-rule) holds it.
  it('bedframe without fabric (confirm later) omits fabric keys from variants', () => {
    const line: CartLine = {
      key: 'cfg-bf-nofab',
      qty: 1,
      config: {
        kind: 'bedframe',
        productId: 'prod-bf',
        productName: 'Rumah Bedframe',
        sizeId: 'size-queen',
        gapId: 'gap-6',
        gapLabel: '6"',
        legHeightId: 'leg-4',
        legHeightLabel: '4"',
        divanHeightId: 'divan-8',
        divanHeightLabel: '8"',
        total: 3990,
        summary: 'Queen · Gap 6" · Leg 4"',
      },
    };
    const item = cartLinesToSoItems([line], [])[0]!;
    expect(item.itemGroup).toBe('bedframe');
    expect(item.variants).toMatchObject({ sizeId: 'size-queen', legHeight: '4"', gap: '6"' });
    expect(item.variants).not.toHaveProperty('colourId');
    expect(item.variants).not.toHaveProperty('fabricId');
    expect(item.variants).not.toHaveProperty('fabricCode');
  });

  // Colour KIV (Loo 2026-06-12, same as sofa) — fabric SERIES committed (tier
  // Δ charged even on an Included tier, in case the pick later moves to a paid
  // one), colour confirmed later: fabricId/fabricLabel ride, colour keys stay
  // off so the Fabrics axis remains open for the My-orders fill-in.
  it('bedframe with fabric committed but colour KIV sends fabricId without fabricCode', () => {
    const line: CartLine = {
      key: 'cfg-bf-kiv',
      qty: 1,
      config: {
        kind: 'bedframe',
        productId: 'prod-bf',
        productName: 'Rumah Bedframe',
        sizeId: 'size-queen',
        fabricId: 'fab-bf',
        fabricLabel: 'BF',
        fabricTierDelta: 0,
        legHeightId: 'leg-4',
        legHeightLabel: '4"',
        total: 3990,
        summary: 'Queen · BF · Colour KIV · Leg 4"',
      },
    };
    const item = cartLinesToSoItems([line], [])[0]!;
    expect(item.itemGroup).toBe('bedframe');
    expect(item.variants).toMatchObject({ fabricId: 'fab-bf', fabricLabel: 'BF', legHeight: '4"' });
    expect(item.variants).not.toHaveProperty('colourId');
    expect(item.variants).not.toHaveProperty('colourLabel');
    expect(item.variants).not.toHaveProperty('fabricCode');
  });

  // Everything-TBC (Loo 2026-06-11): gap / leg / divan may also be confirmed
  // later. A bedframe line carrying only its size serializes with just sizeId
  // (+ summary) - every dimension axis stays open for so-variant-rule to gate.
  it('bedframe with all dimensions TBC serializes with only sizeId', () => {
    const line: CartLine = {
      key: 'cfg-bf-all-tbc',
      qty: 1,
      config: {
        kind: 'bedframe',
        productId: 'prod-bf',
        productName: 'Rumah Bedframe',
        sizeId: 'size-queen',
        total: 3990,
        summary: 'Queen',
      },
    };
    const item = cartLinesToSoItems([line], [])[0]!;
    expect(item.itemGroup).toBe('bedframe');
    expect(item.variants).toMatchObject({ sizeId: 'size-queen' });
    for (const k of ['legHeight', 'legHeightLabel', 'gap', 'divanHeight', 'colourId', 'fabricCode']) {
      expect(item.variants).not.toHaveProperty(k);
    }
  });

  it('maps a size-priced mattress line', () => {
    const matt = product({
      id: 'prod-matt',
      sku: 'MAT-001',
      name: 'Petang Mattress',
      pricing_kind: 'size_variants',
      category: { id: 'mattress', label: 'Mattress', icon: 'mattress', tbc: false },
    });
    const line: CartLine = {
      key: 'cfg-matt',
      qty: 1,
      config: {
        kind: 'size',
        productId: 'prod-matt',
        productName: 'Petang Mattress',
        sizeId: 'size-queen',
        total: 2990,
        summary: 'Queen',
        addonExtras: [{ addonId: 'addon-pillow', qty: 2 }],
      },
    };
    const item = cartLineToSoItem(line, new Map([[matt.id, matt]]));
    expect(item.itemCode).toBe('MAT-001');
    expect(item.itemGroup).toBe('mattress');
    expect(item.variants).toMatchObject({
      sizeId: 'size-queen',
      addonExtras: [{ addonId: 'addon-pillow', qty: 2 }],
    });
  });

  it('maps a flat product line — variants is null', () => {
    const flat = product({
      id: 'prod-flat',
      sku: 'FLAT-001',
      name: 'Accessory',
      pricing_kind: 'flat',
      flat_price: 99,
      category: { id: 'accessory', label: 'Accessory', icon: 'box', tbc: false },
    });
    const line: CartLine = {
      key: 'cfg-flat',
      qty: 3,
      config: {
        kind: 'flat',
        productId: 'prod-flat',
        productName: 'Accessory',
        total: 99,
        summary: 'Flat price',
      },
    };
    const item = cartLineToSoItem(line, new Map([[flat.id, flat]]));
    expect(item.itemCode).toBe('FLAT-001');
    expect(item.itemGroup).toBe('accessory');
    expect(item.qty).toBe(3);
    expect(item.unitPriceCenti).toBe(9900);
    expect(item.variants).toBeNull();
  });

  it('falls back to productId + name when the catalog row is missing', () => {
    const line: CartLine = {
      key: 'cfg-orphan',
      qty: 1,
      config: {
        kind: 'flat',
        productId: 'prod-missing',
        productName: 'Orphan Item',
        total: 100,
        summary: '',
      },
    };
    const item = cartLineToSoItem(line, new Map());
    expect(item.itemCode).toBe('prod-missing');
    expect(item.description).toBe('Orphan Item');
    expect(item.itemGroup).toBe('others');
  });
});

describe('cartLinesToSoItems', () => {
  it('returns an empty array for an empty cart', () => {
    expect(cartLinesToSoItems([], [])).toEqual([]);
  });

  it('preserves line ordering', () => {
    const p1 = product({ id: 'p1', sku: 'SKU-1' });
    const p2 = product({
      id: 'p2',
      sku: 'SKU-2',
      category: { id: 'bedframe', label: 'Bedframe', icon: 'bed', tbc: false },
    });
    const lines: CartLine[] = [
      {
        key: 'k1',
        qty: 1,
        config: { kind: 'flat', productId: 'p1', productName: 'A', total: 10, summary: '' },
      },
      {
        key: 'k2',
        qty: 2,
        config: { kind: 'flat', productId: 'p2', productName: 'B', total: 20, summary: '' },
      },
    ];
    const items = cartLinesToSoItems(lines, [p1, p2]);
    expect(items.map((i) => i.itemCode)).toEqual(['SKU-1', 'SKU-2']);
  });

  it('books the resolved mfg code when a resolution is supplied', () => {
    const lines: CartLine[] = [
      {
        key: 'k1',
        qty: 1,
        config: { kind: 'size', productId: 'mfg-akkafirm', productName: 'Akka Firm', sizeId: 'king', total: 2990, summary: 'King' },
      },
    ];
    const resolution = {
      codeByKey: new Map([['k1', '2990 AKKA-FIRM MATT (K)']]),
      skuNameByKey: new Map<string, string>(),
      modelNameByKey: new Map<string, string>(),
    };
    const items = cartLinesToSoItems(lines, [], resolution);
    expect(items[0]!.itemCode).toBe('2990 AKKA-FIRM MATT (K)');
  });

  it('a size line describes the SKU it books, not the lead SKU the cart snapshotted', () => {
    // The 2026-08-03 bug (2990-PO-2608-005): the catalog card is the K row, so
    // the cart snapshots the King name while sizeId says Queen. itemCode was
    // re-resolved per size, description was not — every non-King line printed
    // King dimensions all the way to the supplier's PO copy.
    const lines: CartLine[] = [
      {
        key: 'k1',
        qty: 1,
        config: {
          kind: 'size', productId: 'mfg-arrusfirm',
          productName: '2990 ARRUS-FIRM MATTRESS (183X190X30CM)',
          sizeId: 'queen', total: 784, summary: 'Queen',
        },
      },
    ];
    const resolution = {
      codeByKey: new Map([['k1', '2990 ARRUS-FIRM MATT (Q)']]),
      skuNameByKey: new Map([['k1', '2990 ARRUS-FIRM MATTRESS (152X190X30CM)']]),
      modelNameByKey: new Map<string, string>(),
    };
    const items = cartLinesToSoItems(lines, [], resolution);
    expect(items[0]!.itemCode).toBe('2990 ARRUS-FIRM MATT (Q)');
    expect(items[0]!.description).toBe('2990 ARRUS-FIRM MATTRESS (152X190X30CM)');
  });

  it('sofa description uses the resolved clean Model name over the lead-SKU snapshot', () => {
    // In prod the legacy catalog never matches an mfg- id, so without the
    // resolution the description fell back to the snapshot productName —
    // the lead per-module SKU name ("SOFA ANNSA 1A(LHF)").
    const lines: CartLine[] = [
      {
        key: 'k1',
        qty: 1,
        config: {
          kind: 'sofa',
          productId: 'mfg-annsa1alhf',
          productName: 'SOFA ANNSA 1A(LHF)',
          cells: [
            { moduleId: '1A(LHF)', x: 0, y: 0, rot: 0 } as any,
            { moduleId: '1A(RHF)', x: 1, y: 0, rot: 0 } as any,
          ],
          depth: '28',
          total: 2615,
          summary: '',
        },
      },
    ];
    const resolution = {
      codeByKey: new Map([['k1', 'ANNSA-1A(LHF)']]),
      skuNameByKey: new Map<string, string>(),
      modelNameByKey: new Map([['k1', 'Annsa']]),
    };
    const items = cartLinesToSoItems(lines, [], resolution);
    expect(items[0]!.description).toBe('Annsa · 1A(LHF) + 1A(RHF)');
  });
});

describe('pos-handover-so — remark + special add-on (note + extra) threading', () => {
  it('threads item remark + special add-on note + declared extra into variants and folds extra into the price', () => {
    const line: CartLine = {
      key: 'cfg-test1', qty: 1,
      config: {
        kind: 'size', productId: 'mfg-1', productName: '2990 AKKA-FIRM', sizeId: 'king',
        total: 3190,                       // 2990 base + 200 extra, folded at Add-to-Cart
        summary: 'King',
        remark: 'deliver before CNY',
        extraAddonNote: 'reinforced base',
        extraAddonAmountRM: 200,
      },
    };
    const item = cartLineToSoItem(line, new Map());
    expect(item.unitPriceCenti).toBe(319000);
    expect(item.variants).toMatchObject({
      remark: 'deliver before CNY',
      extraAddonNote: 'reinforced base',
      extraAddonAmountRM: 200,
    });
  });

  it('per-unit semantics: qty multiplies the extra (unit price carries it once)', () => {
    const line: CartLine = {
      key: 'cfg-test2', qty: 2,
      config: {
        kind: 'size', productId: 'mfg-1', productName: '2990 AKKA-FIRM', sizeId: 'king',
        total: 3190, summary: 'King', extraAddonAmountRM: 200,
      },
    };
    const item = cartLineToSoItem(line, new Map());
    expect(item.unitPriceCenti).toBe(319000);   // per-unit; server does qty × unit
    expect(item.qty).toBe(2);
  });

  it('sofa quick-pick: remark + extraAddonAmountRM thread into variants', () => {
    const sofaProduct = product({
      id: 'prod-sofa-qp',
      sku: 'SOFA-QP-001',
      name: 'Annsa Sofa',
      pricing_kind: 'sofa_build',
      category: { id: 'sofa', label: 'Sofa', icon: 'sofa', tbc: false },
    });
    const line: CartLine = {
      key: 'cfg-sofa-remark',
      qty: 1,
      config: {
        kind: 'sofa',
        productId: 'prod-sofa-qp',
        productName: 'Annsa Sofa',
        bundleId: 'bundle-3l',
        depth: '39',
        total: 5480,        // 5280 base + 200 extra, folded at Add-to-Cart
        summary: '3+L · Bundle',
        remark: 'customer wants extra padding',
        extraAddonAmountRM: 200,
      },
    };
    const item = cartLineToSoItem(line, new Map([['prod-sofa-qp', sofaProduct]]));
    expect(item.variants).toMatchObject({ remark: 'customer wants extra padding', extraAddonAmountRM: 200 });
  });

  it('bedframe: remark + extraAddonAmountRM thread into variants', () => {
    const bedframeProduct = product({
      id: 'prod-bf-remark',
      sku: 'BF-RMK-001',
      name: 'Fenrir Bedframe',
      pricing_kind: 'bedframe_build',
      category: { id: 'bedframe', label: 'Bedframe', icon: 'bed', tbc: false },
    });
    const line: CartLine = {
      key: 'cfg-bf-remark',
      qty: 1,
      config: {
        kind: 'bedframe',
        productId: 'prod-bf-remark',
        productName: 'Fenrir Bedframe',
        sizeId: 'size-queen',
        colourId: 'clr-ash',
        colourLabel: 'Ash Grey',
        legHeightId: 'leg-6',
        legHeightLabel: '6"',
        total: 4490,        // 4290 base + 200 extra, folded at Add-to-Cart
        summary: 'Queen · Ash Grey · Leg 6"',
        remark: 'deliver to 2nd floor, no lift',
        extraAddonAmountRM: 200,
      },
    };
    const item = cartLineToSoItem(line, new Map([['prod-bf-remark', bedframeProduct]]));
    expect(item.variants).toMatchObject({ remark: 'deliver to 2nd floor, no lift', extraAddonAmountRM: 200 });
  });

  it('whitespace-only remark / note and zero extra are omitted from variants', () => {
    const line: CartLine = {
      key: 'cfg-test3', qty: 1,
      config: {
        kind: 'size', productId: 'mfg-1', productName: '2990 AKKA-FIRM', sizeId: 'king',
        total: 2990, summary: 'King', remark: '   ', extraAddonNote: '  ', extraAddonAmountRM: 0,
      },
    };
    const item = cartLineToSoItem(line, new Map());
    const v = (item.variants ?? {}) as Record<string, unknown>;
    expect('remark' in v).toBe(false);
    expect('extraAddonNote' in v).toBe(false);
    expect('extraAddonAmountRM' in v).toBe(false);
  });
});

describe('pickSoItemCode', () => {
  const base = (over: Partial<Parameters<typeof pickSoItemCode>[1]> = {}) => ({
    id: 'mfg-rep', code: 'REP-CODE', model_id: 'model-1', category: 'MATTRESS', size_code: 'Q', ...over,
  });

  it('resolves the size-specific sibling code for a mattress line', () => {
    const config: CartConfig = { kind: 'size', productId: 'mfg-rep', productName: 'Akka Firm', sizeId: 'king', total: 2990, summary: 'King' };
    const sibs = [
      { code: '2990 AKKA-FIRM MATT (Q)', size_code: 'Q' },
      { code: '2990 AKKA-FIRM MATT (K)', size_code: 'K' },
    ];
    expect(pickSoItemCode(config, base(), sibs)).toBe('2990 AKKA-FIRM MATT (K)');
  });

  it('resolves the size-specific sibling code for a bedframe line', () => {
    const config: CartConfig = {
      kind: 'bedframe', productId: 'mfg-rep', productName: 'Baron', sizeId: 'queen',
      colourId: 'c1', colourLabel: 'Sand', legHeightId: 'leg-4', total: 1990, summary: 'Queen',
    };
    const sibs = [
      { code: 'BARON-(K)', size_code: 'K' },
      { code: 'BARON-(Q)', size_code: 'Q' },
    ];
    expect(pickSoItemCode(config, base({ category: 'BEDFRAME' }), sibs)).toBe('BARON-(Q)');
  });

  it('uses the row code as-is for sofa / flat lines (no size resolution)', () => {
    const sofa: CartConfig = { kind: 'sofa', productId: 'mfg-rep', productName: 'Tanah', total: 5980, summary: '' };
    expect(pickSoItemCode(sofa, base({ category: 'SOFA', code: 'TANAH-BASE' }), [])).toBe('TANAH-BASE');
  });

  it('returns undefined when the mfg row is unknown (caller falls back)', () => {
    const config: CartConfig = { kind: 'flat', productId: 'mfg-gone', productName: 'X', total: 1, summary: '' };
    expect(pickSoItemCode(config, undefined, [])).toBeUndefined();
  });

  it('falls back to the row code when the chosen size has no sibling', () => {
    const config: CartConfig = { kind: 'size', productId: 'mfg-rep', productName: 'Akka', sizeId: 'super-single', total: 1, summary: '' };
    const sibs = [{ code: '2990 AKKA-FIRM MATT (K)', size_code: 'K' }];
    expect(pickSoItemCode(config, base(), sibs)).toBe('REP-CODE');
  });
});

describe('pickSoSkuName', () => {
  const base = (over: Partial<Parameters<typeof pickSoSkuName>[1]> = {}) => ({
    id: 'mfg-rep', code: 'REP-CODE', model_id: 'model-1', category: 'MATTRESS', size_code: 'K', ...over,
  });
  // The lead SKU the catalog card points at is the K row — its name is what the
  // cart snapshots, and what every non-King line used to print (2026-08-03).
  const sibs = [
    { code: '2990 ARRUS-FIRM MATT (Q)', name: '2990 ARRUS-FIRM MATTRESS (152X190X30CM)', size_code: 'Q' },
    { code: '2990 ARRUS-FIRM MATT (K)', name: '2990 ARRUS-FIRM MATTRESS (183X190X30CM)', size_code: 'K' },
  ];

  it('returns the size-resolved sibling name, in lockstep with the booked code', () => {
    const config: CartConfig = { kind: 'size', productId: 'mfg-rep', productName: 'ARRUS King', sizeId: 'queen', total: 784, summary: 'Queen' };
    expect(pickSoItemCode(config, base(), sibs)).toBe('2990 ARRUS-FIRM MATT (Q)');
    expect(pickSoSkuName(config, base(), sibs)).toBe('2990 ARRUS-FIRM MATTRESS (152X190X30CM)');
  });

  it('books the 200 × 200 as itself, not as the King the card points at', () => {
    const config: CartConfig = { kind: 'size', productId: 'mfg-rep', productName: 'ARRUS King', sizeId: 'super-king', total: 2990, summary: 'Super King' };
    const withSk = [...sibs, { code: '2990 ARRUS-FIRM MATT (SK)', name: '2990 ARRUS-FIRM MATTRESS (200X200X30CM)', size_code: 'SK' }];
    expect(pickSoItemCode(config, base(), withSk)).toBe('2990 ARRUS-FIRM MATT (SK)');
    expect(pickSoSkuName(config, base(), withSk)).toBe('2990 ARRUS-FIRM MATTRESS (200X200X30CM)');
  });

  it('stays undefined for sofa / flat lines so their descriptions keep their own source', () => {
    const sofa: CartConfig = { kind: 'sofa', productId: 'mfg-rep', productName: 'Tanah', total: 5980, summary: '' };
    expect(pickSoSkuName(sofa, base({ category: 'SOFA' }), sibs)).toBeUndefined();
  });

  it('stays undefined when the chosen size has no sibling (caller keeps its fallback)', () => {
    const config: CartConfig = { kind: 'size', productId: 'mfg-rep', productName: 'ARRUS King', sizeId: 'super-single', total: 1, summary: '' };
    expect(pickSoSkuName(config, base(), sibs)).toBeUndefined();
  });

  it('stays undefined when the sibling carries no name', () => {
    const config: CartConfig = { kind: 'size', productId: 'mfg-rep', productName: 'ARRUS King', sizeId: 'queen', total: 1, summary: '' };
    expect(pickSoSkuName(config, base(), [{ code: 'X-(Q)', name: null, size_code: 'Q' }])).toBeUndefined();
  });
});

describe('describePosHandoffError — variant_not_allowed legibility', () => {
  // The 2026-06-08 handover failure showed only "Order placement failed:
  // variant_not_allowed" — sales had no way to tell WHICH variant the Model
  // rejected. The server's 400 already carries field/value/allowed; surface it.
  it('names the rejected field, value, the Model SKU, and the allowed pool', () => {
    const msg = describePosHandoffError({
      error: 'variant_not_allowed',
      field: 'leg_height',
      value: '8"',
      allowed: ['1"', '4"', '6"'],
      itemCode: 'LOTTI-2A(LHF)',
    });
    expect(msg).toContain('LOTTI-2A(LHF)');
    expect(msg).toContain('leg height');     // field rendered human-friendly
    expect(msg).toContain('8"');             // the offending value
    expect(msg).toContain('1", 4", 6"');     // the allowed pool, so staff can re-pick
  });

  it('still works when the allowed pool is absent (degrades gracefully)', () => {
    const msg = describePosHandoffError({
      error: 'variant_not_allowed',
      field: 'fabric',
      value: 'BF-07',
    });
    expect(msg).toContain('fabric');
    expect(msg).toContain('BF-07');
    expect(msg).not.toContain('undefined');
  });

  it('gives the reason alone when an item has no price in its fabric', () => {
    expect(describePosHandoffError({ error: 'not_priced', reason: 'Uborr 1A(LHF) has no price in this fabric.', itemCode: 'UBORR-1A(LHF)' }))
      .toBe('Uborr 1A(LHF) has no price in this fabric.');
  });

  it('leaves non-variant errors untouched', () => {
    expect(describePosHandoffError({ error: 'customer_name_required' }))
      .toBe('Order placement failed: customer_name_required');
  });
});

/* Houzs idempotency middleware — a salesperson mid-handover needs an action, not
   a machine code. The three codes differ in exactly one way that matters on the
   floor: whether pressing Confirm again is safe. */
describe('describePosHandoffError — idempotency codes', () => {
  it('tells the operator to retry on key_reused (the hook rotated the nonce)', () => {
    const msg = describePosHandoffError({
      error: 'idempotency_key_reused',
      message: 'This request key was already used for different data. Please submit again.',
    });
    expect(msg).not.toContain('idempotency_key_reused');
    expect(msg.toLowerCase()).toContain('confirm once more');
  });

  it('tells the operator NOT to re-send while a submit is in flight', () => {
    const msg = describePosHandoffError({ error: 'idempotency_in_flight' });
    expect(msg).not.toContain('idempotency_in_flight');
    expect(msg.toLowerCase()).toContain("don't re-send");
  });

  it('tells the operator NOT to re-submit when the outcome is unknown', () => {
    const msg = describePosHandoffError({ error: 'idempotency_outcome_unknown' });
    expect(msg).not.toContain('idempotency_outcome_unknown');
    expect(msg).toContain('Do NOT submit again');
  });
});

/* The 2026-07-28 wedge: the key used to be stable per order INTENT, but Houzs
   binds a key to the request body AND keeps the claim after a rejected submit
   (POST /mfg-sales-orders never marks no-write). So a corrected re-submit hit
   idempotency_key_reused forever. The key must move with the payload. */
describe('posHandoffIdempotencyKey', () => {
  const intent = '11111111-2222-3333-4444-555555555555';

  it('is stable for the same intent + same body (a double-tap replays, never duplicates)', async () => {
    const body = JSON.stringify({ debtorName: 'Ali', depositCenti: 200000 });
    expect(await posHandoffIdempotencyKey(intent, body))
      .toBe(await posHandoffIdempotencyKey(intent, body));
  });

  it('changes when the payload is corrected, so the retry gets its own claim', async () => {
    const before = await posHandoffIdempotencyKey(intent, JSON.stringify({ depositCenti: 0 }));
    const after = await posHandoffIdempotencyKey(intent, JSON.stringify({ depositCenti: 200000 }));
    expect(after).not.toBe(before);
  });

  it('separates two intents that marshal byte-identically', async () => {
    const body = JSON.stringify({ debtorName: 'Ali' });
    const other = '99999999-8888-7777-6666-555555555555';
    expect(await posHandoffIdempotencyKey(other, body))
      .not.toBe(await posHandoffIdempotencyKey(intent, body));
  });

  it('stays inside the middleware\'s 200-char printable-ASCII limit', async () => {
    const key = await posHandoffIdempotencyKey(intent, JSON.stringify({ items: Array(200).fill('x') }));
    expect(key.length).toBeLessThanOrEqual(200);
    expect(key).toMatch(/^[\x21-\x7e]+$/);
  });
});

/* Free Item Campaign delivery parity (mirrors server commit 6071d647) — a line
   made free by a campaign carries no delivery charge, so it must be excluded from
   the deliverable-category set AND from special-model transport fees. The client
   marker is the flat config.freeItemCampaignId (cart.makeFree); it is only
   rewritten to variants.freeItem at submit, so the pre-submit preview must test
   the config field. */
describe('buildDeliveryFeeCartInputs', () => {
  const mkLine = (config: CartConfig): CartLine => ({ key: 'k', qty: 1, config } as CartLine);
  const sofa = (over: Record<string, unknown> = {}): CartConfig =>
    ({ kind: 'sofa', productId: 'p1', ...over } as unknown as CartConfig);
  const mattress = (over: Record<string, unknown> = {}): CartConfig =>
    ({ kind: 'size', productId: 'p2', category: 'mattress', ...over } as unknown as CartConfig);

  // The rule matcher reads the line's Model + category off the mfg catalog index
  // (mirrors CartContents). sizeCode comes from sizeIdToMfgCode(config.sizeId);
  // sofa builtCompartments from config.cells — same as the server's RuleLineInput.
  const NO_RULES: SpecialDeliveryFeeRow[] = [];
  const NO_COMBOS = new Map<string, string[][]>();
  // size_library id 'king' → 'K' size code (sizeIdToMfgCode, queries.ts); mattress
  // lines carry sizeId for variant rules.
  const KING_SIZE_ID = 'king';

  it('counts a paid sofa as a deliverable category', () => {
    const out = buildDeliveryFeeCartInputs([mkLine(sofa())], new Map(), new Map(), NO_RULES, NO_COMBOS);
    expect(out.categoryIds).toEqual(['sofa']);
  });

  it('EXCLUDES a free-item sofa from deliverable categories (no delivery charge)', () => {
    const out = buildDeliveryFeeCartInputs([mkLine(sofa({ freeItemCampaignId: 'camp-1' }))], new Map(), new Map(), NO_RULES, NO_COMBOS);
    expect(out.categoryIds).toEqual([]);
  });

  it('drops the special-fee match for a free-item line', () => {
    const mfgById = new Map([['p2', { category: 'MATTRESS', modelId: 'm1' }]]);
    const rules: SpecialDeliveryFeeRow[] = [
      { id: 'r1', target: [{ modelId: 'm1', scope: 'model' }], standaloneFee: 500, crossCatFollowupFee: 100, label: null },
    ];
    const out = buildDeliveryFeeCartInputs(
      [mkLine(mattress({ modelId: 'm1', freeItemCampaignId: 'camp-1' }))],
      new Map(),
      mfgById,
      rules,
      NO_COMBOS,
    );
    expect(out.specialModels).toEqual([]);
    expect(out.categoryIds).toEqual([]);
  });

  it('matches a model-scoped rule and emits its fee (whole MYR)', () => {
    const mfgById = new Map([['p2', { category: 'MATTRESS', modelId: 'm1' }]]);
    const rules: SpecialDeliveryFeeRow[] = [
      { id: 'r1', target: [{ modelId: 'm1', scope: 'model' }], standaloneFee: 500, crossCatFollowupFee: 100, label: null },
    ];
    const out = buildDeliveryFeeCartInputs([mkLine(mattress({ modelId: 'm1' }))], new Map(), mfgById, rules, NO_COMBOS);
    expect(out.specialModels).toEqual([{ standaloneFee: 500, crossCategoryFollowupFee: 100 }]);
    expect(out.categoryIds).toEqual(['mattress']);
  });

  it('does NOT match a model-scoped rule for a different model', () => {
    const mfgById = new Map([['p2', { category: 'MATTRESS', modelId: 'mX' }]]);
    const rules: SpecialDeliveryFeeRow[] = [
      { id: 'r1', target: [{ modelId: 'm1', scope: 'model' }], standaloneFee: 500, crossCatFollowupFee: 100, label: null },
    ];
    const out = buildDeliveryFeeCartInputs([mkLine(mattress({ modelId: 'mX' }))], new Map(), mfgById, rules, NO_COMBOS);
    expect(out.specialModels).toEqual([]);
  });

  it('matches a variant-scoped rule by the line size_code', () => {
    const mfgById = new Map([['p2', { category: 'MATTRESS', modelId: 'm1' }]]);
    const rules: SpecialDeliveryFeeRow[] = [
      { id: 'r1', target: [{ modelId: 'm1', scope: 'variant', sizeCodes: ['K'] }], standaloneFee: 500, crossCatFollowupFee: 100, label: null },
    ];
    const out = buildDeliveryFeeCartInputs([mkLine(mattress({ modelId: 'm1', sizeId: KING_SIZE_ID }))], new Map(), mfgById, rules, NO_COMBOS);
    // sizeIdToMfgCode('king') === 'K', so the variant rule matches end-to-end and
    // emits its fee — proving the size_code path through sizeIdToMfgCode.
    expect(out.specialModels).toEqual([{ standaloneFee: 500, crossCategoryFollowupFee: 100 }]);
  });

  it('matches a compartment-scoped rule (model-agnostic) off the sofa build', () => {
    const mfgById = new Map([['p1', { category: 'SOFA', modelId: 'mSofa' }]]);
    // parseRuleTargets requires a modelId on a compartment entry to survive, but
    // deliveryTargetMatchesAnyLine ignores it for compartment scope — so an anchor
    // modelId that differs from the line's model still matches (model-agnostic).
    const rules: SpecialDeliveryFeeRow[] = [
      { id: 'r1', target: [{ modelId: 'mAnchor', scope: 'compartment', compartments: ['1A(LHF)'] }], standaloneFee: 800, crossCatFollowupFee: 200, label: null },
    ];
    const out = buildDeliveryFeeCartInputs(
      [mkLine(sofa({ cells: [{ moduleId: '1A(LHF)' }] }))],
      new Map(),
      mfgById,
      rules,
      NO_COMBOS,
    );
    expect(out.specialModels).toEqual([{ standaloneFee: 800, crossCategoryFollowupFee: 200 }]);
  });

  it('keeps the paid remainder of a makeFree split — only the free line drops out', () => {
    const out = buildDeliveryFeeCartInputs(
      [mkLine(sofa({ freeItemCampaignId: 'camp-1' })), mkLine(sofa())],
      new Map(),
      new Map(),
      NO_RULES,
      NO_COMBOS,
    );
    expect(out.categoryIds).toEqual(['sofa']);
  });
});

describe('soProcessingDatePayload', () => {
  /* Houzs migration 0286 renamed the Processing Date payload key
     internalExpectedDd → processingDate. Houzs's create reads only the new
     spelling; 2990's API reads only the old one. A body carrying one of them
     is refused by whichever backend it isn't speaking to — on 2026-08-15 that
     was every dated POS handover, rejected as processing_delivery_must_pair
     because the delivery date arrived and its pair did not. */
  it('sends the date under BOTH keys — the legacy one and Houzs current one', () => {
    expect(soProcessingDatePayload('2026-09-01')).toEqual({
      internalExpectedDd: '2026-09-01',
      processingDate: '2026-09-01',
    });
  });

  it('carries a null through both keys — clearing the date is a real write', () => {
    expect(soProcessingDatePayload(null)).toEqual({
      internalExpectedDd: null,
      processingDate: null,
    });
  });

  it('never emits one key without the other', () => {
    for (const v of ['2026-09-01', null] as const) {
      const keys = Object.keys(soProcessingDatePayload(v)).sort();
      expect(keys).toEqual(['internalExpectedDd', 'processingDate']);
    }
  });
});
