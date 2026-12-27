// ----------------------------------------------------------------------------
// FabricsTable — shared 5-column fabrics editor.
//
// Used by:
//   1. /fabric-tracking standalone page
//   2. Products → Maintenance → Fabrics sub-tab
//
// Columns: Fabric Code · Series · Description · Supplier Code (editable) · Sofa
// price and Bedframe price (the Price 1-6 each sells at in this fabric) · Bedframe
// cost tier (Houzs's, cycle on click).
// ----------------------------------------------------------------------------

import { useState } from 'react';
import { Layers, Check, X, Trash2 } from 'lucide-react';
import { Button } from '@2990s/design-system';
import { SOFA_PRICE_TIERS, type SofaPriceTier } from '@2990s/shared';
import { FABRIC_USES, FABRIC_USE_NAME, fabricLevel, SOFA_TIER_NAME, SOFA_TIER_SHORT, type FabricUse } from '../../lib/sofa-price-tiers';
import {
  useSetFabricLevel,
  useUpdateFabricTier,
  useUpdateFabricSupplierCode,
  useUpdateFabricDescription,
  useUpdateFabricSeries,
  useDeleteFabric,
  type FabricTier,
  type FabricTrackingRow,
} from '../../lib/products/fabric-queries';
import styles from './FabricTracking.module.css';

/* Commander 2026-05-27 (Fix 6): only Price 1 and Price 2 in use today.
   Cycle collapses to a 2-state toggle; PRICE_3 in the schema stays so
   historical rows still render, but new clicks never produce a PRICE_3.
   When a legacy PRICE_3 row IS encountered we cycle it forward to PRICE_1
   on the next click so commander can clean those up by tapping through. */
const TIER_NEXT: Partial<Record<FabricTier, FabricTier>> = {
  PRICE_1: 'PRICE_2',
  PRICE_2: 'PRICE_1',
};

const tierShort = (t: FabricTier | null): string =>
  t ? `Price ${t.replace('PRICE_', '')}` : '—';

const LevelSelect = ({ label, value, disabled, onPick }: {
  label: string;
  /** null = nothing chosen yet. */
  value: SofaPriceTier | null;
  disabled: boolean;
  onPick: (tier: SofaPriceTier) => void;
}) => (
  <select
    className={styles.tierSelect}
    aria-label={label}
    value={value ?? ''}
    disabled={disabled}
    onChange={(e) => onPick(e.target.value as SofaPriceTier)}
  >
    {value == null && <option value="" disabled>Choose a price</option>}
    {SOFA_PRICE_TIERS.map((tier) => <option key={tier} value={tier}>{SOFA_TIER_SHORT[tier]}</option>)}
  </select>
);

/** Sets the sofa or the bedframe price of every colour in a series at once. */
export const SeriesPrice = ({ rows }: { rows: FabricTrackingRow[] }) => {
  const save = useSetFabricLevel();
  const [use, setUse] = useState<FabricUse>('SOFA');
  const [series, setSeries] = useState('');
  const [picked, setPicked] = useState<SofaPriceTier | null>(null);
  const names = [...new Set(rows.flatMap((r) => (r.series ? [r.series] : [])))].sort((a, b) => a.localeCompare(b));
  const members = rows.filter((r) => series !== '' && r.series === series);
  const now = new Set(members.map((r) => fabricLevel(r, use)));
  const tier = picked ?? (now.size === 1 ? [...now][0]! : null);
  const set = () => {
    if (!tier || !confirm(`${FABRIC_USE_NAME[use]}s in all ${members.length} ${series} fabrics will sell at ${SOFA_TIER_NAME[tier]}. Continue?`)) return;
    save.mutate({ ids: members.map((r) => r.id), tier, use }, { onSuccess: () => setPicked(null) });
  };

  return (
    <div className={styles.seriesPrice}>
      <span>Price of a whole series</span>
      <select
        className={styles.tierSelect}
        aria-label="Sofa or bedframe"
        value={use}
        disabled={save.isPending}
        onChange={(e) => { setUse(e.target.value as FabricUse); setPicked(null); }}
      >
        {FABRIC_USES.map((u) => <option key={u} value={u}>{FABRIC_USE_NAME[u]}</option>)}
      </select>
      <select
        className={styles.tierSelect}
        aria-label="Series"
        value={series}
        disabled={save.isPending}
        onChange={(e) => { setSeries(e.target.value); setPicked(null); }}
      >
        <option value="">Choose a series</option>
        {names.map((name) => <option key={name} value={name}>{name}</option>)}
      </select>
      <LevelSelect label={`${FABRIC_USE_NAME[use]} price of the series`} value={tier} disabled={!series || save.isPending} onPick={setPicked} />
      <Button
        variant="secondary" size="sm" onClick={set}
        disabled={!series || !tier || save.isPending || (now.size === 1 && now.has(tier))}
      >
        {save.isPending ? 'Saving…' : 'Set'}
      </Button>
      {save.isError && <span role="alert" className={styles.saveError}>Could not save: {save.error.message}</span>}
    </div>
  );
};

