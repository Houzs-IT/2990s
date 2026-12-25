// ----------------------------------------------------------------------------
// SofaComboTab — Sofa Combo Pricing UI.
//
// Commander 2026-05-28 ("去查看 hookka 的 combo module 把整个 copy 过来").
// Ported from HOOKKA's combo module spec — built fresh from the UI screenshot
// + commander's pricing-role + height-tier decisions.
//
// 2026-05-28 update — commander dropped customer scoping for 2990's B2C model
// ("2990 是不需要的。因为是 B2C 直接 apply 给全顾客的"). Removed:
//   · Copy-to-customer button + modal + API endpoint
//   · Customer filter dropdown
//   · Customer picker in New Combo modal (always null = applies to all)
//   · Customer chip on combo cards
// The DB column `customer_id` stays for future optionality but the UI never
// writes to it; every combo persists with customer_id = null.
//
// Layout:
//   header   — "Sofa Combo Pricing" + subtitle + "+ New Combo"
//   filters  — Model dropdown (Model names; base_model codes as values) + "N rules"
//   tier     — which Price 1-4 the cards show (owner 2026-12-25)
//   list     — grouped by base model; each combo card has the module
//              composition + per-seat-height prices + Effective date
//              + Edit/History/Delete actions. A tier lists the combos it sells;
//              the others get one line under the cards, and Delete takes the
//              price of the tier on screen (owner 2026-12-25).
//
// Owner 2026-12-25 — a combo made here can include sofa accessories (back
// cushions, sand backs, arm rests), as one saved from the Custom build could
// already. The engine matches and prices them (shared sofa-combo-pricing); the
// pieces offered are the ones the Model ticks in Modular.
//
// Owner 2026-12-25 — the Custom build's Add to Combo Price is this page's form
// (ComposerModal with a `draft`), filled in from the canvas. Change it once.
// ----------------------------------------------------------------------------

import { Fragment, useMemo, useState, type CSSProperties } from 'react';
import { Plus, Minus, Pencil, Trash2, History, X, FlipHorizontal2 } from 'lucide-react';
import { Button } from '@2990s/design-system';
import { ORDINARY_SOFA_TIER, SOFA_MODULES, SOFA_PRICE_TIERS, normalizeCompartmentCode, buildComboLabel, comboSlotsKey, findDuplicateCombo, maintValues, mirrorCode, mirrorModules, sofaTierWalk, type SofaPriceTier } from '@2990s/shared';
import {
  useSofaCombos,
  useCreateSofaCombo,
  useUpdateSofaCombo,
  useDeleteSofaCombo,
  useSofaComboHistory,
  type SofaComboRule,
} from '../../lib/products/sofa-combos-queries';
import { useMfgProducts, useMaintenanceConfig } from '../../lib/products/mfg-products-queries';
import { useProductModels, type ProductModelRow } from '../../lib/products/product-models-queries';
import { sofaComboCharges } from '../../lib/products/sofa-tier-charges';
import { comboAccessoryChoices, fmtAccessoryPrice, isPriced } from '../../lib/sofa-accessories';
import { SOFA_TIER_NAME, SOFA_TIER_SHORT, type ComboTierPricesWire } from '../../lib/sofa-price-tiers';
import { SofaTierHint, SofaTierToggle } from './SofaTierToggle';

// Seat heights mirror the live Maintenance pool (Products → Maintenance
// → Sofa → Sizes; config key `sofaSizes`). This fallback only shows if that
// config fails to load — same default the rest of the app uses.
const HEIGHTS_FALLBACK = ['24', '26', '28', '30', '32', '35'];

const ICON_PROPS = { size: 14, strokeWidth: 1.75 } as const;

