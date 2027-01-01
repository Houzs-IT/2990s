// SKU Master, one product (screen 25): a sofa's modules at each seat size and Price 1-6, or a
// table of sizes with their price and PWP price, a bedframe's at each of Price 1-6 as well.
import { useMemo, useState } from 'react';
import { bedframePriceAt, ORDINARY_SOFA_TIER, type SofaPriceTier } from '@2990s/shared';
import { productCategoryLabel } from '../../../lib/products/product-categories';
import type { Product } from '../../../lib/products/products-list';
import { pricedAtSize, seatLabel, seatSizesOf } from '../../../lib/products/seat-sizes';
import { atLevel, changesSku, moduleRows, notOnPos, ownPrice, soldWhenBlank, type ModuleRow } from '../../../lib/products/sku-prices';
import { useSofaCombos, type SofaComboRule } from '../../../lib/products/sofa-combos-queries';
import { setsSelling, whenBlank } from '../../../lib/products/sofa-tier-charges';
import { serverWords } from '../../../lib/server-words';
import { MODULE_GROUPS, moduleNote } from '../../../lib/sofa-module-words';
import { hasLevels, SOFA_TIER_NAME } from '../../../lib/sofa-price-tiers';
import { PhoneHeader, phoneHeaderPill } from '../../phone/PhoneHeader';
import { ListTitle } from '../../phone/RowList';
import { Segment } from '../../phone/Segment';
import { writeRm } from './BigPrice';
import { ChangeAllWindow, type PriceCell } from './ChangeAllWindow';
import { ChipsRow } from './ChipsRow';
import { LevelSegment } from './LevelSegment';
import { ListNote, ModulePicture, Page, ProductHeader, ViewOnly, useBack } from './parts';
import { PriceWindow } from './PriceWindow';
import { useProducts } from './products-to-check';
import { useSizeWords } from './size-words';
import { SkuPriceWindow, useSaver, type SavePrices } from './SkuPriceWindow';
import styles from './SkuProduct.module.css';

export function SkuProduct({ id, readonly }: { id: string; readonly: boolean }) {
  const back = useBack('/products/sku');
  const { products, error } = useProducts();
  const product = products?.find((p) => p.id === id);
  if (!product) {
    return (
      <>
        <PhoneHeader title="SKU prices" back={back} backLabel="Back to the list" />
        <Page>
          <ListNote problem={!!error || !!products}>{error ? serverWords(error) : products ? 'This product is no longer in the list.' : 'Loading…'}</ListNote>
        </Page>
      </>
    );
  }
  const Prices = product.category === 'SOFA' ? SofaPrices : SizePrices;
  return <Prices product={product} readonly={readonly} />;
}

const NO_COMBOS: readonly SofaComboRule[] = [];
const handsOf = (row: ModuleRow) => row.hands.join(' + ');
/** "1A LHF": one SKU of a row. */
const skuName = (row: ModuleRow, i: number) => [row.name, row.hands[i]].filter(Boolean).join(' ');

function Header({ product, readonly, any, onAll }: { product: Product; readonly: boolean; /** There is a price to change. */ any: boolean; onAll: () => void }) {
  return (
    <ProductHeader product={product} section="sku" sub={product.code}>
      {readonly ? <ViewOnly /> : <button type="button" className={phoneHeaderPill} disabled={!any} onClick={onAll}>Change all</button>}
    </ProductHeader>
  );
}

