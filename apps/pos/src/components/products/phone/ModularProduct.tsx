// Modular, one product (screen 28): a row for each list of options with what is on, and a
// window to change it. The changes are collected in a bar at the bottom until they are saved.
import { useMemo, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { modularChipPools } from '../../../lib/products/modular-options';
import { bulkModelOf, bulkOffered, hasCompartmentSku, setBulkEdits, toggleBulkEdit, type BulkChipPool, type BulkEditKey } from '../../../lib/products/modular-bulk';
import { resolveCompartmentMeta } from '../../../lib/products/compartment-meta';
import { useMaintenanceConfig, type MaintenanceConfig } from '../../../lib/products/mfg-products-queries';
import { useProductModel, type ModelSkuRow, type ProductModelRow } from '../../../lib/products/product-models-queries';
import type { Product } from '../../../lib/products/products-list';
import { sizeNameOf } from '../../../lib/products/size-words';
import { useSpecialAddons, type SpecialAddonRow } from '../../../lib/queries';
import { serverWords } from '../../../lib/server-words';
import {
  NEEDED_KIND_LABEL, describeNeeded, neededKindsOf, readAccessoryOnSofa, readSofaAccessoryIds, type SofaAccessoryRole,
} from '../../../lib/sofa-accessories';
import { readArmsOptional } from '../../../lib/sofa-arms-optional';
import { goesOnSize, readAccessorySizes, readMixedSizes } from '../../../lib/sofa-mixed-sizes';
import { moduleNote, splitHand } from '../../../lib/sofa-module-words';
import { BottomBar } from '../../phone/BottomBar';
import { LeaveGuard } from '../../phone/LeaveGuard';
import { MessageProvider, useMessage } from '../../phone/Message';
import { PhoneButton } from '../../phone/PhoneButton';
import { Switch } from '../../phone/Switch';
import { writeRm } from './BigPrice';
import { NO_CHANGES, countChanges, modularContext, modularView, neededOf, useSaveModular, type ModularChanges } from './ModularChanges';
import { ChoicesWindow, FabricsWindow, ModulesWindow, SwitchesWindow, fabricCount, inchLabels, useFabricSeries, type SwitchRow } from './ModularWindows';
import { ListNote, Page, ProductHeader, ViewOnly } from './parts';
import styles from './Modular.module.css';

/** The height of the save bar without the phone's bottom edge, and a gap. */
const BAR = 72;

export function ModularProduct({ product, products, readonly }: { product: Product; products: readonly Product[]; readonly: boolean }) {
  const model = useProductModel(product.model?.id);
  const config = useMaintenanceConfig('master');
  const addons = useSpecialAddons();
  const error = model.error ?? config.error ?? addons.error;
  if (model.data && config.data?.data && addons.data) {
    return <Options product={product} products={products} row={model.data.model} skus={model.data.skus} cfg={config.data.data} addons={addons.data} readonly={readonly} />;
  }
  return (
    <>
      <ProductHeader product={product} section="modular" sub={product.code}>{readonly && <ViewOnly />}</ProductHeader>
      <Page><ListNote problem={!!error}>{error ? serverWords(error) : 'Loading…'}</ListNote></Page>
    </>
  );
}

type Part = BulkChipPool | 'needed' | 'seats';
interface Line { part: Part; name: string; words: string; /** Nothing is on, and that needs a look. */ none?: boolean; count?: ReactNode }

/** Selling reads an empty list as "every one", except where a sofa's legs, modules or fabrics are off. */
const NONE_OFFERS_ALL = 'None ticked, so every one is offered';

const addonPrice = ({ sellingPriceSen: sen, compartmentPrices }: SpecialAddonRow): string => [
  sen ? `${sen > 0 ? '+' : ''}${writeRm(sen)}` : 'Free',
  ...compartmentPrices.map((c) => `with ${c.compartment} ${c.sellingPriceSen > 0 ? '+' : ''}${writeRm(c.sellingPriceSen)}`),
].join(' · ');

function Options({ product, products, row, skus, cfg, addons, readonly }: {
  product: Product;
  products: readonly Product[];
  row: ProductModelRow;
  /** Every SKU of the Model, also what is switched off. */
  skus: readonly ModelSkuRow[];
  cfg: MaintenanceConfig;
  addons: readonly SpecialAddonRow[];
  readonly: boolean;
}) {
  const [changes, setChanges] = useState<ModularChanges>(NO_CHANGES);
  const [open, setOpen] = useState<Part | null>(null);
  const fabrics = useFabricSeries();
  const save = useSaveModular();

  const ctx = useMemo(() => modularContext(products, cfg), [products, cfg]);
  const model = useMemo(() => bulkModelOf(row, skus), [row, skus]);
  const view = useMemo(() => modularView(model, changes, ctx), [model, changes, ctx]);
  const { before, after } = view;
  const seriesOf = useMemo(() => new Map((fabrics.series ?? []).flatMap((s) => s.colours.map((c) => [c.colourId, s.id] as const))), [fabrics.series]);
  const count = countChanges(view, ctx, (colour) => seriesOf.get(colour) ?? colour);

  const isSofa = product.category === 'SOFA';
  const pools = modularChipPools(product.category, cfg, addons);
  const isOn = (pool: BulkChipPool) => (value: string) => !!after[pool]?.includes(value);
  const edit = (key: BulkEditKey) => setChanges((c) => ({ ...c, edits: toggleBulkEdit([model], c.edits, key, ctx) }));
  const toggle = (pool: BulkChipPool) => (value: string) => edit({ kind: 'chip', pool, value });

  const labels = {
    sizes: isSofa ? inchLabels(pools.sizes) : new Map(pools.sizes.map((v) => [v, sizeNameOf({ size_code: v, size_label: null }, cfg)])),
    leg_heights: inchLabels(pools.leg_heights),
    gaps: inchLabels(pools.gaps),
    divan_heights: inchLabels(pools.divan_heights),
  };
  // One that is on without a SKU stays in the list, or nobody could take it off.
  const modules = pools.compartments.filter((c) => hasCompartmentSku(model, c) || before.compartments?.includes(c))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const offeredAddons = addons.filter((a) => pools.specials.includes(a.code));
  // Ticked ones that are off, or no longer on the sofa, stay for the same reason.
  const ticked = readSofaAccessoryIds(before);
  const accessories = isSofa ? products.flatMap((p): (SwitchRow & { onSofa: boolean })[] => {
    if (p.category !== 'FABRIC_ACCESSORY' || !p.model) return [];
    const onSofa = readAccessoryOnSofa(p.model.allowed_options);
    if (!(p.model.active && onSofa) && !ticked.includes(p.model.id)) return [];
    const price = p.skus.find((s) => s.sell_price_sen)?.sell_price_sen;
    return [{ value: p.model.id, label: p.name, onSofa, sub: !p.model.active ? 'Off' : !onSofa ? 'Not on the sofa' : price ? `+${writeRm(price)}` : 'No price yet' }];
  }) : [];
  const offered = bulkOffered(readSofaAccessoryIds(after), ctx);
  const kinds = neededKindsOf(offered);
  const needed = neededOf(after, ctx);
  // Mix seat sizes: which seats each cushion goes on. An arm rest clips onto any end.
  const seatSizes = pools.sizes.filter((s) => after.sizes?.includes(s));
  const seatFitted = isSofa && readMixedSizes(after) && seatSizes.length > 1
    ? offered.filter((o) => o.role !== 'arm').map((o) => ({ id: o.modelId, label: accessories.find((a) => a.value === o.modelId)?.label ?? 'Accessory' })) : [];
  const goesOn = (id: string, size: string) => goesOnSize(readAccessorySizes(after), id, size);

  const choices = (part: keyof typeof labels, name: string, noneIsAll = true): Line[] => {
    const on = pools[part].filter(isOn(part));
    return pools[part].length ? [{ part, name, words: on.map((v) => labels[part].get(v)).join(', ') || (noneIsAll ? NONE_OFFERS_ALL : 'None'), none: !on.length }] : [];
  };
  const list = (part: Part, name: string, on: readonly string[], rest: Partial<Line> = {}): Line => ({ part, name, words: on.join(', ') || 'None', none: !on.length, ...rest });
  const shades = fabricCount(fabrics.series ?? [], isOn('fabrics'));
  const fabricLine = list('fabrics', 'Fabrics', (fabrics.series ?? []).filter((s) => s.colours.some((c) => isOn('fabrics')(c.colourId))).map((s) => s.label),
    fabrics.series ? { count: `${shades.colours} ${shades.colours === 1 ? 'colour' : 'colours'}` } : { words: fabrics.error ? 'Could not load the fabrics' : 'Loading…', none: !!fabrics.error });
  const addonLines = offeredAddons.length ? [list('specials', 'Special add-ons', offeredAddons.filter((a) => isOn('specials')(a.code)).map((a) => a.label))] : [];
  const lines: Line[] = isSofa ? [
    ...choices('sizes', 'Seat sizes'),
    ...(pools.compartments.length ? [list('compartments', 'Modules', [...new Set(modules.filter(isOn('compartments')).map((c) => splitHand(c).base))], { count: `${modules.filter(isOn('compartments')).length} of ${modules.length}` })] : []),
    fabricLine,
    ...choices('leg_heights', 'Leg heights', false),
    ...addonLines,
    ...(accessories.length ? [list('sofa_accessories', 'Sofa accessories', accessories.filter((a) => isOn('sofa_accessories')(a.value)).map((a) => a.label), { none: false })] : []),
    ...(kinds.length ? [list('needed', 'Needed to order', needed.length ? needed.map((k) => NEEDED_KIND_LABEL[k]) : ['Nothing: a sofa can go without'], { none: false })] : []),
  ] : [
    ...choices('sizes', 'Sizes'),
    ...choices('divan_heights', 'Divan heights'),
    ...choices('leg_heights', 'Leg heights'),
    ...choices('gaps', 'Mattress gaps'),
    ...addonLines,
    ...(product.category === 'BEDFRAME' ? [fabricLine] : []),
  ];

  const shared = { disabled: readonly, onClose: () => setOpen(null) };
  const chips = (part: keyof typeof labels, title: string, sub: string, none = NONE_OFFERS_ALL) => (
    <ChoicesWindow
      {...shared}
      title={title}
      sub={sub}
      options={pools[part].map((value) => ({ value, label: labels[part].get(value) ?? value }))}
      isOn={isOn(part)}
      onToggle={toggle(part)}
      note={pools[part].some(isOn(part)) ? undefined : `${none}.`}
    />
  );
  const windows: Partial<Record<Part, () => ReactNode>> = {
    seats: () => (
      <SwitchesWindow
        {...shared}
        title="Accessories by seat"
        sub="Which seats each one goes on"
        rows={seatFitted.flatMap((a) => seatSizes.map((s) => ({ value: `${a.id}|${s}`, label: a.label, sub: `${inchLabels([s]).get(s)} seats` })))}
        isOn={(v) => { const [id, size] = v.split('|') as [string, string]; return goesOn(id, size); }}
        onToggle={(v) => { const [id, size] = v.split('|') as [string, string]; setChanges((c) => ({ ...c, seats: [...(c.seats ?? []), [id, size]] })); }}
        note="Each goes on one seat size at least."
      />
    ),
    sizes: () => (isSofa ? chips('sizes', 'Seat sizes', 'Inches') : chips('sizes', 'Sizes', 'Only the ones ticked can be sold')),
    leg_heights: () => (isSofa ? chips('leg_heights', 'Leg heights', 'Tick none to offer no legs', 'No legs are offered') : chips('leg_heights', 'Leg heights', 'Only the ones ticked can be picked')),
    divan_heights: () => chips('divan_heights', 'Divan heights', 'What a height adds is set in Special Add-ons'),
    gaps: () => chips('gaps', 'Mattress gaps', 'Space left for the mattress'),
    compartments: () => (
      <ModulesWindow
        {...shared}
        name={product.name}
        codes={modules}
        noteOf={(code) => moduleNote(code, resolveCompartmentMeta(code, cfg.sofaCompartmentMeta?.[code]).description)}
        missing={pools.compartments.length - modules.length}
        isOn={isOn('compartments')}
        onToggle={toggle('compartments')}
      />
    ),
    specials: () => (
      <SwitchesWindow
        {...shared}
        title="Special add-ons"
        sub="Prices are set in Special Add-ons"
        rows={offeredAddons.map((a) => ({ value: a.code, label: a.label, sub: addonPrice(a) }))}
        isOn={isOn('specials')}
        onToggle={toggle('specials')}
      />
    ),
    sofa_accessories: () => (
      <SwitchesWindow {...shared} title="Sofa accessories" sub="Offered while the sofa is being built" rows={accessories} isOn={isOn('sofa_accessories')} onToggle={toggle('sofa_accessories')} />
    ),
    needed: () => (
      <SwitchesWindow
        {...shared}
        title="Needed to order"
        sub="Each sofa must have one before it can be ordered"
        rows={kinds.map((k) => ({ value: k, label: NEEDED_KIND_LABEL[k], sub: needed.includes(k) ? 'A sofa cannot be ordered without one' : 'Optional' }))}
        isOn={(k) => needed.includes(k as SofaAccessoryRole)}
        onToggle={(k) => edit({ kind: 'needed', role: k as SofaAccessoryRole })}
        note={needed.length > 0 && (
          <>
            Before it can be ordered, each sofa needs {describeNeeded(offered.filter((o) => needed.includes(o.role)).map((o) => ({ role: o.role, code: accessories.find((a) => a.value === o.modelId)?.label ?? 'accessory' })))}.
            {needed.includes('arm') && ' An arm built into the sofa counts as an arm rest.'}
          </>
        )}
      />
    ),
    fabrics: () => (
      <FabricsWindow
        {...shared}
        {...fabrics}
        wasOn={(colour) => !!before.fabrics?.includes(colour)}
        isOn={isOn('fabrics')}
        onToggle={toggle('fabrics')}
        onSet={(colours, on) => setChanges((c) => ({ ...c, edits: setBulkEdits([model], c.edits, colours.map((value): BulkEditKey => ({ kind: 'chip', pool: 'fabrics', value })), on, ctx) }))}
      />
    ),
  };

  return (
    <MessageProvider above={count ? BAR : 0}>
      <ProductHeader product={product} section="modular" sub={product.code}>{readonly && <ViewOnly />}</ProductHeader>
      <Page bar={count > 0}>
        <div className={styles.parts}>
          {lines.map((l) => (
            <button key={l.part} type="button" className={styles.part} onClick={() => setOpen(l.part)}>
              <span>{l.name}<small data-none={l.none ? '' : undefined}>{l.words}</small></span>
              {l.count && <span className={styles.count}>{l.count}</span>}
              <ChevronRight size={18} strokeWidth={1.75} aria-hidden />
            </button>
          ))}
          {isSofa && (
            <div className={styles.part}>
              <span>Complete without arms</span>
              <Switch
                label="Complete without arms"
                on={readArmsOptional(after)}
                disabled={readonly}
                onChange={(on) => setChanges((c) => ({ ...c, arms: on === readArmsOptional(before) ? undefined : on }))}
              />
            </div>
          )}
          {isSofa && (
            <div className={styles.part}>
              <span>Mix seat sizes{readMixedSizes(after) && <small>{seatSizes.length > 1 ? 'Each module can have its own' : 'Needs two seat sizes'}</small>}</span>
              <Switch
                label="Mix seat sizes"
                on={readMixedSizes(after)}
                disabled={readonly}
                onChange={(on) => setChanges((c) => ({ ...c, mixed: on === readMixedSizes(before) ? undefined : on }))}
              />
            </div>
          )}
          {seatFitted.length > 0 && (
            <button type="button" className={styles.part} onClick={() => setOpen('seats')}>
              <span>Accessories by seat<small>{seatFitted.map((a) => `${a.label} ${seatSizes.filter((s) => goesOn(a.id, s)).map((s) => inchLabels([s]).get(s)).join(', ')}`).join(' · ')}</small></span>
              <ChevronRight size={18} strokeWidth={1.75} aria-hidden />
            </button>
          )}
        </div>
      </Page>
      {open && windows[open]?.()}
      {count > 0 && (
        <SaveBar
          name={product.name}
          count={count}
          onDiscard={() => setChanges(NO_CHANGES)}
          onSave={async () => {
            const undo = await save(row.id, changes, ctx);
            // What was changed while it was being saved is still to be saved.
            setChanges((now) => (now === changes ? NO_CHANGES : now));
            return undo;
          }}
        />
      )}
      <LeaveGuard when={count > 0}>What you changed on {product.name} is not saved yet.</LeaveGuard>
    </MessageProvider>
  );
}

function SaveBar({ name, count, onSave, onDiscard }: { name: string; count: number; onSave: () => Promise<(() => Promise<void>) | undefined>; onDiscard: () => void }) {
  const say = useMessage();
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const run = async () => {
    setSaving(true);
    setProblem(null);
    try {
      const undo = await onSave();
      say(`Saved. ${name}: ${count} ${count === 1 ? 'option' : 'options'} changed`, undo && (() => {
        undo().then(() => say(`${name} is as it was`), (error: unknown) => say(`Not undone. ${serverWords(error)}`));
      }));
    } catch (error) {
      setProblem(serverWords(error));
    }
    setSaving(false);
  };
  return (
    <BottomBar white label="Changes that are not saved">
      <div className={styles.bar}>
        {problem && <p role="alert">Not saved. {problem}</p>}
        <span aria-live="polite">{count} {count === 1 ? 'change' : 'changes'}</span>
        <PhoneButton look="text" className={styles.discard} disabled={saving} onClick={onDiscard}>Discard</PhoneButton>
        <PhoneButton className={styles.save} disabled={saving} onClick={() => void run()}>{saving ? 'Saving…' : 'Save'}</PhoneButton>
      </div>
    </BottomBar>
  );
}
