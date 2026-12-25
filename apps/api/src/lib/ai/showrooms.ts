// ----------------------------------------------------------------------------
// What is on the floor at each showroom, and the new products on their way, for the AI
// Connector: Marketing › Showroom display, Product launching and Maintenance. What may be
// chosen and what is saved are the forms' own rules (@2990s/shared/pos/marketing-*).
//
// The forms build a sofa on a canvas. Here it is written as its compartments from left to
// right, or as a Quick Pick or combo of a sofa in the Catalog, and saved as the canvas saves
// it. A sofa someone laid out by hand stays as it is, unless its layout is asked to change.
// ----------------------------------------------------------------------------

import { centerCellsWithin, maintActiveValues, normalizeCompartmentCode, orderSofaCellsLeftToRight, type Cell, type Depth } from '@2990s/shared';
import {
  blankRequest, cmOf, destinationFields, destinationsOf, displayCopyFrom, exportText, hasPhoto, inch, lengthText, missingOf, moduleInfo, partsFor, partsTotal, photoSourceOf, preparedFromDataUrl,
  requestFieldsFrom, saveBlockersOf, seatDepth, shapeName, showroomLabel, specOf, typeOf,
  type Destination, type DisplayItem, type DisplayType, type DuplicateSource, type LaunchRequest, type PreparedImage, type RequestAction, type RequestType, type SofaPieces,
} from '@2990s/shared/pos/marketing-model';
import { displayLists, fabricsFor, marketingLists, sofaAccessoriesFromCatalog, type MarketingLists, type ModelOption } from '@2990s/shared/pos/marketing-options';
import { asMatch, marketingStateOf, requestBody, type MarketingState, type ShowroomOption, type WireDisplay, type WireState } from '@2990s/shared/pos/marketing-wire';
import { pruneAccessories, type SofaAccessoryRole, type SofaAccessoryOption } from '@2990s/shared/pos/sofa-accessories';
import { cellsFromComboModules } from '@2990s/shared/pos/sofa-combo-cells';
import { layoutAxisParts } from '@2990s/shared/pos/sofa-dim-parts';
import { resolveSofaQuickPickLayout, type SofaQuickPickLayout } from '@2990s/shared/pos/sofa-quick-pick-layout';
import { z } from 'zod';
import { cards, fabrics, maintenance, pickFabric, productOf, rowsOf, seriesOf, type Fabrics } from './catalogue';
import { laidOut, withPieces } from './configure';
import { base64 } from './files';
import {
  MARKETING, Refusal, WithPictures, change, changed, dayOf, filled, mustChange, myr, name, opensMarketing, pick, read, ringgit, same, sent, words,
  type Call, type Kit, type Line, type Picture, type Tool,
} from './kit';
import { TURNS, flip, modulesIn, standing, turnedArg } from './layout';

/* ── what there is now ────────────────────────────────────────────────────── */

type Added = { createdAt: string; createdByName: string | null };
interface State extends MarketingState { added: Map<string, Added>; accessoryNames: Map<string, string> }
async function stateOf(k: Kit): Promise<State> {
  const [body, { data }] = await Promise.all([
    k.get<Omit<WireState, 'displays'> & { displays: Array<WireDisplay & Added> }>('/marketing/state'),
    k.sb.from('product_directory').select('model_id, name').eq('category', 'FABRIC_ACCESSORY'),
  ]);
  return { ...marketingStateOf(body), added: new Map(body.displays.map((d) => [d.id, d])), accessoryNames: new Map((data ?? []).map((r) => [String(r.model_id), String(r.name)])) };
}

const STAGE = { pending: 'Pending Info', completed: 'Completed Info' } as const;
const kindOf = (t: DisplayType): string => typeOf(t).label.toLowerCase();
const at = (s: State, id: string): string => { const x = s.showrooms.find((o) => o.id === id); return x ? showroomLabel(x) : 'a showroom that is gone'; };
const called = (r: LaunchRequest): string => r.model || `Untitled ${kindOf(r.type)}`;
const pieceNames = (s: State) => (d: DisplayItem): string[] => [`${d.name} at ${at(s, d.venueId)}, ${specOf(d)} (${d.id})`, d.id, d.name, d.code];
const requestNames = (s: State) => (r: LaunchRequest): string[] => [`${called(r)} for ${at(s, r.showroomId)}, ${STAGE[r.status]} (${r.id})`, r.id!, r.model, r.supplierCode];

const pickShowroom = (s: State, asked: string): ShowroomOption => pick(s.showrooms, asked, (x) => [showroomLabel(x), x.name, x.id], 'showroom');
/** Is it at the showroom asked for? Any will do when none is. */
const isAt = (s: State, asked: string | undefined): ((id: string) => boolean) => { const only = asked ? pickShowroom(s, asked).id : null; return (id) => !only || id === only; };
const pickPiece = (s: State, asked: string, where?: string): DisplayItem => { const here = isAt(s, where); return pick(s.displays.filter((d) => here(d.venueId)), asked, pieceNames(s), 'piece on display'); };
const pickRequest = (s: State, asked: string, where?: string): LaunchRequest => { const here = isAt(s, where); return pick(s.requests.filter((r) => here(r.showroomId)), asked, requestNames(s), 'launch request'); };

const accessoriesOn = (s: State, list: SofaPieces | null | undefined): string => {
  const many = new Map<string, number>();
  for (const p of list ?? []) { const what = s.accessoryNames.get(p.modelId) ?? 'Sofa Accessory'; many.set(what, (many.get(what) ?? 0) + 1); }
  return [...many].map(([what, n]) => `${n} × ${what}`).join(', ');
};
/** "188 + 110 = 298 × 95 cm": both sides, with the parts typed for them. */
const sides = (l: string | number | null, lParts: DisplayItem['lengthParts'] | LaunchRequest['lengthParts'], w: string | number | null, wParts: DisplayItem['depthParts'] | LaunchRequest['depthParts']): string =>
  (cmOf(l) && cmOf(w) ? `${lengthText(cmOf(l)!, lParts, true)} × ${lengthText(cmOf(w)!, wParts, true)} cm` : '');
const built = (s: State, d: DisplayItem | LaunchRequest): Record<string, unknown> => ({
  layout: d.modules.length ? shapeName(d.modules) : '', components: d.modules.join(' + '), sofa_accessories: accessoriesOn(s, d.accessories), fabric: d.fabric, colour: d.colour, leg: d.leg, seat: d.seat,
  size: d.size, height: inch(d.height), divan: d.divan, gap: inch(d.gap), length_x_width_cm: sides(d.lengthCm, d.lengthParts, d.widthCm, d.depthParts),
  sofa_category: d.sofaCategory, sofa_function: d.sofaFunction,
});

/* ── what may be chosen ───────────────────────────────────────────────────── */

