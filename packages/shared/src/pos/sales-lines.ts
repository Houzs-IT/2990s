// ----------------------------------------------------------------------------
// The sold lines Houzs sends for Marketing › Sales analysis (GET /sales-analysis/lines), as the
// views of ./sales-model.ts read them. Pure: the POS fetches them in lib/sales-lines-queries.ts,
// the AI Connector (owner 2026-12-25) through its own way in.
// ----------------------------------------------------------------------------

import { findModule, normalizeCompartmentCode } from '../sofa-build';
import { isSofaAccessory, shapeName, sizeName } from './marketing-model';
import { ageBand, dnum, isoToDay, stateKeys, type SaCat, type SaleLine, type SalesDataset } from './sales-model';

/** One line as Houzs sends it (scm/lib/sales-lines.ts over there). Facts, not
 *  labels: the variant each view prints is named here, by the same rules the
 *  showroom displays use. `totalSen` is the line's revenue after its discount,
 *  integer sen (hundredths of a ringgit); `age` is on the order date — Houzs
 *  does not send the birthday. */
export interface WireLine {
  docNo: string;
  soDate: string;
  venue: string | null;
  category: string;
  model: string;
  /** A sofa build's compartments, left to right; [] otherwise. */
  modules: string[] | null;
  sizeCode: string | null;
  sizeLabel: string | null;
  qty: number;
  totalSen: number;
  /** Revenue minus cost, integer sen: present for the finance tier only, and
   *  null where a priced line has no cost yet. */
  marginSen?: number | null;
  customerId: string | null;
  /** The name on the order, and its city — the customer list's columns. */
  customerName?: string | null;
  city?: string | null;
  race: string | null;
  age: number | null;
  gender: string | null;
  state: string | null;
}

const CAT: Record<string, SaCat | undefined> = {
  SOFA: 'Sofa', MATTRESS: 'Mattress', BEDFRAME: 'Bed frame', ACCESSORY: 'Accessory',
};

/** What a line is, as the views group it: a sofa by its layout, a mattress or
 *  bed frame by its size, an accessory by its size label. A "sofa" that is only
 *  a stool, console or headrest is an accessory sold on its own. */
function classify(w: WireLine, cat: SaCat): { cat: SaCat; variant: string; modules: string[] } {
  const all = Array.isArray(w.modules) ? w.modules.map(String) : [];
  if (cat === 'Sofa') {
    const seats = all.filter((m) => !isSofaAccessory(m));
    if (seats.length) return { cat, variant: shapeName(seats), modules: seats };
    const names = [...new Set(all.map((m) => findModule(normalizeCompartmentCode(m))?.label ?? m))];
    return { cat: 'Accessory', variant: names.join(' + ') || 'Standard', modules: [] };
  }
  if (cat === 'Mattress' || cat === 'Bed frame') {
    return { cat, variant: (w.sizeCode ? sizeName(w.sizeCode) : '') || w.sizeLabel?.trim() || '—', modules: [] };
  }
  return { cat, variant: w.sizeLabel?.trim() || 'Standard', modules: [] };
}

/** Today in Malaysia, as a day number — the picker's last selectable day. */
export const todayMy = (): number => {
  const t = new Date(Date.now() + 8 * 3_600_000);
  return dnum(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
};

export function datasetFromWire(lines: WireLine[]): SalesDataset {
  const out: SaleLine[] = [];
  const showrooms = new Map<string, string>();
  // Houzs puts the key on every line or on none (scm/lib/sales-lines.ts).
  const margins = lines.some((w) => w != null && typeof w === 'object' && 'marginSen' in w);
  for (const w of lines) {
    const wireCat = CAT[String(w.category).toUpperCase()];
    const day = isoToDay(w.soDate ?? '');
    if (!wireCat || day == null || !(w.qty > 0)) continue;
    const venue = w.venue?.trim() || '';
    const showroom = venue || 'unknown';
    showrooms.set(showroom, venue || 'Unassigned');
    const totalSen = typeof w.totalSen === 'number' && Number.isFinite(w.totalSen) ? w.totalSen : 0;
    const { cat, variant, modules } = classify(w, wireCat);
    out.push({
      order: w.docNo,
      day,
      showroom,
      cat,
      model: w.model || '—',
      variant,
      modules,
      qty: w.qty,
      amount: totalSen / 100 / w.qty,
      ...(margins
        ? { margin: typeof w.marginSen === 'number' && Number.isFinite(w.marginSen) ? w.marginSen / 100 / w.qty : null }
        : {}),
      cust: w.customerId ?? `walk-in:${w.docNo}`,
      custName: w.customerName?.trim() || null,
      city: w.city?.trim() || null,
      race: w.race || null,
      age: ageBand(w.age),
      gender: w.gender || null,
      state: w.state?.trim() || null,
    });
  }
  const today = todayMy();
  const first = out.reduce((m, o) => Math.min(m, o.day), today);
  return {
    lines: out,
    showrooms: [...showrooms.entries()].map(([id, label]) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label)),
    states: stateKeys(out),
    d0: first,
    d1: today,
    margins,
    sample: false,
  };
}
