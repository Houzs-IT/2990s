// New combo (screen 30), in two steps of one window: which modules and accessories, then a
// price for each seat size and Price 1-6. Its modules cannot be changed once it is saved.
import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  ORDINARY_SOFA_TIER, SOFA_PRICE_TIERS, buildComboLabel, comboSlotsKey, findDuplicateCombo, maintValues, mirrorModules, mixedSizeKey, normalizeCompartmentCode, type SofaPriceTier,
} from '@2990s/shared';
import { byHeight, eitherWayRound, hasPrice, mixedLabel, storedSizeKey, type HeightPrices } from '@2990s/shared/pos/sofa-combo-rule';
import { useMaintenanceConfig } from '../../../lib/products/mfg-products-queries';
import { seatLabel } from '../../../lib/products/seat-sizes';
import { moduleCodeOf } from '../../../lib/products/sku-prices';
import { fetchComboVersions, useCreateSofaCombo, type SofaComboRule } from '../../../lib/products/sofa-combos-queries';
import { sofaModuleCharges } from '../../../lib/products/sofa-tier-charges';
import { serverWords } from '../../../lib/server-words';
import { comboAccessoryChoices, fmtAccessoryPrice, isPriced, listAnd } from '../../../lib/sofa-accessories';
import { readMixedSizes } from '../../../lib/sofa-mixed-sizes';
import { splitHand, type Hand } from '../../../lib/sofa-module-words';
import { comboTierPricesToSave, SOFA_TIER_NAME, SOFA_TIER_SHORT } from '../../../lib/sofa-price-tiers';
import { shortDay } from '../../phone/days';
import { useMessage } from '../../phone/Message';
import { PhoneButton } from '../../phone/PhoneButton';
import { ListTitle } from '../../phone/RowList';
import { Segment } from '../../phone/Segment';
import { Stepper } from '../../phone/Stepper';
import { Switch } from '../../phone/Switch';
import { Window } from '../../phone/Window';
import { readSen, writeRm, writeSen } from './BigPrice';
import type { ComboSofaData } from './ComboData';
import { ComboStarts, fromWords } from './ComboStarts';
import { comboWords, ownName } from './ComboWords';
import { startDays } from './fields';
import { ModulePicture } from './parts';
import styles from './Combos.module.css';

/** A module the sofa has SKUs of: "1A", with the code of each hand. */
interface Kind { base: string; codes: { code: string; hand: Hand | null }[]; /** Its lowest Price 2, in sen. */ sen: number | null; off: boolean }
/** In sen, by Price 1-6 and seat size. */
type Grid = Partial<Record<SofaPriceTier, HeightPrices>>;

