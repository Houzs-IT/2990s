// ----------------------------------------------------------------------------
// sofa-accessories — Sofa Accessory pieces placed on the Custom Build canvas.
//
// A Sofa Accessory is Houzs's product category FABRIC_ACCESSORY (shown as
// "Sofa Accessory", their #3857). Owner 2026-10-16: they are sold from the sofa
// canvas only, where each piece attaches to a module:
//   - back cushion (BC06, BC06-MF) — along a module's back, against its
//     backrest (on a bare base such as 8210's 7FT, which has none, right at the
//     back). NO LIMIT on how many (owner 2026-10-16): they take the module's
//     usual places first, one a seat; past that its back is shared out evenly;
//   - back support (SB01 "sand back") — stacks behind a back cushion, so it
//     needs one first; one behind each cushion;
//   - lumbar pillow (the 12"×24" long pillow, owner 2026-12-25) — on the front
//     of the seat: in front of the back cushion when its seat has one, else
//     against the backrest. Its places go as a back cushion's do, no limit;
//   - arm (AR01) — an extra arm clipped onto an ARMLESS end (1NA, 2NA, a bare
//     base…). The sofa gets wider by it, and that end counts as having an arm.
// Which of these a piece is lives on the accessory's Model
// (allowed_options.placement, set in Modular); which accessories a sofa offers
// lives on the sofa's Model (allowed_options.sofa_accessories = accessory Model
// ids), and so do the kinds its sofas must carry before they can be ordered
// (allowed_options.sofa_accessories_needed — kinds, out of those it offers).
// All three keys are ours: Houzs stores allowed_options as it is sent and its
// own screens keep keys they do not know.
//
// THE SOFA'S TICK IS THE SWITCH (owner 2026-12-25: "if it is turned on, it can
// be added to the sofa"). A piece ticked on a sofa is on that sofa's canvas,
// whatever its own POS shelf flag (Modular's "Show in POS", pos_active) says;
// that switch is for pieces sold on their own.
//
// NOT ON THE SOFA (owner 2026-10-24): an accessory Model can be switched off
// "On the sofa" in Modular (allowed_options.on_sofa = false) — a square pillow
// "purely belongs to accessory, can be bought separately". Such a piece is
// never offered on a canvas: it is a card in the catalogue (under Accessories),
// sold on its own line like any accessory, its fabric picked on its own page.
//
// ON THE ORDER every accessory is its own Sales Order line — its own SKU, its
// own selling price, its own fabric colour (the sofa's unless the salesperson
// picks another). It is never a cell of the sofa: Houzs splits a sofa build
// into {MODEL}-{cell} rows, and AR01 is no Model's module. Houzs re-prices the
// line from the accessory's sell_price_sen with no fabric-tier add-on and books
// it as item_group fabric_accessory (lib/pos-handover-so.ts).
//
// A piece is kept against its module (cellId + slot), so it moves and turns
// with it; pruneAccessories drops a piece whose module or slot is gone.
// ----------------------------------------------------------------------------

import {
  cellBbox,
  cellDepth,
  cellEdges,
  edgeContacts,
  findModule,
  fmtRM,
  isAccessoryModule,
  isWideArmSeat,
  lCapEdgeOf,
  moduleFootprint,
  type Bbox,
  type Cell,
  type Depth,
  type EdgeIdx,
  type ExtraArm,
} from '../index';

/** Every role, in the order Modular's "Where it goes" lists them. */
export const SOFA_ACCESSORY_ROLES = ['back', 'back-support', 'lumbar', 'arm'] as const;
export type SofaAccessoryRole = (typeof SOFA_ACCESSORY_ROLES)[number];

export const SOFA_ACCESSORY_ROLE_LABEL: Record<SofaAccessoryRole, string> = {
  back: 'Back cushion',
  'back-support': 'Back support',
  lumbar: 'Lumbar pillow',
  arm: 'Extra arm',
};

/** Width of a clip-on arm when its Model does not say (cm). */
export const DEFAULT_ARM_WIDTH_CM = 20;

/** What allowed_options.placement holds on an accessory Model. */
export interface SofaAccessoryPlacement {
  role: SofaAccessoryRole;
  armWidthCm?: number;
}

/** One accessory a sofa Model offers, resolved to its single SKU. */
export interface SofaAccessoryOption {
  /** The accessory's product_models.id — what a sofa Model ticks. */
  modelId: string;
  /** Its one SKU (mfg_products.id) — what the cart line sells. */
  productId: string;
  code: string;
  name: string;
  /** sell_price_sen. null / 0 = no selling price yet: the piece cannot be
   *  added, because Houzs books whatever the tablet sends for an unpriced SKU,
   *  RM 0 included. */
  priceSen: number | null;
  role: SofaAccessoryRole;
  armWidthCm: number;
  /** The seat sizes it is for, on a sofa that mixes them (sofa-mixed-sizes.ts).
   *  Absent = every size. */
  seatSizes?: string[];
}

/** Does it go on this module? An arm clips onto any. */
const fitsSeat = (o: Pick<SofaAccessoryOption, 'role' | 'seatSizes'>, cell: Cell, depth: Depth): boolean =>
  o.role === 'arm' || !o.seatSizes?.length || o.seatSizes.includes(cellDepth(cell, depth));

/** The fabric a piece is made in — the shape FabricColourPicker hands back,
 *  trimmed to what the order line needs. */
export interface AccessoryFabric {
  fabricId: string;
  /** null = colour KIV, as on the sofa. */
  colourId: string | null;
  fabricLabel: string;
  colourLabel: string | null;
  colourHex: string | null;
}

