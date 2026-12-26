// Combo Pricing, one sofa (screen 30): a card for each set with its price at every seat size.
import { useMemo, useState, type CSSProperties } from 'react';
import { MoreHorizontal, Plus } from 'lucide-react';
import { ORDINARY_SOFA_TIER, SOFA_PRICE_TIERS, todayMY, type SofaPriceTier } from '@2990s/shared';
import { listedAt, ownTier, pricedTiers, pricesAt, sellsFrom } from '@2990s/shared/pos/sofa-combo-rule';
import { versionAfter } from '../../../lib/products/combo-changes';
import type { Product } from '../../../lib/products/products-list';
import { seatLabel } from '../../../lib/products/seat-sizes';
import { useSofaComboHistory, type SofaComboRule } from '../../../lib/products/sofa-combos-queries';
import { sofaComboCharges } from '../../../lib/products/sofa-tier-charges';
import { SOFA_TIER_NAME, SOFA_TIER_SHORT } from '../../../lib/sofa-price-tiers';
import { BottomBar } from '../../phone/BottomBar';
import { shortDay } from '../../phone/days';
import { HeaderButton } from '../../phone/HeaderButton';
import { MessageProvider } from '../../phone/Message';
import { PhoneButton } from '../../phone/PhoneButton';
import { Segment } from '../../phone/Segment';
import { Window } from '../../phone/Window';
import { writeRm } from './BigPrice';
import { comboSofaData, heightsOf, setOf, type ComboSofaData } from './ComboData';
import { ComboDelete } from './ComboDelete';
import { ComboHistory } from './ComboHistory';
import { ComboNew } from './ComboNew';
import { ComboPrice } from './ComboPrice';
import { comboWords, ownName, sinceWords } from './ComboWords';
import { ListNote, MenuRow, ModulePicture, Page, ProductHeader, ViewOnly } from './parts';
import styles from './Combos.module.css';

type Asking = { what: 'price'; rule: SofaComboRule; height: string; field: 'price' | 'pwp' } | { what: 'menu' | 'history' | 'delete'; rule: SofaComboRule } | { what: 'new' };

/** The new-combo bar without the phone's bottom edge, and a gap. */
const BAR = 76;

export function ComboSofa({ product, products, combos, readonly }: { product: Product; products: readonly Product[]; combos: readonly SofaComboRule[]; readonly: boolean }) {
  const [tier, setTier] = useState<SofaPriceTier>(ORDINARY_SOFA_TIER);
  const [asking, setAsking] = useState<Asking | null>(null);
  const close = () => setAsking(null);

  const sofa = useMemo(() => comboSofaData(product, products, combos), [product, products, combos]);
  const chargedAt = useMemo(() => sofaComboCharges(product.skus, combos), [product.skus, combos]);

  // By name, so that a card stays where it is when its price is saved.
  const cards = [...combos].sort((a, b) => Number(listedAt(b, tier)) - Number(listedAt(a, tier))
    || comboWords(a.modules).localeCompare(comboWords(b.modules), undefined, { numeric: true })
    || sofa.accessoryText(a.accessories).localeCompare(sofa.accessoryText(b.accessories)));
  const canAdd = !readonly && product.skus.length > 0;

  return (
    <MessageProvider above={canAdd ? BAR : 0}>
      <ProductHeader product={product} section="combos" sub={product.code}>{readonly && <ViewOnly />}</ProductHeader>
      <Page bar={canAdd}>
        {combos.length > 0 && (
          <div className={styles.tier}>
            <span aria-hidden>Price</span>
            <div><Segment label="Price" value={tier} onChange={setTier} options={SOFA_PRICE_TIERS.map((t) => ({ value: t, label: SOFA_TIER_SHORT[t], spoken: SOFA_TIER_NAME[t] }))} /></div>
          </div>
        )}
        {cards.map((rule) => (
          <ComboCard
            key={rule.id}
            rule={rule}
            sofa={sofa}
            tier={tier}
            chargedAt={chargedAt}
            onPrice={readonly ? undefined : (height) => setAsking({ what: 'price', rule, height, field: 'price' })}
            onMenu={() => setAsking({ what: readonly ? 'history' : 'menu', rule })}
          />
        ))}
        {combos.length === 0 && <ListNote>No combo for {product.name} yet. Customers pay each module’s own price.</ListNote>}
      </Page>
      {canAdd && (
        <BottomBar white label="New combo">
          <PhoneButton wide onClick={() => setAsking({ what: 'new' })}><Plus size={18} strokeWidth={1.75} aria-hidden />New combo</PhoneButton>
        </BottomBar>
      )}

      {asking?.what === 'price' && <ComboPrice rule={asking.rule} sofa={sofa} tier={tier} height={asking.height} field={asking.field} onClose={close} />}
      {asking?.what === 'menu' && (
        <Window title={comboWords(asking.rule.modules)} sub={sinceWords(asking.rule.effectiveFrom, todayMY())} onClose={close}>
          <MenuRow onClick={() => setAsking({ what: 'price', rule: asking.rule, height: heightsOf(asking.rule, sofa.sizes)[0]!, field: 'pwp' })}>Price with a PWP voucher</MenuRow>
          <MenuRow onClick={() => setAsking({ what: 'history', rule: asking.rule })}>History</MenuRow>
          <MenuRow danger onClick={() => setAsking({ what: 'delete', rule: asking.rule })}>Delete this combo</MenuRow>
        </Window>
      )}
      {asking?.what === 'history' && <ComboHistory rule={asking.rule} readonly={readonly} onClose={close} />}
      {asking?.what === 'delete' && <ComboDelete rule={asking.rule} sofa={sofa} tier={tier} onClose={close} />}
      {asking?.what === 'new' && (
        <ComboNew
          sofa={sofa}
          // To a Price it is sold at, if it is not sold at the one on the screen.
          onSaved={(priced) => { if (!sellsFrom(tier).some((t) => priced.includes(t))) setTier(priced[0]!); }}
          onClose={close}
        />
      )}
    </MessageProvider>
  );
}

