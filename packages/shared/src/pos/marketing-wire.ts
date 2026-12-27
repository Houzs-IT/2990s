// ----------------------------------------------------------------------------
// What the Marketing section sends to 2990's own API (apps/api/src/routes/marketing.ts) and
// reads from it. Pure, so that the POS's screens (lib/marketing-api.ts) and the AI Connector
// (owner 2026-12-25) read the same record and save the same thing.
// ----------------------------------------------------------------------------

import { cmOf, destinationsOf, partsFor } from './marketing-model';
import type {
  ComboRow, Destination, DisplayItem, DisplayType, LaunchRequest, PhotoMatch, PreparedImage, RequestAction, RequestStatus, RequestType, SofaLayout, SofaPieces,
} from './marketing-model';

/** A showroom on the Marketing list. `area` is free text ('Petaling Jaya,
 *  Selangor'), printed under the name; '' when not given. */
export interface ShowroomOption { id: string; name: string; area: string }

export interface WireDisplay {
  id: string; venueId: string; type: string; modelId: string | null; name: string; code: string;
  photoUrl: string | null; isNew: boolean; fabric: string; colour: string; leg: string; seat: string;
  modules: string[]; size: string; height: string; divan: string; gap: string; qty: number;
  lengthCm?: number | null; widthCm?: number | null; sofaCategory?: string; sofaFunction?: string;
  sourceRequestId?: string | null; photoAt?: string | null; layout?: SofaLayout | null; accessories?: SofaPieces | null;
  remarks?: string; dimsWidthCm?: number | null; dimsDepthCm?: number | null; ownPhotoAt?: string | null;
  lengthParts?: number[] | null; depthParts?: number[] | null; lengthShowParts?: boolean;
}

export interface WireRequest {
  id: string; type: string; status: string; supplierCode: string; model: string; fabric: string;
  colour: string; leg: string; seat: string; size: string; height: string; divan: string; gap: string;
  modules: string[]; rows: Array<{ modules: string[]; price: number | null; layout?: SofaLayout | null; accessories?: SofaPieces | null }>; venueId: string;
  action: string; replaceId: string | null; by: string; byRole: string; createdAt: string;
  lengthCm?: number | null; widthCm?: number | null; sofaCategory?: string; sofaFunction?: string;
  photoMatch?: string; photoNote?: string; photoAt?: string | null; layout?: SofaLayout | null;
  accessories?: SofaPieces | null; lengthShowParts?: boolean;
  lengthParts?: number[] | null; depthParts?: number[] | null;
}

export interface FloorplanMeta { venueId: string; updatedAt: string; fileName: string }

/** One sofa category and the functions under it — Marketing's own lists
 *  (Maintenance), in the order they were added. */
export interface SofaCategoryOption {
  id: string;
  name: string;
  functions: Array<{ id: string; name: string }>;
}

export interface MarketingState {
  /** Sorted by name, as the rail and the request form list them. */
  showrooms: ShowroomOption[];
  displays: DisplayItem[];
  requests: LaunchRequest[];
  floorplans: FloorplanMeta[];
  sofaOptions: SofaCategoryOption[];
}

export const asMatch = (v: string | undefined): PhotoMatch => (v === 'exact' || v === 'non_exact' ? v : '');

export const toDisplay = (w: WireDisplay): DisplayItem => ({
  id: w.id, venueId: w.venueId, type: w.type as DisplayType, modelId: w.modelId, name: w.name, code: w.code,
  photoUrl: w.photoUrl, isNew: w.isNew, fabric: w.fabric, colour: w.colour, leg: w.leg, seat: w.seat,
  modules: w.modules ?? [], size: w.size, height: w.height, divan: w.divan, gap: w.gap, qty: w.qty || 1,
  lengthCm: w.lengthCm ?? null, widthCm: w.widthCm ?? null, sofaCategory: w.sofaCategory ?? '',
  sofaFunction: w.sofaFunction ?? '', sourceRequestId: w.sourceRequestId ?? null, photoAt: w.photoAt ?? null,
  layout: w.layout ?? null, accessories: w.accessories ?? null, remarks: w.remarks ?? '', dimsWidthCm: w.dimsWidthCm ?? null,
  dimsDepthCm: w.dimsDepthCm ?? null, ownPhotoAt: w.ownPhotoAt ?? null, lengthShowParts: w.lengthShowParts === true,
  lengthParts: w.lengthParts?.length ? w.lengthParts : null,
  depthParts: w.depthParts?.length ? w.depthParts : null,
});

export const toRequest = (w: WireRequest): LaunchRequest => ({
  id: w.id, type: w.type as RequestType, status: w.status as RequestStatus, supplierCode: w.supplierCode,
  model: w.model, fabric: w.fabric, colour: w.colour, leg: w.leg, seat: w.seat, size: w.size, height: w.height,
  divan: w.divan, gap: w.gap, modules: w.modules ?? [], layout: w.layout ?? null, accessories: w.accessories ?? null,
  lengthCm: w.lengthCm == null ? '' : String(w.lengthCm), widthCm: w.widthCm == null ? '' : String(w.widthCm),
  sofaCategory: w.sofaCategory ?? '', sofaFunction: w.sofaFunction ?? '', lengthShowParts: w.lengthShowParts === true,
  lengthParts: w.lengthParts?.length ? w.lengthParts.map(String) : null,
  depthParts: w.depthParts?.length ? w.depthParts.map(String) : null,
  photoAt: w.photoAt ?? null, photoUpload: null, photoMatch: asMatch(w.photoMatch), photoNote: w.photoNote ?? '',
  rows: (w.rows ?? []).map((r) => ({ modules: r.modules ?? [], price: r.price == null ? '' : String(r.price), layout: r.layout ?? null, accessories: r.accessories ?? null })),
  showroomId: w.venueId, action: w.action as RequestAction, replaceId: w.replaceId, by: w.by, byRole: w.byRole,
  created: w.createdAt,
});