export interface PlacedAccessory {
  id: string;
  /** The accessory Model (SofaAccessoryOption.modelId). */
  modelId: string;
  /** The module it hangs on. */
  cellId: string;
  /** back / back-support: the cushion's place, 0-based, left to right on the
   *  module unrotated — a seat while the module carries no more cushions than
   *  it usually takes, else one of that many even shares of its back. lumbar:
   *  the same, counted among the pillows. arm: the module's side in its own
   *  frame — 0 left, 2 right. */
  slot: number;
  /** A colour of its own. Absent = the sofa's. */
  fabric?: AccessoryFabric;
}

/* ─── Placement on the Model ─────────────────────────────────────────── */

/** Until the owner sets it in Modular, a piece's role is read off its name —
 *  2990's say what they are ("ARM REST 01", "BACK CUSHION 06", "SAND BACK 01",
 *  "LONG PILLOW (12"X24")"). Anything else is a back cushion. */
export function guessAccessoryRole(name: string, code = ''): SofaAccessoryRole {
  const s = `${name} ${code}`.toUpperCase();
  if (/\bARM\b|ARMREST|ARM REST/.test(s)) return 'arm';
  if (/LUMBAR|PILLOW/.test(s)) return 'lumbar';
  if (/SAND\s*BACK|SUPPORT/.test(s)) return 'back-support';
  return 'back';
}

const isAccessoryRole = (x: unknown): x is SofaAccessoryRole =>
  (SOFA_ACCESSORY_ROLES as readonly unknown[]).includes(x);

/** allowed_options.placement of an accessory Model, or null when unset / invalid. */
export function readAccessoryPlacement(allowedOptions: unknown): SofaAccessoryPlacement | null {
  const p = (allowedOptions as { placement?: unknown } | null | undefined)?.placement as
    | { role?: unknown; armWidthCm?: unknown }
    | undefined;
  if (!p || !isAccessoryRole(p.role)) return null;
  const w = Number(p.armWidthCm);
  return Number.isFinite(w) && w > 0 ? { role: p.role, armWidthCm: Math.round(w) } : { role: p.role };
}

/** Whether an accessory Model goes on the sofa — allowed_options.on_sofa,
 *  switched in Modular (owner 2026-10-24). false = not on the sofa: sold on its
 *  own from the catalogue, never offered on a canvas. Absent = on the sofa,
 *  which every accessory was until then. */
export function readAccessoryOnSofa(allowedOptions: unknown): boolean {
  return (allowedOptions as { on_sofa?: unknown } | null | undefined)?.on_sofa !== false;
}

/** allowed_options.sofa_accessories of a sofa Model — accessory Model ids. */
export function readSofaAccessoryIds(allowedOptions: unknown): string[] {
  const ids = (allowedOptions as { sofa_accessories?: unknown } | null | undefined)?.sofa_accessories;
  return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string' && x.length > 0) : [];
}

/** The kinds a sofa Model can ask for, in the order "Needed to order" shows
 *  them and the rule's messages name them. */
const NEEDED_KINDS: ReadonlyArray<{ role: SofaAccessoryRole; word: string; phrase: string }> = [
  { role: 'arm', word: 'arm rests', phrase: 'an arm rest at each end' },
  { role: 'back', word: 'back cushion', phrase: 'a back cushion' },
  { role: 'back-support', word: 'back support', phrase: 'a back support' },
  { role: 'lumbar', word: 'lumbar pillow', phrase: 'a lumbar pillow' },
];

/** "Needed to order" names a kind as the rule reads: an arm built into the
 *  sofa counts too, so it is an arm rest, not an extra arm. */
export const NEEDED_KIND_LABEL: Record<SofaAccessoryRole, string> = {
  arm: 'Arm rest',
  back: 'Back cushion',
  'back-support': 'Back support',
  lumbar: 'Lumbar pillow',
};

/** The kinds among some accessories, in NEEDED_KINDS order — what "Needed to
 *  order" offers for the accessories a sofa Model offers. */
export function neededKindsOf(pieces: ReadonlyArray<{ role: SofaAccessoryRole }>): SofaAccessoryRole[] {
  return NEEDED_KINDS.filter((k) => pieces.some((p) => p.role === k.role)).map((k) => k.role);
}

/** The kinds every sofa of a Model must carry before it can be ordered —
 *  allowed_options.sofa_accessories_needed, ticked in Modular by kind (owner
 *  2026-10-16: arm rest, back cushion and sand back, "by category, not by its
 *  SKU"). Any piece of a needed kind the Model offers will do. Only kinds it
 *  offers count, so this stays in step with "Sofa accessories": untick the last
 *  piece of a kind there and the kind goes. Earlier saves still read: #819
 *  stored accessory Model ids (each reads as its piece's kind), #818 a word
 *  ('full_set' / 'arms' / 'back_cushions'). In NEEDED_KINDS order. */
export function readSofaAccessoriesNeeded(
  allowedOptions: unknown,
  offered: ReadonlyArray<{ modelId: string; role: SofaAccessoryRole }>,
): SofaAccessoryRole[] {
  const v = (allowedOptions as { sofa_accessories_needed?: unknown } | null | undefined)?.sofa_accessories_needed;
  const ticked: SofaAccessoryRole[] = Array.isArray(v)
    ? v.flatMap((x) => (isAccessoryRole(x) ? [x] : offered.filter((o) => o.modelId === x).map((o) => o.role)))
    : v === 'full_set' ? ['arm', 'back'] : v === 'arms' ? ['arm'] : v === 'back_cushions' ? ['back'] : [];
  return neededKindsOf(offered).filter((k) => ticked.includes(k));
}

/** One piece a Model's rule asks for, as the rule's messages name it. */
export type NeededPiece = { modelId: string; role: SofaAccessoryRole; code: string };

/** What one sofa has toward its Model's rule. */
export interface AccessoriesHave {
  /** An arm at each end — built into the modules, or one of the needed arm
   *  rests clipped on. */
  armEachEnd: boolean;
  /** Accessory Model ids on the sofa (for an exchange, also on the order). */
  pieces: ReadonlySet<string>;
}