function ComboCard({ rule, sofa, tier, chargedAt, onPrice, onMenu }: {
  rule: SofaComboRule;
  sofa: ComboSofaData;
  tier: SofaPriceTier;
  chargedAt: ReturnType<typeof sofaComboCharges>;
  /** Left out for someone who may only look. */
  onPrice?: (height: string) => void;
  onMenu: () => void;
}) {
  const today = todayMY();
  // The server's list has only what sells today, so prices that wait are read from the history.
  const waiting = versionAfter(useSofaComboHistory(setOf(rule)).data ?? [], today);
  const { selling, pwp } = pricesAt(rule, tier);
  const sold = listedAt(rule, tier);
  const name = comboWords(rule.modules);
  const called = ownName(rule);
  const pieces = sofa.accessoryText(rule.accessories, 'name');
  const heights = heightsOf(rule, sofa.sizes);
  const vouchers = heights.flatMap((h) => (pwp?.[h] == null ? [] : [{ h, sen: pwp[h] }]));

  return (
    <article className={styles.card}>
      <div className={styles.head}>
        <div>
          <div className={styles.modules}>{rule.modules.map((slot, i) => <ModulePicture key={`${i}-${slot[0]}`} code={slot[0] ?? ''} />)}</div>
          <h2>{name}</h2>
          {called && <p>{called}</p>}
          {pieces && <p>With {pieces}</p>}
          {!sold && <p>Not sold at {SOFA_TIER_NAME[tier]}: {pricedTiers(rule).map((t) => SOFA_TIER_SHORT[t]).join(', ')} only</p>}
          {rule.effectiveFrom > today && <p className={styles.waits}>{sinceWords(rule.effectiveFrom, today)}</p>}
          {waiting && rule.effectiveFrom <= today && <p className={styles.waits}>New price from {shortDay(waiting.effectiveFrom)}</p>}
        </div>
        <HeaderButton label={onPrice ? `More about ${name}` : `History of ${name}`} icon={<MoreHorizontal size={20} strokeWidth={1.75} />} onClick={onMenu} />
      </div>
      <div className={styles.prices} style={{ '--columns': heights.length === 1 ? 1 : heights.length === 2 || heights.length === 4 ? 2 : 3 } as CSSProperties}>
        {heights.map((h) => {
          const own = selling?.[h] ?? null;
          // Blank here: what the pricing engine charges instead, in grey.
          const sen = own ?? (sold && tier !== ownTier(rule) ? chargedAt(rule, h, tier) : null);
          const parts = sen === null ? null : sofa.partsSen(rule, h, tier);
          const gap = parts === null ? 0 : parts - sen!;
          const held = parts === null ? '' : gap > 0 ? `saves ${writeRm(gap)}` : gap < 0 ? `${writeRm(-gap)} above` : 'saves nothing';
          const away = sofa.sizes.length > 0 && !sofa.sizes.includes(h);
          const inside = (
            <>
              <span>{seatLabel(h)}{away && ' · not sold'}</span>
              <strong data-look={own === null && sen !== null ? 'inherited' : undefined}>{sen !== null ? writeRm(sen) : onPrice ? 'Set price' : '–'}</strong>
              {held && <small data-gap={gap > 0 ? 'saves' : gap < 0 ? 'above' : undefined}>{held}</small>}
            </>
          );
          return onPrice ? (
            <button
              key={h}
              type="button"
              data-blank={sen === null ? '' : undefined}
              aria-label={`${name}, seat ${seatLabel(h)}, ${sen === null ? 'no price' : [`${writeRm(sen)}${own === null ? ', blank here' : ''}`, held].filter(Boolean).join(', ')}. Change price`}
              onClick={() => onPrice(h)}
            >{inside}</button>
          ) : <div key={h}>{inside}</div>;
        })}
      </div>
      {vouchers.length > 0 && (
        <p className={styles.voucher}>
          With a PWP voucher: <strong>{vouchers.every((v) => v.sen === vouchers[0]!.sen) ? writeRm(vouchers[0]!.sen) : vouchers.map((v) => `${seatLabel(v.h)} ${writeRm(v.sen)}`).join(' · ')}</strong>
        </p>
      )}
    </article>
  );
}