function SofaPrices({ product, readonly }: { product: Product; readonly: boolean }) {
  const sizes = useMemo(() => seatSizesOf(product), [product]);
  const [chosen, setSize] = useState(() => [...sizes].sort((a, b) => Number(b.sold) - Number(a.sold) || pricedAtSize(product, b.size) - pricedAtSize(product, a.size))[0]?.size ?? '');
  const [tier, setTier] = useState<SofaPriceTier>(ORDINARY_SOFA_TIER);
  const [asking, setAsking] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const saver = useSaver();
  const at = sizes.find((s) => s.size === chosen) ?? sizes[0];

  const { data: combos = NO_COMBOS } = useSofaCombos({ customerId: null });
  const rows = useMemo(() => moduleRows(product.skus), [product]);
  const blankPrice = useMemo(() => whenBlank(product.skus, combos), [product, combos]);
  const off = useMemo(() => new Set(notOnPos(product, product.skus).map((s) => s.id)), [product]);

  // Every price of its own at this Price 1-6, for "Change all".
  const cells = rows.flatMap((row) => sizes.flatMap(({ size }): PriceCell[] => {
    const sen = ownPrice(row.skus[0]!, size, tier);
    if (sen === null) return [];
    const name = [row.hands.length === 1 ? skuName(row, 0) : row.name, sizes.length > 1 ? seatLabel(size) : ''].filter(Boolean).join(' · ');
    return [{ name, group: row.group, size, sen, change: (to) => row.skus.map((sku, i) => ({ id: sku.id, name: skuName(row, i), seen: sku, seats: [{ size, tier, sen: to }] })) }];
  }));

  if (!at) {
    return (
      <>
        <Header product={product} readonly={readonly} any={false} onAll={() => {}} />
        <Page><ListNote>No seat sizes yet. Turn on the ones it comes in under Modular, then its prices go here.</ListNote></Page>
      </>
    );
  }

  const lines = rows.map((row) => {
    const sku = row.skus[0]!;
    const own = ownPrice(sku, at.size, tier);
    const blank = own === null ? blankPrice(sku, at.size, tier) : null;
    const sen = own ?? (blank && 'sen' in blank ? blank.sen : null);
    const away = row.skus.filter((s) => off.has(s.id));
    const note = [
      moduleNote(row.code), handsOf(row),
      !away.length ? '' : away.length === row.skus.length ? 'not on the POS' : `${row.hands[row.skus.indexOf(away[0]!)]} not on the POS`,
    ].filter(Boolean).join(' · ');
    return { row, own, sen, note, says: sen !== null ? null : blank ? 'Only sold in a set' : 'No price, not sold' };
  });
  const groups = [
    ...MODULE_GROUPS.map((group) => ({ name: group as string, lines: lines.filter((l) => l.sen !== null && l.row.group === group) })),
    ...['Only sold in a set', 'No price, not sold'].map((says) => ({ name: says, lines: lines.filter((l) => l.says === says) })),
  ].filter((g) => g.lines.length);
  const asked = asking ? rows.find((r) => r.skus.some((s) => s.id === asking)) : undefined;

  return (
    <>
      <Header product={product} readonly={readonly} any={cells.length > 0} onAll={() => setAll(true)} />
      <Page>
        <div className={styles.which}>
          {sizes.length > 1 && (
            <div>
              <span aria-hidden>Seat</span>
              <Segment label="Seat size" value={at.size} onChange={setSize} options={sizes.map(({ size }) => ({ value: size, label: seatLabel(size) }))} />
            </div>
          )}
          <div>
            <span aria-hidden>Price</span>
            <LevelSegment value={tier} onChange={setTier} />
          </div>
          {!at.sold && <p>Seat {seatLabel(at.size)} is not sold by {product.name}: these prices are used once it is on in Modular.</p>}
        </div>
        {groups.map((g) => (
          <section key={g.name}>
            <ListTitle>{g.name}</ListTitle>
            {g.lines.map(({ row, own, sen, note, says }) => {
              const inside = (
                <>
                  <ModulePicture code={row.code} />
                  <span className={styles.name}>{row.name}<small>{note}</small></span>
                  <span className={`${styles.price} ${own !== null ? '' : sen !== null ? styles.inherited : styles.none}`}>
                    {sen !== null ? writeRm(sen) : readonly ? '–' : 'Set price'}
                  </span>
                </>
              );
              const said = [row.name, handsOf(row)].filter(Boolean).join(' ');
              return readonly ? <div key={row.code} className={styles.row}>{inside}</div> : (
                <button
                  key={row.code}
                  type="button"
                  className={styles.row}
                  aria-label={`${said}, ${sen === null ? says : `${writeRm(sen)}${own === null ? ', its other hand’s price' : ''}`}. Change price`}
                  onClick={() => setAsking(row.skus[0]!.id)}
                >
                  {inside}
                </button>
              );
            })}
          </section>
        ))}
      </Page>
      {asked && <ModulePriceWindow product={product} combos={combos} row={asked} size={at.size} sizes={sizes.map((s) => s.size)} tier={tier} save={saver.save} onClose={() => setAsking(null)} />}
      {all && (
        <ChangeAllWindow
          sub={`${product.name} · ${SOFA_TIER_NAME[tier]}`}
          name={product.name}
          cells={cells}
          groupName="Modules"
          sizeWords={seatLabel}
          save={saver.save}
          onClose={() => setAll(false)}
        />
      )}
      {saver.window}
    </>
  );
}