/** "A, B and C". */
export const listAnd = (xs: readonly string[]): string =>
  xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;

/** The rule in words, each kind with the pieces that do for it: "an arm rest
 *  at each end (AR01) and a back cushion (BC06 or BC06-MF)". */
export function describeNeeded(needed: ReadonlyArray<{ role: SofaAccessoryRole; code: string }>): string {
  return listAnd(NEEDED_KINDS.flatMap((k) => {
    const alts = needed.filter((n) => n.role === k.role);
    return alts.length > 0 ? [`${k.phrase} (${alts.map((n) => n.code).join(' or ')})`] : [];
  }));
}

/** What one sofa still lacks under its Model's rule, or null when it can be
 *  ordered — `short` for a button, `full` naming the pieces. Every path that
 *  orders a sofa asks this: the Custom canvas, Quick Pick, adding to a placed
 *  order and a sofa exchange (owner 2026-10-16). */
export function accessoriesStillNeeded(
  needed: readonly NeededPiece[],
  have: AccessoriesHave,
): { short: string; full: string } | null {
  const missing = NEEDED_KINDS.filter((k) => {
    const alts = needed.filter((n) => n.role === k.role);
    if (alts.length === 0) return false;
    return k.role === 'arm' ? !have.armEachEnd : !alts.some((n) => have.pieces.has(n.modelId));
  });
  if (missing.length === 0) return null;
  return {
    short: `Needs ${missing.map((k) => k.word).join(' + ')}`,
    full: `Needs ${describeNeeded(needed.filter((n) => missing.some((k) => k.role === n.role)))}`,
  };
}

/** The pieces already on a placed order, by accessory Model (matched by code
 *  to what this sofa Model offers). A sofa exchange keeps the order's other
 *  lines, so they still count toward the new sofa's rule. */
export function orderPiecesByModel(
  lines: ReadonlyArray<{ code: string; qty: number }>,
  offered: ReadonlyArray<Pick<SofaAccessoryOption, 'modelId' | 'code'>>,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const l of lines) {
    const o = offered.find((x) => x.code === l.code);
    if (o && l.qty > 0) out.set(o.modelId, (out.get(o.modelId) ?? 0) + l.qty);
  }
  return out;
}

/** What an order's pieces give toward the rule: how many of the needed arm
 *  rests it has (two close both ends), and which pieces. */
export function orderHave(needed: readonly NeededPiece[], orderPieces: ReadonlyMap<string, number> | null): { arms: number; pieces: Set<string> } {
  const arms = needed.filter((n) => n.role === 'arm').reduce((s, n) => s + (orderPieces?.get(n.modelId) ?? 0), 0);
  return { arms, pieces: new Set(orderPieces?.keys() ?? []) };
}

export const isPriced = (o: Pick<SofaAccessoryOption, 'priceSen'>): boolean =>
  o.priceSen != null && o.priceSen > 0;

/** A piece's price as the canvas, the catalogue and its own page show it:
 *  whole ringgit when it is, else to the sen — the line books the exact
 *  sell_price_sen, and RM 39.50 shown as RM 40 would not be the price. */