export function ComboNew({ sofa, onSaved, onClose }: {
  sofa: ComboSofaData;
  /** The Price 1-6 it has a price at. */
  onSaved: (tiers: SofaPriceTier[]) => void;
  onClose: () => void;
}) {
  const { product, code: baseModel, combos } = sofa;
  const say = useMessage();
  const qc = useQueryClient();
  const create = useCreateSofaCombo();
  const everySize = maintValues(useMaintenanceConfig('master').data?.data?.sofaSizes);
  const sizes = sofa.sizes.length ? [...sofa.sizes].sort(byHeight) : everySize;

  // The hands of each module that is in the set: { "1A": ["LHF", "RHF"], "1NA": [null] }.
  const [chosen, setChosen] = useState<Record<string, (Hand | null)[]>>({});
  const [mirror, setMirror] = useState(true);
  const [qty, setQty] = useState<Record<string, number>>({});
  const [pricing, setPricing] = useState(false);
  const [mix, setMix] = useState<string[]>([]);
  const [mixed, setMixed] = useState<{ of: string; keys: string[] }>({ of: '', keys: [] });
  const [grid, setGrid] = useState<Grid>({});
  const [day, setDay] = useState(() => startDays().today);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const kinds = useMemo(() => {
    const charges = sofaModuleCharges(product.skus);
    const on = new Set((product.model?.allowed_options.compartments ?? []).map(normalizeCompartmentCode));
    const found = new Map<string, Kind>();
    for (const sku of [...product.skus].sort((a, b) => a.code.localeCompare(b.code))) {
      if (sku.one_shot) continue;
      const code = moduleCodeOf(sku);
      const { base, hand } = splitHand(code);
      const kind = found.get(base) ?? { base, codes: [], sen: null, off: true };
      const prices = [kind.sen, ...sizes.map((h) => charges(sku, h, ORDINARY_SOFA_TIER))].filter((sen): sen is number => !!sen);
      found.set(base, { base, codes: [...kind.codes, { code, hand }], sen: prices.length ? Math.min(...prices) : null, off: kind.off && !on.has(code) });
    }
    return [...found.values()].sort((a, b) => a.base.localeCompare(b.base, undefined, { numeric: true }));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the sizes are the product's, or the config's
  }, [product, everySize.length]);
  const choices = useMemo(() => comboAccessoryChoices(product.model?.allowed_options, sofa.accessories.map((p) => p.model!), sofa.accessories.flatMap((p) => p.skus)), [product.model, sofa.accessories]);

  const slots = kinds.flatMap((k) => (chosen[k.base] ?? []).map((hand) => [k.codes.find((c) => c.hand === hand)!.code]));
  // Houzs refuses a set of one module that says "either side": its price would go to one piece.
  const canMirror = slots.length > 1 && comboSlotsKey(mirrorModules(slots)) !== comboSlotsKey(slots);
  const modules = canMirror && mirror ? eitherWayRound(slots) : slots;
  const pieces = choices.filter((c) => qty[c.modelId]);
  const accessories = pieces.map((c) => ({ modelId: c.modelId, qty: qty[c.modelId]! }));
  const unpriced = pieces.filter((c) => !isPriced(c));
  const name = [comboWords(modules), sofa.accessoryText(accessories, 'name')].filter(Boolean).join(' + ');
  const things = accessories.length ? 'Its pieces' : 'Modules';
  // Modular › Mix seat sizes: a price for one size a slot. Mixes are for these very modules.
  const slotsNow = JSON.stringify(slots);
  const mixes = mixed.of === slotsNow ? mixed.keys : [];
  const canMix = slots.length > 1 && sizes.length > 1 && readMixedSizes(product.model?.allowed_options);
  const mixOf = slots.map((_, i) => mix[i] ?? sizes[0]!);
  const heights = [...sizes, ...mixes];
  const pricesOf = (t: SofaPriceTier): HeightPrices => Object.fromEntries(Object.entries(grid[t] ?? {}).filter(([h]) => heights.includes(h)));
  const partsSen = (height: string, tier: SofaPriceTier) => sofa.partsSen({ baseModel, modules: slots, accessories }, height, tier);

  const add = (kind: Kind, n: number) => setChosen((now) => {
    const had = now[kind.base] ?? [];
    if (n < had.length) return { ...now, [kind.base]: had.slice(0, n) };
    // The side the set has least of: a sofa ends in one of each.
    const hands = kind.codes.map((c) => c.hand);
    const used = Object.values(now).flat();
    const next = hands.length > 1 && used.filter((h) => h === 'LHF').length > used.filter((h) => h === 'RHF').length ? 'RHF' : hands[0]!;
    return { ...now, [kind.base]: [...had, next] };
  });

  const sums = [...new Set(sizes.map((h) => partsSen(h, ORDINARY_SOFA_TIER)).filter((sen): sen is number => sen !== null))].sort((a, b) => a - b);
  // A set may be sold with a module that has no price by itself: then there is no sum to show.
  const bare = kinds.find((k) => k.sen === null && chosen[k.base]?.length)?.base ?? unpriced[0]?.name ?? 'One of them';
  const sum = !slots.length ? 'RM 0' : !sums.length ? `${bare} has no price` : sums.length === 1 ? writeRm(sums[0]!) : `${writeRm(sums[0]!)} to ${writeSen(sums.at(-1)!)}`;

  const nameOf = (combo: SofaComboRule) => ownName(combo) || comboWords(combo.modules);
  const twin = () => {
    const same = findDuplicateCombo(baseModel, modules, combos, accessories);
    return same && `A combo for these modules${accessories.length ? ' and sofa accessories' : ''} already exists on ${product.name}: ${nameOf(same)}. Change its prices instead of adding it again.`;
  };

  const tiers = SOFA_PRICE_TIERS.filter((t) => hasPrice(pricesOf(t)));
  const count = tiers.flatMap((t) => Object.values(pricesOf(t)).filter((sen) => sen !== null)).length;
  const saved = (t: SofaPriceTier): HeightPrices => Object.fromEntries(Object.entries(pricesOf(t)).map(([h, sen]) => [storedSizeKey(modules, h), sen]));
  const save = async () => {
    setSaving(true);
    setProblem(null);
    try {
      const again = twin();
      if (again) throw new Error(again);
      // One that waits for its day is in no list, so ask for this very set.
      const kept = (await fetchComboVersions({ baseModel, modules, accessories, tier: ORDINARY_SOFA_TIER, customerId: null })).find((v) => !v.deletedAt);
      if (kept) throw new Error(kept.effectiveFrom > startDays().today ? `This combo is saved already. It starts on ${shortDay(kept.effectiveFrom)} and shows here from that day.` : `This combo is saved already: ${nameOf(kept)}.`);
      const pieceCodes = sofa.accessoryText(accessories);
      await create.mutateAsync({
        baseModel,
        modules,
        ...(accessories.length ? { accessories } : {}),
        tier: ORDINARY_SOFA_TIER,
        customerId: null,
        sellingPricesByHeight: saved(ORDINARY_SOFA_TIER),
        tierPrices: comboTierPricesToSave(Object.fromEntries(tiers.map((t) => [t, { sellingPricesByHeight: saved(t), pwpPricesByHeight: {} }])), ORDINARY_SOFA_TIER),
        // The PWP picker and Sales analysis know a combo by its label, so one with
        // accessories is never left to be named after its modules alone.
        label: pieceCodes ? `${buildComboLabel(modules)} + ${pieceCodes}` : null,
        effectiveFrom: day,
        notes: null,
      });
      await qc.refetchQueries({ queryKey: ['sofa-combos'] }, { cancelRefetch: false });
      const later = fromWords(day);
      say(`Saved. New combo ${name}, ${count} ${count === 1 ? 'price' : 'prices'}${later && `${later}. It shows here from that day`}`);
      if (!later) onSaved(tiers);
      onClose();
    } catch (error) {
      setProblem(serverWords(error));
      setSaving(false);
    }
  };

  if (!pricing) {
    return (
      <Window
        key="modules"
        from={104}
        title="New combo"
        sub={product.name}
        onClose={onClose}
        footer={(
          <div className={styles.foot}>
            {problem && <p role="alert" className={styles.problem}>{problem}</p>}
            {canMirror && (
              <div className={styles.mirror}>
                <span>Mirror<small>{mirror ? 'Sells at this price built either way round' : 'This way round only: the mirrored sofa pays its usual prices'}</small></span>
                <Switch label="Mirror" on={mirror} onChange={(on) => { setMirror(on); setProblem(null); }} />
              </div>
            )}
            <div className={styles.sum}>
              <span aria-live="polite"><small>{things} add up to</small>{sum}</span>
              <PhoneButton disabled={!slots.length} onClick={() => { const again = twin(); setProblem(again); setPricing(!again); }}>Set prices</PhoneButton>
            </div>
          </div>
        )}
      >
        {kinds.map((k) => {
          const hands = chosen[k.base] ?? [];
          return (
            <div key={k.base} className={styles.kind}>
              <div className={styles.pick}>
                <ModulePicture code={k.codes.find((c) => c.hand === hands[0])?.code ?? k.codes[0]!.code} />
                <span className={styles.what}>{k.base}<small>{[k.sen === null ? 'No price' : writeRm(k.sen), k.off && 'off in Modular'].filter(Boolean).join(' · ')}</small></span>
                <Stepper label={k.base} circle={34} value={hands.length} max={9} onChange={(n) => { add(k, n); setProblem(null); }} />
              </div>
              {k.codes[0]!.hand !== null && hands.map((hand, i) => (
                <div key={i} className={styles.hand}>
                  <Segment
                    tall
                    label={`${k.base} number ${i + 1}, which side`}
                    value={hand as Hand}
                    onChange={(to) => { setChosen((now) => ({ ...now, [k.base]: hands.map((h, j) => (j === i ? to : h)) })); setProblem(null); }}
                    options={(['LHF', 'RHF'] as const).map((h) => ({ value: h, label: h, disabled: !k.codes.some((c) => c.hand === h) }))}
                  />
                </div>
              ))}
            </div>
          );
        })}
        {!kinds.length && <p className={styles.note}>{product.name} has no SKUs yet. Make them on the computer first.</p>}
        <div className={styles.pieces}><ListTitle>Sofa accessory</ListTitle></div>
        {choices.map((c) => (
          <div key={c.modelId} className={styles.kind}>
            <div className={styles.pick}>
              <span className={styles.what}>{c.name}<small>{isPriced(c) ? `${fmtAccessoryPrice(c.priceSen!)} each` : 'Price not set'}</small></span>
              <Stepper label={c.name} circle={34} value={qty[c.modelId] ?? 0} max={30} onChange={(n) => { setQty((now) => ({ ...now, [c.modelId]: n })); setProblem(null); }} />
            </div>
          </div>
        ))}
        {!choices.length && <p className={styles.note}>None are ticked for {product.name} in Modular.</p>}
        {unpriced.length > 0 && <p className={styles.note}>This combo sells once {listAnd(unpriced.map((c) => c.name))} {unpriced.length === 1 ? 'has' : 'have'} a price in SKU Master.</p>}
      </Window>
    );
  }

  const [first = '', ...rest] = sizes;
  const firstRow = SOFA_PRICE_TIERS.map((t) => [t, grid[t]?.[first] ?? null] as const);
  return (
    <Window
      key="prices"
      from={104}
      title={name}
      onBack={() => { setPricing(false); setProblem(null); }}
      onClose={onClose}
      footer={(
        <div className={styles.foot}>
          <div className={styles.starts}><ComboStarts value={day} onChange={setDay} /></div>
          {problem && <p role="alert" className={styles.problem}>{problem}</p>}
          <PhoneButton wide disabled={!count || saving} onClick={() => void save()}>
            {saving ? 'Saving…' : !count ? 'Save combo' : `Save combo · ${count} ${count === 1 ? 'price' : 'prices'}`}
          </PhoneButton>
        </div>
      )}
    >
      <p className={styles.note}>Blank = not sold as a set in those fabrics.</p>
      {heights.map((h) => {
        const parts = partsSen(h, ORDINARY_SOFA_TIER);
        return (
          <div key={h} className={styles.seat}>
            <h3>{mixedLabel(modules, h)?.replace(/"/g, '″') ?? `Seat ${seatLabel(h)}`}{parts !== null && <small>{things} add up to {writeRm(parts)}</small>}</h3>
            <div className={styles.cells}>
              {SOFA_PRICE_TIERS.map((t) => {
                const sen = grid[t]?.[h] ?? null;
                const own = sen === null ? null : partsSen(h, t);
                const gap = own === null ? 0 : own - sen!;
                return (
                  <GridPrice
                    key={t}
                    level={SOFA_TIER_SHORT[t]}
                    label={`Seat ${seatLabel(h)}, ${SOFA_TIER_NAME[t]}, RM`}
                    sen={sen}
                    gap={own === null ? '' : gap > 0 ? `saves ${writeSen(gap)}` : gap < 0 ? `${writeSen(-gap)} above` : 'saves 0'}
                    look={gap > 0 ? 'saves' : gap < 0 ? 'above' : undefined}
                    onChange={(next) => { setGrid((now) => ({ ...now, [t]: { ...now[t], [h]: next } })); setProblem(null); }}
                  />
                );
              })}
            </div>
          </div>
        );
      })}
      {rest.length > 0 && firstRow.some(([, sen]) => sen !== null) && (
        <div className={styles.copy}>
          <PhoneButton look="line" onClick={() => setGrid(Object.fromEntries(firstRow.map(([t, sen]) => [t, { ...grid[t], ...Object.fromEntries(sizes.map((h) => [h, sen])) }])))}>Copy {seatLabel(first)} to every seat</PhoneButton>
        </div>
      )}
      {canMix && (
        <>
          <div className={styles.pieces}><ListTitle>Mix seat sizes</ListTitle></div>
          {slots.map((slot, i) => (
            <div key={i} className={styles.hand}>
              <p className={styles.note}>{slot[0]}</p>
              <Segment
                tall
                label={`Seat size of ${slot[0]}`}
                value={mixOf[i]!}
                onChange={(to) => setMix(mixOf.map((s, j) => (j === i ? to : s)))}
                options={sizes.map((s) => ({ value: s, label: seatLabel(s) }))}
              />
            </div>
          ))}
          <div className={styles.copy}>
            <PhoneButton
              look="line"
              disabled={new Set(mixOf).size < 2 || mixes.includes(mixedSizeKey(mixOf))}
              onClick={() => setMixed({ of: slotsNow, keys: [...mixes, mixedSizeKey(mixOf)] })}
            >
              Add this mix
            </PhoneButton>
          </div>
        </>
      )}
    </Window>
  );
}

/** One box of the grid. While it has the focus it shows what was typed. */
function GridPrice({ level, label, sen, gap, look, onChange }: { level: string; label: string; sen: number | null; gap: string; look?: 'saves' | 'above'; onChange: (sen: number | null) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <label>
      <span aria-hidden>{level}</span>
      <input
        type="text"
        inputMode="decimal"
        autoComplete="off"
        aria-label={label}
        placeholder="–"
        value={typed ?? (sen === null ? '' : writeSen(sen))}
        data-set={sen === null ? undefined : ''}
        onFocus={() => setTyped(sen === null ? '' : writeSen(sen).replace(/,/g, ''))}
        onBlur={() => setTyped(null)}
        onChange={(e) => {
          const next = readSen(e.target.value);
          if (next === undefined) return;
          setTyped(e.target.value);
          onChange(next || null);
        }}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
      />
      <small data-gap={look}>{gap}</small>
    </label>
  );
}
