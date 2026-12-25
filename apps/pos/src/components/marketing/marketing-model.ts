// ----------------------------------------------------------------------------
// The Marketing section's pure logic — names, spec lines, what is still
// missing, the procurement export. A line-for-line port of the design
// prototype's logic class ("POS Marketing.dc.html": shapeName, specOf, tagsOf,
// detailRows, missingOf, exportText) so the screens say exactly what the
// design says. Nothing here touches the network or the DOM.
// ----------------------------------------------------------------------------

import { findModule, isAccessoryModule, normalizeCompartmentCode, type Cell } from '@2990s/shared/sofa-build';
import type { PlacedAccessory } from '../../lib/sofa-accessories';

/** A sofa as laid out on the Custom build canvas (owner 2026-10-09): each
 *  compartment with its position and rotation, in cm — what `modules` alone
 *  cannot say (a chaise turned 90°, a corner, two rows). null on a record
 *  saved before the canvas, which has only its left-to-right `modules`. */
export type SofaLayout = Cell[];

/** The Sofa Accessory pieces placed on a layout (0223) — back cushions, sand
 *  backs, extra arms — in the Custom build's own shape (lib/sofa-accessories.ts
 *  PlacedAccessory, no per-piece colour: Marketing's colour is the sofa's).
 *  Each hangs on a layout cell by id, so they only mean something with it. */
export type SofaPieces = Array<Pick<PlacedAccessory, 'id' | 'modelId' | 'cellId' | 'slot'>>;

/** The seat a form shows ('28"', 'Flat') as the depth the canvas measures
 *  modules with ('28'). A seat that is not a size lays out at the 24" baseline,
 *  as the configurator does for one it cannot read. */
export const seatDepth = (seat: string): string => {
  const n = parseInt(seat, 10);
  return Number.isFinite(n) ? String(n) : '24';
};

export type DisplayType = 'sofa' | 'mattress' | 'bedframe' | 'accessory';
export type RequestType = Exclude<DisplayType, 'accessory'>;
export type RequestStatus = 'pending' | 'completed';
export type RequestAction = '' | 'add' | 'replace';

export const TYPES: ReadonlyArray<{ id: DisplayType; label: string; group: string }> = [
  { id: 'sofa', label: 'Sofa', group: 'Sofa' },
  { id: 'mattress', label: 'Mattress', group: 'Mattress' },
  { id: 'bedframe', label: 'Bed Frame', group: 'Bed frame' },
  { id: 'accessory', label: 'Accessory', group: 'Accessories' },
];

export const typeOf = (id: string) => TYPES.find((t) => t.id === id) ?? TYPES[0]!;

/** A showroom as the screens name it, with the area kept for it — '2990s Mini
 *  — Kelana Jaya' — so 2990s Mini and 2990s Mini (II) read apart. Its name
 *  alone while it has no area. */
export const showroomLabel = (x: { name: string; area: string }): string => (x.area ? `${x.name} — ${x.area}` : x.name);

/** What is physically on a showroom floor. */
export interface DisplayItem {
  id: string;
  venueId: string;
  type: DisplayType;
  modelId: string | null;
  name: string;
  code: string;
  photoUrl: string | null;
  isNew: boolean;
  fabric: string;
  colour: string;
  leg: string;
  seat: string;
  modules: string[];
  size: string;
  height: string;
  divan: string;
  gap: string;
  qty: number;
  /** Length × width in cm, carried from its launch request by Arrive (0219);
   *  null on a piece recorded by hand. */
  lengthCm: number | null;
  widthCm: number | null;
  sofaCategory: string;
  sofaFunction: string;
  /** Marketing's free-text note on this piece (2990-0021). */
  remarks: string;
  /** The W × D printed on this piece's sofa diagram, set in Marketing; null = the
   *  size computed from the layout. Never the product's own size. */
  dimsWidthCm: number | null;
  dimsDepthCm: number | null;
  /** The diagram width typed as parts (0224, YH 2026-11-06): they add up to
   *  dimsWidthCm. Absent / null = none typed, so the layout's own parts show. */
  lengthParts?: number[] | null;
  /** The diagram depth the same way (0225): they add up to dimsDepthCm. */
  depthParts?: number[] | null;
  /** Write the diagram's length and depth as its components' parts, x + y. */
  lengthShowParts?: boolean;
  /** Version of the photo attached when it was added; null when none. */
  ownPhotoAt: string | null;
  /** The launch request it arrived from — its photo is read through it. */
  sourceRequestId: string | null;
  /** That request's photo version (when it was uploaded); null when there is
   *  no photo — a sofa card shows it beside the layout (owner 2026-10-10). */
  photoAt: string | null;
  /** How the sofa is laid out (0220); null when recorded before the canvas. */
  layout: SofaLayout | null;
  /** The pieces placed on that layout (0223); absent / null when none. */
  accessories?: SofaPieces | null;
}