export const fmtAccessoryPrice = (sen: number): string =>
  sen % 100 === 0 ? fmtRM(sen / 100) : `RM ${(sen / 100).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/* ─── Geometry ──────────────────────────────────────────────────────── */

/** Depth of the backrest band in the module art (11 of 70 units ≈ 15cm of 95). */
const BACKREST_CM = 15;
const CUSHION_CM = 18;
const SUPPORT_CM = 8;
const PILLOW_CM = 14;
/** A lumbar pillow is loose, it does not fill its seat: 2990's is 24" long. */
const PILLOW_LENGTH_CM = 61;
/** A seat beside an arm starts after the arm, as the canvas draws it
 *  (lib/sofa-seamless.tsx): a hard arm, or the wide soft one of a 1B / 2B. */
const ARM_INSET_CM = 16;
const WIDE_ARM_INSET_CM = 26;
const SEAT_GAP_CM = 3;
/** How far off a seat a piece may be dropped and still take it (cm). */
export const ACCESSORY_SNAP_CM = 70;

const LOCAL_W = 0;
const LOCAL_N = 1;
const LOCAL_E = 2;

/** The module's edges unrotated: [W, N, E, S]. */
const localEdges = (cell: Cell) => cellEdges({ ...cell, rot: 0 });

const quarterTurns = (cell: Cell): number => ((((cell.rot % 360) + 360) % 360) / 90);

const toCanvasEdge = (cell: Cell, local: number): EdgeIdx => ((local + quarterTurns(cell)) % 4) as EdgeIdx;

/** Back cushions — or lumbar pillows — a module takes at their usual width: one
 *  a seat (a bare base, which has no seats: SofaModuleSpec.cushions); 0 for
 *  corners, consoles, stools. Not a limit: past it the back is shared out
 *  evenly. */
export function usualBackCushions(cell: Cell): number {
  const m = findModule(cell.moduleId);
  if (!m || m.accessory || isAccessoryModule(cell.moduleId)) return 0;
  if (localEdges(cell)[LOCAL_N] !== 'back') return 0;
  return Math.max(1, m.cushions);
}

/** How far in from the module's back a cushion starts: in front of the
 *  backrest band, or right at the back of a bare base, which has none. */
const backrestCm = (cell: Cell): number => (findModule(cell.moduleId)?.bare ? 0 : BACKREST_CM);

/** Even shares of a module's back for the places in use: its usual places, or
 *  more when it carries more cushions (or pillows) than that. */
const columnsFor = (cell: Cell, slots: readonly number[]): number =>
  Math.max(usualBackCushions(cell), slots.length, ...slots.map((s) => s + 1));

/** How much of a module's left or right end takes no cushion, unrotated: a
 *  built-in arm, a chaise's, which its edges do not name (lCapEdgeOf), or a round
 *  corner (CURVE), which a cushion at the back would hang over. */
function endInsetCm(cell: Cell, localSide: number): number {
  const corner = findModule(cell.moduleId)?.corner;
  if (corner) return corner;
  if (localEdges(cell)[localSide] === 'arm') return isWideArmSeat(cell.moduleId) ? WIDE_ARM_INSET_CM : ARM_INSET_CM;
  return lCapEdgeOf(cell.moduleId, 0) === localSide ? ARM_INSET_CM : 0;
}

/** Where place `slot` of `columns` runs along a module `w` cm long, unrotated.
 *  One a seat, they follow the seams the art draws: even columns of the whole
 *  module, an end one starting after its arm. More than that share out the
 *  stretch between the arms. */
function placeSpan(cell: Cell, slot: number, columns: number, w: number): [number, number] {
  const left = endInsetCm(cell, LOCAL_W);
  const right = endInsetCm(cell, LOCAL_E);
  const gap = SEAT_GAP_CM / 2;
  if (columns > usualBackCushions(cell)) {
    const share = (w - left - right) / columns;
    return [left + share * slot + gap, left + share * (slot + 1) - gap];
  }
  const seat = w / columns;
  return [
    seat * slot + (slot === 0 && left > 0 ? left : gap),
    seat * (slot + 1) - (slot === columns - 1 && right > 0 ? right : gap),
  ];
}

/** A strip across place `slot` of `columns` of a module, `from`..`from + thick`
 *  cm in from its back and at most `maxLen` long, in canvas coordinates. Works
 *  in the module's own frame (back at the top, left to right) and turns the
 *  result with it. */
function seatStrip(cell: Cell, slot: number, columns: number, depth: Depth, from: number, thick: number, maxLen = Infinity): Bbox | null {
  const m = findModule(cell.moduleId);
  const b = cellBbox(cell, depth);
  if (!m || !b || usualBackCushions(cell) === 0 || slot < 0 || slot >= columns) return null;
  const fp0 = moduleFootprint(m, 0, cellDepth(cell, depth)); // unrotated: w along the seats, h deep
  const [x0, x1] = placeSpan(cell, slot, columns, fp0.w);
  const trim = Math.max(0, x1 - x0 - maxLen) / 2;
  const lx0 = x0 + trim;
  const lx1 = x1 - trim;
  const ly0 = from;
  const ly1 = Math.min(fp0.h, from + thick);
  switch (quarterTurns(cell)) {
    case 1: return { x: b.x + b.w - ly1, y: b.y + lx0, w: ly1 - ly0, h: lx1 - lx0 };
    case 2: return { x: b.x + b.w - lx1, y: b.y + b.h - ly1, w: lx1 - lx0, h: ly1 - ly0 };
    case 3: return { x: b.x + ly0, y: b.y + b.h - lx1, w: ly1 - ly0, h: lx1 - lx0 };
    default: return { x: b.x + lx0, y: b.y + ly0, w: lx1 - lx0, h: ly1 - ly0 };
  }
}

/** The whole seat at a place, back to front: what a piece is dropped on. */
const seatArea = (cell: Cell, slot: number, columns: number, depth: Depth): Bbox | null =>
  seatStrip(cell, slot, columns, depth, 0, Infinity);

/** How far in from the back a lumbar pillow lies: in front of any back cushion
 *  its place shares (and the support behind that one), else at the backrest. */
function pillowFromCm(cell: Cell, slot: number, columns: number, cushions: readonly number[], supported: ReadonlySet<string>): number {
  const back = backrestCm(cell);
  const n = columnsFor(cell, cushions);
  let from = back;
  for (const k of cushions) {
    // cushion k/n..(k+1)/n against pillow slot/columns..(slot+1)/columns
    if (k * columns >= (slot + 1) * n || slot * n >= (k + 1) * columns) continue;
    from = Math.max(from, back + (supported.has(slotKey(cell.id ?? '', k)) ? SUPPORT_CM : 0) + CUSHION_CM);
  }
  return from;
}

/** An armless end: the module's left or right side, 'open', facing out — no
 *  module touches it — and not a chaise's cap (its art already has the arm). */
function isOpenEnd(cell: Cell, localSide: number, cells: readonly Cell[], depth: Depth): boolean {
  if (localSide !== LOCAL_W && localSide !== LOCAL_E) return false;
  if (!findModule(cell.moduleId) || isAccessoryModule(cell.moduleId)) return false;
  if (localEdges(cell)[localSide] !== 'open') return false;
  const e = toCanvasEdge(cell, localSide);
  if (lCapEdgeOf(cell.moduleId, cell.rot) === e) return false;
  return !cells.some((o) => o !== cell && o.id !== cell.id && edgeContacts(cell, o, depth).some((c) => c.edgeA === e));
}

function armRect(cell: Cell, localSide: number, depth: Depth, widthCm: number): Bbox | null {
  const b = cellBbox(cell, depth);
  if (!b) return null;
  switch (toCanvasEdge(cell, localSide)) {
    case 0: return { x: b.x - widthCm, y: b.y, w: widthCm, h: b.h };
    case 1: return { x: b.x, y: b.y - widthCm, w: b.w, h: widthCm };
    case 2: return { x: b.x + b.w, y: b.y, w: widthCm, h: b.h };
    default: return { x: b.x, y: b.y + b.h, w: b.w, h: widthCm };
  }
}

/* ─── Slots ──────────────────────────────────────────────────────────── */

/** `rect`: about where the piece goes; `drop`: what it can be dropped on to get
 *  there — a whole seat, not just the strip along its back. `more`: past the
 *  module's usual places — taking it shares its back out again. */
interface Slot { cellId: string; slot: number; rect: Bbox; drop: Bbox; more?: true }

/** The roles with places of their own along a module. A back support takes the
 *  place of the cushion it stacks behind; an arm takes an end. */
type RowRole = 'back' | 'lumbar';

const centreOf = (r: Bbox) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

/** How far a point is from a rect (0 inside it). */
const distanceTo = (r: Bbox, p: { x: number; y: number }): number =>
  Math.hypot(Math.max(r.x - p.x, 0, p.x - (r.x + r.w)), Math.max(r.y - p.y, 0, p.y - (r.y + r.h)));

/** Left to right, then top to bottom — the order tap-to-add fills them in. */
const byPosition = (a: Slot, b: Slot): number => {
  const ca = centreOf(a.rect);
  const cb = centreOf(b.rect);
  return ca.x - cb.x || ca.y - cb.y;
};

/** The places the back cushions — or the lumbar pillows — on each module take,
 *  by module id. */
function slotsByCell(role: RowRole, placed: readonly PlacedAccessory[], options: OptionsById, exceptId?: string): Map<string, number[]> {
  const out = new Map<string, number[]>();
  for (const p of placed) {
    if (p.id === exceptId || options.get(p.modelId)?.role !== role) continue;
    out.set(p.cellId, [...(out.get(p.cellId) ?? []), p.slot]);
  }
  return out;
}

/** Where another back cushion (or lumbar pillow) can go: a module's free usual
 *  places, or — once they are all taken — one more on it, as many as anyone
 *  wants. That one's target is the whole module, and it goes on the end. */
function rowSlots(role: RowRole, cells: readonly Cell[], placed: readonly PlacedAccessory[], options: OptionsById, depth: Depth, exceptId?: string): Slot[] {
  const taken = slotsByCell(role, placed, options, exceptId);
  const out: Slot[] = [];
  for (const c of cells) {
    if (!c.id) continue;
    const usual = usualBackCushions(c);
    if (usual === 0) continue;
    const mine = taken.get(c.id) ?? [];
    const from = backrestCm(c);
    if (mine.length < usual) {
      for (let k = 0; k < usual; k++) {
        if (mine.includes(k)) continue;
        const rect = seatStrip(c, k, usual, depth, from, CUSHION_CM);
        const drop = seatArea(c, k, usual, depth);
        if (rect && drop) out.push({ cellId: c.id, slot: k, rect, drop });
      }
    } else {
      const rect = seatStrip(c, 0, 1, depth, from, CUSHION_CM);
      const drop = seatArea(c, 0, 1, depth);
      if (rect && drop) out.push({ cellId: c.id, slot: Math.max(usual, ...mine.map((s) => s + 1)), rect, drop, more: true });
    }
  }
  return out.sort(byPosition);
}

/** Back cushions that have no back support behind them yet. */
function supportSlots(cells: readonly Cell[], placed: readonly PlacedAccessory[], options: OptionsById, depth: Depth, exceptId?: string): Slot[] {
  const cushions = slotsByCell('back', placed, options);
  const supports = occupied(placed, options, 'back-support', exceptId);
  const out: Slot[] = [];
  for (const c of cells) {
    if (!c.id) continue;
    const mine = cushions.get(c.id) ?? [];
    const columns = columnsFor(c, mine);
    for (const k of mine) {
      if (supports.has(slotKey(c.id, k))) continue;
      const rect = seatStrip(c, k, columns, depth, backrestCm(c), CUSHION_CM);
      const drop = seatArea(c, k, columns, depth);
      if (rect && drop) out.push({ cellId: c.id, slot: k, rect, drop });
    }
  }
  return out.sort(byPosition);
}

function armSlots(cells: readonly Cell[], depth: Depth, widthCm: number): Slot[] {
  const out: Slot[] = [];
  for (const c of cells) {
    if (!c.id) continue;
    for (const side of [LOCAL_W, LOCAL_E]) {
      if (!isOpenEnd(c, side, cells, depth)) continue;
      const rect = armRect(c, side, depth, widthCm);
      if (rect) out.push({ cellId: c.id, slot: side, rect, drop: rect });
    }
  }
  return out.sort(byPosition);
}

const slotKey = (cellId: string, slot: number) => `${cellId}|${slot}`;

/** Which accessory Models' roles a placed piece has, by its Model id. */
type OptionsById = ReadonlyMap<string, SlotOption>;
type SlotOption = Pick<SofaAccessoryOption, 'role' | 'armWidthCm' | 'seatSizes'>;

function occupied(placed: readonly PlacedAccessory[], options: OptionsById, role: SofaAccessoryRole, exceptId?: string): Set<string> {
  return new Set(
    placed
      .filter((p) => p.id !== exceptId && options.get(p.modelId)?.role === role)
      .map((p) => slotKey(p.cellId, p.slot)),
  );
}

function candidateSlots(
  option: SlotOption,
  cells: readonly Cell[],
  placed: readonly PlacedAccessory[],
  options: OptionsById,
  depth: Depth,
  exceptId?: string,
): Slot[] {
  if (option.role === 'arm') {
    const taken = occupied(placed, options, 'arm', exceptId);
    return armSlots(cells, depth, option.armWidthCm).filter((s) => !taken.has(slotKey(s.cellId, s.slot)));
  }
  const seats = cells.filter((c) => fitsSeat(option, c, depth));
  if (option.role === 'back-support') return supportSlots(seats, placed, options, depth, exceptId);
  return rowSlots(option.role, seats, placed, options, depth, exceptId);
}

/** A piece on a seat of a size it is not for gives way to the one of its kind that is
 *  (BC07 on a 32" seat, BC08 on a 36" one), and comes off when there is none. Same array
 *  back when all fit. */
export function fitAccessoriesToSeats(
  placed: readonly PlacedAccessory[], cells: readonly Cell[], options: OptionsById, depth: Depth,
): PlacedAccessory[] {
  const cellById = new Map(cells.map((c) => [c.id, c]));
  let changed = false;
  const out = placed.flatMap((p) => {
    const o = options.get(p.modelId);
    const cell = cellById.get(p.cellId);
    if (!o || !cell || fitsSeat(o, cell, depth)) return [p];
    changed = true;
    const alike = [...options].filter(([, x]) => x.role === o.role && fitsSeat(x, cell, depth));
    const [modelId] = alike.find(([, x]) => x.seatSizes?.length) ?? alike[0] ?? [];
    return modelId ? [{ ...p, modelId }] : [];
  });
  return changed ? out : (placed as PlacedAccessory[]);
}

/** Where tapping "+" puts a new piece: the first free slot, left to right. A
 *  back cushion or a lumbar pillow always has somewhere to go on a sofa with a
 *  back: once every module's usual places are taken, one more goes on the
 *  module with the most back per piece. null = nowhere — no back / no back
 *  cushion to stack on / no armless end. */
export function nextSlotFor(
  option: SlotOption,
  cells: readonly Cell[],
  placed: readonly PlacedAccessory[],
  options: OptionsById,
  depth: Depth,
): { cellId: string; slot: number } | null {
  const slots = candidateSlots(option, cells, placed, options, depth);
  let s = slots.find((x) => !x.more);
  // Only a row piece's slots are ever `more` (rowSlots).
  if (!s && slots.length > 0) {
    const count = slotsByCell(option.role === 'lumbar' ? 'lumbar' : 'back', placed, options);
    const room = (x: Slot) => Math.max(x.rect.w, x.rect.h) / ((count.get(x.cellId)?.length ?? 0) + 1);
    // Already left to right, so a tie keeps the leftmost.
    s = slots.reduce((best, x) => (room(x) > room(best) + 0.01 ? x : best));
  }
  return s ? { cellId: s.cellId, slot: s.slot } : null;
}

/** Where a piece dragged to `point` lands: the free slot whose seat (or armless
 *  end) it was dropped on, else the nearest within ACCESSORY_SNAP_CM, or null
 *  (it goes back where it was). */
export function nearestSlotFor(
  option: SlotOption,
  point: { x: number; y: number },
  cells: readonly Cell[],
  placed: readonly PlacedAccessory[],
  options: OptionsById,
  depth: Depth,
  exceptId?: string,
): { cellId: string; slot: number } | null {
  let best: Slot | null = null;
  let bestD = ACCESSORY_SNAP_CM;
  for (const s of candidateSlots(option, cells, placed, options, depth, exceptId)) {
    const d = distanceTo(s.drop, point);
    if (d <= bestD) { bestD = d; best = s; }
  }
  return best ? { cellId: best.cellId, slot: best.slot } : null;
}

/** Move a piece to another slot. A back cushion takes the back support stacked
 *  behind it along, rather than leaving it to be pruned. */
export function moveAccessory(
  placed: readonly PlacedAccessory[],
  id: string,
  to: { cellId: string; slot: number },
  options: OptionsById,
): PlacedAccessory[] {
  const piece = placed.find((p) => p.id === id);
  if (!piece) return placed as PlacedAccessory[];
  const from = slotKey(piece.cellId, piece.slot);
  const carriesSupport = options.get(piece.modelId)?.role === 'back';
  return placed.map((p) => {
    if (p.id === id) return { ...p, cellId: to.cellId, slot: to.slot };
    if (carriesSupport && options.get(p.modelId)?.role === 'back-support' && slotKey(p.cellId, p.slot) === from) {
      return { ...p, cellId: to.cellId, slot: to.slot };
    }
    return p;
  });
}

/** Keep only pieces that still fit: their Model is still offered, for a seat of that
 *  size (fitAccessoriesToSeats), their module
 *  still exists (with a back, for the back pieces and pillows; the end still
 *  armless, for an arm), one piece a place, and a back support only behind a
 *  back cushion. Back cushions, and lumbar pillows, are then re-numbered so they
 *  stay where they show — on their seats while a module has no more than it
 *  usually takes, else 0..k-1 left to right — and each support moves with its
 *  cushion. Returns the SAME array when nothing changed, so it can run in an
 *  effect without looping. */
export function pruneAccessories(
  before: readonly PlacedAccessory[],
  cells: readonly Cell[],
  options: OptionsById,
  depth: Depth,
): PlacedAccessory[] {
  const placed = fitAccessoriesToSeats(before, cells, options, depth);
  const cellById = new Map(cells.filter((c) => c.id).map((c) => [c.id as string, c]));
  const roleOf = (p: PlacedAccessory) => options.get(p.modelId)?.role;
  // Back cushions by module, and lumbar pillows by module, a double on one
  // place dropped.
  const rows = new Map<string, PlacedAccessory[]>();
  for (const p of placed) {
    const role = roleOf(p);
    const cell = cellById.get(p.cellId);
    if ((role !== 'back' && role !== 'lumbar') || !cell || usualBackCushions(cell) === 0 || p.slot < 0) continue;
    const row = `${role}|${p.cellId}`;
    const mine = rows.get(row) ?? [];
    if (mine.some((q) => q.slot === p.slot)) continue;
    rows.set(row, [...mine, p]);
  }
  const rowSlot = new Map<string, number>(); // piece id → its place
  const movedTo = new Map<string, number>(); // the place a cushion had → its place now
  for (const mine of rows.values()) {
    const usual = usualBackCushions(cellById.get(mine[0]!.cellId)!);
    const sorted = [...mine].sort((a, b) => a.slot - b.slot);
    const onSeats = sorted.length <= usual && sorted.every((p) => p.slot < usual);
    sorted.forEach((p, i) => {
      const slot = onSeats ? p.slot : i;
      rowSlot.set(p.id, slot);
      if (roleOf(p) === 'back') movedTo.set(slotKey(p.cellId, p.slot), slot);
    });
  }
  const out: PlacedAccessory[] = [];
  const taken = new Set<string>();
  let changed = false;
  for (const p of placed) {
    const role = roleOf(p);
    const cell = cellById.get(p.cellId);
    let slot: number | undefined;
    if (!role || !cell) slot = undefined;
    else if (role === 'back' || role === 'lumbar') slot = rowSlot.get(p.id);
    else if (role === 'back-support') slot = movedTo.get(slotKey(p.cellId, p.slot));
    else slot = isOpenEnd(cell, p.slot, cells, depth) ? p.slot : undefined;
    const k = `${role}|${slotKey(p.cellId, slot ?? -1)}`;
    if (slot == null || taken.has(k)) { changed = true; continue; }
    taken.add(k);
    if (slot !== p.slot) changed = true;
    out.push(slot === p.slot ? p : { ...p, slot });
  }
  return changed ? out : (placed as PlacedAccessory[]);
}

/** Where each piece is drawn, in canvas cm. A back cushion moves forward when
 *  a back support is behind it, and a lumbar pillow when a back cushion is. */
export function accessoryRects(
  placed: readonly PlacedAccessory[],
  cells: readonly Cell[],
  options: OptionsById,
  depth: Depth,
): Array<{ id: string; cellId: string; role: SofaAccessoryRole; rect: Bbox }> {
  const cellById = new Map(cells.filter((c) => c.id).map((c) => [c.id as string, c]));
  const supported = occupied(placed, options, 'back-support');
  const cushions = slotsByCell('back', placed, options);
  const pillows = slotsByCell('lumbar', placed, options);
  const out: Array<{ id: string; cellId: string; role: SofaAccessoryRole; rect: Bbox }> = [];
  for (const p of placed) {
    const o = options.get(p.modelId);
    const cell = cellById.get(p.cellId);
    if (!o || !cell) continue;
    let rect: Bbox | null;
    if (o.role === 'arm') rect = armRect(cell, p.slot, depth, o.armWidthCm);
    else if (o.role === 'lumbar') {
      const columns = columnsFor(cell, pillows.get(p.cellId) ?? []);
      const from = pillowFromCm(cell, p.slot, columns, cushions.get(p.cellId) ?? [], supported);
      rect = seatStrip(cell, p.slot, columns, depth, from, PILLOW_CM, PILLOW_LENGTH_CM);
    } else {
      const columns = columnsFor(cell, cushions.get(p.cellId) ?? []);
      const back = backrestCm(cell);
      if (o.role === 'back-support') rect = seatStrip(cell, p.slot, columns, depth, back, SUPPORT_CM);
      else {
        const from = supported.has(slotKey(p.cellId, p.slot)) ? back + SUPPORT_CM : back;
        rect = seatStrip(cell, p.slot, columns, depth, from, CUSHION_CM);
      }
    }
    if (rect) out.push({ id: p.id, cellId: p.cellId, role: o.role, rect });
  }
  return out;
}

/** A sofa's outline with its clip-on arms: the modules' box widened by any
 *  arm on them, so the outline and the length callout include the arms. */
export function boundsWithArms(
  box: Bbox,
  cellIds: ReadonlySet<string>,
  rects: ReadonlyArray<{ cellId: string; role: SofaAccessoryRole; rect: Bbox }>,
): Bbox {
  let x0 = box.x, y0 = box.y, x1 = box.x + box.w, y1 = box.y + box.h;
  for (const r of rects) {
    if (r.role !== 'arm' || !cellIds.has(r.cellId)) continue;
    x0 = Math.min(x0, r.rect.x);
    y0 = Math.min(y0, r.rect.y);
    x1 = Math.max(x1, r.rect.x + r.rect.w);
    y1 = Math.max(y1, r.rect.y + r.rect.h);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** The canvas rewrote some modules (the canonical combo layout swaps cells for
 *  new ones): move each piece from a module that went to the nearest free slot
 *  on the new layout, or drop it when nothing is close. Same array back when
 *  every piece's module survived. */
export function remapAccessories(
  placed: readonly PlacedAccessory[],
  oldCells: readonly Cell[],
  newCells: readonly Cell[],
  options: OptionsById,
  depth: Depth,
): PlacedAccessory[] {
  const alive = new Set(newCells.map((c) => c.id).filter((id): id is string => !!id));
  if (placed.every((p) => alive.has(p.cellId))) return placed as PlacedAccessory[];
  const before = new Map(accessoryRects(placed, oldCells, options, depth).map((r) => [r.id, r.rect]));
  // Cushions before supports, so a support finds the cushion it stacks on.
  const order: SofaAccessoryRole[] = ['back', 'arm', 'lumbar', 'back-support'];
  const sorted = [...placed].sort((a, b) =>
    order.indexOf(options.get(a.modelId)?.role ?? 'back') - order.indexOf(options.get(b.modelId)?.role ?? 'back'));
  const out: PlacedAccessory[] = [];
  for (const p of sorted) {
    if (alive.has(p.cellId)) { out.push(p); continue; }
    const o = options.get(p.modelId);
    const rect = before.get(p.id);
    if (!o || !rect) continue;
    const to = nearestSlotFor(o, centreOf(rect), newCells, out, options, depth);
    if (to) out.push({ ...p, ...to });
  }
  return out;
}

/** The clip-on arms, in the frame analyzeSofa reads. */
export function extraArmsOf(
  placed: readonly PlacedAccessory[],
  cells: readonly Cell[],
  options: OptionsById,
): ExtraArm[] {
  const cellById = new Map(cells.filter((c) => c.id).map((c) => [c.id as string, c]));
  const out: ExtraArm[] = [];
  for (const p of placed) {
    const cell = cellById.get(p.cellId);
    const o = options.get(p.modelId);
    if (!cell || o?.role !== 'arm') continue;
    out.push({ cellId: p.cellId, edge: toCanvasEdge(cell, p.slot), widthCm: o.armWidthCm });
  }
  return out;
}

/* ─── Order lines ───────────────────────────────────────────────────── */

/** One Sales Order line's worth of a sofa's pieces: same accessory, same fabric. */
export interface AccessoryLine {
  modelId: string;
  productId: string;
  code: string;
  name: string;
  /** Exact sell_price_sen — never rounded to the ringgit: Houzs re-prices the
   *  line from the same field and refuses a 0.5% drift (RM 39.50 → 40 is 1.3%). */
  unitPriceSen: number;
  /** Pieces on ONE sofa; the cart multiplies by the sofa line's qty. */
  qtyPerSofa: number;
  fabric: AccessoryFabric | null;
  /** Stable canvas pieces, verified against the parent build by the server. */
  pieceIds?: string[];
  includedInCombo?: boolean;
}

const fabricKey = (f: AccessoryFabric | null): string => (f ? `${f.fabricId}|${f.colourId ?? ''}` : '');

/** Group one sofa's pieces into order lines (accessory × fabric). A piece with
 *  no colour of its own takes the sofa's. Unpriced pieces are left out — the
 *  canvas refuses Add while one is on it (unpricedAccessories). */
export function accessoryLines(
  placed: readonly PlacedAccessory[],
  options: ReadonlyMap<string, SofaAccessoryOption>,
  sofaFabric: AccessoryFabric | null,
  includedIds: ReadonlySet<string> = new Set(),
): AccessoryLine[] {
  const lines = new Map<string, AccessoryLine>();
  for (const p of placed) {
    const o = options.get(p.modelId);
    if (!o || !isPriced(o)) continue;
    const fabric = p.fabric ?? sofaFabric ?? null;
    const included = includedIds.has(p.id);
    const k = `${o.modelId}#${fabricKey(fabric)}#${included}`;
    const cur = lines.get(k);
    if (cur) { cur.qtyPerSofa += 1; cur.pieceIds!.push(p.id); }
    else lines.set(k, { modelId: o.modelId, productId: o.productId, code: o.code, name: o.name, unitPriceSen: included ? 0 : o.priceSen as number, qtyPerSofa: 1, fabric, pieceIds: [p.id], includedInCombo: included });
  }
  return [...lines.values()];
}

