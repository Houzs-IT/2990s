// The windows of Modular (screen 28): one per option list. What is tapped here is only
// collected; the page's bar saves it.
import { useMemo, useState, type ReactNode } from 'react';
import { Check } from 'lucide-react';
import { normalizeCompartmentCode } from '@2990s/shared';
import { Chip } from '../../phone/Chip';
import { PhoneButton } from '../../phone/PhoneButton';
import { Segment } from '../../phone/Segment';
import { Switch } from '../../phone/Switch';
import { Window } from '../../phone/Window';
import { groupFabricSeries, colourCardText } from '../../../lib/fabric-series-groups';
import { useFabricSeriesNames } from '../../../lib/fabric-series-queries';
import { useFabricColours, useFabricLibrary, type FabricColourRow } from '../../../lib/queries';
import { MODULE_GROUPS, moduleGroup, splitHand, type ModuleGroup } from '../../../lib/sofa-module-words';
import { ListNote, ModulePicture } from './parts';
import styles from './Modular.module.css';

const Done = ({ onClose }: { onClose: () => void }) => (
  <div className={styles.done}><PhoneButton wide onClick={onClose}>Done</PhoneButton></div>
);

/** 4, 4" and 4'' all read 4″, and words stay as they are. Two that would read the same keep
 *  what Maintenance calls them, so that they can be told apart. */