/** One combo on a launch request's reference price list. `price` is the raw
 *  input text while editing — '' until typed. */
export interface ComboRow {
  modules: string[];
  price: string;
  /** The combo as laid out on the canvas; absent on one saved before it. */
  layout?: SofaLayout | null;
  accessories?: SofaPieces | null;
}

/** An image downscaled in the browser and ready to send (lib/marketing-api.ts). */
export interface PreparedImage {
  contentType: string;
  dataB64: string;
  fileName: string;
}

/** Is the sofa in the photo the sofa coming (Exact), or one like it with some
 *  details changed (Non-exact)? '' until chosen. */
export type PhotoMatch = '' | 'exact' | 'non_exact';

/** One showroom a new product goes to and, on a Replace, the piece it takes
 *  the place of there. */
export interface Destination {
  showroomId: string;
  replaceId: string | null;
}

/** A Management → Marketing new-product request (the draft and the saved
 *  record share this shape, as in the design). */
export interface LaunchRequest {
  id: string | null;
  type: RequestType;
  status: RequestStatus;
  supplierCode: string;
  model: string;
  fabric: string;
  colour: string;
  leg: string;
  seat: string;
  size: string;
  height: string;
  divan: string;
  gap: string;
  modules: string[];
  /** The sofa as laid out on the canvas (0220); null before it is built, or
   *  on a request saved before the canvas. `modules` is its left-to-right read. */
  layout: SofaLayout | null;
  /** The pieces placed on that layout (0223); absent / null when none. */
  accessories?: SofaPieces | null;
  /* Sofa only (owner 2026-10-09, migration 0219). */
  /** Length × width in cm, the raw input text — '' until typed. */
  lengthCm: string;
  widthCm: string;
  /** Length and width typed by component (0224 / 0225), the raw input text;
   *  null = not typed, so the layout's own parts show. Saved only when they
   *  add up to lengthCm / widthCm. */
  lengthParts?: string[] | null;
  depthParts?: string[] | null;
  /** Write the diagram's length and depth as its components' parts, x + y. */
  lengthShowParts?: boolean;
  /** Names from Marketing's own lists (Maintenance), as saved. */
  sofaCategory: string;
  sofaFunction: string;
  /** The saved photo's version (when it was uploaded); null when none is saved. */
  photoAt: string | null;
  /** A photo picked in this form, not saved yet — sent with the next save. */
  photoUpload: PreparedImage | null;
  photoMatch: PhotoMatch;
  /** What differs from the photo — a Non-exact photo needs it. */
  photoNote: string;
  rows: ComboRow[];
  showroomId: string;
  action: RequestAction;
  replaceId: string | null;
  /** A NEW request only (owner 2026-11-12): the other showrooms it also goes to,
   *  after `showroomId`, each with the piece it replaces there. Saving files
   *  one request for each showroom. A saved request is one showroom's, so it
   *  never has this. Read and write through destinationsOf / destinationFields. */
  alsoTo?: Destination[];
  by: string;
  byRole: string;
  /** ISO timestamp of creation, '' on an unsaved draft. */
  created: string;
}

export const blankRequest = (by: string, byRole: string): LaunchRequest => ({
  id: null, type: 'sofa', status: 'pending', supplierCode: '', model: '', fabric: '', colour: '', leg: '', seat: '',
  size: '', height: '', divan: '', gap: '', modules: [], layout: null, lengthCm: '', widthCm: '', sofaCategory: '', sofaFunction: '',
  photoAt: null, photoUpload: null, photoMatch: '', photoNote: '', rows: [], showroomId: '', action: '', replaceId: null,
  by, byRole, created: '',
});