export const FabricsTable = ({
  rows,
  isLoading,
  error,
  showHeader = true,
  readonly = false,
}: {
  rows: FabricTrackingRow[];
  isLoading: boolean;
  error: unknown;
  /** Show the "N of N records" header — set false when embedding inside a
      card that already has its own header (e.g. Maintenance panel). */
  showHeader?: boolean;
  /** POS view: hide write affordances + lock all cell editors. The list
   *  remains scrollable and the tier chips still render so commander can
   *  see the current tier — but clicks are inert. */
  readonly?: boolean;
}) => (
  <>
    {error && !isLoading && (
      <div className={styles.bannerWarn}>
        <strong>Failed to load fabrics.</strong>{' '}
        {error instanceof Error ? error.message : String(error)}
      </div>
    )}

    <div
      className={styles.tableCard}
      style={readonly ? { pointerEvents: 'none', userSelect: 'text' } : undefined}
      aria-readonly={readonly || undefined}
    >
      {showHeader && (
        <div className={styles.recordCount}>
          {isLoading ? 'Loading…' : `${rows.length} of ${rows.length} records`}
        </div>
      )}
      <table className={styles.table}>
        <thead>
          <tr>
            <th>Fabric Code</th>
            <th>Series</th>
            <th>Description</th>
            <th>Supplier Code</th>
            <th>Sofa price</th>
            <th>Bedframe price</th>
            <th>Bedframe cost tier</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {isLoading && (
            <tr>
              <td colSpan={8} className={styles.emptyRow}>Loading fabrics…</td>
            </tr>
          )}
          {!isLoading && rows.map((row) => <FabricRow key={row.id} row={row} />)}
          {!isLoading && !error && rows.length === 0 && (
            <tr>
              <td colSpan={8} className={styles.emptyRow}>
                <Layers size={32} strokeWidth={1.5} />
                <div style={{ marginTop: 8 }}>No fabrics yet — click "+ New Fabric" to add one.</div>
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  </>
);

/** The level a sofa, or a bedframe, in one fabric sells at. */
const LevelCell = ({ row, use }: { row: FabricTrackingRow; use: FabricUse }) => {
  const save = useSetFabricLevel();
  return (
    <td>
      <LevelSelect
        label={`${FABRIC_USE_NAME[use]} price of ${row.fabric_code}`}
        value={save.isPending ? save.variables.tier : fabricLevel(row, use)}
        disabled={save.isPending}
        onPick={(tier) => save.mutate({ ids: [row.id], tier, use })}
      />
      {save.isError && <div role="alert" className={styles.saveError}>Could not save: {save.error.message}</div>}
    </td>
  );
};

const FabricRow = ({ row }: { row: FabricTrackingRow }) => {
  const updateTier = useUpdateFabricTier();
  const deleteFabric = useDeleteFabric();

  const onDelete = () => {
    if (confirm(`Delete fabric ${row.fabric_code}? This cannot be undone.`)) {
      deleteFabric.mutate(row.id);
    }
  };

  return (
    <tr>
      <td><span className={styles.codeChip}>{row.fabric_code}</span></td>
      <td><SeriesCell id={row.id} value={row.series ?? ''} /></td>
      <td><DescriptionCell id={row.id} value={row.fabric_description ?? ''} /></td>
      <td><SupplierCodeCell id={row.id} value={row.supplier_code ?? ''} /></td>
      {FABRIC_USES.map((use) => <LevelCell key={use} row={row} use={use} />)}
      <td>
        <button
          type="button"
          className={styles.tierPicker}
          onClick={() => updateTier.mutate({
            id: row.id, field: 'bedframePriceTier', tier: TIER_NEXT[row.bedframe_price_tier ?? row.price_tier ?? 'PRICE_2'] ?? 'PRICE_1',
          })}
          title="Click to switch between Price 1 and Price 2"
        >
          {tierShort(row.bedframe_price_tier ?? row.price_tier)}
        </button>
      </td>
      <td style={{ textAlign: 'right' }}>
        <button
          type="button"
          className={styles.iconBtn}
          onClick={onDelete}
          title="Delete fabric"
          style={{ color: 'var(--c-festive-b, #B8331F)' }}
          disabled={deleteFabric.isPending}
        >
          <Trash2 size={14} strokeWidth={1.75} />
        </button>
      </td>
    </tr>
  );
};

const SupplierCodeCell = ({ id, value }: { id: string; value: string }) => {
  const update = useUpdateFabricSupplierCode();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);

  const commit = () => {
    const trimmed = draft.trim();
    if (trimmed === value.trim()) {
      setEditing(false);
      return;
    }
    update.mutate(
      { id, supplierCode: trimmed.length ? trimmed : null },
      { onSettled: () => setEditing(false) },
    );
  };

  const cancel = () => {
    setDraft(value);
    setEditing(false);
  };

  if (!editing) {
    return (
      <button
        type="button"
        className={value ? styles.supplierCodeChip : styles.supplierCodeEmpty}
        onClick={() => { setDraft(value); setEditing(true); }}
        title="Click to edit the supplier's own code"
      >
        {value || '+ Add'}
      </button>
    );
  }

  return (
    <span className={styles.supplierCodeEditor}>
      <input
        autoFocus
        className={styles.supplierCodeInput}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          else if (e.key === 'Escape') cancel();
        }}
        onBlur={commit}
      />
      <button type="button" className={styles.iconBtn} onMouseDown={(e) => e.preventDefault()} onClick={commit} title="Save">
        <Check size={14} strokeWidth={1.75} />
      </button>
      <button type="button" className={styles.iconBtn} onMouseDown={(e) => e.preventDefault()} onClick={cancel} title="Cancel">
        <X size={14} strokeWidth={1.75} />
      </button>
    </span>
  );
};