/** Requirements saved with a combo, independent of placement and fabric. */
export function comboAccessories(placed: readonly PlacedAccessory[]): { modelId: string; qty: number }[] {
  const quantities = new Map<string, number>();
  for (const p of placed) quantities.set(p.modelId, (quantities.get(p.modelId) ?? 0) + 1);
  return [...quantities].sort(([a], [b]) => a.localeCompare(b)).map(([modelId, qty]) => ({ modelId, qty }));
}

/** An accessory New combo offers (Products › Combo Pricing). */
export interface ComboAccessoryChoice {
  /** The accessory's product_models.id — what the combo stores. */
  modelId: string;
  code: string;
  name: string;
  priceSen: number | null;
}

/** What a combo of one sofa Model can include (owner 2026-12-25), by code: the
 *  accessories its Modular ticks that go on the sofa — the ones its Custom build
 *  offers. A piece can be added there only once it has a selling price. New
 *  combo lists it before that — a new Model's combos are set up before its
 *  pieces go on sale — and says so. Until then no sofa can carry the piece, so
 *  the combo matches nothing. */
export function comboAccessoryChoices(
  sofaOptions: unknown,
  models: ReadonlyArray<{ id: string; active: boolean; allowed_options: unknown }>,
  skus: ReadonlyArray<{
    model_id: string | null; code: string; name: string; sell_price_sen: number | null; status: string;
  }>,
): ComboAccessoryChoice[] {
  return [...new Set(readSofaAccessoryIds(sofaOptions))].flatMap((modelId) => {
    const model = models.find((m) => m.id === modelId);
    if (!model?.active || !readAccessoryOnSofa(model.allowed_options)) return [];
    const sku = skus.find((s) => s.model_id === modelId && s.status === 'ACTIVE');
    if (!sku) return [];
    return [{ modelId, code: sku.code, name: sku.name, priceSen: sku.sell_price_sen }];
  }).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
}