/* ── where a request goes (owner 2026-11-12) ─────────────────────────────────── */

type DestinationFields = Pick<LaunchRequest, 'showroomId' | 'replaceId' | 'alsoTo'>;

/** Every showroom a request goes to, its own first; none until one is chosen. */
export const destinationsOf = (r: DestinationFields): Destination[] =>
  (r.showroomId ? [{ showroomId: r.showroomId, replaceId: r.replaceId }, ...(r.alsoTo ?? [])] : []);

/** A request's destination fields for the showrooms it goes to: the first is
 *  its own, the rest go beside it. */
export const destinationFields = (to: readonly Destination[]): Required<DestinationFields> => ({
  showroomId: to[0]?.showroomId ?? '', replaceId: to[0]?.replaceId ?? null, alsoTo: to.slice(1),
});

/** A typed length or width as whole cm (1–1000, rounded), or null when blank
 *  or not a usable size. */
export function cmOf(v: string | number | null | undefined): number | null {
  if (v == null || String(v).trim() === '') return null;
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 1 && n <= 1000 ? n : null;
}

/* ── a diagram width typed as parts (0224, YH 2026-11-06) ─────────────────── */

/** At most this many parts to a length (the API's limit). */
export const MAX_LENGTH_PARTS = 6;

/** The parts a form shows: the typed ones while they still match the layout's
 *  components one for one, else the layout's own. */
export const shownParts = (typed: readonly string[] | null | undefined, auto: readonly number[]): string[] =>
  typed && typed.length === auto.length ? [...typed] : auto.map(String);

type Parts = readonly (string | number)[] | null | undefined;

/** The parts' sum in whole cm, or null while one is blank or not a usable size. */
export function partsTotal(parts: Parts): number | null {
  if (!parts?.length) return null;
  const cms = parts.map(cmOf);
  if (cms.some((x) => x == null)) return null;
  const sum = (cms as number[]).reduce((a, x) => a + x, 0);
  return sum <= 1000 ? sum : null;
}

/** Parts as the API takes them: 2 or more usable sizes, else null. */
export const partsOut = (parts: Parts): number[] | null =>
  parts && parts.length >= 2 && partsTotal(parts) != null ? parts.map((x) => cmOf(x)!) : null;

/** The parts, only when they add up to this length. */
export const partsFor = (parts: Parts, length: string | number | null | undefined): number[] | null => {
  const p = partsOut(parts), l = cmOf(length);
  return p && l != null && partsTotal(p) === l ? p : null;
};

/** '120 + 100 = 220' when typed parts add up to it and are to be shown, else '220'. */
export function lengthText(length: number, parts?: Parts, show?: boolean): string {
  const p = show ? partsFor(parts, length) : null;
  return p ? `${p.join(' + ')} = ${length}` : String(length);
}

/** '220 × 95 cm', or '' while either side is missing. */
export const sizeText = (length: string | number | null | undefined, width: string | number | null | undefined): string => {
  const l = cmOf(length);
  const w = cmOf(width);
  return l && w ? `${l} × ${w} cm` : '';
};

/** A saved photo, or one picked in the form and not saved yet. */
export const hasPhoto = (r: Pick<LaunchRequest, 'photoAt' | 'photoUpload'>): boolean => !!(r.photoAt || r.photoUpload);

/* ── names ─────────────────────────────────────────────────────────────────── */

/** '2A(LHF)' → '2A'; 'L(RHF)' → 'L'; '1A(P)(LHF)' → '1A'. A wide-arm 1B / 2B
 *  reads as 1A / 2A, as the repo's bundle detection reads it
 *  (sofa-build.ts BUNDLE_FAMILY_COLLAPSE). */