export function inchLabels(values: readonly string[]): Map<string, string> {
  const plain = values.map((v) => {
    const number = v.trim().replace(/\s*(?:''|["″”])$/, '');
    return /^\d+(?:\.\d+)?$/.test(number) ? `${number}″` : v;
  });
  return new Map(values.map((v, i) => [v, plain.filter((p) => p === plain[i]).length > 1 ? v : plain[i]!]));
}

/** Sizes, leg heights, gaps and divan heights: any number of them. */
export function ChoicesWindow({ title, sub, options, isOn, onToggle, note, disabled, onClose }: {
  title: string;
  sub?: string;
  options: readonly { value: string; label: string }[];
  isOn: (value: string) => boolean;
  onToggle: (value: string) => void;
  note?: ReactNode;
  disabled: boolean;
  onClose: () => void;
}) {
  return (
    <Window title={title} sub={sub} onClose={onClose} footer={<Done onClose={onClose} />}>
      <div className={styles.choices}>
        {options.map(({ value, label }) => (
          <button key={value} type="button" aria-pressed={isOn(value)} disabled={disabled} onClick={() => onToggle(value)}>
            {isOn(value) && <Check size={16} strokeWidth={2} aria-hidden />}
            <span>{label}</span>
          </button>
        ))}
      </div>
      {note && <p className={styles.note} role="status">{note}</p>}
    </Window>
  );
}

export interface SwitchRow { value: string; label: string; sub?: ReactNode }
/** Special add-ons, sofa accessories and what is needed to order. */
export function SwitchesWindow({ title, sub, rows, isOn, onToggle, note, disabled, onClose }: {
  title: string;
  sub?: string;
  rows: readonly SwitchRow[];
  isOn: (value: string) => boolean;
  onToggle: (value: string) => void;
  note?: ReactNode;
  disabled: boolean;
  onClose: () => void;
}) {
  return (
    <Window title={title} sub={sub} onClose={onClose} footer={<Done onClose={onClose} />}>
      {rows.map((r) => (
        <div key={r.value} className={styles.option}>
          <span>{r.label}{r.sub && <small>{r.sub}</small>}</span>
          <Switch label={r.label} on={isOn(r.value)} disabled={disabled} onChange={() => onToggle(r.value)} />
        </div>
      ))}
      {note && <p className={styles.note}>{note}</p>}
    </Window>
  );
}

/** The modules of a sofa, a row for each and a button for each hand it has a SKU of. */
export function ModulesWindow({ name, codes, noteOf, missing, isOn, onToggle, disabled, onClose }: {
  name: string;
  /** Only the ones with a SKU: ticking another would have Houzs make one, without a price. */
  codes: readonly string[];
  /** A few words about a module: "One arm". */
  noteOf: (code: string) => string;
  /** How many more there are in Maintenance. */
  missing: number;
  isOn: (code: string) => boolean;
  onToggle: (code: string) => void;
  disabled: boolean;
  onClose: () => void;
}) {
  const groups = MODULE_GROUPS.filter((g) => codes.some((c) => moduleGroup(c) === g));
  const [group, setGroup] = useState<ModuleGroup>(groups[0] ?? 'Others');
  const rows = new Map<string, { code: string; hand: string | null }[]>();
  for (const code of codes) {
    if (moduleGroup(code) !== group) continue;
    const { base, hand } = splitHand(code);
    rows.set(base, [...(rows.get(base) ?? []), { code, hand }]);
  }
  return (
    <Window from={104} title="Modules" sub={`${codes.filter(isOn).length} of ${codes.length} on`} onClose={onClose} footer={<Done onClose={onClose} />}>
      {groups.length > 1 && (
        <div className={styles.groups}>
          <Segment label="Module size" value={group} onChange={setGroup} options={groups.map((g) => ({ value: g, label: g, count: codes.filter((c) => moduleGroup(c) === g && isOn(c)).length }))} />
        </div>
      )}
      {[...rows].map(([base, hands]) => (
        <div key={base} className={styles.module}>
          <ModulePicture code={hands[0]!.code} />
          <span>{base}<small>{noteOf(hands[0]!.code)}</small></span>
          {hands.map(({ code, hand }) => (
            <Chip key={code} label={normalizeCompartmentCode(code)} on={isOn(code)} disabled={disabled} onClick={() => onToggle(code)}>{hand ?? (isOn(code) ? 'On' : 'Off')}</Chip>
          ))}
        </div>
      ))}
      {missing > 0 && (
        <p className={styles.note}>
          {missing} {codes.length > 0 && 'other '}{missing === 1 ? 'module has' : 'modules have'} no SKU for {name} yet. Make the SKU on the computer first.
        </p>
      )}
    </Window>
  );
}

export interface FabricSeries { id: string; label: string; colours: FabricColourRow[] }

/** Every fabric series with its colours, named as the Fabric Converter has them. */
export function useFabricSeries(): { series: FabricSeries[] | undefined; error: Error | null } {
  const library = useFabricLibrary();
  const colours = useFabricColours();
  const names = useFabricSeriesNames();
  const series = useMemo(() => {
    if (!library.data || !colours.data || !names.data) return undefined;
    const { series: groups, coloursBySeries } = groupFabricSeries(library.data, colours.data, names.data);
    const known = new Map(colours.data.map((c) => [c.colourId, c]));
    return groups
      .map((g) => ({ ...g, colours: (coloursBySeries.get(g.id) ?? []).flatMap((c) => known.get(c.colourId) ?? []) }))
      .filter((g) => g.colours.length > 0);
  }, [library.data, colours.data, names.data]);
  return { series, error: library.error ?? colours.error ?? names.error };
}

/** "Pearl" for "EM-01 Pearl". A name that two colours of the series share, or none at all: the code. */
function shadeNames(colours: readonly FabricColourRow[]): string[] {
  const names = colours.map((c) => {
    const text = c.cardName?.trim() || c.label.trim() || c.colourId;
    const [code = '', ...name] = text.split(/\s+/);
    return name.length && /\d/.test(code) ? name.join(' ') : text;
  });
  return names.map((name, i) => (names.indexOf(name) === names.lastIndexOf(name) ? name : colours[i]!.colourId));
}

const isDark = (hex: string | null): boolean => {
  const v = /^#[\da-f]{6}$/i.test(hex ?? '') ? parseInt(hex!.slice(1), 16) : 0xffffff;
  return (v >> 16) * 0.3 + ((v >> 8) & 255) * 0.59 + (v & 255) * 0.11 < 150;
};

/** A switch per series, which unfolds its colours. The series that were on come first. */
export function FabricRows({ series, error, wasOn, isOn, onToggle, onSet, disabled }: {
  series: readonly FabricSeries[] | undefined;
  error: Error | null;
  wasOn: (colour: string) => boolean;
  isOn: (colour: string) => boolean;
  onToggle: (colour: string) => void;
  onSet: (colours: string[], on: boolean) => void;
  disabled: boolean;
}) {
  const [open, setOpen] = useState<string | null>(null);
  if (!series) return <ListNote problem={!!error}>{error ? `Could not load the fabrics: ${error.message}` : 'Loading fabrics…'}</ListNote>;
  if (!series.length) return <ListNote>No fabrics yet. Add them in the Fabric Converter of Houzs ERP.</ListNote>;
  const rank = (s: FabricSeries) => (s.colours.some((c) => wasOn(c.colourId)) ? 0 : 1);
  return [...series].sort((a, b) => rank(a) - rank(b)).map((s) => {
    const codes = s.colours.map((c) => c.colourId);
    const on = codes.filter(isOn).length;
    const unfolded = open === s.id;
    const names = unfolded ? shadeNames(s.colours) : [];
    return (
      <div key={s.id} className={styles.series}>
        <div className={styles.option}>
          <button type="button" aria-expanded={unfolded} onClick={() => setOpen(unfolded ? null : s.id)}>
            {s.label}
            <small>{on} of {codes.length} {codes.length === 1 ? 'colour' : 'colours'}{unfolded ? '' : ' · tap to see them'}</small>
          </button>
          <Switch label={s.label} on={on > 0} disabled={disabled} onChange={() => onSet(codes, on === 0)} />
        </div>
        {unfolded && (
          <div className={styles.shades}>
            {s.colours.map((c, i) => (
              <button key={c.colourId} type="button" aria-pressed={isOn(c.colourId)} aria-label={colourCardText(c)} disabled={disabled} onClick={() => onToggle(c.colourId)}>
                <span style={{ background: c.swatchHex ?? undefined }} data-dark={isDark(c.swatchHex) ? '' : undefined}>
                  {isOn(c.colourId) && <Check size={18} strokeWidth={2} aria-hidden />}
                </span>
                <small>{names[i]}</small>
              </button>
            ))}
          </div>
        )}
      </div>
    );
  });
}

/** "6 series · 72 colours on" */
export const fabricCount = (series: readonly FabricSeries[], isOn: (colour: string) => boolean): { series: number; colours: number } => {
  const on = series.map((s) => s.colours.filter((c) => isOn(c.colourId)).length).filter(Boolean);
  return { series: on.length, colours: on.reduce((a, b) => a + b, 0) };
};

export function FabricsWindow({ onClose, ...rows }: Parameters<typeof FabricRows>[0] & { onClose: () => void }) {
  const on = fabricCount(rows.series ?? [], rows.isOn);
  return (
    <Window from={104} title="Fabrics" sub={rows.series && `${on.series} series · ${on.colours} ${on.colours === 1 ? 'colour' : 'colours'} on`} onClose={onClose} footer={<Done onClose={onClose} />}>
      <FabricRows {...rows} />
    </Window>
  );
}
