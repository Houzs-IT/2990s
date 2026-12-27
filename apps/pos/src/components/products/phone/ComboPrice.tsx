// The price of a combo (screen 30, with the window of screen 26): its own and the one with a
// PWP voucher, at the seat sizes that are ticked, from the day that is chosen.
import { useState } from 'react';
import { SOFA_PRICE_TIERS, type SofaPriceTier } from '@2990s/shared';
import { hasPrice, pricesAt, sellsInstead, type HeightPrices } from '@2990s/shared/pos/sofa-combo-rule';
import { versionAfter, versionOn, withPrices } from '../../../lib/products/combo-changes';
import { seatLabel } from '../../../lib/products/seat-sizes';
import { useChangeSofaCombo, useSofaComboHistory, type SofaComboRule } from '../../../lib/products/sofa-combos-queries';
import { sofaComboCharges } from '../../../lib/products/sofa-tier-charges';
import { SOFA_TIER_NAME } from '../../../lib/sofa-price-tiers';
import { shortDay } from '../../phone/days';
import { useMessage } from '../../phone/Message';
import { writeRm } from './BigPrice';
import { ChipsRow } from './ChipsRow';
import { heightsOf, setOf, type ComboSofaData } from './ComboData';
import { ComboStarts, fromWords } from './ComboStarts';
import { comboWords } from './ComboWords';
import { startDays } from './fields';
import { PriceWindow, type PriceField } from './PriceWindow';

type Compare = Extract<PriceField['compare'], { say: string }>;

export function ComboPrice({ rule, sofa, tier, height, field, onClose }: {
  rule: SofaComboRule;
  sofa: ComboSofaData;
  tier: SofaPriceTier;
  height: string;
  field: 'price' | 'pwp';
  onClose: () => void;
}) {
  const say = useMessage();
  const change = useChangeSofaCombo();
  const [ticked, setTicked] = useState([height]);
  // The seat size it was opened at first: the window shows that one's prices.
  const on = ticked.includes(height) ? [height, ...ticked.filter((h) => h !== height)] : ticked;
  const [day, setDay] = useState(() => startDays().today);
  // The prices of that day: what is changed here goes on top of them.
  const versions = useSofaComboHistory(setOf(rule)).data ?? [];
  const now = versionOn(versions, day) ?? rule;
  const next = versionAfter(versions, day);
  const { selling, pwp } = pricesAt(now, tier);
  const shown = selling?.[on[0]!] ?? null;
  const name = comboWords(rule.modules);
  const heights = heightsOf(now, sofa.sizes);

  // What it sells at while these are blank, asked of the pricing engine.
  const blank = { ...now, ...withPrices(now, tier, on, { selling: null }) };
  const charged = sofaComboCharges(sofa.product.skus, [...sofa.combos.filter((c) => c.id !== rule.id), blank]);
  const then = charged(blank, on[0]!, tier);
  const from = sellsInstead(blank, tier, charged);

  /** To hold a price against, when it is known at the chosen seat sizes. */
  const against = (what: string, at: (h: string) => number | null, words: Omit<Compare, 'say' | 'sen'>): Compare | null => {
    const known = on.flatMap((h) => { const sen = at(h); return sen ? [{ h, sen }] : []; });
    const first = known[0];
    if (!first) return null;
    return { say: known.every((k) => k.sen === first.sen) ? what : `At ${seatLabel(first.h)} ${what.charAt(0).toLowerCase()}${what.slice(1)}`, sen: first.sen, ...words };
  };
  const saved = (prices: HeightPrices | undefined) => on.map((h) => prices?.[h] ?? null);

  return (
    <PriceWindow
      title={name}
      sub={[sofa.product.name, `seat ${ticked.map(seatLabel).join(', ')}`, SOFA_TIER_NAME[tier]].join(' · ')}
      start={field}
      fields={[
        {
          id: 'price',
          label: 'Combo price',
          saved: saved(selling),
          from: then,
          // The engine gives no figure for a set with accessories that would not sell as one.
          whenBlank: then === null ? (rule.accessories?.length ? 'Blank: each piece is charged by itself' : 'No price yet') : from ? `Blank: sells at ${writeRm(then)}, its ${SOFA_TIER_NAME[from]}` : `Blank: ${writeRm(then)}, each piece by itself`,
          clear: from ? `Leave blank and use ${SOFA_TIER_NAME[from]}` : 'Leave it blank',
          compare: against(rule.accessories?.length ? 'Its pieces add up to' : 'Modules add up to', (h) => sofa.partsSen(rule, h, tier), { below: 'Saves', above: 'above', same: 'Saves nothing' }),
        },
        {
          id: 'pwp',
          label: 'With PWP voucher',
          saved: saved(pwp),
          from: shown ?? then,
          whenBlank: 'No PWP price: a voucher changes nothing',
          clear: 'No PWP price',
          compare: ({ price }) => against('Combo price', (h) => (price === shown ? selling?.[h] : price) ?? charged(blank, h, tier), { below: 'Saves', above: 'above it', same: 'Saves nothing' }),
        },
      ]}
      onSave={async ({ price, pwp: voucher }) => {
        await change(setOf(rule), (version) => {
          const prices = withPrices(version, tier, on, { selling: price, pwp: voucher });
          if (!SOFA_PRICE_TIERS.some((t) => hasPrice(pricesAt({ ...version, ...prices }, t).selling))) {
            throw new Error('That is the only price this combo has. To stop selling it, delete the combo.');
          }
          return prices;
        }, day);
        const what = price ? `sells at ${writeRm(price)}` : price === null ? `has no ${SOFA_TIER_NAME[tier]} of its own` : voucher ? `sells at ${writeRm(voucher)} with a PWP voucher` : 'has no PWP price';
        say(`Saved. ${name} ${what}${fromWords(day)}`);
      }}
      onClose={onClose}
    >
      {heights.length > 1 && <ChipsRow label="Seat size" options={heights.map((h) => ({ value: h, label: seatLabel(h) }))} on={ticked} onChange={setTicked} />}
      <ComboStarts value={day} onChange={setDay} note={next && `The prices saved for ${shortDay(next.effectiveFrom)} take over that day.`} />
    </PriceWindow>
  );
}