const fmtRm = (centi: number | null | undefined): string => {
  if (centi == null) return '—';
  return `RM ${(centi / 100).toLocaleString('en-MY', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
};

const fmtDate = (iso: string): string => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
};

const todayIso = (): string => new Date().toISOString().slice(0, 10);

const ALL_MODULE_CODES = SOFA_MODULES.map((m) => m.id).sort();

type ComboMode = 'view' | 'add-only' | 'full';

type ComboTabProps = {
  /** POS port: lock write affordances when the viewer is sales-side
   *  (sales / sales_executive / outlet_manager). Combo rules remain
   *  visible — useful for confirming the price the configurator quoted —
   *  but New Combo / Edit / Delete buttons hide. Legacy prop. */
  readonly?: boolean;
  /** Commander 2026-05-28 three-tier role gate. Overrides `readonly`
   *  when supplied. 'view' = no writes; 'add-only' = + New Combo only,
   *  no edit/delete on existing cards; 'full' = identical to Backend. */
  mode?: ComboMode;
};

export const SofaComboTab = ({ readonly = false, mode }: ComboTabProps) => {
  // Resolve effective mode. Caller-supplied `mode` wins.
  const effectiveMode: ComboMode =
    mode ?? (readonly ? 'view' : 'full');
  const canAdd  = effectiveMode !== 'view';
  const canEdit = effectiveMode === 'full';
  const [baseModelFilter, setBaseModelFilter] = useState<string>('');
  const [tier, setTier] = useState<SofaPriceTier>(ORDINARY_SOFA_TIER);
  const [composer, setComposer] = useState<{ open: boolean; editing?: SofaComboRule }>({ open: false });
  const [historyFor, setHistoryFor] = useState<SofaComboRule | null>(null);
  const [deleting, setDeleting] = useState<SofaComboRule | null>(null);

  // Default scope: customer_id = null (applies to all). 2990 is B2C, so we
  // never let the UI write a customer_id.
  const combosQ = useSofaCombos({
    baseModel: baseModelFilter || undefined,
    customerId: null,
  });
  const productsQ = useMfgProducts({ category: 'SOFA' });

  // Combos are stored against the base_model CODE, so the code stays the key
  // (filter value, grouping, saves). Staff read the Model's live NAME, as in
  // the SKU Master filter (#829): owner 2026-11-06, "follow the model name".
  // A code with no named SKU shows as itself.
  const modelNames = useMemo(() => {
    const names = new Map<string, string>();
    for (const p of productsQ.data ?? []) {
      const name = p.model_name?.trim();
      if (p.base_model && name) names.set(p.base_model, name);
    }
    return names;
  }, [productsQ.data]);
  const modelName = (code: string): string => modelNames.get(code) ?? code;

  const baseModels = useMemo<ModelOption[]>(() => {
    const set = new Set<string>();
    for (const p of productsQ.data ?? []) {
      if (p.base_model) set.add(p.base_model);
    }
    for (const r of combosQ.data ?? []) set.add(r.baseModel);
    return [...set]
      .map((code) => ({ code, name: modelNames.get(code) ?? code }))
      .sort(byModelName);
  }, [productsQ.data, combosQ.data, modelNames]);

  const grouped = useMemo(() => {
    const map = new Map<string, SofaComboRule[]>();
    for (const r of combosQ.data ?? []) {
      const arr = map.get(r.baseModel) ?? [];
      arr.push(r);
      map.set(r.baseModel, arr);
    }
    return [...map.entries()].sort((a, b) => byModelName(
      { code: a[0], name: modelNames.get(a[0]) ?? a[0] },
      { code: b[0], name: modelNames.get(b[0]) ?? b[0] },
    ));
  }, [combosQ.data, modelNames]);

  const chargedAt = useMemo(() => sofaComboCharges(productsQ.data ?? [], combosQ.data ?? []), [productsQ.data, combosQ.data]);

  const total = combosQ.data?.length ?? 0;
  const accessoryText = useAccessoryText();
  const sofaModels = useSofaModels().byCode;
  const heightsOf = (code: string): string[] | undefined => sofaModels.get(code)?.allowed_options?.sizes;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, padding: '8px 0' }}>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16 }}>
        <div>
          <h2 style={{
            fontFamily: 'var(--font-display)',
            fontSize: 'var(--fs-22)',
            color: 'var(--c-ink)',
            margin: 0,
          }}>
            Sofa Combo Pricing
          </h2>
          <p style={{
            fontFamily: 'var(--font-sans)',
            fontSize: 'var(--fs-13)',
            color: 'var(--fg-soft)',
            margin: '4px 0 0',
            maxWidth: 720,
          }}>
            Module-set combo deals — a fixed price for a module set, at each seat
            height and fabric tier. Append-only history; edits = a new row with a
            fresher effective date. All combos apply to every customer (2990 B2C model).
          </p>
        </div>
        {canAdd && (
          <Button variant="primary" onClick={() => setComposer({ open: true })}>
            <Plus {...ICON_PROPS} style={{ marginRight: 6 }} /> New Combo
          </Button>
        )}
      </div>

      {/* Filters, with the tier at the right end; under them the count, with what
          the tier is for. As in SKU Master (owner 2026-12-25). */}
      <div style={{
        display: 'flex', flexDirection: 'column', gap: 6, padding: '12px 16px',
        background: 'var(--c-paper)', borderRadius: 'var(--radius-md)',
        border: '1px solid var(--line)',
      }}>
        <div style={{ ...splitRow, alignItems: 'center' }}>
          <select
            value={baseModelFilter}
            onChange={(e) => setBaseModelFilter(e.target.value)}
            aria-label="Model"
            style={selectStyle}
          >
            <option value="">All models</option>
            {baseModels.map((m) => <option key={m.code} value={m.code}>{m.name}</option>)}
          </select>
          <SofaTierToggle value={tier} onChange={setTier} />
        </div>
        {/* Reversed, so that on a narrow screen the text stays under the toggle. */}
        <div style={{ ...splitRow, flexWrap: 'wrap-reverse', alignItems: 'baseline' }}>
          <span style={{
            fontFamily: 'var(--font-sans)', fontSize: 'var(--fs-13)', color: 'var(--fg-soft)',
          }}>
            {total} {total === 1 ? 'rule' : 'rules'}
          </span>
          <SofaTierHint value={tier} />
        </div>
      </div>

      {/* List */}
      {combosQ.isLoading ? (
        <p style={{ color: 'var(--fg-muted)' }}>Loading…</p>
      ) : grouped.length === 0 ? (
        <div style={{
          padding: 24, textAlign: 'center',
          background: 'var(--c-paper)', borderRadius: 'var(--radius-md)',
          border: '1px dashed var(--line)',
          color: 'var(--fg-muted)',
        }}>
          {canAdd
            ? <>No combo rules yet. Click <strong>+ New Combo</strong> to create one.</>
            : 'No combo rules yet.'}
        </div>
      ) : (
        grouped.map(([model, all]) => {
          const rules = all.filter((r) => listedAt(r, tier));
          const elsewhere = all.filter((r) => !listedAt(r, tier));
          return (
          <section key={model} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <h3 style={{
              fontFamily: 'var(--font-sans)',
              fontSize: 'var(--fs-15)',
              fontWeight: 600,
              color: 'var(--c-ink)',
              margin: 0,
              padding: '4px 0',
            }}>
              {modelName(model)} {rules.length > 0 && <span style={{ color: 'var(--fg-muted)', fontWeight: 400 }}>({rules.length} combo{rules.length !== 1 ? 's' : ''})</span>}
            </h3>
            {rules.length > 0 && <div style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(380px, 1fr))',
              gap: 12,
            }}>
              {rules.map((r) => (
                <ComboCard
                  key={r.id}
                  rule={r}
                  modelName={modelName(r.baseModel)}
                  pieces={accessoryText(r.accessories, 'name')}
                  offers={heightsOf(r.baseModel)}
                  tier={tier}
                  chargedAt={chargedAt}
                  /* canEdit gates Edit + Delete on existing cards. add-only
                     viewers see the card but no per-card edit affordances. */
                  canEdit={canEdit}
                  onEdit={() => setComposer({ open: true, editing: r })}
                  onHistory={() => setHistoryFor(r)}
                  onDelete={() => setDeleting(r)}
                />
              ))}
            </div>}
            {elsewhere.length > 0 && (
              <div role="group" aria-label={`Not sold at ${SOFA_TIER_NAME[tier]}`} style={elsewhereStyle}>
                <span style={noteStyle}>Not sold at {SOFA_TIER_NAME[tier]}</span>
                {elsewhere.map((r) => (
                  <div key={r.id} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px 12px' }}>
                    <span style={{ fontFamily: 'var(--font-sans)', fontSize: 'var(--fs-13)', color: 'var(--c-ink)' }}>{comboName(r)}</span>
                    <span style={noteStyle}>{pricedTiers(r).map((t) => SOFA_TIER_SHORT[t]).join(', ')} only</span>
                    {canEdit && (
                      <button type="button" onClick={() => setComposer({ open: true, editing: r })} style={ghostBtnStyle}>
                        <Pencil size={12} strokeWidth={1.75} /> Set a price
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
          );
        })
      )}

      {composer.open && (
        <ComposerModal
          editing={composer.editing}
          baseModels={baseModels}
          modelName={modelName}
          accessoryText={accessoryText}
          heightsOf={heightsOf}
          startTier={tier}
          onSaved={setTier}
          onClose={() => setComposer({ open: false })}
        />
      )}

      {deleting && (
        <DeleteModal rule={deleting} modelName={modelName(deleting.baseModel)} tier={tier} onClose={() => setDeleting(null)} />
      )}

      {historyFor && (
        <HistoryModal
          rule={historyFor}
          modelName={modelName(historyFor.baseModel)}
          pieces={accessoryText(historyFor.accessories)}
          offers={heightsOf(historyFor.baseModel)}
          onClose={() => setHistoryFor(null)}
        />
      )}
    </div>
  );
};

type ModelOption = { code: string; name: string };

const byModelName = (a: ModelOption, b: ModelOption): number =>
  a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }) || a.code.localeCompare(b.code);

/** The sofa Models by base_model code, which combos are stored under. */
function useSofaModels(enabled = true) {
  const skus = useMfgProducts({ category: 'SOFA', enabled });
  const models = useProductModels({ category: 'SOFA', enabled });
  const byCode = useMemo(() => {
    const byId = new Map((models.data ?? []).map((m) => [m.id, m] as const));
    const out = new Map<string, ProductModelRow>();
    for (const sku of skus.data ?? []) {
      const model = sku.model_id ? byId.get(sku.model_id) : undefined;
      if (sku.base_model && model) out.set(sku.base_model, model);
    }
    return out;
  }, [skus.data, models.data]);
  return { byCode, queries: [skus, models] };
}

// ─── Prices by seat height ─────────────────────────────────────────────
// Maintenance lists every seat height there is, 14 on 2026-12-25, and a Model
// sells one to six of them. A box for each of the 14, in one row, was too narrow
// to read a price in (owner 2026-12-25), and let 8212's prices go in under Flat
// while the Model sells DEFAULT. So a combo shows the heights its Model sells
// (Modular › sizes), and any other that already has a price.

type HeightPrices = Record<string, number | null>;

/** The tier a combo's own prices are for; its other tiers' are in tierPrices. */
const ownTier = (rule: SofaComboRule | undefined): SofaPriceTier => rule?.tier ?? ORDINARY_SOFA_TIER;

/** A combo's prices at one fabric tier; undefined = not priced there. */
const pricesAt = (rule: SofaComboRule | undefined, tier: SofaPriceTier): { selling?: HeightPrices; pwp?: HeightPrices } => {
  if (tier === ownTier(rule)) return { selling: rule?.sellingPricesByHeight, pwp: rule?.pwpPricesByHeight };
  const at = rule?.tierPrices?.[tier];
  return { selling: at?.sellingPricesByHeight, pwp: at?.pwpPricesByHeight };
};

const hasPrice = (prices: HeightPrices | undefined): boolean => Object.values(prices ?? {}).some((sen) => sen != null);

/** The tiers a combo has a price of its own at, a PWP one included. */
const pricedTiers = (rule: SofaComboRule): SofaPriceTier[] => SOFA_PRICE_TIERS.filter((t) => {
  const { selling, pwp } = pricesAt(rule, t);
  return hasPrice(selling) || hasPrice(pwp);
});

/** The tiers a fabric of one tier may be sold at, nearest first: a cheaper one
 *  where its own is blank, and Price 2 where Price 1 is. */
const sellsFrom = (tier: SofaPriceTier): SofaPriceTier[] =>
  (tier === 'PRICE_1' ? ['PRICE_1', ORDINARY_SOFA_TIER] : sofaTierWalk(tier));

/** Is this combo on a tier's list? It is where it sells there, at its own price or
 *  another tier's. One priced for leather only is not sold in an ordinary fabric. */
const listedAt = (rule: SofaComboRule, tier: SofaPriceTier): boolean =>
  sellsFrom(tier).some((t) => hasPrice(pricesAt(rule, t).selling)) || pricedTiers(rule).includes(tier);

const comboName = (rule: SofaComboRule): string => rule.label || buildComboLabel(rule.modules);

/** 24, 26, 43, then the ones in words: DEFAULT, Flat. */
const byHeight = (a: string, b: string): number =>
  (parseFloat(a) || Infinity) - (parseFloat(b) || Infinity) || a.localeCompare(b);

const heightLabel = (h: string): string => (/^\d/.test(h) ? `${h}"` : h);

/** Prices as someone types them, for the heights that have one. */
const typedPrices = (prices: HeightPrices | undefined): Record<string, string> => Object.fromEntries(
  Object.entries(prices ?? {}).flatMap(([h, sen]) => (sen == null ? [] : [[
    h, (sen / 100).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
  ]])),
);

/** "4,990" or "RM 4990.00" in sen; null = blank, NaN = not a price. */
const toSen = (typed: string | undefined): number | null => {
  const digits = (typed ?? '').replace(/rm|[,\s]/gi, '');
  if (!digits) return null;
  const rm = Number(digits);
  return Number.isFinite(rm) && rm >= 0 ? Math.round(rm * 100) : NaN;
};

/** A combo's selling prices at one tier, in boxes wide enough to read. A height
 *  priced at any tier has a box at them all, so the boxes stay put between tiers.
 *  `sells` = what a blank one is charged instead, shown in grey. */
function PriceCells({ rule, tier, offers, sells }: {
  rule: SofaComboRule;
  tier: SofaPriceTier;
  offers: string[] | undefined;
  sells?: (height: string) => number | null;
}) {
  const priced = SOFA_PRICE_TIERS.flatMap((t) => Object.entries(pricesAt(rule, t).selling ?? {}))
    .flatMap(([h, sen]) => (sen == null ? [] : [h]));
  const heights = [...new Set([...(offers ?? []), ...priced])].sort(byHeight);
  const { selling } = pricesAt(rule, tier);
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(108px, 1fr))', gap: 4 }}>
      {heights.map((h) => {
        const v = selling?.[h];
        return (
          <div key={h} style={{
            padding: '4px 6px',
            background: 'var(--c-cream)',
            borderRadius: 'var(--radius-sm)',
            textAlign: 'center',
          }}>
            <div style={{ fontFamily: 'var(--font-sans)', fontSize: 'var(--fs-12)', color: 'var(--fg-muted)' }}>
              {heightLabel(h)}
            </div>
            <div style={{
              fontFamily: 'var(--font-mono)',
              fontSize: 'var(--fs-14)',
              fontWeight: v == null ? 400 : 600,
              color: v == null ? 'var(--fg-soft)' : 'var(--c-ink)',
            }}>
              {fmtRm(v ?? sells?.(h))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ─── Sofa accessories ──────────────────────────────────────────────────

type AccessoryText = (pieces: SofaComboRule['accessories'], by?: 'code' | 'name') => string;

/** Writes a combo's pieces as "BC06 × 2 · SB01 × 1", or by name. A piece goes by
 *  its SKU, or by its Model once the SKU is switched off. */
function useAccessoryText(): AccessoryText {
  const { data: skus } = useMfgProducts({ category: 'FABRIC_ACCESSORY' });
  const { data: models } = useProductModels({ category: 'FABRIC_ACCESSORY' });
  return useMemo(() => {
    const known = new Map<string, { code: string; name: string }>();
    for (const m of models ?? []) known.set(m.id, { code: m.model_code, name: m.name });
    for (const s of skus ?? []) if (s.model_id) known.set(s.model_id, s);
    return (pieces, by = 'code') => (pieces ?? [])
      .map((p) => `${known.get(p.modelId)?.[by] ?? 'accessory'} × ${p.qty}`)
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      .join(' · ');
  }, [skus, models]);
}

/** The accessories a combo of this Model can include, and whether the lists
 *  they are read from have loaded. */
function useAccessoryChoices(baseModel: string, enabled: boolean) {
  const sofas = useSofaModels(enabled);
  const models = useProductModels({ category: 'FABRIC_ACCESSORY', enabled });
  const skus = useMfgProducts({ category: 'FABRIC_ACCESSORY', enabled });
  const sofaOptions = sofas.byCode.get(baseModel)?.allowed_options;
  const choices = useMemo(
    () => comboAccessoryChoices(sofaOptions, models.data ?? [], skus.data ?? []),
    [sofaOptions, models.data, skus.data],
  );
  const missing = [...sofas.queries, models, skus].filter((q) => q.data === undefined);
  return {
    choices,
    state: missing.length === 0 ? 'ready' as const : missing.some((q) => q.isError) ? 'error' as const : 'loading' as const,
    retry: () => { for (const q of missing) void q.refetch(); },
  };
}

// ─── Combo card ────────────────────────────────────────────────────────

function ComboCard({
  rule, modelName, pieces, offers, tier, chargedAt, onEdit, onHistory, onDelete, canEdit = true,
}: {
  rule: SofaComboRule;
  modelName: string;
  /** The sofa accessories its price covers, by name; '' = modules only. */
  pieces: string;
  /** The seat heights the Model sells. */
  offers: string[] | undefined;
  tier: SofaPriceTier;
  chargedAt: ReturnType<typeof sofaComboCharges>;
  onEdit: () => void;
  onHistory: () => void;
  onDelete: () => void;
  /** Show Edit + Delete on this card (admin/full only). add-only +
      view roles see the card but only History button. */
  canEdit?: boolean;
}) {
  const isActive = rule.effectiveFrom <= todayIso();
  return (
    <div style={{
      background: 'var(--c-paper)',
      border: '1px solid var(--line)',
      borderRadius: 'var(--radius-md)',
      padding: 12,
      display: 'flex',
      flexDirection: 'column',
      gap: 8,
    }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
        <span style={chipStyleStrong}>{modelName}</span>
        <span style={{
          flex: 1,
          fontFamily: 'var(--font-sans)',
          fontSize: 'var(--fs-13)',
          fontWeight: 500,
          color: 'var(--c-ink)',
        }}>
          {comboName(rule)}
        </span>
        {/* Only where this tier has a price to delete, not where it shows another's. */}
        {canEdit && pricedTiers(rule).includes(tier) && (
          <button
            type="button"
            onClick={onDelete}
            title="Delete"
            aria-label="Delete"
            style={iconBtnStyle}
          >
            <Trash2 size={14} strokeWidth={1.75} />
          </button>
        )}
      </div>

      {/* Always said, though a label may name them too: a label is free text,
          and typing the pieces there does not put them in the combo. */}
      {pieces && <div style={noteStyle}>Includes {pieces}</div>}

      <PriceCells
        rule={rule}
        tier={tier}
        offers={offers}
        sells={tier === ownTier(rule) ? undefined : (h) => chargedAt(rule, h, tier)}
      />

      {/* Footer */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ fontFamily: 'var(--font-sans)', fontSize: 'var(--fs-12)', color: 'var(--fg-soft)' }}>
          Effective {fmtDate(rule.effectiveFrom)}
        </span>
        <span style={isActive ? statusPillActive : statusPillPending}>
          {isActive ? 'Active' : 'Pending'}
        </span>
        <div style={{ flex: 1 }} />
        {canEdit && (
          <button type="button" onClick={onEdit} style={ghostBtnStyle}>
            <Pencil size={12} strokeWidth={1.75} /> Edit
          </button>
        )}
        <button type="button" onClick={onHistory} style={ghostBtnStyle}>
          <History size={12} strokeWidth={1.75} /> History
        </button>
      </div>
    </div>
  );
}

// ─── Delete ───────────────────────────────────────────────────────────
// Owner 2026-12-25: deleting on P1 took the P2 price with it. A combo is one row
// with a price per tier, so the bin deletes the price of the tier on screen, and
// the whole combo when that is its only one or when asked to.

function DeleteModal({ rule, modelName, tier, onClose }: {
  rule: SofaComboRule;
  modelName: string;
  tier: SofaPriceTier;
  onClose: () => void;
}) {
  const update = useUpdateSofaCombo();
  const remove = useDeleteSofaCombo();
  const [error, setError] = useState<string | null>(null);
  const busy = update.isPending || remove.isPending;
  const others = pricedTiers(rule).filter((t) => t !== tier);
  const { [tier]: _deleted, ...tierPrices } = rule.tierPrices ?? {};
  const without: SofaComboRule = { ...rule, tierPrices, ...(tier === ownTier(rule) ? { sellingPricesByHeight: {}, pwpPricesByHeight: {} } : {}) };
  // The tier its fabrics sell at then, asked of the pricing engine: modules with a
  // price of their own at this tier don't join a cheaper tier's combo.
  const { data: skus } = useMfgProducts({ category: 'SOFA' });
  const chargedThen = sofaComboCharges(skus ?? [], [without]);
  const next = sellsFrom(tier).slice(1).find((t) => Object.entries(pricesAt(without, t).selling ?? {})
    .some(([h, sen]) => sen != null && chargedThen(without, h, tier) === sen));

  const run = async (deletion: () => Promise<unknown>) => {
    setError(null);
    try {
      await deletion();
      onClose();
    } catch (e) {
      setError(`Not deleted. ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  /** Saved as an edit is: a new version, without this tier's prices. */
  const deleteTier = () => update.mutateAsync({
    id: rule.id,
    pricesByHeight: rule.pricesByHeight ?? {},
    sellingPricesByHeight: without.sellingPricesByHeight,
    pwpPricesByHeight: without.pwpPricesByHeight ?? {},
    tierPrices,
    label: rule.label,
    effectiveFrom: rule.effectiveFrom,
    notes: rule.notes || null,
  });

  return (
    <ModalShell title="Delete combo price" onClose={() => { if (!busy) onClose(); }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
        <span style={chipStyleStrong}>{modelName}</span>
        <span style={{ fontFamily: 'var(--font-sans)', fontSize: 'var(--fs-14)', color: 'var(--c-ink)' }}>{comboName(rule)}</span>
      </div>
      <p style={{ margin: 0, fontFamily: 'var(--font-sans)', fontSize: 'var(--fs-14)', color: 'var(--c-ink)' }}>
        {others.length === 0
          ? `${SOFA_TIER_NAME[tier]} is the only price this combo has, so the combo goes with it. Its modules then sell at their own prices.`
          : `Its ${others.map((t) => SOFA_TIER_NAME[t]).join(', ')} ${others.length === 1 ? 'stays' : 'stay'}. ${next
            ? `${SOFA_TIER_NAME[tier]} fabrics then sell at its ${SOFA_TIER_NAME[next]}.`
            : `${SOFA_TIER_NAME[tier]} fabrics then pay for each piece on its own${tier === ORDINARY_SOFA_TIER ? ', and so does a sofa with no fabric chosen yet' : ''}.`}`}
      </p>
      {error && <div role="alert" style={noteStyle}>{error}</div>}
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8 }}>
        <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        {others.length > 0 && (
          <Button variant="secondary" onClick={() => { void run(() => remove.mutateAsync(rule)); }} disabled={busy}>
            Delete the combo, every price
          </Button>
        )}
        <Button
          variant="primary"
          onClick={() => { void run(others.length > 0 ? deleteTier : () => remove.mutateAsync(rule)); }}
          disabled={busy}
        >
          {busy ? 'Deleting…' : others.length > 0 ? `Delete ${SOFA_TIER_NAME[tier]} only` : 'Delete the combo'}
        </Button>
      </div>
    </ModalShell>
  );
}

// ─── Composer modal (New / Edit, and Add to Combo Price on the canvas) ─

/** The sofa on the Custom build, to be given a price as a set. */
interface ComboDraft {
  baseModel: string;
  modules: string[][];
  accessories: { modelId: string; qty: number }[];
  /** Its seat height, and what it sells at now, which is its `startTier` price. */
  height: string;
  priceSen: number;
}

export function ComposerModal({
  editing, draft, baseModels = [], modelName, accessoryText, heightsOf, startTier, onSaved, onClose,
}: {
  editing?: SofaComboRule;
  draft?: ComboDraft;
  /** The Models New combo picks from. */
  baseModels?: ModelOption[];
  modelName: (code: string) => string;
  accessoryText: AccessoryText;
  /** The seat heights a Model sells. */
  heightsOf: (code: string) => string[] | undefined;
  /** The tier the page was showing. */
  startTier: SofaPriceTier;
  /** The tier for the page to show next: the same one if the combo is on its list. */
  onSaved?: (tier: SofaPriceTier) => void;
  onClose: () => void;
}) {
  // The modules and pieces are settled: a saved combo's, or the canvas's.
  const set = editing ?? draft;
  const create = useCreateSofaCombo();
  const update = useUpdateSofaCombo();
  const busy = create.isPending || update.isPending;
  const [error, setError] = useState<string | null>(null);
  // The active combos — used to block adding a duplicate (same base model + same
  // module-set) on the create path, so that waits for them.
  const existingCombosQ = useSofaCombos({ baseModel: draft?.baseModel, customerId: null });
  const unchecked = !editing && (existingCombosQ.data === undefined || existingCombosQ.isFetching || existingCombosQ.isError);

  // Module chips come from the Maintenance Sofa Compartments pool (single source
  // of truth — Chairman 2026-06-01) so adding/removing a compartment in
  // Maintenance flows here with no code change. The pool, the laid-out cells and
  // the stored combo slots all share the ONE canonical parens vocabulary
  // (2026-06-04); normalizeCompartmentCode only spell-checks a stray legacy
  // entry. Falls back to SOFA_MODULES while the config query is loading.
  const maint = useMaintenanceConfig('master');
  const moduleCodes = useMemo(() => {
    const pool = maintValues(maint.data?.data?.sofaCompartments).map(normalizeCompartmentCode);
    return [...new Set(pool.length ? pool : ALL_MODULE_CODES)].sort();
  }, [maint.data]);
  // Every seat height there is = the live Maintenance Sizes pool (single source
  // of truth), so a size added in Maintenance shows up here automatically. ALL
  // values, not just active: a combo may be priced on a deactivated height, and
  // a save sends every height.
  const heights = maint.data?.data?.sofaSizes ? maintValues(maint.data.data.sofaSizes) : HEIGHTS_FALLBACK;

  const [baseModel, setBaseModel] = useState(set?.baseModel ?? '');
  // OR-set per slot (PR combo-or-per-slot): ordered slots, each a SET of
  // alternative codes joined by OR. e.g. [['2A(LHF)','2A(RHF)'],['L(LHF)','L(RHF)']].
  const [modules, setModules] = useState<string[][]>(set?.modules ?? []);
  // Mirror (owner 2026-12-25): the set sells built either way round, so each slot
  // takes its modules' other hand as well. What was ticked stays as it was.
  const [mirrored, setMirrored] = useState(false);
  const slots = mirrored
    ? modules.map((slot) => [...new Set(slot.flatMap((code) => [code, mirrorCode(code)]))])
    : modules;
  const [label, setLabel] = useState(editing?.label ?? '');
  const [effectiveFrom, setEffectiveFrom] = useState(editing?.effectiveFrom ?? todayIso());
  // The prices on this page are what the customer pays (Chairman 2026-06-02 —
  // show 卖家 base, not cost); PWP (换购) is Phase 2, and a blank one means the
  // engine never overrides the normal price at that height. Both are kept as
  // typed, by fabric tier and height. A height is a key here once it has had a
  // price, so its row stays while someone clears it.
  const [tier, setTier] = useState(startTier);
  const [typed, setTyped] = useState(() => {
    const now = draft ? { [draft.height]: draft.priceSen || null } : undefined;
    const at = (t: SofaPriceTier) => ({
      selling: typedPrices(t === startTier && now ? now : pricesAt(editing, t).selling),
      pwp: typedPrices(pricesAt(editing, t).pwp),
    });
    return { PRICE_1: at('PRICE_1'), PRICE_2: at('PRICE_2'), PRICE_3: at('PRICE_3'), PRICE_4: at('PRICE_4') };
  });
  const type = (kind: 'selling' | 'pwp', h: string, value: string) =>
    setTyped((cur) => ({ ...cur, [tier]: { ...cur[tier], [kind]: { ...cur[tier][kind], [h]: value } } }));
  const typedHeights = SOFA_PRICE_TIERS.flatMap((t) => [...Object.keys(typed[t].selling), ...Object.keys(typed[t].pwp)]);
  const [showAllHeights, setShowAllHeights] = useState(false);
  const offers = heightsOf(baseModel) ?? [];
  const allHeights = [...new Set([...heights, ...offers, ...typedHeights])].sort(byHeight);
  // No list on the Model: a new combo gets them all, an old one its own.
  const usualHeights = offers.length > 0 || editing ? offers : allHeights;
  const shownHeights = allHeights.filter((h) =>
    showAllHeights || usualHeights.includes(h) || typedHeights.includes(h));
  const [notes, setNotes] = useState(editing?.notes ?? (draft ? 'Combo created from POS Customize' : ''));

  // Ordered positional slots (Hookka-style), each an OR-set of codes. A slot
  // toggles codes on/off; matching is set-cover + exact count. Empty slots are
  // dropped on save.
  const toggleSlotCode = (idx: number, code: string) => {
    const codes = mirrored ? [code, mirrorCode(code)] : [code];
    setModules((cur) =>
      cur.map((slot, i) =>
        i === idx
          ? (codes.some((c) => slot.includes(c)) ? slot.filter((c) => !codes.includes(c)) : [...slot, code])
          : slot,
      ),
    );
  };
  const addSlot = () => setModules((cur) => [...cur, []]);
  const removeSlot = (idx: number) => setModules((cur) => cur.filter((_, i) => i !== idx));

  // Sofa accessories in the set, pieces by accessory Model id; null = the card
  // is closed. Only what the chosen Model offers counts, so changing the Model
  // never saves a piece that is no longer on screen.
  const [pieceQty, setPieceQty] = useState<Record<string, number> | null>(null);
  const offered = useAccessoryChoices(baseModel, !set);
  const chosen = offered.choices.filter((c) => (pieceQty?.[c.modelId] ?? 0) > 0);
  const accessories = set
    ? set.accessories ?? []
    : chosen.map((c) => ({ modelId: c.modelId, qty: pieceQty![c.modelId]! }));
  const piecesText = accessoryText(accessories);
  // On the canvas, Mirror is for a set that comes out different the other way round.
  // (An arm rest or cushion on the other side is the same set: pieces count, not sides.)
  const sameMirrored = comboSlotsKey(mirrorModules(modules)) === comboSlotsKey(modules);
  const stepPiece = (modelId: string, by: number) =>
    setPieceQty((cur) => ({ ...cur, [modelId]: Math.max(0, (cur?.[modelId] ?? 0) + by) }));
  // The Custom build adds a piece only once it is priced; until then no sofa
  // can carry it, and the combo cannot apply.
  const unpriced = chosen.filter((c) => !isPriced(c)).map((c) => c.code);

  const submit = async () => {
    setError(null);
    if (!baseModel) return setError('Choose a model.');
    const orderedModules = slots
      .map((slot) => [...new Set(slot.map((c) => c.trim()).filter(Boolean))])
      .filter((slot) => slot.length > 0);
    if (orderedModules.length === 0) return setError('Add at least one module slot.');
    // Houzs refuses it: a slot's codes are alternatives for ONE module, so the
    // price of the set would be charged for a single piece of it.
    if (!editing && orderedModules.length === 1 && orderedModules[0]!.length > 1) {
      return setError(`Each module of a set needs its own slot. With one slot, tick one module only${mirrored ? ' and turn Mirror off' : ''}.`);
    }
    // An open card with nothing in it would save the bare set at the price
    // meant for the set with its pieces.
    if (pieceQty && accessories.length === 0) {
      return setError('Add at least one sofa accessory, or remove the Sofa accessories card.');
    }
    // The PWP picker and Sales analysis know a combo by its label, so a set
    // with pieces is never left to be named after its modules alone.
    const savedLabel = label || (piecesText ? `${buildComboLabel(orderedModules)} + ${piecesText}` : null);

    // These ARE the SELLING prices (Chairman 2026-06-02), every tier's saved
    // together. Cost is never entered here — the server auto-detects it (Σ module
    // SKU costs) on create, and an edit preserves the existing cost unchanged. A
    // blank is sent as null.
    const saved: Partial<Record<SofaPriceTier, { sellingPricesByHeight: HeightPrices; pwpPricesByHeight: HeightPrices }>> = {};
    for (const t of SOFA_PRICE_TIERS) {
      const sellingPricesByHeight: HeightPrices = {};
      const pwpPricesByHeight: HeightPrices = {};
      for (const h of allHeights) {
        sellingPricesByHeight[h] = toSen(typed[t].selling[h]);
        pwpPricesByHeight[h] = toSen(typed[t].pwp[h]);
        const wrong = Number.isNaN(sellingPricesByHeight[h]) ? 'selling' : Number.isNaN(pwpPricesByHeight[h]) ? 'PWP' : null;
        if (wrong) {
          setTier(t);
          return setError(`Check the ${wrong} price at ${heightLabel(h)}${t === ORDINARY_SOFA_TIER ? '' : `, ${SOFA_TIER_NAME[t]}`}.`);
        }
      }
      saved[t] = { sellingPricesByHeight, pwpPricesByHeight };
    }
    const sells = SOFA_PRICE_TIERS.filter((t) => hasPrice(saved[t]?.sellingPricesByHeight));
    if (sells.length === 0) return setError('Enter a selling price for at least one seat height.');
    const { [ownTier(editing)]: own, ...others } = saved;
    const tierPrices: ComboTierPricesWire = others;

    try {
      if (editing) {
        await update.mutateAsync({
          id: editing.id,
          // Preserve the existing COST untouched (a backend/PO concept — not
          // linked to selling); only update the SELLING + PWP prices.
          pricesByHeight: editing.pricesByHeight ?? {},
          ...own,
          tierPrices,
          label: savedLabel,
          effectiveFrom,
          notes: notes || null,
        });
      } else {
        // Block duplicates (Chairman 2026-06-02): the table is append-only, so
        // re-adding the same module-set silently makes a new version. Warn +
        // stop, and point the user to edit the existing combo instead.
        const dup = findDuplicateCombo(baseModel, orderedModules, existingCombosQ.data ?? [], accessories);
        if (dup) {
          return setError(`A combo for these modules${piecesText ? ' and sofa accessories' : ''} already exists on ${modelName(baseModel)}: ${comboName(dup)}. Edit it in Combo Pricing instead of adding a duplicate.`);
        }
        await create.mutateAsync({
          baseModel,
          modules: orderedModules,
          ...(accessories.length > 0 ? { accessories } : {}),
          tier: ORDINARY_SOFA_TIER,
          customerId: null,  // B2C: always null = applies to all customers
          // Send SELLING only; omitting pricesByHeight makes the server
          // auto-detect COST from module SKUs, so selling and cost stay decoupled.
          sellingPricesByHeight: own?.sellingPricesByHeight ?? {},
          pwpPricesByHeight: own?.pwpPricesByHeight,
          tierPrices,
          label: savedLabel,
          effectiveFrom,
          notes: notes || null,
        });
      }
      if (!sellsFrom(startTier).some((t) => sells.includes(t))) onSaved?.(sells.includes(tier) ? tier : sells[0]!);
      onClose();
    } catch (e) {
      setError(`Not saved. ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const mirrorSwitch = (
    <button type="button" role="switch" aria-checked={mirrored} onClick={() => setMirrored((on) => !on)} style={mirrored ? mirrorOnStyle : mirrorOffStyle}>
      <FlipHorizontal2 size={16} strokeWidth={1.75} /> Mirror LHF ↔ RHF
      <span style={{ minWidth: 24, textAlign: 'left' }}>{mirrored ? 'On' : 'Off'}</span>
    </button>
  );

  return (
    <ModalShell title={editing ? 'Edit combo' : draft ? 'Add to Combo Price' : 'New combo'} onClose={() => { if (!busy) onClose(); }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <Field label="Model">
          {set ? (
            <input value={modelName(baseModel)} readOnly style={readonlyInputStyle} />
          ) : (
            <select
              value={baseModel}
              onChange={(e) => setBaseModel(e.target.value)}
              style={inputStyle}
            >
              <option value="">Choose a model</option>
              {baseModels.map((m) => <option key={m.code} value={m.code}>{m.name}</option>)}
            </select>
          )}
        </Field>

        <Field group label={`Modules (${modules.filter((s) => s.some((c) => c.trim())).length} slot${modules.length === 1 ? '' : 's'})`}>
          {set ? (
            <>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                <div style={{ ...readonlyInputStyle, padding: 8, width: 'auto', flex: '1 1 260px' }}>
                  {buildComboLabel(slots) || '—'}
                </div>
                {draft && modules.length > 1 && !sameMirrored && mirrorSwitch}
              </div>
              {draft && (
                <div style={noteStyle}>
                  {sameMirrored
                    ? 'The mirrored sofa is the same set, so it sells at this price too.'
                    : mirrored
                      ? 'Sells at this price built either way round.'
                      : 'Sells at this price this way round only. The mirrored sofa pays its usual prices.'}
                </div>
              )}
            </>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{
                fontFamily: 'var(--font-sans)', fontSize: 'var(--fs-11)',
                color: 'var(--fg-muted)', padding: '2px 0',
              }}>
                Each slot is an OR-set — tick every module that may fill it
                (e.g. <strong>1A(LHF)</strong> OR <strong>1A(RHF)</strong>). The
                combo applies when a built sofa fills every slot and carries the
                sofa accessories added here. Anything extra is charged separately.
              </div>
              {modules.length === 0 ? (
                <div style={{
                  fontFamily: 'var(--font-sans)', fontSize: 'var(--fs-12)',
                  color: 'var(--fg-muted)', padding: '2px 0',
                }}>
                  No slots yet — add the first one.
                </div>
              ) : (
                slots.map((slot, idx) => (
                  <div key={idx} style={slotCardStyle}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span style={slotNumberStyle}>Module {idx + 1}</span>
                      <span style={{
                        flex: 1, fontFamily: 'var(--font-sans)', fontSize: 'var(--fs-12)',
                        color: slot.length ? 'var(--c-ink)' : 'var(--fg-muted)',
                      }}>
                        {slot.length ? slot.join(' / ') : 'pick one or more (OR)'}
                      </span>
                      <button
                        type="button"
                        onClick={() => removeSlot(idx)}
                        title={`Remove Module ${idx + 1}`}
                        style={iconBtnStyle}
                      >
                        <X size={14} strokeWidth={1.75} />
                      </button>
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                      {moduleCodes.map((c) => {
                        const on = slot.includes(c);
                        return (
                          <button
                            type="button"
                            key={c}
                            onClick={() => toggleSlotCode(idx, c)}
                            style={on ? moduleChipOn : moduleChipOff}
                          >
                            {c}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))
              )}
              {pieceQty && (
                <div role="group" aria-label="Sofa accessories" style={slotCardStyle}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={slotNumberStyle}>Sofa accessories</span>
                    <span style={{
                      flex: 1, fontFamily: 'var(--font-sans)', fontSize: 'var(--fs-12)',
                      color: piecesText ? 'var(--c-ink)' : 'var(--fg-muted)',
                    }}>
                      {piecesText || 'add the pieces the price covers'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setPieceQty(null)}
                      title="Remove sofa accessories"
                      aria-label="Remove sofa accessories"
                      style={iconBtnStyle}
                    >
                      <X size={14} strokeWidth={1.75} />
                    </button>
                  </div>
                  {!baseModel ? (
                    <div style={noteStyle}>Choose a model first. Its sofa accessories show here.</div>
                  ) : offered.state === 'error' ? (
                    <div role="alert" style={{ ...noteStyle, display: 'flex', alignItems: 'center', gap: 8 }}>
                      Could not load the sofa accessories.
                      <Button variant="ghost" size="sm" onClick={offered.retry}>Try again</Button>
                    </div>
                  ) : offered.state === 'loading' ? (
                    <div role="status" style={noteStyle}>Loading sofa accessories…</div>
                  ) : offered.choices.length === 0 ? (
                    <div style={noteStyle}>
                      No sofa accessories are ticked for {modelName(baseModel)}. Tick them in Modular
                      › {modelName(baseModel)} › Sofa accessories, then add them here.
                    </div>
                  ) : (
                    offered.choices.map((c) => {
                      const qty = pieceQty[c.modelId] ?? 0;
                      return (
                        <div key={c.modelId} style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                          <div style={{ flex: 1, minWidth: 0, fontFamily: 'var(--font-sans)', fontSize: 'var(--fs-13)', color: 'var(--c-ink)' }}>
                            <strong>{c.code}</strong>{c.name !== c.code && <> <span>{c.name}</span></>}
                            <div style={noteStyle}>
                              {isPriced(c) ? `${fmtAccessoryPrice(c.priceSen as number)} each` : 'Price not set'}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => stepPiece(c.modelId, -1)}
                            disabled={qty === 0}
                            aria-label={`One fewer ${c.code}`}
                            style={{ ...stepBtnStyle, ...(qty === 0 ? { opacity: 0.35, cursor: 'not-allowed' } : {}) }}
                          >
                            <Minus size={16} strokeWidth={1.75} />
                          </button>
                          <span style={stepValueStyle}>{qty}</span>
                          <button
                            type="button"
                            onClick={() => stepPiece(c.modelId, 1)}
                            aria-label={`One more ${c.code}`}
                            style={stepBtnStyle}
                          >
                            <Plus size={16} strokeWidth={1.75} />
                          </button>
                        </div>
                      );
                    })
                  )}
                  {unpriced.length > 0 && (
                    <div style={noteStyle}>This combo applies once its pieces are on sale: set a selling price in SKU Master for {unpriced.join(', ')}.</div>
                  )}
                </div>
              )}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                <Button variant="ghost" onClick={addSlot}>
                  <Plus {...ICON_PROPS} style={{ marginRight: 6 }} /> Add Module
                </Button>
                {!pieceQty && (
                  <Button variant="ghost" onClick={() => setPieceQty({})}>
                    <Plus {...ICON_PROPS} style={{ marginRight: 6 }} /> Add Sofa Accessory
                  </Button>
                )}
                <div style={{ marginLeft: 'auto', display: 'flex' }}>{mirrorSwitch}</div>
              </div>
            </div>
          )}
        </Field>

        {set && (
          <Field group label="Sofa accessories">
            <div style={{ ...readonlyInputStyle, padding: 8 }}>{piecesText || 'None'}</div>
            <div style={noteStyle}>
              {editing
                ? 'Modules and sofa accessories are fixed once a combo is created. To change them, create a new combo and delete this one.'
                : 'The price covers the modules and sofa accessories on the canvas. Anything extra is charged separately.'}
            </div>
          </Field>
        )}

        <Field group label="Prices by seat height (RM)">
          {!baseModel ? (
            <div style={noteStyle}>Choose a model first. Its seat heights show here.</div>
          ) : (
            <>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 12px', marginBottom: 4 }}>
                <SofaTierToggle value={tier} onChange={setTier} />
                <span style={noteStyle}>
                  {tier === ORDINARY_SOFA_TIER
                    ? 'For every fabric, unless it has a price in its own tier.'
                    : `For ${SOFA_TIER_NAME[tier]} fabrics. Leave it blank and Combo Pricing shows in grey what it sells at.`}
                </span>
              </div>
              <div style={priceTableStyle}>
                <span />
                <span style={priceHeadStyle}>Selling price</span>
                <span style={priceHeadStyle}>PWP 换购 price (blank = no PWP)</span>
                {shownHeights.map((h) => (
                  <Fragment key={h}>
                    <div style={{ fontFamily: 'var(--font-sans)', fontSize: 'var(--fs-15)', fontWeight: 600, color: 'var(--c-ink)' }}>
                      {heightLabel(h)}
                      {offers.length > 0 && !offers.includes(h) && (
                        <div style={{ ...noteStyle, fontWeight: 400 }}>not sold by {modelName(baseModel)}</div>
                      )}
                    </div>
                    <input
                      type="text"
                      inputMode="decimal"
                      aria-label={`Selling price at ${heightLabel(h)}`}
                      value={typed[tier].selling[h] ?? ''}
                      onChange={(e) => type('selling', h, e.target.value)}
                      placeholder="—"
                      style={priceInputStyle}
                    />
                    <input
                      type="text"
                      inputMode="decimal"
                      aria-label={`PWP price at ${heightLabel(h)}`}
                      value={typed[tier].pwp[h] ?? ''}
                      onChange={(e) => type('pwp', h, e.target.value)}
                      placeholder="—"
                      style={priceInputStyle}
                    />
                  </Fragment>
                ))}
              </div>
              {(showAllHeights || shownHeights.length < allHeights.length) && (
                <div>
                  <Button variant="ghost" size="sm" onClick={() => setShowAllHeights((all) => !all)}>
                    {showAllHeights
                      ? `Show only ${modelName(baseModel)}'s seat heights`
                      : `Show all ${allHeights.length} seat heights`}
                  </Button>
                </div>
              )}
            </>
          )}
        </Field>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 12 }}>
          <Field label="Effective from">
            <input
              type="date"
              value={effectiveFrom}
              onChange={(e) => setEffectiveFrom(e.target.value)}
              style={inputStyle}
            />
          </Field>
          <Field label="Label (optional)">
            <input
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder={piecesText ? '(auto: from modules and accessories)' : '(auto: from modules)'}
              style={inputStyle}
            />
          </Field>
        </div>

        <Field label="Notes (optional)">
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={2}
            style={{ ...inputStyle, resize: 'vertical' }}
          />
        </Field>

        {!editing && existingCombosQ.isError ? (
          <div role="alert" style={{ ...noteStyle, display: 'flex', alignItems: 'center', gap: 8 }}>
            Could not check the combos there are already.
            <Button variant="ghost" size="sm" onClick={() => { void existingCombosQ.refetch(); }} disabled={existingCombosQ.isFetching}>Try again</Button>
          </div>
        ) : unchecked && <div role="status" style={noteStyle}>Checking the combos there are already…</div>}
        {error && <div role="alert" style={errorStyle}>{error}</div>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" onClick={submit} disabled={busy || unchecked}>
            {busy ? 'Saving…' : (editing ? 'Save new effective row' : 'Create combo')}
          </Button>
        </div>
      </div>
    </ModalShell>
  );
}

// ─── History modal ────────────────────────────────────────────────────

function HistoryModal({ rule, modelName, pieces, offers, onClose }: {
  rule: SofaComboRule;
  modelName: string;
  /** The sofa accessories its price covers; '' = modules only. */
  pieces: string;
  /** The seat heights the Model sells. */
  offers: string[] | undefined;
  onClose: () => void;
}) {
  const historyQ = useSofaComboHistory({
    baseModel: rule.baseModel,
    modules: rule.modules,
    accessories: rule.accessories,
    tier: rule.tier,
    customerId: rule.customerId,
  });

  return (
    <ModalShell title="Combo history" onClose={onClose}>
      <div style={{ fontFamily: 'var(--font-sans)', fontSize: 'var(--fs-13)', color: 'var(--fg-soft)' }}>
        {modelName} · {buildComboLabel(rule.modules)}{pieces ? ` + ${pieces}` : ''}
      </div>
      {historyQ.isLoading ? <p>Loading…</p> : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {(historyQ.data ?? []).map((r) => (
            <div key={r.id} style={{
              padding: 10, background: 'var(--c-cream)', borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--line)',
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <strong>Effective {fmtDate(r.effectiveFrom)}</strong>
                {r.deletedAt && <span style={statusPillPending}>Deleted</span>}
              </div>
              {SOFA_PRICE_TIERS.filter((t) => t === ownTier(r) || r.tierPrices?.[t]).map((t) => (
                <div key={t} style={{ display: 'grid', gridTemplateColumns: '56px minmax(0, 1fr)', alignItems: 'center', gap: 4, marginTop: 6 }}>
                  <span style={{ fontSize: 'var(--fs-12)', fontWeight: 600 }}>{SOFA_TIER_SHORT[t]}</span>
                  <PriceCells rule={r} tier={t} offers={offers} />
                </div>
              ))}
              {r.notes && (
                <div style={{ marginTop: 6, fontSize: 'var(--fs-12)', color: 'var(--fg-soft)' }}>
                  {r.notes}
                </div>
              )}
            </div>
          ))}
          {historyQ.data && historyQ.data.length === 0 && (
            <p style={{ color: 'var(--fg-muted)' }}>No history rows.</p>
          )}
        </div>
      )}
    </ModalShell>
  );
}

// ─── Small primitives ─────────────────────────────────────────────────

/** `group` = several controls under one heading, so not a <label>: a tap on any
 *  text inside a <label> presses its first button, and in Modules that is the
 *  first slot's remove. */
function Field({ label, group = false, children }: { label: string; group?: boolean; children: React.ReactNode }) {
  const Wrap = group ? 'div' : 'label';
  return (
    <Wrap
      {...(group ? { role: 'group', 'aria-label': label } : {})}
      style={{ display: 'flex', flexDirection: 'column', gap: 4 }}
    >
      <span style={{
        fontFamily: 'var(--font-sans)',
        fontSize: 'var(--fs-11)',
        fontWeight: 600,
        textTransform: 'uppercase',
        letterSpacing: 1,
        color: 'var(--fg-soft)',
      }}>
        {label}
      </span>
      {children}
    </Wrap>
  );
}

function ModalShell({
  title, onClose, children,
}: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div style={{
      position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)',
      display: 'flex', alignItems: 'flex-start', justifyContent: 'center',
      padding: '5vh 16px', zIndex: 1000, overflowY: 'auto',
    }} onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()} style={{
        background: 'var(--c-paper)', borderRadius: 'var(--radius-md)',
        padding: 20, width: '100%', maxWidth: 720,
        display: 'flex', flexDirection: 'column', gap: 16,
      }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <h3 style={{ margin: 0, fontFamily: 'var(--font-display)', fontSize: 'var(--fs-18)' }}>
            {title}
          </h3>
          <button type="button" onClick={onClose} style={iconBtnStyle}>
            <X size={16} strokeWidth={1.75} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** One thing at each end, the second under the first when there is no room. */
const splitRow: CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  justifyContent: 'space-between',
  gap: '8px 24px',
};

const selectStyle: CSSProperties = {
  minWidth: 140,
  fontFamily: 'var(--font-sans)',
  fontSize: 'var(--fs-13)',
  background: 'var(--c-cream)',
  border: '1px solid var(--line-strong)',
  borderRadius: 'var(--radius-sm)',
  padding: '6px 10px',
  outline: 'none',
};

const inputStyle: CSSProperties = {
  fontFamily: 'var(--font-sans)',
  fontSize: 'var(--fs-13)',
  background: 'var(--c-cream)',
  border: '1px solid var(--line-strong)',
  borderRadius: 'var(--radius-sm)',
  padding: '6px 8px',
  outline: 'none',
  width: '100%',
};

const readonlyInputStyle: CSSProperties = {
  ...inputStyle,
  background: 'var(--c-paper)',
  color: 'var(--fg-soft)',
  cursor: 'not-allowed',
};

const chipStyleStrong: CSSProperties = {
  fontFamily: 'var(--font-mono)',
  fontSize: 'var(--fs-12)',
  fontWeight: 600,
  background: 'var(--c-cream)',
  color: 'var(--c-ink)',
  padding: '2px 8px',
  borderRadius: 'var(--radius-sm)',
  border: '1px solid var(--line-strong)',
};

const statusPillActive: CSSProperties = {
  fontFamily: 'var(--font-sans)',
  fontSize: 'var(--fs-11)',
  fontWeight: 600,
  background: 'var(--c-mint, #d4edda)',
  color: 'var(--c-green, #1a7a3a)',
  padding: '2px 8px',
  borderRadius: 'var(--radius-pill, 999px)',
};

const statusPillPending: CSSProperties = {
  ...statusPillActive,
  background: 'var(--c-paper)',
  color: 'var(--fg-soft)',
  border: '1px solid var(--line)',
};

const iconBtnStyle: CSSProperties = {
  background: 'transparent',
  border: 'none',
  cursor: 'pointer',
  color: 'var(--fg-soft)',
  padding: 4,
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  borderRadius: 'var(--radius-sm)',
};

const ghostBtnStyle: CSSProperties = {
  background: 'transparent',
  border: '1px solid var(--line)',
  borderRadius: 'var(--radius-sm)',
  padding: '4px 8px',
  fontFamily: 'var(--font-sans)',
  fontSize: 'var(--fs-12)',
  color: 'var(--fg-soft)',
  cursor: 'pointer',
  display: 'inline-flex',
  alignItems: 'center',
  gap: 4,
};

const slotCardStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 4,
  padding: 8,
  border: '1px solid var(--line)',
  borderRadius: 'var(--radius-sm)',
  background: 'var(--c-cream)',
};

const noteStyle: CSSProperties = {
  fontFamily: 'var(--font-sans)',
  fontSize: 'var(--fs-12)',
  color: 'var(--fg-soft)',
};

/** The combos a tier does not sell, in one line each under its cards. */
const elsewhereStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 4,
  padding: '8px 12px',
  border: '1px dashed var(--line-strong)',
  borderRadius: 'var(--radius-sm)',
};

const priceTableStyle: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: '88px minmax(0, 1fr) minmax(0, 1fr)',
  columnGap: 8,
  rowGap: 8,
  alignItems: 'center',
};

const priceHeadStyle: CSSProperties = {
  ...noteStyle,
  alignSelf: 'end',
  textAlign: 'right',
};

const priceInputStyle: CSSProperties = {
  ...inputStyle,
  height: 44,
  padding: '0 10px',
  textAlign: 'right',
  fontFamily: 'var(--font-mono)',
  fontSize: 'var(--fs-16)',
};

const stepBtnStyle: CSSProperties = {
  width: 44,
  height: 44,
  flexShrink: 0,
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  background: 'var(--c-paper)',
  color: 'var(--c-ink)',
  border: '1px solid var(--line-strong)',
  borderRadius: 'var(--radius-pill, 999px)',
  cursor: 'pointer',
};

const stepValueStyle: CSSProperties = {
  fontFamily: 'var(--font-mono)',
  fontSize: 'var(--fs-14)',
  fontWeight: 600,
  color: 'var(--c-ink)',
  minWidth: 24,
  textAlign: 'center',
};

/** As the On / Off of Modular's switches. */
const mirrorOffStyle: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 6,
  minHeight: 36,
  padding: '0 14px',
  background: 'transparent',
  color: 'var(--c-ink)',
  border: '1px solid var(--line-strong)',
  borderRadius: 'var(--radius-pill, 999px)',
  fontFamily: 'var(--font-sans)',
  fontSize: 'var(--fs-12)',
  fontWeight: 600,
  whiteSpace: 'nowrap',
  cursor: 'pointer',
};

const mirrorOnStyle: CSSProperties = {
  ...mirrorOffStyle,
  background: 'var(--c-ink)',
  color: 'var(--c-paper)',
};

const errorStyle: CSSProperties = {
  ...noteStyle,
  fontSize: 'var(--fs-14)',
  color: 'var(--c-error)',
};

const slotNumberStyle: CSSProperties = {
  fontFamily: 'var(--font-sans)',
  fontSize: 'var(--fs-11)',
  fontWeight: 600,
  textTransform: 'uppercase',
  letterSpacing: 0.5,
  color: 'var(--fg-soft)',
  minWidth: 72,
  flexShrink: 0,
};

const moduleChipOn: CSSProperties = {
  fontFamily: 'var(--font-mono)',
  fontSize: 'var(--fs-11)',
  fontWeight: 600,
  background: 'var(--c-orange, #c47b2f)',
  color: 'var(--c-paper, #fff)',
  border: '1px solid var(--c-orange, #c47b2f)',
  borderRadius: 'var(--radius-sm)',
  padding: '2px 8px',
  cursor: 'pointer',
};

const moduleChipOff: CSSProperties = {
  ...moduleChipOn,
  background: 'var(--c-paper)',
  color: 'var(--c-ink)',
  border: '1px solid var(--line-strong)',
};