const fam = (m: string): string => {
  const f = m.replace(/\(.*$/, '').toUpperCase();
  return f === '1B' ? '1A' : f === '2B' ? '2A' : f;
};

/** Whole-piece seaters — a single compartment that is the whole sofa. The
 *  length-sold ones (8210's 7FT…4FT) go by the length they are sold as, 8212's
 *  round-cornered one by its shape. */
const WHOLE_PIECE: Readonly<Record<string, string>> = {
  '1S': '1-Seater', '2S': '2-Seater', '3S': '3-Seater',
  '7FT': '7FT sofa', '6FT': '6FT sofa', '5FT': '5FT sofa', '4FT': '4FT sofa',
  'CURVE': 'Curve sofa',
};

/** A stool, console or headrest is bought with a sofa but is not part of it. */
export const isSofaAccessory = (m: string): boolean => isAccessoryModule(normalizeCompartmentCode(m));

/** The layout name the design shows for a left-to-right module list:
 *  2-Seater, 3-Seater, "<seats>+L" for a single chaise, otherwise Custom-made.
 *  On top of the design's rules, read the way the repo's bundle detection
 *  reads a build: accessories left out, 1B / 2B as 1A / 2A, a whole-piece 1S /
 *  2S / 3S by its own name, and the chaise at either end (a mirrored build is
 *  the same sofa). */
export function shapeName(mods: readonly string[] | null | undefined): string {
  if (!mods || !mods.length) return 'No components yet';
  const seat = mods.filter((m) => !isSofaAccessory(m));
  if (!seat.length) return 'Custom-made';
  const f = seat.map(fam);
  if (f.length === 1 && WHOLE_PIECE[f[0]!]) return WHOLE_PIECE[f[0]!]!;
  const armsOk = seat[0]!.includes('LHF') && seat[seat.length - 1]!.includes('RHF');
  const seats = (x: string) => (x.startsWith('2') ? 2 : 1);
  if (armsOk && !f.includes('L')) {
    const key = [...f].sort().join('+');
    if (key === '1A+1A') return '2-Seater';
    if (key === '1A+2A' || key === '1A+1A+1NA') return '3-Seater';
  }
  const chaises = f.filter((x) => x === 'L').length;
  if (armsOk && chaises === 1 && (f[f.length - 1] === 'L' || f[0] === 'L')) {
    return `${f.filter((x) => x !== 'L').reduce((a, x) => a + seats(x), 0)}+L`;
  }
  return 'Custom-made';
}

/** Houzs / Maintenance size codes → the names the screens print. */
const SIZE_NAMES: Readonly<Record<string, string>> = { S: 'Single', SS: 'Super Single', Q: 'Queen', K: 'King', SK: 'Super King' };
export const sizeName = (code: string): string => SIZE_NAMES[code.toUpperCase()] ?? code;

/** 'RM 3,740' — whole ringgit, en-MY grouping. */
export const RM = (n: number): string => 'RM ' + Math.round(n).toLocaleString('en-MY');

/** '12' → '12"'; blank stays blank. */
export const inch = (v: string | number | null | undefined): string =>
  v === '' || v == null ? '' : `${v}"`;

export const compLine = (mods: readonly string[]): string =>
  mods.length ? mods.join(' + ') : 'Build the sofa from Maintenance components first';

/** '6 Oct' — the design's request date. */
export const shortDate = (iso: string): string => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
};

/* ── what a module is ──────────────────────────────────────────────────────── */

export interface ModuleInfo {
  /** '1A · Left hand facing' */
  label: string;
  /** 'W 95 × D 95 cm', or '' when no size is known. */
  dim: string;
}

/** Label + size for a compartment code: the shared module spec first (the
 *  same dimensions the configurator lays out with), then the Maintenance
 *  description, then the bare code. */
export function moduleInfo(code: string, maintenanceLabel?: string | null): ModuleInfo {
  const spec = findModule(normalizeCompartmentCode(code));
  return {
    label: spec?.label ?? maintenanceLabel ?? code,
    dim: spec ? `W ${spec.w} × D ${spec.d} cm` : '',
  };
}

/* ── spec lines ────────────────────────────────────────────────────────────── */

type SpecFields = Pick<DisplayItem, 'type' | 'modules' | 'seat' | 'fabric' | 'colour' | 'leg' | 'size' | 'height' | 'divan' | 'gap' | 'qty'>;

const legText = (leg: string): string => (leg === 'No leg' ? 'No leg' : `${leg} legs`);

