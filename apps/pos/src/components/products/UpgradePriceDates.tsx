// When an upgrade price starts, and what changed when: shared by Fabric Add-on
// and Special Add-ons (owner 2026-12-15: a price set the evening before moved
// the commission of every order already sold).
import { useState } from 'react';
import { fmtDate, todayMY } from '@2990s/shared';
import { useCancelUpgradePrice } from '../../lib/queries';
import { FABRIC_ADDON_LEVEL } from '../../lib/sofa-price-tiers';
import { useUpgradePrices, type DatedUpgradePrices, type UpgradePriceChange, type UpgradePriceKind } from '../../lib/upgrade-prices';

const muted = { fontSize: 'var(--fs-12)', color: 'var(--fg-muted)' };
const alarm = { color: 'var(--c-burnt, #A6471E)', fontSize: 'var(--fs-13)', marginBottom: 'var(--space-3)' };

/** Today saves at once; a later day makes the price wait for it. The day handed
 *  on is never an earlier one: what is typed is dropped when the box is left. */
export function StartsFromField({ startsOn, onChange, whenLater }: {
  startsOn: string;
  onChange: (day: string) => void;
  /** What to say about a later day. */
  whenLater: string;
}) {
  const { data, error } = useUpgradePrices();
  const [text, setText] = useState(startsOn);
  const today = todayMY();
  return (
    <div style={{ marginBottom: 'var(--space-4)' }}>
      <label>
        <span style={{ display: 'block', fontSize: 'var(--fs-13)', fontWeight: 600, marginBottom: 'var(--space-1)' }}>Prices start from</span>
        <input
          type="date" min={today} value={text} disabled={!data}
          onChange={(e) => { setText(e.target.value); if (e.target.value >= today) onChange(e.target.value); }}
          onBlur={() => setText(startsOn)}
          style={{ padding: '8px 10px', fontSize: 'var(--fs-14)', border: '1px solid var(--line-strong)', borderRadius: 'var(--radius-md)', background: 'var(--c-cream)' }}
        />
      </label>
      {error
        ? <div role="alert" style={alarm}>Start dates could not be loaded, so a price saved now starts today: {error.message}</div>
        : <div style={{ ...muted, marginTop: 'var(--space-1)' }}>{startsOn > today
          ? `从 ${fmtDate(startsOn)} 起用。${whenLater}那天之前的单照旧价卖，佣金也照旧价算。`
          : '今天起用：存了马上变，今天的单佣金都照新价算。要迟点才变，就选那一天。'}</div>}
    </div>
  );
}

const sen = (v: number) => `${v < 0 ? '−' : '+'}RM ${(Math.abs(v) / 100).toLocaleString('en-MY')}`;
const ringgit = (v: unknown) => (v === null ? 'standard' : `+RM ${String(v)}`);
const level = (v: unknown) => FABRIC_ADDON_LEVEL[(v ?? 'PRICE_1') as keyof typeof FABRIC_ADDON_LEVEL] ?? String(v);
type Addon = DatedUpgradePrices['specialAddons'][number];
const FIELDS: Record<string, [label: string, show: (v: unknown) => string]> = {
  sofaTier2Delta: ['Sofa Add-on A', ringgit],
  sofaTier3Delta: ['Sofa Add-on B', ringgit],
  bedframeTier2Delta: ['Bedframe Add-on A', ringgit],
  bedframeTier3Delta: ['Bedframe Add-on B', ringgit],
  sofaTier: ['Sofa', level],
  bedframeTier: ['Bedframe', level],
  tier2Delta: ['Add-on A', ringgit],
  tier3Delta: ['Add-on B', ringgit],
  sellingPriceSen: ['Base price', (v) => sen(Number(v ?? 0))],
  compartmentPrices: ['By compartment', (v) => ((v ?? []) as Addon['compartmentPrices'])
    .map((p) => `${p.compartment} ${sen(p.sellingPriceSen)}`).join(', ') || 'none'],
  optionGroups: ['Follow-up', (v) => ((v ?? []) as Addon['optionGroups'])
    .flatMap((g) => g.choices.map((c) => `${c.label} ${sen(c.extraSen)}`)).join(', ') || 'none'],
};

/** Every change of these kinds, newest first; one still waiting can be cancelled. */
export function UpgradePriceChanges({ kinds, nameOf, canEdit }: {
  kinds: UpgradePriceKind[];
  nameOf: (change: UpgradePriceChange) => string;
  canEdit: boolean;
}) {
  const { data } = useUpgradePrices();
  const cancel = useCancelUpgradePrice();
  const today = todayMY();
  const rows = (data?.changes ?? []).filter((c) => kinds.includes(c.kind)).reverse();
  if (rows.length === 0) return null;
  const cell = { padding: '6px 8px', fontSize: 'var(--fs-13)', verticalAlign: 'top' };
  return (
    <>
      <h3 style={{ fontSize: 'var(--fs-15)', fontWeight: 600, margin: 'var(--space-6) 0 var(--space-1)' }}>Price changes</h3>
      <p style={{ ...muted, marginBottom: 'var(--space-3)' }}>哪一天起用什么价。佣金照每张单的 SO 日期拿当时的价。</p>
      {cancel.isError && <div role="alert" style={alarm}>Could not cancel: {cancel.error.message}</div>}
      <table style={{ borderCollapse: 'collapse', width: '100%', maxWidth: 640 }}>
        <thead>
          <tr style={{ textAlign: 'left', ...muted }}>
            <th style={{ padding: '6px 8px' }}>Starts from</th>
            <th style={{ padding: '6px 8px' }}>Item</th>
            <th style={{ padding: '6px 8px' }}>Change</th>
            {canEdit && <th style={{ padding: '6px 8px' }} />}
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => (
            <tr key={c.id} style={{ borderTop: '1px solid var(--line)' }}>
              <td style={{ ...cell, whiteSpace: 'nowrap' }}>{fmtDate(c.startsOn)}{c.waiting && <div style={muted}>Not started yet</div>}</td>
              <td style={cell}>{nameOf(c)}</td>
              <td style={cell}>{Object.keys(c.now).map((field) => {
                const [label, show] = FIELDS[field] ?? [field, String];
                return <div key={field}>{label}: {show(c.was[field])} → {show(c.now[field])}</div>;
              })}</td>
              {canEdit && (
                <td style={{ ...cell, textAlign: 'right' }}>
                  {c.startsOn > today && (
                    <button
                      type="button" disabled={cancel.isPending}
                      onClick={() => {
                        if (window.confirm(`Cancel the price change of ${nameOf(c)} on ${fmtDate(c.startsOn)}?`)) cancel.mutate(c.id);
                      }}
                      style={{ padding: '4px 10px', fontSize: 'var(--fs-13)', borderRadius: 'var(--radius-md)', border: '1px solid var(--line)', background: 'transparent', cursor: 'pointer' }}
                    >Cancel</button>
                  )}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