/* PR #38 — Click-to-edit Description cell. Same UX as SupplierCodeCell. */
const DescriptionCell = ({ id, value }: { id: string; value: string }) => {
  const update = useUpdateFabricDescription();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);

  const commit = () => {
    const trimmed = draft.trim();
    if (trimmed === value.trim()) {
      setEditing(false);
      return;
    }
    update.mutate(
      { id, description: trimmed.length ? trimmed : null },
      { onSettled: () => setEditing(false) },
    );
  };

  const cancel = () => { setDraft(value); setEditing(false); };

  if (!editing) {
    return (
      <button
        type="button"
        className={value ? styles.supplierCodeChip : styles.supplierCodeEmpty}
        onClick={() => { setDraft(value); setEditing(true); }}
        title="Click to edit description"
        style={{ width: '100%', textAlign: 'left' }}
      >
        {value || '+ Add description'}
      </button>
    );
  }

  return (
    <span className={styles.supplierCodeEditor}>
      <input
        autoFocus
        className={styles.supplierCodeInput}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          else if (e.key === 'Escape') cancel();
        }}
        onBlur={commit}
        style={{ minWidth: 220 }}
      />
      <button type="button" className={styles.iconBtn} onMouseDown={(e) => e.preventDefault()} onClick={commit} title="Save">
        <Check size={14} strokeWidth={1.75} />
      </button>
      <button type="button" className={styles.iconBtn} onMouseDown={(e) => e.preventDefault()} onClick={cancel} title="Cancel">
        <X size={14} strokeWidth={1.75} />
      </button>
    </span>
  );
};

/* Migration 0063 — Click-to-edit Series cell. Same UX as Description /
   Supplier Code. Click chip → input → Enter saves, Esc cancels, blur saves. */
const SeriesCell = ({ id, value }: { id: string; value: string }) => {
  const update = useUpdateFabricSeries();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);

  const commit = () => {
    const trimmed = draft.trim();
    if (trimmed === value.trim()) { setEditing(false); return; }
    update.mutate(
      { id, series: trimmed.length ? trimmed : null },
      { onSettled: () => setEditing(false) },
    );
  };

  const cancel = () => { setDraft(value); setEditing(false); };

  if (!editing) {
    return (
      <button
        type="button"
        className={value ? styles.supplierCodeChip : styles.supplierCodeEmpty}
        onClick={() => { setDraft(value); setEditing(true); }}
        title="Click to edit series"
        style={{ width: '100%', textAlign: 'left' }}
      >
        {value || '+ Add series'}
      </button>
    );
  }

  return (
    <span className={styles.supplierCodeEditor}>
      <input
        autoFocus
        className={styles.supplierCodeInput}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          else if (e.key === 'Escape') cancel();
        }}
        onBlur={commit}
        style={{ minWidth: 180 }}
      />
      <button type="button" className={styles.iconBtn} onMouseDown={(e) => e.preventDefault()} onClick={commit} title="Save">
        <Check size={14} strokeWidth={1.75} />
      </button>
      <button type="button" className={styles.iconBtn} onMouseDown={(e) => e.preventDefault()} onClick={cancel} title="Cancel">
        <X size={14} strokeWidth={1.75} />
      </button>
    </span>
  );
};