export function specOf(it: SpecFields): string {
  if (it.type === 'sofa') {
    return [shapeName(it.modules), it.seat ? it.seat + ' seat' : '', [it.fabric, it.colour].filter(Boolean).join(' '), it.leg ? it.leg + ' legs' : '']
      .filter(Boolean).join(' · ');
  }
  if (it.type === 'mattress') return [it.size, it.height ? inch(it.height) + ' thick' : ''].filter(Boolean).join(' · ') || '—';
  if (it.type === 'bedframe') {
    return [it.size, it.colour, it.fabric, it.leg ? legText(it.leg) : '', it.divan ? 'Divan ' + it.divan : '', it.gap ? 'Gap ' + inch(it.gap) : '']
      .filter(Boolean).join(' · ');
  }
  return 'Qty ' + (it.qty || 1);
}

export function tagsOf(it: SpecFields): string[] {
  const t: string[] = [];
  if (it.type === 'sofa') {
    if (it.seat) t.push(it.seat + ' seat');
    if (it.fabric || it.colour) t.push([it.fabric, it.colour].filter(Boolean).join(' · '));
    if (it.leg) t.push(it.leg + ' legs');
  } else if (it.type === 'mattress') {
    if (it.size) t.push(it.size);
    if (it.height) t.push(inch(it.height) + ' thick');
  } else if (it.type === 'bedframe') {
    if (it.size) t.push(it.size);
    if (it.colour) t.push(it.colour);
    if (it.fabric) t.push(it.fabric);
    if (it.leg) t.push(legText(it.leg));
    if (it.divan) t.push('Divan ' + it.divan);
    if (it.gap) t.push('Gap ' + inch(it.gap));
  } else {
    t.push('Qty ' + (it.qty || 1));
  }
  return t;
}

type DetailFields = SpecFields & Partial<Pick<DisplayItem, 'lengthCm' | 'widthCm' | 'sofaCategory' | 'sofaFunction'>>;

export function detailRows(it: DetailFields): Array<{ k: string; v: string }> {
  const v = (x: string) => x || '—';
  if (it.type === 'sofa') {
    const rows = [
      { k: 'Layout', v: shapeName(it.modules) }, { k: 'Seat', v: v(it.seat) }, { k: 'Fabric series', v: v(it.fabric) },
      { k: 'Colour', v: v(it.colour) }, { k: 'Leg height', v: v(it.leg) },
    ];
    // Carried from a launch request by Arrive (0219); a piece recorded by hand
    // never had them, so their rows only appear when there is something to say.
    const size = sizeText(it.lengthCm, it.widthCm);
    if (size) rows.push({ k: 'Size', v: size });
    if (it.sofaCategory) rows.push({ k: 'Category', v: it.sofaCategory });
    if (it.sofaFunction) rows.push({ k: 'Function', v: it.sofaFunction });
    return rows;
  }
  if (it.type === 'mattress') return [{ k: 'Display size', v: v(it.size) }, { k: 'Mattress height', v: v(inch(it.height)) }];
  if (it.type === 'bedframe') {
    return [
      { k: 'Display size', v: v(it.size) }, { k: 'Colour', v: v(it.colour) }, { k: 'Fabric series', v: v(it.fabric) },
      { k: 'Leg height', v: v(it.leg) }, { k: 'Divan height', v: v(it.divan) }, { k: 'Mattress gap', v: v(inch(it.gap)) },
    ];
  }
  return [{ k: 'Qty', v: String(it.qty || 1) }];
}

/* ── launch requests ───────────────────────────────────────────────────────── */

/** Everything a request still needs before it can be Completed, in the
 *  design's order. Saving (Pending Info) needs the SAVE_REQUIRED ones. */