interface Lists extends MarketingLists { cloth: Fabrics; compartments: string[]; labelOf: (code: string) => string | null; accessories: Map<string, SofaAccessoryOption> }
async function listsOf(k: Kit): Promise<Lists> {
  const [rows, cloth, config] = await Promise.all([rowsOf(k), fabrics(k), maintenance(k)]);
  const on = <T extends { active: boolean; sortOrder: number }>(list: T[]): T[] => list.filter((x) => x.active).sort((a, b) => a.sortOrder - b.sortOrder);
  const houzs = `${k.env.HOUZS_API_ROOT.replace(/\/+$/, '')}/scm`;
  const notes = (config.sofaCompartmentMeta ?? {}) as Record<string, { description?: string } | undefined>;
  return {
    cloth, ...marketingLists({ rows, library: on(cloth.library), colours: on(cloth.colours), config, photoAt: (p) => (!p || /^https?:\/\//i.test(p) ? p : `${houzs}${p.startsWith('/') ? '' : '/'}${p}`) }),
    compartments: [...new Set(maintActiveValues(config.sofaCompartments as Parameters<typeof maintActiveValues>[0]).map(normalizeCompartmentCode))],
    labelOf: (code) => notes[code]?.description ?? null,
    accessories: new Map(sofaAccessoriesFromCatalog(rows).map((o) => [o.modelId, o])),
  };
}
const pickModel = (l: Lists, asked: string, type?: DisplayType): ModelOption =>
  pick(type ? l.models[type] : Object.values(l.models).flat(), asked, (m) => [`${m.name} (${kindOf(m.type)})`, m.name, m.code, m.id], type ? `${kindOf(type)} in the Catalog` : 'product in the Catalog');
/** What a product in the Catalog is kept under. A sofa is drawn from its layout, so it keeps no photo. */
const identity = (m: ModelOption): Pick<DisplayItem, 'modelId' | 'name' | 'code' | 'photoUrl'> => ({ modelId: m.id, name: m.name, code: m.code, photoUrl: m.type === 'sofa' ? null : m.photoUrl });

const cm = z.number().int().min(1).max(1000);
const cmParts = z.array(cm).min(2).max(6);
const showroomArg = words(80, 'Only this showroom. Leave out for all').optional();
const whereArg = words(80, 'The showroom it is at, when several have one').optional();
const categoryArg = z.enum(['sofa', 'mattress', 'bedframe', 'accessory']);
const madeShape = {
  layout: words(300, 'Sofa: its compartments from left to right, e.g. "1A(LHF) + 1NA + 2A(RHF)", or a Quick Pick or combo of a sofa in the Catalog, by its name').optional(),
  mirrored: z.boolean().optional().describe('Sofa: true flips the layout left to right'), turned: turnedArg,
  sofa_accessories: z.array(z.object({ name: name('Its name or code'), quantity: z.number().int().min(1).max(30) }).strict()).max(12).optional()
    .describe('Sofa: every cushion, pillow, back support and extra arm on it. [] for none'),
  seat_size: words(20, 'Sofa, e.g. "28"').optional(), fabric: words(120, 'Sofa and bedframe: the fabric series').optional(), colour: words(120, 'Its colour, by name or code').optional(),
  leg_height: words(40, 'Sofa and bedframe').optional(), divan_height: words(40, 'Bedframe').optional(), gap_inches: z.number().min(0).max(100).optional().describe('Bedframe: the mattress gap'),
  size: words(40, 'Mattress and bedframe, e.g. "Queen"').optional(), height_inches: z.number().min(0).max(100).optional().describe('Mattress: its height'),
};
type AskedMade = z.infer<z.ZodObject<typeof madeShape>>;
type Made = Pick<DisplayItem, 'type' | 'fabric' | 'colour' | 'leg' | 'seat' | 'size' | 'height' | 'divan' | 'gap' | 'modules' | 'layout'> & { accessories?: SofaPieces | null };

const SOFA_HAS = ['layout', 'mirrored', 'turned', 'sofa_accessories', 'seat_size', 'fabric', 'colour', 'leg_height', 'diagram', 'sofa_size', 'sofa_category', 'sofa_function', 'photo_is', 'photo_note', 'combo_prices'];
/** What only some categories have. */
const HAS: Record<DisplayType, string[]> = { sofa: SOFA_HAS, mattress: ['size', 'height_inches'], bedframe: ['size', 'fabric', 'colour', 'leg_height', 'divan_height', 'gap_inches'], accessory: ['quantity'] };
function fits(type: DisplayType, a: Record<string, unknown>): void {
  const odd = Object.keys(a).filter((x) => a[x] !== undefined && !HAS[type].includes(x) && Object.values(HAS).flat().includes(x));
  if (odd.length) throw new Refusal(`The form of ${type === 'accessory' ? 'an accessory' : `a ${kindOf(type)}`} has no ${odd.map((x) => x.replace(/_/g, ' ')).join(', ')}.`);
}
/** One of a list, as the form keeps it: 4" for "4" or "4 inch". Empty takes it off. */
const chosen = (list: string[], asked: string | undefined, was: string, kind: string): string => {
  const plain = (v: string) => v.replace(/\s*(?:["”″]|inch(?:es)?|in)$/i, '');
  return asked === undefined ? was : asked && pick(list, plain(asked), (v) => [v, plain(v)], kind);
};
/** The fabric series and the colour, under the names the form keeps. The name on the swatch card and that of the Fabrics table
 *  find them too. Another series leaves the colour open, as on the form. */
function fabricAsked(l: Lists, model: ModelOption | undefined, was: Pick<Made, 'fabric' | 'colour'>, a: Pick<AskedMade, 'fabric' | 'colour'>): Pick<Made, 'fabric' | 'colour'> {
  const { series, colours } = fabricsFor(l, model?.allowed);
  const kept = (fabric: string) => ({ fabric, colour: a.colour === undefined && fabric === was.fabric ? was.colour : '' });
  const asked = a.fabric ?? was.fabric;
  if (!a.colour) {
    const its = series.find((x) => same(x.label, asked));
    if (a.fabric === undefined || !a.fabric || its) return kept(its?.label ?? asked);
  }
  const groups = seriesOf(l.cloth, colours === l.colours ? null : colours.map((c) => c.code));
  const known = groups.some((g) => same(g.label, asked) || g.colours.some((c) => same(c.fabric.label, asked)));
  const f = pickFabric(groups, sent({ fabric: a.fabric ?? (known ? asked : undefined), colour: a.colour }))!;
  if (f.colourId) return { fabric: series.find((x) => x.id === f.fabricId)?.label ?? f.fabricLabel, colour: colours.find((c) => c.code === f.colourId)?.label ?? f.colourId };
  const under = [...new Set(groups.find((g) => g.label === f.fabricLabel)!.colours.map((c) => c.fabric.label))];
  if (under.length > 1) throw new Refusal(`The form keeps ${f.fabricLabel} as ${under.join(', ')}. Say which one, or say the colour.`);
  return kept(under[0]!);
}

/* ── a sofa's layout ──────────────────────────────────────────────────────── */

/** The canvas, in cm: a layout is kept in the middle of it. */
const ROOM = { w: 600, h: 480 };
/** The compartments written, or null when it is a name. */
function codesIn(l: Lists, text: string): string[] | null {
  const codes = modulesIn(text, l.compartments);
  const not = [...new Set(codes ?? [])].filter((c) => !l.compartments.includes(c));
  if (not.length) throw new Refusal(`Maintenance has no compartment ${not.join(', ')}. It has ${l.compartments.join(', ')}.`);
  if (codes && codes.length > 30) throw new Refusal('A sofa has 30 compartments at most here.');
  return codes;
}
/** …or the Quick Pick or combo meant, of a sofa in the Catalog. */
async function namedLayout(k: Kit, a: AskedMade, seat: string, modelId: string | null): Promise<SofaQuickPickLayout> {
  const card = modelId ? (await cards(k)).find((c) => c.category === 'SOFA' && c.modelId === modelId) : undefined;
  const p = card && await productOf(k, card);
  if (p?.kind !== 'sofa') throw new Refusal('Write the layout as its compartments from left to right, e.g. "1A(LHF) + 1NA + 2A(RHF)". Only a sofa in the Catalog has Quick Picks and combos.');
  return laidOut(p, { product: p.card.name, layout: a.layout, mirrored: a.mirrored, turned: a.turned, ...(seat ? { seat_size: seat } : {}) }).layout;
}
function written(codes: string[], depth: Depth, a: AskedMade): Cell[] {
  const [now, end] = a.mirrored ? flip(codes, a.turned) : [codes, a.turned];
  const cells = standing(now, depth, end);
  if (!cells) throw new Refusal(TURNS);
  return cells;
}
/** The layout asked for, or nothing when it stays as it is. */
async function laid(k: Kit, l: Lists, was: Made, seat: string, a: AskedMade, modelId: string | null): Promise<Partial<Omit<Made, 'type'>>> {
  const depth = seatDepth(seat);
  const codes = a.layout ? codesIn(l, a.layout) : a.turned && was.modules.length ? was.modules : null;
  // Its own compartments, written again, are not a new layout.
  const stays = !a.turned && (!a.layout || codes?.join() === was.modules.join());
  if (stays && !a.mirrored && !a.sofa_accessories && depth === seatDepth(was.seat)) return {};
  if (stays && !was.modules.length) {
    if (a.mirrored || a.sofa_accessories) throw new Refusal('Say the layout of the sofa too: its compartments from left to right.');
    return {};
  }
  const own = was.layout?.length ? { cells: was.layout, accessories: [...(was.accessories ?? [])] } : null;
  const base = stays ? resolveSofaQuickPickLayout(was.modules.map((m) => [m]), own, depth, a.mirrored, l.accessories, seatDepth(was.seat))
    : codes ? { cells: written(codes, depth, a), accessories: [] } : await namedLayout(k, a, seat, modelId);
  const cells = centerCellsWithin(base.accessories.length ? base.cells : base.cells.map((c) => ({ ...c, id: crypto.randomUUID() })), depth, ROOM.w, ROOM.h);
  const placed = a.sofa_accessories ? withPieces({ cells, accessories: [] }, a, l.accessories, depth, 'A sofa here') : pruneAccessories(base.accessories, cells, l.accessories, depth);
  if (placed.length > 60) throw new Refusal('A sofa has 60 accessories at most here.');
  return {
    layout: cells.map((c) => ({ id: c.id, moduleId: c.moduleId, x: c.x, y: c.y, rot: c.rot })), modules: orderSofaCellsLeftToRight(cells, depth).map((c) => c.moduleId),
    accessories: placed.length ? placed.map((p) => ({ id: p.id, modelId: p.modelId, cellId: p.cellId, slot: p.slot })) : null,
  };
}

/** What was asked for, out of what the form offers. `modelId`: a product in the Catalog, which narrows it. */
async function asMade(k: Kit, was: Made, a: AskedMade, modelId: string | null): Promise<Partial<Omit<Made, 'type'>>> {
  const typed = sent({ height: a.height_inches === undefined ? undefined : String(a.height_inches), gap: a.gap_inches === undefined ? undefined : String(a.gap_inches) });
  if (![a.layout, a.mirrored, a.sofa_accessories, a.seat_size, a.fabric, a.colour, a.leg_height, a.divan_height, a.size].some((x) => x !== undefined)) return typed;
  const l = await listsOf(k);
  const model = l.models[was.type].find((m) => m.id === modelId);
  const has = displayLists(l, was.type, model);
  const seat = chosen(has.seats, a.seat_size, was.seat, 'seat size');
  return {
    ...typed, ...fabricAsked(l, model, was, a), seat, leg: chosen(has.legs, a.leg_height, was.leg, 'leg height'),
    divan: chosen(has.divans, a.divan_height, was.divan, 'divan height'), size: chosen(has.sizes, a.size, was.size, 'size'),
    ...(was.type === 'sofa' ? await laid(k, l, was, seat, a, model?.id ?? null) : {}),
  };
}

/* ── a sofa's size, whole or by its parts ─────────────────────────────────── */

interface Side { cm: number | null; parts: number[] | null }
/** One side as typed. Its parts are those of the layout on that side, and make the whole. */
function sideOf(what: string, whole: number | undefined, parts: number[] | undefined, was: Side, own: number[]): Side {
  if (!parts) { const now = whole ?? was.cm; return { cm: now, parts: partsFor(was.parts, now) }; }
  if (!own.length) throw new Refusal(`This sofa has no layout yet, so give its ${what} as a whole.`);
  if (parts.length !== own.length) throw new Refusal(`The ${what} of this layout is ${own.length > 1 ? `in ${own.length} parts, ${own.join(' + ')} cm. Give a size for each` : 'one part. Give the whole only'}.`);
  const total = partsTotal(parts);
  if (total === null || (whole !== undefined && whole !== total)) throw new Refusal(`The parts of the ${what} come to ${parts.reduce((n, x) => n + x, 0)} cm${whole === undefined ? ', and 1000 is the most' : `, not ${whole}`}.`);
  return { cm: total, parts };
}
const ownParts = (x: Made): { across: number[]; deep: number[] } => {
  const depth = seatDepth(x.seat);
  const cells = x.layout?.length ? x.layout : cellsFromComboModules(x.modules.map((m) => [m]), depth);
  return { across: layoutAxisParts(cells, depth, 'x'), deep: layoutAxisParts(cells, depth, 'y') };
};
const numbers = (parts: readonly (string | number)[] | null | undefined): number[] | null => parts?.map(Number) ?? null;

/* ── a change in words ────────────────────────────────────────────────────── */

type Said = Array<[what: string, value: string]>;
const compared = (was: Said, now: Said): Line[] => {
  const [before, after] = [new Map(was), new Map(now)];
  return [...new Set([...after.keys(), ...before.keys()])].map((what) => ({ what, from: before.get(what) ?? '', to: after.get(what) ?? '' }));
};
const madeSaid = (s: State, d: Made & { qty?: number }): Said => ({
  sofa: (): Said => [
    ['Layout', d.modules.length ? `${d.modules.join(' + ')} (${shapeName(d.modules)})${d.accessories?.length ? `, with ${accessoriesOn(s, d.accessories)}` : ''}` : ''], ['Fabric', d.fabric], ['Colour', d.colour], ['Leg height', d.leg], ['Seat size', d.seat],
  ],
  mattress: (): Said => [['Size', d.size], ['Height', inch(d.height)]],
  bedframe: (): Said => [['Size', d.size], ['Fabric', d.fabric], ['Colour', d.colour], ['Leg height', d.leg], ['Divan height', d.divan], ['Mattress gap', inch(d.gap)]],
  accessory: (): Said => [['Quantity', String(d.qty ?? 1)]],
})[d.type]();
/** Laid out in another way, with the same compartments. */
const relaid = (was: Made, now: Made, asked: string | undefined): Line[] =>
  (asked && now.layout !== was.layout && now.modules.join() === was.modules.join() ? [{ what: 'Laid out', from: 'As it is now', to: `As ${asked}` }] : []);
const leftOpen = (s: State, d: Made): string => {
  const open = madeSaid(s, d).filter(([, v]) => !v).map(([what]) => what.toLowerCase());
  return open.length ? `Not said, so left empty: ${open.join(', ')}.` : '';
};

/* ── photos ───────────────────────────────────────────────────────────────── */

const MOST = 3 * 1024 * 1024;
const fileArg = (what: string) => words(60, `${what}, by the file_id upload_link gave`).optional();
async function pictureOf(k: Kit, id: string): Promise<PreparedImage> {
  const f = await k.file(id);
  if (!/^image\/(png|jpeg|webp)$/.test(f.type)) throw new Refusal('Only a photo can go here: JPG, PNG or WebP.');
  if (f.size > MOST) throw new Refusal('The photo is larger than 3 MB. Get it again with upload_link, as a photo: that makes it smaller.');
  return { contentType: f.type, dataB64: base64(await f.read()), fileName: f.name.slice(0, 200) };
}
interface SavedPhoto { dataUrl: string; fileName: string; match?: string; note?: string }
const savedPhoto = async (k: Kit, path: string): Promise<SavedPhoto | null> => (await k.get<{ photo: SavedPhoto | null }>(path)).photo;
const requestPhoto = (k: Kit, id: string): Promise<SavedPhoto | null> => savedPhoto(k, `/marketing/requests/${id}/photo`);
const shown = (p: { dataUrl: string; fileName: string }, what: string): Picture => {
  const img = preparedFromDataUrl(p.dataUrl, p.fileName || what);
  if (!img) throw new Refusal('This picture cannot be shown here. It is in the POS, under Marketing.');
  return { name: img.fileName, type: img.contentType, data: Uint8Array.from(atob(img.dataB64), (x) => x.charCodeAt(0)) };
};

/* ── a piece on display ───────────────────────────────────────────────────── */

const blankPiece = (venueId: string, type: DisplayType): DisplayItem => ({
  id: '', venueId, type, modelId: null, name: '', code: '', photoUrl: null, isNew: false, fabric: '', colour: '', leg: '', seat: '', modules: [], size: '', height: '', divan: '', gap: '', qty: 1,
  lengthCm: null, widthCm: null, sofaCategory: '', sofaFunction: '', remarks: '', dimsWidthCm: null, dimsDepthCm: null, ownPhotoAt: null, sourceRequestId: null, photoAt: null, layout: null, accessories: null,
});
const EDITS: Record<DisplayType, ReadonlyArray<keyof DisplayItem>> = {
  sofa: ['fabric', 'colour', 'leg', 'seat', 'modules', 'layout', 'accessories', 'dimsWidthCm', 'dimsDepthCm', 'lengthParts', 'depthParts', 'lengthShowParts'],
  mattress: ['size', 'height'], bedframe: ['size', 'fabric', 'colour', 'leg', 'divan', 'gap'], accessory: ['qty'],
};
const CARRIED: ReadonlyArray<keyof DisplayItem> = ['lengthCm', 'widthCm', 'sofaCategory', 'sofaFunction'];
const only = (d: DisplayItem, keys: ReadonlyArray<keyof DisplayItem>): Record<string, unknown> => Object.fromEntries(keys.map((x) => [x, d[x] ?? null]));
/** What Add on display sends for it. */
const newPiece = (d: DisplayItem, ownPhoto: PreparedImage | null): Record<string, unknown> => ({
  venueId: d.venueId, type: d.type, modelId: d.modelId, name: d.name, code: d.code, photoUrl: d.photoUrl, qty: d.qty, remarks: d.remarks, sourceRequestId: d.sourceRequestId,
  ...only(d, [...EDITS[d.type], ...(d.type === 'sofa' ? CARRIED : [])]), ...(d.type === 'sofa' ? { lengthShowParts: !!d.lengthShowParts } : {}), ...(ownPhoto ? { ownPhoto } : {}),
});

const AS_LAID_OUT = 'As worked out from the layout';
const pieceSaid = (s: State, d: DisplayItem, photo?: PreparedImage | null): Said => [
  ['Product', `${d.name}${d.code && !same(d.code, d.name) ? ` (${d.code})` : ''}`], ...madeSaid(s, d),
  ...(d.type === 'sofa' ? [
    ['Sofa size', sides(d.lengthCm, null, d.widthCm, null)], ['Category', d.sofaCategory], ['Function', d.sofaFunction],
    ['Diagram size', `${sides(d.dimsWidthCm, d.lengthParts, d.dimsDepthCm, d.depthParts) || AS_LAID_OUT}${d.lengthShowParts ? ', shown as x + y' : ''}`],
  ] as Said : []),
  ['Photo', photo ? `New photo: ${photo.fileName}` : d.ownPhotoAt ? 'A photo' : ''], ['Remarks', d.remarks],
];

const diagramArg = z.object({
  width_cm: cm.optional(), depth_cm: cm.optional(), width_parts_cm: cmParts.optional(), depth_parts_cm: cmParts.optional(),
  show_parts: z.boolean().optional().describe('true writes the size as x + y, false as the total'), from_layout: z.boolean().optional().describe('true goes back to the size worked out from the layout'),
}).strict().optional().describe('Sofa: the size written on its picture, on this display only. The parts are its components\' shares of that side, in order');
type AskedDiagram = z.infer<typeof diagramArg>;
function diagramOf(d: DisplayItem, a: AskedDiagram, rebuilt: boolean): Partial<DisplayItem> {
  const typed = [a?.width_cm, a?.depth_cm, a?.width_parts_cm, a?.depth_parts_cm].some((x) => x !== undefined);
  const lengthShowParts = a?.show_parts ?? !!d.lengthShowParts;
  if (a?.from_layout) {
    if (typed) throw new Refusal('Give a size for the diagram, or take the one of the layout, not both.');
    return { dimsWidthCm: null, dimsDepthCm: null, lengthParts: null, depthParts: null, lengthShowParts };
  }
  const was = { across: { cm: d.dimsWidthCm, parts: rebuilt ? null : numbers(d.lengthParts) }, deep: { cm: d.dimsDepthCm, parts: rebuilt ? null : numbers(d.depthParts) } };
  if (!typed) return { lengthParts: was.across.parts, depthParts: was.deep.parts, lengthShowParts };
  const own = ownParts(d);
  const [w, h] = [sideOf('width', a!.width_cm, a!.width_parts_cm, was.across, own.across), sideOf('depth', a!.depth_cm, a!.depth_parts_cm, was.deep, own.deep)];
  // The two go together: the side not said is as the layout has it.
  return { dimsWidthCm: w.cm ?? partsTotal(own.across), dimsDepthCm: h.cm ?? partsTotal(own.deep), lengthParts: w.parts, depthParts: h.parts, lengthShowParts };
}

const pieceShape = { ...madeShape, quantity: z.number().int().min(1).max(999).optional().describe('Accessory'), diagram: diagramArg, remarks: words(1000).optional(), photo_file: fileArg('A photo of the piece') };
type AskedPiece = z.infer<z.ZodObject<typeof pieceShape>>;
async function asPiece(k: Kit, was: DisplayItem, a: AskedPiece): Promise<DisplayItem> {
  fits(was.type, a);
  const made = await asMade(k, was, a, was.modelId);
  const now: DisplayItem = { ...was, ...made, qty: a.quantity ?? was.qty, remarks: a.remarks ?? was.remarks };
  return was.type === 'sofa' ? { ...now, ...diagramOf(now, a.diagram, !!made.layout) } : now;
}
/** Those waiting to take the place of a piece that goes. */
const waitingFor = (s: State, d: DisplayItem): string => {
  const list = s.requests.filter((r) => r.action === 'replace' && r.replaceId === d.id).map(called);
  return list.length ? `${list.join(', ')} ${list.length > 1 ? 'were' : 'was'} to take its place, so say which piece ${list.length > 1 ? 'they replace' : 'it replaces'} instead.` : '';
};

/** What a form is filled from: a piece on display, or a product on the launch board. */
function sourceOf(s: State, asked: string, takes: readonly DisplayType[]): DuplicateSource {
  const all: DuplicateSource[] = [...s.requests.map((request) => ({ kind: 'request' as const, request })), ...s.displays.map((item) => ({ kind: 'display' as const, item }))];
  return pick(all.filter((x) => takes.includes(x.kind === 'request' ? x.request.type : x.item.type)), asked, (x) => (x.kind === 'request' ? requestNames(s)(x.request) : pieceNames(s)(x.item)), 'piece on display or launch request');
}

/* ── a launch request ─────────────────────────────────────────────────────── */

const REQUESTED = ['sofa', 'mattress', 'bedframe'] as const satisfies readonly RequestType[];
/** The form filled from another one: all but where it goes. The photo is sent again, as its own. */
async function copied(k: Kit, s: State, r: LaunchRequest, asked: string, takes: readonly RequestType[], withPhoto: boolean): Promise<LaunchRequest> {
  const src = sourceOf({ ...s, requests: s.requests.filter((x) => x.id !== r.id) }, asked, takes);
  const now = { ...r, ...requestFieldsFrom(src) };
  const from = now.type === 'sofa' && withPhoto ? photoSourceOf(src) : null;
  const p = from && await requestPhoto(k, from.requestId);
  const img = p && preparedFromDataUrl(p.dataUrl, p.fileName);
  return img ? { ...now, photoUpload: img, photoMatch: asMatch(p.match), photoNote: p.note ?? '' } : now;
}
/** A request turned into another category keeps what both have. */
const turned = (r: LaunchRequest, type: RequestType): LaunchRequest => (type === r.type ? r : {
  ...blankRequest(r.by, r.byRole), id: r.id, type, status: r.status, supplierCode: r.supplierCode, model: r.model, showroomId: r.showroomId, action: r.action, photoAt: r.photoAt, created: r.created,
  ...(type === 'mattress' ? {} : { fabric: r.fabric, colour: r.colour }),
});

const ACTION = { Add: 'add', Replace: 'replace' } as const satisfies Record<string, RequestAction>;
const PHOTO_IS = { Exact: 'exact', 'Non-exact': 'non_exact' } as const;
const requestShape = {
  supplier_code: words(120, 'The supplier\'s code for it').optional(), model_name: words(120, 'Its name here. It may be decided later').optional(), ...madeShape,
  sofa_size: z.object({
    length_cm: cm.optional(), width_cm: cm.optional(), length_parts_cm: cmParts.optional(), width_parts_cm: cmParts.optional(), show_parts: z.boolean().optional().describe('true writes the size as x + y, false as the total'),
  }).strict().optional().describe('Sofa: its length and width. The parts are its components\' shares of that side, in order'),
  sofa_category: words(60, 'Sofa: one of the categories kept in Marketing').optional(), sofa_function: words(60, 'Sofa: a function under that category').optional(),
  photo_file: fileArg('Sofa: a photo of it'), photo_is: z.enum(['Exact', 'Non-exact']).optional().describe('Sofa. Exact: the same sofa as in the photo. Non-exact: like it, with some details changed'),
  photo_note: words(500, 'What is different from the photo, when it is Non-exact').optional(),
  combo_prices: z.array(z.object({ layout: words(300, 'Its compartments from left to right. Leave out for the sofa itself').optional(), price_rm: ringgit('Its reference price', 10_000_000).optional() }).strict()).max(30).optional()
    .describe('Sofa: the whole price list, one line for each combo'),
  complete: z.boolean().optional().describe('true moves it to Completed Info, which needs everything filled in. false keeps it in Pending Info'),
};
type AskedRequest = z.infer<z.ZodObject<typeof requestShape>>;

async function pricedCombo(k: Kit, r: LaunchRequest, x: NonNullable<AskedRequest['combo_prices']>[number]): Promise<LaunchRequest['rows'][number]> {
  const codes = x.layout ? codesIn(await listsOf(k), x.layout) : r.modules;
  if (!codes) throw new Refusal(`Write each combo as its compartments from left to right. "${x.layout}" is not that.`);
  if (!codes.length) throw new Refusal('Say the layout of the sofa, or of each combo in the price list.');
  // One that is on the list, or is the sofa itself, keeps the way it was laid out.
  const had = r.rows.find((o) => o.modules.join() === codes.join());
  const like = had ?? (r.modules.join() === codes.join() ? r : null);
  const depth = seatDepth(r.seat);
  const fresh = () => centerCellsWithin(standing(codes, depth) ?? cellsFromComboModules(codes.map((c) => [c]), depth), depth, ROOM.w, ROOM.h).map((c) => ({ ...c, id: crypto.randomUUID() }));
  return { modules: codes, price: x.price_rm === undefined ? had?.price ?? '' : String(x.price_rm), layout: like ? like.layout ?? null : fresh(), accessories: like?.accessories ?? null };
}
async function asRequest(k: Kit, s: State, was: LaunchRequest, a: AskedRequest): Promise<LaunchRequest> {
  fits(was.type, a);
  if (a.photo_file && was.type !== 'sofa') throw new Refusal(`The form of a ${kindOf(was.type)} has no photo.`);
  const made = await asMade(k, was, a, null);
  const r: LaunchRequest = { ...was, ...made, ...sent({ supplierCode: a.supplier_code, model: a.model_name }) };
  if (made.layout) {
    // As the form does when a sofa is built: its first price line is the sofa itself.
    Object.assign(r, { lengthParts: null, depthParts: null, rows: r.rows.length ? r.rows : [{ modules: r.modules, layout: r.layout, accessories: r.accessories, price: '' }] });
  }
  if (a.sofa_size) {
    const own = ownParts(r);
    const l = sideOf('length', a.sofa_size.length_cm, a.sofa_size.length_parts_cm, { cm: cmOf(r.lengthCm), parts: numbers(r.lengthParts) }, own.across);
    const w = sideOf('width', a.sofa_size.width_cm, a.sofa_size.width_parts_cm, { cm: cmOf(r.widthCm), parts: numbers(r.depthParts) }, own.deep);
    Object.assign(r, {
      lengthCm: l.cm === null ? '' : String(l.cm), widthCm: w.cm === null ? '' : String(w.cm), lengthParts: l.parts?.map(String) ?? null, depthParts: w.parts?.map(String) ?? null,
      lengthShowParts: a.sofa_size.show_parts ?? r.lengthShowParts,
    });
  }
  if (a.sofa_category !== undefined || a.sofa_function !== undefined) {
    if (!s.sofaOptions.length) throw new Refusal('There are no sofa categories yet. Add them with save_sofa_category.');
    const c = pick(s.sofaOptions, a.sofa_category ?? r.sofaCategory, (x) => [x.name], 'sofa category');
    if (a.sofa_function && !c.functions.length) throw new Refusal(`There are no functions under ${c.name} yet. Add them with save_sofa_category.`);
    r.sofaCategory = c.name;
    r.sofaFunction = a.sofa_function ? pick(c.functions, a.sofa_function, (f) => [f.name], `function of ${c.name}`).name : c.functions.some((f) => f.name === r.sofaFunction) ? r.sofaFunction : '';
  }
  if (a.photo_file) Object.assign(r, { photoUpload: await pictureOf(k, a.photo_file), photoMatch: '' });
  if (a.photo_is) r.photoMatch = PHOTO_IS[a.photo_is];
  if (a.photo_note !== undefined) {
    if (r.photoMatch !== 'non_exact') throw new Refusal('A photo note says what is different, so it goes with photo_is "Non-exact".');
    r.photoNote = a.photo_note;
  }
  if (a.combo_prices) r.rows = await Promise.all(a.combo_prices.map((x) => pricedCombo(k, r, x)));
  return r;
}

/** The piece it takes the place of at one showroom: the one said, the one it had, or the only one of its kind there. */
function replacedAt(s: State, type: DisplayType, showroomId: string, asked: string | undefined, had: string | null, must: boolean): string | null {
  const there = s.displays.filter((d) => d.venueId === showroomId && d.type === type);
  if (asked) return pick(there, asked, pieceNames(s), `${kindOf(type)} on display at ${at(s, showroomId)}`).id;
  if (there.some((d) => d.id === had)) return had;
  if (must && there.length > 1) throw new Refusal(`Say which ${kindOf(type)} it takes the place of at ${at(s, showroomId)}: ${there.map((d) => pieceNames(s)(d)[0]).join('; ')}.`);
  return there.length === 1 ? there[0]!.id : null;
}

const photoSaid = (r: LaunchRequest): string => {
  if (!hasPhoto(r)) return '';
  return `${r.photoUpload ? r.photoUpload.fileName || 'New photo' : 'The photo it has'}${r.photoMatch === 'exact' ? ', Exact' : r.photoMatch === 'non_exact' ? `, Non-exact: ${r.photoNote}` : ''}`;
};
const pricesSaid = (r: LaunchRequest): string => r.rows.map((x) => `${x.modules.join(' + ')}: ${Number(x.price) > 0 ? myr(x.price) : 'no price yet'}`).join('; ');
const goesSaid = (s: State, r: LaunchRequest, x: Destination): string => {
  if (r.action !== 'replace') return `${at(s, x.showroomId)}, added`;
  const old = s.displays.find((d) => d.id === x.replaceId);
  return `${at(s, x.showroomId)}, in place of ${old ? `${old.name} (${specOf(old)})` : `a ${kindOf(r.type)} still to choose`}`;
};
const requestSaid = (s: State, r: LaunchRequest, stage: string): Said => [
  ['Category', typeOf(r.type).label], ['Supplier code', r.supplierCode], ['Model name', r.model], ...madeSaid(s, r),
  ...(r.type === 'sofa' ? [
    ['Sofa size', [sides(r.lengthCm, r.lengthParts, r.widthCm, r.depthParts), r.lengthShowParts ? 'shown as x + y' : ''].filter(Boolean).join(', ')], ['Sofa category', r.sofaCategory], ['Function', r.sofaFunction],
    ['Photo', photoSaid(r)], ['Price list', pricesSaid(r)],
  ] as Said : []),
  ['Goes to', destinationsOf(r).map((x) => goesSaid(s, r, x)).join('; ')], ['Stage', stage],
];
/** May it be saved at that stage? What stands in the way, in the form's own words. */
function maySave(r: LaunchRequest, status: LaunchRequest['status']): void {
  const missing = status === 'completed' ? missingOf(r) : saveBlockersOf(r);
  if (missing.length) throw new Refusal(status === 'completed' ? `In Completed Info everything is filled in. Still needed: ${missing.join(', ')}. Or keep it in Pending Info.` : `Still needed to save it: ${missing.join(', ')}.`);
}
const stillToFill = (r: LaunchRequest, status: LaunchRequest['status']): string => {
  const missing = missingOf(r);
  return [
    r.rows.length && r.modules.length && !r.rows.some((x) => x.modules.join() === r.modules.join()) ? 'The price list has no line for this layout.' : '',
    status === 'completed' ? '' : missing.length ? `Still to fill in before it can be completed: ${missing.join(', ')}.` : 'Everything is filled in, so it can be completed.',
  ].filter(Boolean).join(' ');
};
const actionArg = z.enum(['Add', 'Replace']).describe('Add puts it beside what is there. Replace takes one piece of the same category off when it arrives');

const AREA = 'Showrooms and launches';
const common = { area: AREA, who: MARKETING, may: opensMarketing } as const;

export const SHOWROOM_TOOLS: Tool[] = [
  read({
    ...common, name: 'showroom_displays', title: 'See what is on display',
    about: 'Every piece on the floor at each showroom: layout, fabric, colour, size, quantity and remarks, and whether the showroom has a floor plan.',
    args: { showroom: showroomArg, category: categoryArg.optional(), search: words(100, 'Part of a name, code, fabric or colour').optional() },
    run: async (k, a) => {
      const s = await stateOf(k);
      const here = isAt(s, a.showroom);
      const q = a.search?.toLowerCase() ?? '';
      const found = s.displays.filter((d) => here(d.venueId) && (!a.category || d.type === a.category) && `${d.name} ${d.code} ${d.fabric} ${d.colour}`.toLowerCase().includes(q));
      return {
        total: found.length,
        showrooms: s.showrooms.filter((x) => here(x.id)).map((x) => ({
          showroom: x.name, area: x.area, has_floor_plan: s.floorplans.some((f) => f.venueId === x.id),
          on_display: found.filter((d) => d.venueId === x.id).map((d) => filled({
            id: d.id, category: d.type, name: d.name, code: d.code, ...built(s, d), diagram_size_cm: sides(d.dimsWidthCm, d.lengthParts, d.dimsDepthCm, d.depthParts), quantity: d.qty, new_product: d.isNew || '',
            photo: [d.ownPhotoAt ? 'Its own' : '', d.type === 'sofa' && d.photoAt ? 'From its launch request' : ''].filter(Boolean).join(', '), remarks: d.remarks, since: dayOf(s.added.get(d.id)?.createdAt), added_by: s.added.get(d.id)?.createdByName,
          })),
        })),
      };
    },
  }),
  read({
    ...common, name: 'launch_requests', title: 'See the launch board',
    about: 'New products on their way to a showroom, and what each still needs before it is complete. Name one to read all of it, with the brief for Procurement once it is complete.',
    args: { showroom: showroomArg, stage: z.enum(['Pending Info', 'Completed Info']).optional(), request: words(200, 'One request, by its model name, supplier code or id').optional() },
    run: async (k, a) => {
      const s = await stateOf(k);
      const here = isAt(s, a.showroom);
      const found = a.request ? [pickRequest(s, a.request, a.showroom)] : s.requests.filter((r) => here(r.showroomId) && (!a.stage || STAGE[r.status] === a.stage));
      const old = (r: LaunchRequest) => s.displays.find((d) => d.id === r.replaceId) ?? null;
      return {
        total: found.length,
        requests: found.map((r) => filled({
          id: r.id, model: r.model, supplier_code: r.supplierCode, category: r.type, stage: STAGE[r.status], still_to_fill: missingOf(r), showroom: s.showrooms.find((x) => x.id === r.showroomId)?.name,
          takes_the_place_of: r.action === 'replace' ? old(r)?.name ?? 'Not chosen yet' : '', ...built(s, r), has_photo: hasPhoto(r), photo_is: r.photoMatch === 'exact' ? 'Exact' : r.photoMatch === 'non_exact' ? `Non-exact: ${r.photoNote}` : '',
          price_list: r.rows.map((x) => filled({ combo: x.modules.join(' + '), price_rm: Number(x.price) || '' })), asked_by: r.by, asked_on: dayOf(r.created),
        })),
        ...(a.request && found[0]!.status === 'completed' ? { brief_for_procurement: exportText(found[0]!, { showroomName: at(s, found[0]!.showroomId), replaceItem: old(found[0]!) }) } : {}),
      };
    },
  }),
  read({
    ...common, name: 'marketing_choices', title: 'See what a display or launch can be', forChanges: true,
    about: 'What the Marketing forms offer: compartments, sofa accessories, fabrics, colours, seats, legs, divans, sizes, and the sofa categories with their functions.',
    args: { category: categoryArg, product: words(200, 'A product in the Catalog: only what it comes in').optional(), fabric: words(120, 'A fabric series: its colours too').optional() },
    run: async (k, a) => {
      const [s, l] = await Promise.all([stateOf(k), listsOf(k)]);
      const m = a.product ? pickModel(l, a.product, a.category) : undefined;
      const has = displayLists(l, a.category, m);
      const offered = fabricsFor(l, m?.allowed);
      const coloursIn = (label: string) => offered.colours.filter((c) => c.seriesId === offered.series.find((x) => x.label === label)?.id).map((c) => (c.label === c.code ? c.code : `${c.code}: ${c.label}`));
      const [sofa, bed] = [a.category === 'sofa', a.category === 'bedframe'];
      const GOES: Record<SofaAccessoryRole, string> = { back: 'On the back', 'back-support': 'Behind a back cushion', lumbar: 'On the seat, in front of the back', arm: 'On an end without an arm' };
      return filled({
        products: m ? undefined : l.models[a.category].map((x) => x.name),
        ...(sofa ? {
          compartments: l.compartments.map((c) => { const i = moduleInfo(c, l.labelOf(c)); return `${c}: ${[i.label.replace(/^[^·]+· /, ''), i.dim].filter(Boolean).join(', ')}`; }),
          sofa_accessories: [...l.accessories.values()].map((o) => ({ name: o.name, code: o.code, goes: GOES[o.role] })), seat_sizes: has.seats,
          sofa_categories: s.sofaOptions.map((c) => ({ category: c.name, functions: c.functions.map((f) => f.name) })),
        } : {}),
        ...(sofa || bed ? {
          fabrics: has.fabricSeries, leg_heights: has.legs,
          colours: a.fabric ? coloursIn(fabricAsked(l, m, { fabric: '', colour: '' }, { fabric: a.fabric }).fabric) : undefined,
        } : {}),
        divan_heights: bed ? has.divans : undefined, sizes: bed || a.category === 'mattress' ? has.sizes : undefined,
      });
    },
  }),
  read({
    ...common, name: 'showroom_picture', title: 'Look at a floor plan or a showroom photo',
    about: 'Shows the floor plan of a showroom, the photos of a piece on display, or the photo of a product on the launch board.',
    args: {
      floor_plan_of: words(80, 'A showroom: its floor plan').optional(), display: words(200, 'A piece on display, by its name or id: its photos').optional(),
      launch_request: words(200, 'A launch request, by its model name, supplier code or id: its photo').optional(), showroom: whereArg,
    },
    run: async (k, a) => {
      if ([a.floor_plan_of, a.display, a.launch_request].filter(Boolean).length !== 1) throw new Refusal('Say one thing to look at: floor_plan_of, display or launch_request.');
      const s = await stateOf(k);
      if (a.floor_plan_of) {
        const x = pickShowroom(s, a.floor_plan_of);
        if (!s.floorplans.some((f) => f.venueId === x.id)) throw new Refusal(`${x.name} has no floor plan yet.`);
        const { floorplan } = await k.get<{ floorplan: SavedPhoto }>(`/marketing/floorplans/${x.id}`);
        return new WithPictures({ floor_plan_of: showroomLabel(x) }, [shown(floorplan, 'floor plan')]);
      }
      const said = (p: SavedPhoto): string => (p.match === 'exact' ? 'Exact: the same sofa' : p.match === 'non_exact' ? `Non-exact: ${p.note || 'details differ'}` : 'Not said whether it is Exact');
      if (a.launch_request) {
        const r = pickRequest(s, a.launch_request, a.showroom);
        const p = r.photoAt ? await requestPhoto(k, r.id!) : null;
        if (!p) throw new Refusal(`${called(r)} has no photo yet.`);
        return new WithPictures({ launch_request: called(r), photo: said(p) }, [shown(p, 'photo')]);
      }
      const d = pickPiece(s, a.display!, a.showroom);
      const from = d.type === 'sofa' ? photoSourceOf({ kind: 'display', item: d }) : null;
      const [own, first] = await Promise.all([d.ownPhotoAt ? savedPhoto(k, `/marketing/displays/${d.id}/photo`) : null, from ? requestPhoto(k, from.requestId) : null]);
      if (!own && !first) throw new Refusal(`${d.name} has no photo of its own.${d.modelId && d.type !== 'sofa' ? ' see_photo shows the one of the product.' : ''}`);
      return new WithPictures(
        { piece: `${d.name} at ${at(s, d.venueId)}`, photos: [...(own ? ['Taken of this piece'] : []), ...(first ? [`From its launch request. ${said(first)}`] : [])] },
        [...(own ? [shown(own, 'photo')] : []), ...(first ? [shown(first, 'launch photo')] : [])],
      );
    },
  }),

  change({
    ...common, name: 'save_showroom', title: 'Add or edit a showroom',
    about: 'Adds a showroom to the Marketing list, changes its name or area, or puts in its floor plan.',
    args: {
      showroom: words(80, 'The showroom to change. Leave out to add one').optional(), name: name('Its name, or its new name', 80).optional(), area: words(120, 'Where it is, e.g. "Petaling Jaya, Selangor"').optional(),
      floor_plan_file: fileArg('A picture of its floor plan'),
    },
    plan: async (k, a) => {
      const s = await stateOf(k);
      const was = a.showroom ? pickShowroom(s, a.showroom) : null;
      const now = { name: a.name ?? was?.name ?? '', area: a.area ?? was?.area ?? '' };
      if (!now.name) throw new Refusal('Say the name of the new showroom.');
      if (s.showrooms.some((x) => x.id !== was?.id && same(x.name, now.name))) throw new Refusal(`There is already a showroom called ${now.name}.`);
      const renamed = !was || now.name !== was.name || now.area !== was.area;
      const plan = a.floor_plan_file ? await pictureOf(k, a.floor_plan_file) : null;
      const had = s.floorplans.find((f) => f.venueId === was?.id);
      return {
        title: was ? `Change ${was.name}` : `Add the showroom ${now.name}`,
        lines: mustChange([{ what: 'Name', from: was?.name ?? '', to: now.name }, { what: 'Area', from: was?.area ?? '', to: now.area }, ...(plan ? [{ what: 'Floor plan', from: had ? `${had.fileName || 'A floor plan'}, of ${dayOf(had.updatedAt)}` : '', to: `New: ${plan.fileName}` }] : [])]),
        run: async (d) => {
          const save = <T>(method: Call['method'], path: string, body: unknown) => d.send<T>({ method, path: `/marketing/${path}`, body });
          const id = was?.id ?? (await save<{ showroom: ShowroomOption }>('POST', 'showrooms', now)).showroom.id;
          if (was && renamed) await save('PATCH', `showrooms/${id}`, now);
          if (!plan) return;
          if (renamed) d.did(`${now.name} is saved`);
          await save('PUT', `floorplans/${id}`, plan);
        },
      };
    },
  }),
  change({
    ...common, name: 'add_display', title: 'Add a piece on display',
    about: 'Records a piece on a showroom\'s floor: a product in the Catalog with how it is made, or a copy of another piece or of a product on the launch board.',
    hint: 'Ask how it is made: a sofa needs its layout, and has a seat size, fabric, colour and leg height. marketing_choices lists what may be chosen.',
    args: {
      showroom: name('The showroom it stands at', 80), product: words(200, 'The product, by its name or code in the Catalog').optional(), category: categoryArg.optional().describe('When two products share the name'),
      copy_of: words(200, 'Instead of a product: a piece on display or a launch request, by its name or id. What else is said here changes the copy').optional(), ...pieceShape,
    },
    plan: async (k, a) => {
      const s = await stateOf(k);
      const x = pickShowroom(s, a.showroom);
      if (!a.product === !a.copy_of) throw new Refusal('Say a product, or what it is a copy of.');
      let start: DisplayItem;
      if (a.copy_of) {
        const src = sourceOf(s, a.copy_of, a.category ? [a.category] : categoryArg.options);
        const copy = displayCopyFrom(src);
        const live = copy.modelId ? (await listsOf(k)).models[copy.type].find((m) => m.id === copy.modelId) : undefined;
        start = { ...blankPiece(x.id, copy.type), ...copy, ...(live ? identity(live) : {}) };
      } else {
        const l = await listsOf(k);
        const m = pickModel(l, a.product!, a.category);
        const has = displayLists(l, m.type, m);
        // Where it comes in one only, that is the one.
        const single = (list: string[]): string => (list.length === 1 ? list[0]! : '');
        const fabric = single(has.fabricSeries);
        start = { ...blankPiece(x.id, m.type), ...identity(m), fabric, colour: single(has.coloursOf(fabric)), leg: single(has.legs), seat: single(has.seats), divan: single(has.divans), size: single(has.sizes) };
      }
      const [now, photo] = await Promise.all([asPiece(k, start, a), a.photo_file ? pictureOf(k, a.photo_file) : null]);
      if (now.type === 'sofa' && !now.modules.length) throw new Refusal(`Say the layout of ${now.name}: its compartments from left to right, or one of its Quick Picks.`);
      return {
        title: `Add ${now.name} on display at ${showroomLabel(x)}`, lines: changed(compared([], pieceSaid(s, now, photo))).filter((l) => l.to !== AS_LAID_OUT), note: leftOpen(s, now) || undefined,
        calls: [{ method: 'POST', path: '/marketing/displays', body: newPiece(now, photo) }],
      };
    },
  }),
  change({
    ...common, name: 'edit_display', title: 'Change a piece on display',
    about: 'Changes one piece on a showroom floor: what it is, how it is made, its remarks, photo, quantity, or the size written on its diagram.',
    hint: 'Send only what changes. marketing_choices lists what may be chosen. To take it to another showroom, use move_display.',
    args: { display_id: name('The piece: the id showroom_displays gives, or its name'), showroom: whereArg, product: words(200, 'Another product in the Catalog that it is instead').optional(), ...pieceShape },
    plan: async (k, a) => {
      const s = await stateOf(k);
      const was = pickPiece(s, a.display_id, a.showroom);
      const m = a.product ? pickModel(await listsOf(k), a.product, was.type) : null;
      const [now, photo] = await Promise.all([asPiece(k, { ...was, ...(m ? identity(m) : {}) }, a), a.photo_file ? pictureOf(k, a.photo_file) : null]);
      if (m) {
        const l = await listsOf(k);
        const has = displayLists(l, was.type, m);
        const lost = ([['Fabric', now.fabric, has.fabricSeries], ['Colour', now.colour, has.fabricSeries.includes(now.fabric) ? has.coloursOf(now.fabric) : [now.colour]], ['Leg height', now.leg, has.legs], ['Seat size', now.seat, has.seats], ['Divan height', now.divan, has.divans], ['Size', now.size, has.sizes]] as Array<[string, string, string[]]>)
          .filter(([what, v, list]) => v && !list.includes(v) && madeSaid(s, now).some(([w]) => w === what));
        if (lost.length) throw new Refusal(`${m.name} does not come in ${lost.map(([what, v]) => `${what.toLowerCase()} ${v}`).join(', ')}. Say these too: ${lost.map(([what, , list]) => `${what.toLowerCase()} (${list.slice(0, 30).join(', ')})`).join('; ')}.`);
      }
      const keys = [...(['modelId', 'name', 'code', 'photoUrl', 'remarks'] as const), ...EDITS[was.type]].filter((x) => JSON.stringify(now[x] ?? null) !== JSON.stringify(was[x] ?? null));
      // The two sides of the diagram are saved together.
      const pair = keys.some((x) => x === 'dimsWidthCm' || x === 'dimsDepthCm') ? (['dimsWidthCm', 'dimsDepthCm'] as const) : [];
      return {
        title: `Change ${was.name} on display at ${at(s, was.venueId)}`, lines: mustChange([...compared(pieceSaid(s, was), pieceSaid(s, now, photo)), ...relaid(was, now, a.layout)]),
        calls: [{ method: 'PATCH', path: `/marketing/displays/${was.id}`, body: { ...only(now, [...new Set([...keys, ...pair])]), ...(photo ? { ownPhoto: photo } : {}) } }],
      };
    },
  }),
  change({
    ...common, name: 'move_display', title: 'Move a piece to another showroom',
    about: 'Takes a piece on display to another showroom, with its photo, remarks and diagram size.',
    args: { display: name('The piece, by its name or the id showroom_displays gives'), showroom: whereArg, to: name('The showroom it goes to', 80) },
    plan: async (k, a) => {
      const s = await stateOf(k);
      const d = pickPiece(s, a.display, a.showroom);
      const to = pickShowroom(s, a.to);
      if (to.id === d.venueId) throw new Refusal(`${d.name} is at ${to.name} already.`);
      const saved = d.ownPhotoAt ? await savedPhoto(k, `/marketing/displays/${d.id}/photo`) : null;
      const photo = saved && preparedFromDataUrl(saved.dataUrl, saved.fileName);
      if (d.ownPhotoAt && !photo) throw new Refusal('Its photo cannot be read, so it would be lost on the way. Take the photo off first, or move it in the POS.');
      return {
        title: `Move ${d.name} to ${showroomLabel(to)}`, lines: [{ what: `${d.name}, ${specOf(d)}`, from: `On display at ${at(s, d.venueId)}`, to: `On display at ${showroomLabel(to)}` }], note: waitingFor(s, d) || undefined,
        run: async (r) => {
          await r.send({ method: 'POST', path: '/marketing/displays', body: newPiece({ ...d, venueId: to.id }, photo) });
          r.did(`${d.name} is on display at ${to.name}`);
          await r.send({ method: 'DELETE', path: `/marketing/displays/${d.id}` });
        },
      };
    },
  }),

  change({
    ...common, name: 'add_launch_request', title: 'Request a new product',
    about: 'Files a new product for one showroom or several, to be added there or to take the place of a piece on display. One request is filed for each showroom.',
    hint: 'To save it at all it needs the supplier code, and a sofa also its size, category, function and a photo that is said to be Exact or Non-exact: get the photo with upload_link. The rest may come later, with edit_launch_request. For a model going to more showrooms, copy_of takes all but the showroom.',
    args: {
      category: z.enum(REQUESTED).optional().describe('Needed unless it is a copy'), copy_of: words(200, 'A piece on display or a launch request to copy, by its name or id. What else is said here changes the copy').optional(),
      showrooms: z.array(z.object({ showroom: name('A showroom', 80), replaces: words(200, 'With Replace: the piece it takes the place of there, by its name or id').optional() }).strict()).min(1).max(20), action: actionArg, ...requestShape,
    },
    plan: async (k, a) => {
      const s = await stateOf(k);
      if (!a.category && !a.copy_of) throw new Refusal('Say the category: sofa, mattress or bedframe.');
      const blank: LaunchRequest = { ...blankRequest('', ''), type: a.category ?? 'sofa' };
      const start = a.copy_of ? await copied(k, s, blank, a.copy_of, a.category ? [a.category] : REQUESTED, !a.photo_file) : blank;
      const action = ACTION[a.action];
      if (action === 'add' && a.showrooms.some((x) => x.replaces)) throw new Refusal('With Add nothing is taken away. To take the place of a piece, use Replace.');
      const asked = a.showrooms.map((x) => ({ id: pickShowroom(s, x.showroom).id, replaces: x.replaces }));
      if (new Set(asked.map((x) => x.id)).size < asked.length) throw new Refusal('A showroom is in the list twice.');
      const r: LaunchRequest = {
        ...await asRequest(k, s, start, a), action, ...destinationFields(asked.map((x) => ({ showroomId: x.id, replaceId: action === 'replace' ? replacedAt(s, start.type, x.id, x.replaces, null, true) : null }))),
      };
      const status = a.complete ? 'completed' : 'pending';
      maySave(r, status);
      if (r.photoUpload && (r.photoUpload.dataB64.length * 3) / 4 * asked.length > 4 * MOST) throw new Refusal(`This photo is too large to file for ${asked.length} showrooms at once. Choose fewer showrooms, or a smaller photo.`);
      return {
        title: `Request a new ${kindOf(r.type)}: ${called(r)}`, lines: changed(compared([], requestSaid(s, r, STAGE[status]))),
        note: [asked.length > 1 ? 'One request is filed for each showroom, so that each can arrive on its own.' : '', stillToFill(r, status)].filter(Boolean).join(' ') || undefined,
        calls: [{ method: 'POST', path: '/marketing/requests', body: requestBody(r, status) }],
      };
    },
  }),
  change({
    ...common, name: 'edit_launch_request', title: 'Fill in or change a launch request',
    about: 'Fills in what a new product on the launch board still needs, changes it, or moves it between Pending Info and Completed Info.',
    hint: 'Send only what changes; launch_requests says what is still to fill. combo_prices is the whole price list each time.',
    args: {
      request: name('The request, by its model name, supplier code or id'), at_showroom: words(80, 'The showroom it is for, when several requests match').optional(), showroom: words(80, 'Send it to this showroom instead').optional(),
      action: actionArg.optional(), replaces: words(200, 'With Replace: the piece it takes the place of, by its name or id').optional(), category: z.enum(REQUESTED).optional().describe('Only to turn it into another category'),
      copy_of: words(200, 'Fill it from this piece on display or launch request, by its name or id').optional(), ...requestShape,
    },
    plan: async (k, a) => {
      const s = await stateOf(k);
      const was = pickRequest(s, a.request, a.at_showroom);
      const [action, showroomId] = [a.action ? ACTION[a.action] : was.action, a.showroom ? pickShowroom(s, a.showroom).id : was.showroomId];
      if (a.replaces && action !== 'replace') throw new Refusal('It is set to Add, so nothing is taken away. To take the place of a piece, use Replace.');
      const start = a.copy_of ? await copied(k, s, was, a.copy_of, a.category ? [a.category] : REQUESTED, !a.photo_file) : turned(was, a.category ?? was.type);
      const asksWhere = !!(a.action || a.showroom || a.replaces) || start.type !== was.type;
      const r: LaunchRequest = { ...await asRequest(k, s, start, a), action, showroomId, replaceId: action === 'replace' ? replacedAt(s, start.type, showroomId, a.replaces, was.replaceId, asksWhere) : null };
      const status = a.complete === undefined ? was.status : a.complete ? 'completed' : 'pending';
      const lines = mustChange([...compared(requestSaid(s, was, STAGE[was.status]), requestSaid(s, r, STAGE[status])), ...relaid(was, r, a.layout)]);
      maySave(r, status);
      return { title: `Change the launch request ${called(was)} for ${at(s, was.showroomId)}`, lines, note: stillToFill(r, status) || undefined, calls: [{ method: 'PUT', path: `/marketing/requests/${was.id}`, body: requestBody(r, status) }] };
    },
  }),
  change({
    ...common, name: 'arrive_launch_request', title: 'Mark a new product as arrived',
    about: 'Puts a completed launch request on display at its showroom, and takes off the piece it replaces.',
    args: { request: name('The request, by its model name, supplier code or id'), showroom: words(80, 'The showroom it is for, when several requests match').optional() },
    plan: async (k, a) => {
      const s = await stateOf(k);
      const r = pickRequest(s, a.request, a.showroom);
      if (r.status !== 'completed') { const open = missingOf(r); throw new Refusal(`Only a request in Completed Info can arrive. ${open.length ? `${called(r)} still needs: ${open.join(', ')}.` : `${called(r)} has everything, so complete it with edit_launch_request first.`}`); }
      const old = r.action === 'replace' ? s.displays.find((d) => d.id === r.replaceId) : undefined;
      return {
        title: `Put ${called(r)} on display at ${at(s, r.showroomId)}`,
        lines: [{ what: called(r), from: 'On its way', to: `On display at ${at(s, r.showroomId)}` }, ...(old ? [{ what: `${old.name}, ${specOf(old)}`, from: 'On display', to: 'Taken off display' }] : [])],
        calls: [{ method: 'POST', path: `/marketing/requests/${r.id}/arrive` }],
      };
    },
  }),
  change({
    ...common, name: 'save_sofa_category', title: 'Add or edit a sofa category',
    about: 'Keeps the sofa categories a new product may be, and the functions under each: adds or renames a category, and adds, renames or takes off its functions.',
    args: {
      category: words(60, 'The category to change. Leave out to add one').optional(), name: name('Its name, or its new name', 60).optional(), add_functions: z.array(name('A function', 60)).max(40).optional(),
      rename_functions: z.array(z.object({ from: name('The function now', 60), to: name('Its new name', 60) }).strict()).max(40).optional(), remove_functions: z.array(name('A function', 60)).max(40).optional(),
    },
    plan: async (k, a) => {
      const s = await stateOf(k);
      const was = a.category ? pick(s.sofaOptions, a.category, (c) => [c.name, c.id], 'sofa category') : null;
      const newName = a.name ?? was?.name;
      if (!newName) throw new Refusal('Say the name of the new category.');
      if (!was && (a.rename_functions?.length || a.remove_functions?.length)) throw new Refusal('A new category has no functions yet. Say which category to change.');
      if (s.sofaOptions.some((c) => c.id !== was?.id && same(c.name, newName))) throw new Refusal(`There is already a category called ${newName}.`);
      const own = (asked: string) => pick(was!.functions, asked, (f) => [f.name], `function of ${was!.name}`).id;
      const gone = new Set((a.remove_functions ?? []).map(own));
      const renamed = new Map((a.rename_functions ?? []).map((x) => [own(x.from), x.to]));
      const functions: Array<{ id?: string; name: string }> = [
        ...(was?.functions ?? []).filter((f) => !gone.has(f.id)).map((f) => ({ id: f.id, name: renamed.get(f.id) ?? f.name })), ...(a.add_functions ?? []).map((x) => ({ name: x })),
      ];
      const twice = functions.find((f, i) => functions.findIndex((o) => same(o.name, f.name)) !== i);
      if (twice) throw new Refusal(`${twice.name} is on the list twice.`);
      if (functions.length > 40) throw new Refusal('A category has 40 functions at most.');
      const list = (fs: Array<{ name: string }> | undefined): string => (fs ?? []).map((f) => f.name).join(', ');
      return {
        title: was ? `Change the sofa category ${was.name}` : `Add the sofa category ${newName}`, lines: mustChange([{ what: 'Name', from: was?.name ?? '', to: newName }, { what: 'Functions', from: list(was?.functions), to: list(functions) }]),
        note: [was ? 'Requests already saved keep what they say.' : '', functions.length ? '' : 'A sofa request cannot be saved under it until it has a function.'].filter(Boolean).join(' ') || undefined,
        calls: [{ method: was ? 'PUT' : 'POST', path: `/marketing/sofa-categories${was ? `/${was.id}` : ''}`, body: { name: newName, functions } }],
      };
    },
  }),
  change({
    ...common, name: 'remove_from_marketing', title: 'Remove something from Marketing', removes: true,
    about: 'Takes a piece off display, deletes a launch request, or removes a showroom, a floor plan, the photo of a piece, or a sofa category.',
    args: {
      what: z.enum(['piece on display', 'launch request', 'showroom', 'floor plan', 'photo of a piece', 'sofa category']), which: name('Its name, or its id. For a floor plan: the showroom'), showroom: whereArg,
    },
    plan: async (k, a) => {
      const s = await stateOf(k);
      const gone = (title: string, line: Line, call: Pick<Call, 'method' | 'path'> & { body?: unknown }, note?: string) => ({ title, lines: [line], note: note || undefined, calls: [call as Call] });
      if (a.what === 'piece on display' || a.what === 'photo of a piece') {
        const d = pickPiece(s, a.which, a.showroom);
        const path = `/marketing/displays/${d.id}`;
        if (a.what === 'piece on display') return gone(`Take ${d.name} off display at ${at(s, d.venueId)}`, { what: d.name, from: specOf(d), to: 'Not on display' }, { method: 'DELETE', path }, waitingFor(s, d));
        if (!d.ownPhotoAt) throw new Refusal(`${d.name} has no photo of its own.`);
        return gone(`Remove the photo of ${d.name} at ${at(s, d.venueId)}`, { what: 'Photo', from: 'A photo', to: '' }, { method: 'PATCH', path, body: { ownPhoto: null } });
      }
      if (a.what === 'launch request') {
        const r = pickRequest(s, a.which, a.showroom);
        return gone(`Delete the launch request ${called(r)} for ${at(s, r.showroomId)}`, { what: `${called(r)}, ${kindOf(r.type)}`, from: STAGE[r.status], to: 'Deleted' }, { method: 'DELETE', path: `/marketing/requests/${r.id}` }, 'Nothing changes on the showroom display.');
      }
      if (a.what === 'sofa category') {
        const c = pick(s.sofaOptions, a.which, (x) => [x.name, x.id], 'sofa category');
        return gone(`Remove the sofa category ${c.name}`, { what: c.name, from: c.functions.map((f) => f.name).join(', ') || 'No functions', to: 'Off the New product form' }, { method: 'DELETE', path: `/marketing/sofa-options/${c.id}` }, 'Requests already saved keep what they say.');
      }
      const x = pickShowroom(s, a.which);
      if (a.what === 'floor plan') {
        const f = s.floorplans.find((o) => o.venueId === x.id);
        if (!f) throw new Refusal(`${x.name} has no floor plan.`);
        return gone(`Remove the floor plan of ${showroomLabel(x)}`, { what: 'Floor plan', from: `${f.fileName || 'A floor plan'}, of ${dayOf(f.updatedAt)}`, to: '' }, { method: 'DELETE', path: `/marketing/floorplans/${x.id}` });
      }
      const [pieces, open] = [s.displays.filter((d) => d.venueId === x.id).length, s.requests.filter((r) => r.showroomId === x.id).length];
      if (pieces || open) throw new Refusal(`To remove ${x.name}, first clear its ${[pieces ? `${pieces} piece${pieces > 1 ? 's' : ''} on display` : '', open ? `${open} open launch request${open > 1 ? 's' : ''}` : ''].filter(Boolean).join(' and ')}.`);
      return gone(`Remove ${showroomLabel(x)}`, { what: x.name, from: 'On the showroom list', to: 'Off the list' }, { method: 'DELETE', path: `/marketing/showrooms/${x.id}` }, 'Nothing is deleted: it stays on record.');
    },
  }),
];