/** Live catalogue prices only; saved layouts never carry a reusable price. */
export function pricedAccessories(placed: readonly PlacedAccessory[], options: ReadonlyMap<string, SofaAccessoryOption>) {
  return placed.flatMap((p) => {
    const o = options.get(p.modelId);
    return o && isPriced(o) ? [{ id: p.id, modelId: p.modelId, cellId: p.cellId, priceSen: o.priceSen as number }] : [];
  });
}

/** Pieces whose accessory has no selling price — Add must wait for one. */
export function unpricedAccessories(
  placed: readonly PlacedAccessory[],
  options: ReadonlyMap<string, SofaAccessoryOption>,
): SofaAccessoryOption[] {
  const out = new Map<string, SofaAccessoryOption>();
  for (const p of placed) {
    const o = options.get(p.modelId);
    if (o && !isPriced(o)) out.set(o.modelId, o);
  }
  return [...out.values()];
}

/** Sum of a set of pieces, in sen. */
export function accessoriesTotalSen(
  placed: readonly PlacedAccessory[],
  options: ReadonlyMap<string, SofaAccessoryOption>,
): number {
  return placed.reduce((s, p) => {
    const o = options.get(p.modelId);
    return s + (o && isPriced(o) ? (o.priceSen as number) : 0);
  }, 0);
}