export function missingOf(r: LaunchRequest): string[] {
  const m: string[] = [];
  if (!r.supplierCode.trim()) m.push('Supplier code');
  if (!r.model.trim()) m.push('Model name');
  if (r.type === 'sofa' && !r.modules.length) m.push('Components');
  if (r.type === 'sofa') {
    if (!(cmOf(r.lengthCm) && cmOf(r.widthCm))) m.push('Sofa size');
    if (!r.sofaCategory) m.push('Category');
    if (!r.sofaFunction) m.push('Function');
    if (!hasPhoto(r)) m.push('Photo');
    else if (!r.photoMatch) m.push('Exact / Non-exact');
    else if (r.photoMatch === 'non_exact' && !r.photoNote.trim()) m.push('Photo note');
  }
  if (r.type === 'sofa' || r.type === 'bedframe') {
    if (!r.fabric) m.push('Fabric series');
    if (!r.colour) m.push('Colour');
    if (!r.leg) m.push('Leg height');
  }
  if (r.type === 'sofa' && !r.seat) m.push('Seat');
  if (r.type === 'sofa' && (!r.rows.length || r.rows.some((x) => !(Number(x.price) > 0)))) m.push('Price list');
  if (r.type !== 'sofa' && !r.size) m.push('Display size');
  if (r.type === 'mattress' && !String(r.height).trim()) m.push('Mattress height');
  if (r.type === 'bedframe') {
    if (!r.divan) m.push('Divan height');
    if (!String(r.gap).trim()) m.push('Mattress gap');
  }
  if (!r.showroomId) m.push('Showroom');
  if (!r.action) m.push('Add / Replace');
  // A Replace names its piece at every showroom the request goes to.
  if (r.action === 'replace' && (!r.replaceId || (r.alsoTo ?? []).some((x) => !x.replaceId))) m.push('Item to replace');
  return m;
}

/** What a request needs before it can be saved at all, even to Pending Info.
 *  The design asked for the showroom and Add / Replace; the owner added the
 *  supplier code on every category, and a sofa's size, photo, category and
 *  function (2026-10-09). The API refuses the same list (routes/marketing.ts,
 *  saveGaps) under the same labels. */
export const SAVE_REQUIRED = [
  'Supplier code', 'Sofa size', 'Category', 'Function', 'Photo', 'Exact / Non-exact', 'Photo note',
  'Showroom', 'Add / Replace', 'Item to replace',
] as const;

/** The SAVE_REQUIRED fields this request is still missing. */
export const saveMissingOf = (r: LaunchRequest): string[] =>
  missingOf(r).filter((m) => (SAVE_REQUIRED as readonly string[]).includes(m));

/** What stops Save & close. As saveMissingOf, except the piece to replace: a
 *  pending Replace may wait for its showroom to have one (the API's rule). */
export const saveBlockersOf = (r: LaunchRequest): string[] =>
  saveMissingOf(r).filter((m) => m !== 'Item to replace');

/** Σ typed combo prices (RM). */
export const requestTotal = (r: Pick<LaunchRequest, 'rows'>): number =>
  r.rows.reduce((a, x) => a + (Number(x.price) || 0), 0);

/* ── Duplicate (owner 2026-10-10) ──────────────────────────────────────────
   ⋯ › Duplicate from… fills a form from a piece on a showroom floor or a
   product on the launch board (not on any floor yet) — one new model going
   to three showrooms is three requests, and the second and third are copies
   of the first, however much of it is filled in. A copy takes the product,
   never where it goes: showroom and Add / Replace stay as the form has them.
   Whatever the source does not have stays as the form has it too — a piece
   on display has no price list, and no supplier code unless it came from the
   launch board (a catalogue piece's code is the catalogue's). */

export type DuplicateSource =
  | { kind: 'display'; item: DisplayItem }
  | { kind: 'request'; request: LaunchRequest };

const copyLayout = (l: SofaLayout | null | undefined): SofaLayout | null => (l ? l.map((c) => ({ ...c })) : null);
const copyPieces = (p: SofaPieces | null | undefined): SofaPieces | null => (p?.length ? p.map((x) => ({ ...x })) : null);
const cmText = (n: number | null): string => (n == null ? '' : String(n));

/** The fields a launch request form takes from a source. The photo is not
 *  among them: it is read on its own (it is not on the wire), then sent again
 *  as the new request's own upload. */