/** What GET /marketing/state answers. */
export interface WireState {
  showrooms: ShowroomOption[]; displays: WireDisplay[]; requests: WireRequest[]; floorplans: FloorplanMeta[]; sofaOptions?: SofaCategoryOption[];
}
export const marketingStateOf = (body: WireState): MarketingState => ({
  showrooms: (body.showrooms ?? [])
    .map((x) => ({ id: String(x.id), name: String(x.name ?? ''), area: String(x.area ?? '') }))
    .sort((a, b) => a.name.localeCompare(b.name)),
  displays: (body.displays ?? []).map(toDisplay),
  requests: (body.requests ?? []).map(toRequest),
  floorplans: body.floorplans ?? [],
  sofaOptions: (body.sofaOptions ?? []).map((c) => ({
    id: String(c.id), name: String(c.name ?? ''),
    functions: (c.functions ?? []).map((f) => ({ id: String(f.id), name: String(f.name ?? '') })),
  })),
});

/** The typed price as the wire wants it: a number, or null while blank. */
const priceOut = (r: ComboRow): number | null => {
  const t = r.price.trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

/** Pieces travel only with the layout they hang on; none = null. */
export const piecesOut = (layout: SofaLayout | null | undefined, p: SofaPieces | null | undefined): SofaPieces | null =>
  (layout?.length && p?.length ? p : null);

/** Where the request goes, as the wire wants it. One showroom travels as
 *  `venueId` + `replaceId`, as it always has. A NEW request for several (owner
 *  2026-11-12) names each in `destinations` instead, and the API files one
 *  request per showroom, all of them or none. It sends no `venueId` then, on
 *  purpose: an API from before this would file the first showroom alone and
 *  say it saved — without one, it refuses the save instead. */
const destinationBody = (d: LaunchRequest) => {
  const replaceOf = (x: Destination) => (d.action === 'replace' ? x.replaceId : null);
  const to = d.id ? [] : destinationsOf(d);
  return to.length > 1
    ? { destinations: to.map((x) => ({ venueId: x.showroomId, replaceId: replaceOf(x) })) }
    : { venueId: d.showroomId, replaceId: replaceOf(d) };
};

export const requestBody = (d: LaunchRequest, status: RequestStatus) => ({
  type: d.type, status, supplierCode: d.supplierCode, model: d.model, fabric: d.fabric, colour: d.colour,
  leg: d.leg, seat: d.seat, size: d.size, height: d.height, divan: d.divan, gap: d.gap, modules: d.modules,
  layout: d.layout && d.layout.length ? d.layout : null,
  accessories: piecesOut(d.layout, d.accessories),
  lengthCm: cmOf(d.lengthCm), widthCm: cmOf(d.widthCm), sofaCategory: d.sofaCategory, sofaFunction: d.sofaFunction,
  lengthShowParts: d.type === 'sofa' && !!d.lengthShowParts,
  // Typed by component: sent only while they add up to the size typed.
  lengthParts: d.type === 'sofa' ? partsFor(d.lengthParts, d.lengthCm) : null,
  depthParts: d.type === 'sofa' ? partsFor(d.depthParts, d.widthCm) : null,
  photoMatch: d.photoMatch, photoNote: d.photoMatch === 'non_exact' ? d.photoNote.trim() : '',
  // Only a newly picked photo travels; leaving it out keeps the saved one. A
  // sofa's only — a mattress or bed frame form has no photo.
  ...(d.type === 'sofa' && d.photoUpload ? { photo: d.photoUpload } : {}),
  rows: d.rows.map((r) => ({ modules: r.modules, price: priceOut(r), layout: r.layout && r.layout.length ? r.layout : null, accessories: piecesOut(r.layout, r.accessories) })),
  action: d.action, ...destinationBody(d),
});

export interface NewDisplay {
  venueId: string; type: DisplayType; modelId: string | null; name: string; code: string; photoUrl: string | null;
  fabric?: string; colour?: string; leg?: string; seat?: string; modules?: string[]; layout?: SofaLayout | null;
  accessories?: SofaPieces | null;
  size?: string; height?: string; divan?: string; gap?: string; qty?: number;
  /** A copy of a new product (Duplicate): what Arrive would have carried, and
   *  the launch request it came from. */
  lengthCm?: number | null; widthCm?: number | null; sofaCategory?: string; sofaFunction?: string;
  sourceRequestId?: string | null;
  remarks?: string;
  /** The diagram's own W x D and its parts (0222 / 0224 / 0225), typed in the form. */
  dimsWidthCm?: number | null; dimsDepthCm?: number | null;
  lengthParts?: number[] | null; depthParts?: number[] | null; lengthShowParts?: boolean;
  /** A photo attached by hand (PNG / JPG, downscaled by preparePhoto). */
  ownPhoto?: PreparedImage;
}

/** An edit of a piece on the floor: only the fields sent change. The showroom,
 *  the type and what a new product carried stay as saved. `ownPhoto: null`
 *  takes its photo off. */
export type DisplayEdit = Partial<Omit<NewDisplay, 'venueId' | 'type' | 'lengthCm' | 'widthCm' | 'sofaCategory' | 'sofaFunction' | 'sourceRequestId' | 'ownPhoto'>> & {
  dimsWidthCm?: number | null; dimsDepthCm?: number | null; ownPhoto?: PreparedImage | null;
  /** 0224: the diagram width typed as parts; they add up to it (the API checks). null clears them. */
  lengthParts?: number[] | null;
  /** 0225: the diagram depth as parts, the same way. */
  depthParts?: number[] | null;
  lengthShowParts?: boolean;
};