/** Screen 26 for a sofa's module: which hands and seat sizes the price goes to. */
function ModulePriceWindow({ product, combos, row, size, sizes, tier, save, onClose }: {
  product: Product;
  combos: readonly SofaComboRule[];
  row: ModuleRow;
  size: string;
  sizes: readonly string[];
  tier: SofaPriceTier;
  save: SavePrices;
  onClose: () => void;
}) {
  const [hands, setHands] = useState(row.hands);
  const [ticked, setOn] = useState([size]);
  // The size it was opened at first: that is the price in the window until one is typed.
  const on = [...ticked].sort((a, b) => Number(b === size) - Number(a === size));
  const picked = row.skus.map((sku, i) => ({ sku, name: skuName(row, i) })).filter((_, i) => row.hands.length < 2 || hands.includes(row.hands[i]!));
  const blank = soldWhenBlank(product.skus, picked.map((p) => p.sku.id), on, tier);
  const sets = setsSelling(combos);
  const inSets = picked.every(({ sku }) => on.every((s) => sets(sku, s, tier).length > 0));
  return (
    <PriceWindow
      title={[row.name, handsOf(row)].filter(Boolean).join(' · ')}
      sub={[product.name, /^\d/.test(size) ? `seat ${ticked.map(seatLabel).join(', ')}` : '', SOFA_TIER_NAME[tier]].filter(Boolean).join(' · ')}
      fields={[{
        id: 'price',
        label: SOFA_TIER_NAME[tier],
        saved: picked.flatMap(({ sku }) => on.map((s) => ownPrice(sku, s, tier))),
        from: blank?.low,
        whenBlank: blank ? `Blank: sells at ${writeRm(blank.low)}${blank.high > blank.low ? ` to ${writeRm(blank.high)}` : ''}, as its other hand`
          : inSets ? 'No price: only sold in a set' : 'No price: not sold in these fabrics',
        clear: 'Leave it blank',
      }]}
      onSave={({ price: sen = null }) => save(
        picked.map(({ sku, name }) => ({ id: sku.id, name, seen: sku, seats: on.map((s) => ({ size: s, tier, sen })) })).filter((c) => changesSku(c, picked.find((p) => p.sku.id === c.id)!.sku)),
        `Saved. ${product.name} ${row.name} ${sen === null ? 'is blank now' : `sells at ${writeRm(sen)}`}`,
      )}
      onClose={onClose}
    >
      {row.hands.length === 2 && <ChipsRow label="Hand" options={row.hands.map((h) => ({ value: h, label: h }))} on={hands} onChange={setHands} />}
      {sizes.length > 1 && <ChipsRow label="Seat size" options={sizes.map((s) => ({ value: s, label: seatLabel(s) }))} on={ticked} onChange={setOn} />}
    </PriceWindow>
  );
}

function SizePrices({ product, readonly }: { product: Product; readonly: boolean }) {
  const words = useSizeWords();
  const saver = useSaver();
  const [asking, setAsking] = useState<{ id: string; field: 'price' | 'pwp' } | null>(null);
  const [all, setAll] = useState(false);
  const levels = hasLevels(product.category);
  const [tier, setTier] = useState<SofaPriceTier>(ORDINARY_SOFA_TIER);
  const off = new Set(notOnPos(product, product.skus).map((s) => s.id));
  const cells = product.skus.flatMap((sku): PriceCell[] => {
    const name = words.name(sku);
    const { sellSen } = bedframePriceAt(sku, tier);
    return sellSen ? [{ name, group: name, size: '', sen: sellSen, change: (price) => [{ id: sku.id, name, seen: sku, ...atLevel(tier, { price }) }] }] : [];
  });
  const asked = asking && product.skus.find((s) => s.id === asking.id);
  return (
    <>
      <Header product={product} readonly={readonly} any={cells.length > 0} onAll={() => setAll(true)} />
      <Page>
        {levels && <div className={styles.which}><div><span aria-hidden>Price</span><LevelSegment value={tier} onChange={setTier} /></div></div>}
        <div className={styles.columns} aria-hidden><span>Size</span><span>Price</span><span>PWP</span></div>
        <div className={styles.table}>
          {product.skus.map((sku) => {
            const name = words.name(sku);
            const at = bedframePriceAt(sku, tier);
            const [price, pwp] = [at.sellSen || null, at.pwpSen || null];
            const cell = (field: 'price' | 'pwp', sen: number | null, says: string) => {
              const look = `${styles.price} ${sen !== null ? '' : field === 'price' ? styles.none : styles.inherited}`;
              const shown = sen !== null ? writeRm(sen) : field === 'price' && !readonly ? 'Set price' : '–';
              return readonly ? <span className={look}>{shown}</span> : (
                <button type="button" className={look} aria-label={`${name} ${says}, ${sen === null ? 'none yet' : writeRm(sen)}. Change`} onClick={() => setAsking({ id: sku.id, field })}>{shown}</button>
              );
            };
            return (
              <div key={sku.id} className={styles.sizeRow}>
                <span className={styles.name}>
                  {name}
                  <small>{words.measure(sku)}</small>
                  {off.has(sku.id) && <small className={styles.away}>Not on the POS</small>}
                  {levels && price === null && <small className={styles.away}>No price, not sold</small>}
                  {price !== null && pwp !== null && pwp > price && <small className={styles.wrong}>PWP is {writeRm(pwp - price)} above the price</small>}
                </span>
                {cell('price', price, 'price')}
                {cell('pwp', pwp, 'PWP price')}
              </div>
            );
          })}
        </div>
      </Page>
      {asking && asked && (
        <SkuPriceWindow
          sku={asked}
          tier={tier}
          title={`${product.name} · ${words.name(asked)}`}
          sub={[words.measure(asked), levels ? SOFA_TIER_NAME[tier] : asked.code].filter(Boolean).join(' · ')}
          name={`${product.name} ${words.name(asked)}`}
          start={asking.field}
          save={saver.save}
          onClose={() => setAsking(null)}
        />
      )}
      {all && (
        <ChangeAllWindow
          sub={`${product.name} · ${levels ? SOFA_TIER_NAME[tier] : productCategoryLabel(product.category)}`}
          name={product.name}
          cells={cells}
          groupName="Sizes"
          save={saver.save}
          onClose={() => setAll(false)}
        />
      )}
      {saver.window}
    </>
  );
}