export function requestFieldsFrom(src: DuplicateSource): Partial<LaunchRequest> {
  if (src.kind === 'request') {
    const r = src.request;
    return {
      type: r.type, supplierCode: r.supplierCode, model: r.model, fabric: r.fabric, colour: r.colour, leg: r.leg,
      seat: r.seat, size: r.size, height: r.height, divan: r.divan, gap: r.gap, modules: [...r.modules],
      layout: copyLayout(r.layout), accessories: copyPieces(r.accessories), lengthCm: r.lengthCm, widthCm: r.widthCm, lengthShowParts: !!r.lengthShowParts,
      lengthParts: r.lengthParts ? [...r.lengthParts] : null, depthParts: r.depthParts ? [...r.depthParts] : null,
      sofaCategory: r.sofaCategory, sofaFunction: r.sofaFunction,
      rows: r.rows.map((x) => ({ modules: [...x.modules], price: x.price, layout: copyLayout(x.layout), accessories: copyPieces(x.accessories) })),
    };
  }
  const x = src.item;
  if (x.type === 'accessory') return {};
  return {
    type: x.type, model: x.name, fabric: x.fabric, colour: x.colour, leg: x.leg, seat: x.seat, size: x.size,
    height: x.height, divan: x.divan, gap: x.gap, modules: [...x.modules], layout: copyLayout(x.layout),
    accessories: copyPieces(x.accessories),
    // A piece from the launch board carries what its request said (Arrive
    // copied it); a catalogue piece never had these.
    lengthShowParts: !!x.lengthShowParts,
    ...(x.sourceRequestId ? {
      supplierCode: x.code, lengthCm: cmText(x.lengthCm), widthCm: cmText(x.widthCm),
      sofaCategory: x.sofaCategory, sofaFunction: x.sofaFunction,
    } : {}),
  };
}

/** The request whose photo a source shows, if any, and the version that keys
 *  its cache: a request's own, or — for a piece on display — the request it
 *  came from. */
export function photoSourceOf(src: DuplicateSource): { requestId: string; version: string } | null {
  if (src.kind === 'request') {
    const r = src.request;
    return r.id && r.photoAt ? { requestId: r.id, version: r.photoAt } : null;
  }
  const x = src.item;
  return x.sourceRequestId && x.photoAt ? { requestId: x.sourceRequestId, version: x.photoAt } : null;
}

/** A source as Add on display records it. One that is not a catalogue piece
 *  — a new product from the launch board — keeps its own name and code
 *  (`modelId` null), and the request it came from. */
export interface DisplayCopy {
  type: DisplayType;
  modelId: string | null;
  name: string;
  code: string;
  photoUrl: string | null;
  fabric: string;
  colour: string;
  leg: string;
  seat: string;
  size: string;
  height: string;
  divan: string;
  gap: string;
  modules: string[];
  layout: SofaLayout | null;
  accessories: SofaPieces | null;
  qty: number;
  lengthCm: number | null;
  widthCm: number | null;
  sofaCategory: string;
  sofaFunction: string;
  sourceRequestId: string | null;
}

export function displayCopyFrom(src: DuplicateSource): DisplayCopy {
  if (src.kind === 'display') {
    const x = src.item;
    return {
      type: x.type, modelId: x.modelId, name: x.name, code: x.code, photoUrl: x.photoUrl, fabric: x.fabric,
      colour: x.colour, leg: x.leg, seat: x.seat, size: x.size, height: x.height, divan: x.divan, gap: x.gap,
      modules: [...x.modules], layout: copyLayout(x.layout), accessories: copyPieces(x.accessories), qty: x.qty || 1, lengthCm: x.lengthCm, widthCm: x.widthCm,
      sofaCategory: x.sofaCategory, sofaFunction: x.sofaFunction, sourceRequestId: x.sourceRequestId,
    };
  }
  const r = src.request;
  return {
    // The name Arrive would give it; a request may not have one yet.
    type: r.type, modelId: null, name: r.model.trim() || `Untitled ${typeOf(r.type).label.toLowerCase()}`,
    code: r.supplierCode, photoUrl: null, fabric: r.fabric, colour: r.colour, leg: r.leg, seat: r.seat, size: r.size,
    height: r.height, divan: r.divan, gap: r.gap, modules: [...r.modules], layout: copyLayout(r.layout), accessories: copyPieces(r.accessories), qty: 1,
    lengthCm: cmOf(r.lengthCm), widthCm: cmOf(r.widthCm), sofaCategory: r.sofaCategory, sofaFunction: r.sofaFunction,
    sourceRequestId: r.id,
  };
}

/** A saved photo read back (a data: URL), in the shape a form uploads; null
 *  when it is not an image the API takes. */
export function preparedFromDataUrl(dataUrl: string, fileName: string): PreparedImage | null {
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+=*)$/.exec(dataUrl);
  return m ? { contentType: m[1]!, dataB64: m[2]!, fileName } : null;
}

export interface ExportContext {
  showroomName: string | null;
  replaceItem: DisplayItem | null;
  moduleLabel?: (code: string) => string | null | undefined;
}

/** How the brief describes the photo, which travels beside it (Save photo). */
const photoLine = (r: LaunchRequest): string => {
  if (!hasPhoto(r)) return '-';
  if (r.photoMatch === 'exact') return 'Exact — the sofa in the photo';
  if (r.photoMatch === 'non_exact') return `Non-exact — ${r.photoNote.trim() || 'details differ'}`;
  return 'Attached';
};

/** The plain-text brief for Procurement (WhatsApp / email). */
export function exportText(r: LaunchRequest, ctx: ExportContext): string {
  const v = (x: string | null | undefined) => (x == null || String(x).trim() === '' ? '-' : x);
  const L: string[] = [];
  L.push(`NEW PRODUCT — ${typeOf(r.type).label.toUpperCase()}`);
  L.push('');
  L.push(`Model name    : ${v(r.model)}`);
  L.push(`Supplier code : ${v(r.supplierCode)}`);
  if (r.type === 'sofa' || r.type === 'bedframe') {
    L.push(`Fabric series : ${v(r.fabric)}`);
    L.push(`Colour        : ${v(r.colour)}`);
    L.push(`Leg height    : ${v(r.leg)}`);
  }
  if (r.type === 'sofa') {
    L.push(`Seat          : ${v(r.seat)}`);
    L.push(`Layout        : ${shapeName(r.modules)}`);
    L.push(`Size (L × W)  : ${v(sizeText(r.lengthCm, r.widthCm))}`);
    L.push(`Category      : ${v(r.sofaCategory)}`);
    L.push(`Function      : ${v(r.sofaFunction)}`);
    L.push(`Photo         : ${photoLine(r)}`);
    L.push('');
    L.push('Compartments (left to right):');
    r.modules.forEach((m, i) => {
      const c = moduleInfo(m, ctx.moduleLabel?.(m));
      L.push(`  ${i + 1}. ${m} — ${c.label.replace(/^[^·]+· /, '')} (${c.dim || '-'})`);
    });
  }
  if (r.type === 'mattress') {
    L.push(`Display size  : ${v(r.size)}`);
    L.push(`Height        : ${r.height ? r.height + '"' : '-'}`);
  }
  if (r.type === 'bedframe') {
    L.push(`Display size  : ${v(r.size)}`);
    L.push(`Divan height  : ${v(r.divan)}`);
    L.push(`Mattress gap  : ${r.gap ? r.gap + '"' : '-'}`);
  }
  L.push('');
  L.push(`Deliver to    : ${ctx.showroomName ?? '-'}`);
  const rep = ctx.replaceItem;
  L.push(`Action        : ${r.action === 'replace' ? 'Replace' + (rep ? ' ' + rep.name + ' (' + specOf(rep) + ')' : '') : 'Add'}`);
  L.push(`Requested by  : ${v(r.by)} · ${v(shortDate(r.created))}`);
  return L.join('\n');
}

/** Why "Save size" is off, or '' when it is on. Width and depth are saved as a
 *  pair (the API and the DB check refuse one without the other), so a width
 *  typed alone used to leave the button greyed with only a generic hint. */
export const diagramSizeProblem = (w: string, d: string): string => {
  const ok = (v: string) => /^\d+$/.test(v.trim()) && Number(v) >= 1 && Number(v) <= 1000;
  if (!w.trim() && !d.trim()) return '';
  if (!w.trim() || !d.trim()) return 'Enter both width and depth, or clear both to use the layout size.';
  return ok(w) && ok(d) ? '' : 'Width and depth: whole cm, 1 to 1000.';
};
