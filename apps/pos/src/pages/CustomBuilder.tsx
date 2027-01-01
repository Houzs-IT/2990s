import { Fragment, useEffect, useMemo, useRef, useState, useCallback, type CSSProperties, type Dispatch, type KeyboardEvent, type PointerEvent, type ReactNode, type SetStateAction } from 'react';
import { createPortal } from 'react-dom';
import { Trash2, RotateCw, Eraser, Maximize2, Minimize2, Plus, SlidersHorizontal, Palette } from 'lucide-react';
import { Button, IconButton, PriceTag } from '@2990s/design-system';
import { fmtRM, fabricTierAddon, resolveFabricTierOverride, type FabricTier } from '@2990s/shared';
import {
  ORDINARY_SOFA_TIER,
  SOFA_MODULES,
  findModule,
  representativeArtCode,
  moduleFootprint,
  cellBbox,
  cellDepth,
  cellsBbox,
  mixedSizeKey,
  centerCellsWithin,
  groupSofas,
  analyzeSofa,
  computeSofaPrice,
  detectBundle,
  findSnap,
  hasArmConflict,
  reclinerEligible,
  isAccessoryModule,
  isWideArmSeat,
  normalizeCompartmentCode,
  orderSofaCellsLeftToRight,
  summarizeSofaCells,
  headrestBackTarget,
  headrestSeatRect,
  type Bbox,
  type Cell,
  type Depth,
  type Rot,
  type SofaModuleSpec,
  type SofaProductPricing,
} from '@2990s/shared';
import { buildSeamlessRun, renderSeamlessSofa, renderSeamlessGroup, isDrawnAsGroup, isFunctionalSeat, SOFA_BAND, SOFA_INK, type SeamlessRun } from '../lib/sofa-seamless';
import { layoutName } from '@2990s/shared/pos/start-from-home';
import { canonicalConversion, canonicalMatchesCells } from '../lib/sofa-canonical';
import { useCart, type SofaConfigSnapshot } from '../state/cart';
import { useProductFabrics, useFabricLibrary, useFabricColours, useFabricTierAddonConfig, useModelFabricTierOverrides, useCompartmentFabricTierOverrides, useCreateSofaQuickPick, type SofaCustomizerData, type ProductFabricRow, type SpecialAddonRow } from '../lib/queries';
import { useMaintainAccess } from '../lib/houzs-perms';
import { useAddPersonalQuickPick } from '../lib/personal-quick-picks';
import { isMixed, seatSizeText, settleSizes } from '../lib/sofa-mixed-sizes';
import { makeSofaQuickPickLayout, resizeModules, sofaTierExtras, type SofaQuickPickLayout } from '../lib/sofa-quick-pick-layout';
import { FabricColourPicker, type FabricSelection } from '../components/FabricColourPicker';
import { ComposerModal } from '../components/products/SofaComboTab';
import { SpecialAddonsPicker, sofaBuildCompartments, specialSelsSurchargeFor, type SpecialSel } from '../components/SpecialAddonsPicker';
import { renderCornerSofa, cornerCompositeFromCells, type CornerGeo } from '../lib/sofa-corner';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { SofaAccessoryArt } from '../components/SofaAccessoryArt';
import {
  SOFA_ACCESSORY_ROLE_LABEL,
  accessoriesStillNeeded,
  accessoriesTotalSen,
  comboAccessories,
  pricedAccessories,
  accessoryLines,
  accessoryRects,
  boundsWithArms,
  extraArmsOf,
  fmtAccessoryPrice,
  isPriced,
  moveAccessory,
  nearestSlotFor,
  nextSlotFor,
  orderHave,
  pruneAccessories,
  remapAccessories,
  unpricedAccessories,
  type AccessoryFabric,
  type PlacedAccessory,
  type SofaAccessoryOption,
  type SofaAccessoryRole,
} from '../lib/sofa-accessories';
import { completeWithoutArms } from '../lib/sofa-arms-optional';
import { splitHand, moduleNote } from '../lib/sofa-module-words';
import { describeUnsold, sofaOffer, unsoldModules, whereSold } from '../lib/sofa-offer';
import { ROOM_H_CM, ROOM_W_CM, TV_BOTTOM_MARGIN, TV_H, TV_W, addModule, moveSofa, roomOf, takeOff, turnSofa } from '../lib/sofa-room';
import { AddModuleWindow, type Tile, type TileTab } from '../components/configure/AddModuleWindow';
import { FabricOptionsWindow, Options, type OptionsTab } from '../components/configure/FabricOptionsWindow';
import { ModuleCodes } from '../components/configure/ModuleCodes';
import { RoomPill } from '../components/configure/RoomPill';
import { VoucherTab, type Voucher } from '../components/configure/Voucher';
import { Window } from '../components/phone/Window';
import styles from './CustomBuilder.module.css';

const SCALE = 1;         // 1 px = 1 cm. Stage is 600×480 px, fits a tablet column.

/* Center a freshly-generated layout in the room — matches where tap-to-add
   drops modules (spawnPos centers on roomW/2 × roomH/2). Quick-Pick "Edit in
   Customize" hands the builder a layout pinned at (0,0) by cellsFromComboModules;
   without this it lands in the top-left corner instead of mid-canvas. Centers
   against the 1× room: the builder mounts fresh with roomScale = 1 whenever a
   pick is loaded. */
export const centerCellsInRoom = (cells: Cell[], depth: Depth): Cell[] =>
  centerCellsWithin(cells, depth, ROOM_W_CM, ROOM_H_CM);

// The TV and its place are in lib/sofa-room.ts. TV_GAP (40cm) is the
// minimum clearance staff are expected to keep between the sofa's front
// edge and the TV. We render the gap zone visually but don't enforce it
// in clamping math yet (Batch 1 is visual-only).
const TV_GAP = 40;

/** "Expand room": how much bigger, so that several sofas fit. */
const BIG_ROOM = 1.5;

const ASSET_BASE = '/sofa-modules';

/** Silhouette bounding box within a PNG, expressed as fractions (0..1) of
 *  the PNG's intrinsic width/height. l/t = top-left, r/b = bottom-right. */
interface ArtBbox { l: number; t: number; r: number; b: number }

// All sofa-module PNGs are 1024×1024 but their silhouettes occupy different
// fractions of the canvas (2A's silhouette is ~77% × 49%, 1A's is more
// square-ish, etc.). To make the rendered cell exactly match the module's
// cm bbox, we measure each silhouette's alpha-channel bbox once and use the
// fractions to scale + offset the img so the silhouette fills the cellArt.
// Default silhouette inset used when a module art's exact alpha-bbox hasn't
// been measured yet (the measure is async) OR measurement failed. Both the
// bundled SVGs (a uniform ~20-unit transparent margin inside their viewBox)
// and the 1024² PNGs draw the silhouette ~18-20% inset, so cropping to this
// fills the cell footprint on the FIRST paint instead of letterboxing the
// square-ish art inside a non-square (wide-arm / deep-seat) cell. The async
// measureArtBbox refines it to the exact bbox a tick later. Tuned to the
// single-seaters — those are the modules whose footprint is wider than deep,
// so they were the ones that visibly gapped before this fallback filled.
const ART_BBOX_FALLBACK: ArtBbox = { l: 0.20, t: 0.18, r: 0.80, b: 0.82 };
const bboxCache = new Map<string, ArtBbox>();
const bboxPending = new Map<string, Promise<ArtBbox>>();
const measureArtBbox = (src: string): Promise<ArtBbox> => {
  const cached = bboxCache.get(src);
  if (cached) return Promise.resolve(cached);
  const pending = bboxPending.get(src);
  if (pending) return pending;
  const p = new Promise<ArtBbox>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = img.width;
        c.height = img.height;
        const ctx = c.getContext('2d');
        if (!ctx) {
          bboxCache.set(src, ART_BBOX_FALLBACK);
          resolve(ART_BBOX_FALLBACK);
          return;
        }
        ctx.drawImage(img, 0, 0);
        const d = ctx.getImageData(0, 0, img.width, img.height).data;
        let minX = img.width;
        let minY = img.height;
        let maxX = 0;
        let maxY = 0;
        // Step by 2 px for ~4× speed; bbox precision still well under 1%.
        for (let y = 0; y < img.height; y += 2) {
          for (let x = 0; x < img.width; x += 2) {
            const a = d[(y * img.width + x) * 4 + 3]!;
            if (a > 16) {
              if (x < minX) minX = x;
              if (y < minY) minY = y;
              if (x > maxX) maxX = x;
              if (y > maxY) maxY = y;
            }
          }
        }
        const bbox: ArtBbox = maxX < minX || maxY < minY
          ? ART_BBOX_FALLBACK
          : {
              l: minX / img.width,
              t: minY / img.height,
              r: maxX / img.width,
              b: maxY / img.height,
            };
        bboxCache.set(src, bbox);
        resolve(bbox);
      } catch {
        bboxCache.set(src, ART_BBOX_FALLBACK);
        resolve(ART_BBOX_FALLBACK);
      }
    };
    img.onerror = () => {
      bboxCache.set(src, ART_BBOX_FALLBACK);
      resolve(ART_BBOX_FALLBACK);
    };
    img.src = src;
  });
  bboxPending.set(src, p);
  return p;
};

/** The art sized and shifted so that its silhouette fills a w × h box. */
const fillBox = (src: string, w: number, h: number): CSSProperties => {
  // Crop the art to its silhouette bbox so it fills the cell
  // footprint. Until the async measure resolves (or if it
  // fails) fall back to ART_BBOX_FALLBACK — a stretch-fill, NOT
  // objectFit:contain. contain preserves the art's aspect, so a
  // square-ish PNG/SVG sits letterboxed inside a non-square cell
  // (wide-arm or deep-seat modules whose footprint is wider than
  // deep), leaving a ~5cm margin on each side that reads as a gap
  // between adjacent modules on the first paint. Filling removes
  // that flash; the measured bbox refines the crop a tick later.
  const bbox = bboxCache.get(src) ?? ART_BBOX_FALLBACK;
  const imgW = w / (bbox.r - bbox.l);
  const imgH = h / (bbox.b - bbox.t);
  return { position: 'absolute', width: imgW, height: imgH, left: -bbox.l * imgW, top: -bbox.t * imgH };
};

/** Approx arm-panel width in cm. The artwork's arm overhang varies by SKU
 *  (1A vs 1B vs NA), but 32cm is the prototype's chosen visual midpoint. */
const ARM_W_CM = 32;

/**
 * Per-seat rectangles in the module's NATIVE (un-rotated, 24"-baseline)
 * coordinate space. Empty array for ineligible modules (corners, L-pieces,
 * console). `x/y/w/h` is the seat-only strip (used for the +R button + the
 * footrest); `visX/visW` extends out to the arm panel or cushion seam so
 * the orange wash looks like a uniform state change, not a half-strip.
 *
 * Ported from prototype/pos-sofa-config.jsx → seatRectsCm.
 */
interface SeatRect { x: number; y: number; w: number; h: number; visX: number; visW: number }
const seatRectsCm = (m: SofaModuleSpec, depth: Depth): SeatRect[] => {
  const n = m.cushions || 1;
  if (!reclinerEligible(m.id) || n < 1) return [];
  let leftPad = 0;
  let rightPad = 0;
  if (/-LHF$/.test(m.id)) leftPad = ARM_W_CM;
  if (/-RHF$/.test(m.id)) rightPad = ARM_W_CM;
  // Width grows +10cm per cushion at 28" depth — match moduleFootprint.
  const widthOffset = depth === '28' ? 10 : 0;
  const effW = m.w + widthOffset * n;
  const seatStripW = effW - leftPad - rightPad;
  const seatW = seatStripW / n;
  // For 2-seaters the visible cushion seam sits at the MODULE midpoint
  // (not the seat-strip midpoint), so the orange wash stops on the dashed
  // divider line in the artwork.
  const seams: number[] = [];
  if (n === 2) seams.push(effW / 2);
  const rects: SeatRect[] = [];
  for (let i = 0; i < n; i++) {
    const isFirst = i === 0;
    const isLast = i === n - 1;
    const visLeft = isFirst ? 0 : seams[i - 1]!;
    const visRight = isLast ? effW : seams[i]!;
    rects.push({
      x: leftPad + i * seatW,
      y: 0,
      w: seatW,
      h: m.d,
      visX: visLeft,
      visW: visRight - visLeft,
    });
  }
  return rects;
};


/** One seamless-overlay descriptor: either the rasterised bundle PNG, or a
 *  code-drawn run for ad-hoc straight shapes with no dedicated art. */
type ActiveComposite =
  | { kind: 'png'; key: number; src: string; bb: Bbox; rot: Rot; compBbox: ArtBbox; ids: Set<string> }
  | { kind: 'generic'; key: number; bb: Bbox; rot: Rot; run: SeamlessRun; ids: Set<string> }
  | { kind: 'corner'; key: number; bb: Bbox; rot: Rot; geo: CornerGeo; ids: Set<string> }
  // Universal gap-free renderer for ANY other contiguous arrangement (L from
  // straight modules, mixed rotation, 2-row, non-canonical CNR group). rot is
  // always 0 — renderSeamlessGroup bakes each cell's rotation, so the overlay
  // is NOT CSS-rotated.
  | { kind: 'group'; key: number; bb: Bbox; rot: Rot; cells: Cell[]; ids: Set<string> };

/** Analyse a group of cells (sofa modules + any consoles, free stools
 *  excluded) into a contiguous straight run, or null if it isn't one
 *  (overlap, gap, two rows, or a corner/L/stool present). Seats AND consoles
 *  become slots; each sofa slot records its arm sides so the renderer draws
 *  arms ONLY where a module actually has one — open / half-built ends stay
 *  open. Modules link on ADJACENCY; the run need NOT be a complete sofa. */

/** Mirror map for arm-side flips: LHF ↔ RHF for 1A/1B/2A/2B/L. CNR is single-SKU (no mirror). */
const MIRROR_PAIR: Record<string, string> = {
  '1A(LHF)': '1A(RHF)',
  '1A(RHF)': '1A(LHF)',
  '1B(LHF)': '1B(RHF)',
  '1B(RHF)': '1B(LHF)',
  '2A(LHF)': '2A(RHF)',
  '2A(RHF)': '2A(LHF)',
  '2B(LHF)': '2B(RHF)',
  '2B(RHF)': '2B(LHF)',
  'L(LHF)':  'L(RHF)',
  'L(RHF)':  'L(LHF)',
};

function ToolbarPlacement({ target, children }: { target?: HTMLElement | null; children: ReactNode }) {
  return target ? createPortal(children, target) : children;
}

/** The canvas: in the page, or on a phone in the open Add module window, its place kept behind. */
function RoomPlacement({ phone, slot, children }: { phone: boolean; slot: HTMLElement | null; children: ReactNode }) {
  if (!phone) return children;
  return <div className={styles.roomPlace}>{slot ? createPortal(children, slot) : children}</div>;
}

interface CustomBuilderProps {
  /** Android landscape moves the existing live price/actions into the topbar. */
  toolbarTarget?: HTMLElement | null;
  productId: string;
  productName: string;
  pricing: SofaProductPricing;
  depth: Depth;
  // cells lift to the parent Configurator so the canvas layout survives
  // Quick Pick ⇄ Customize toggles within the same product page. The state
  // resets only when the parent unmounts (Back button → leave the product).
  cells: Cell[];
  setCells: Dispatch<SetStateAction<Cell[]>>;
  onAdded: () => void;
  /** Keeps fabric/colour in the parent when switching Quick Pick/Customize. */
  onFabricChange?: (selection: FabricSelection | null) => void;
  /** PWP voucher state — owned by the parent Configurator (2026-06-02) so the
   *  redeem control lives in the shared top bar. `pricing` already arrives
   *  PWP-effective; these only drive the per-group pwp/pwpCode stamp in handleAdd. */
  pwpCode?: string | null;
  pwpComboIds?: string[];
  /** Cart line key when editing an existing custom-sofa line. The first split
   *  group replaces this line in place; any extra groups append as new lines. */
  editingKey?: string;
  /** Fabric to restore on entry or when editing a line snapshot. */
  initialFabric?: FabricSelection | null;
  /** The layout began as the one in a customer's home: which, in one line, and its compartments. */
  startedFrom?: { said: string; parts: string[] } | undefined;
  /** PR — Commander 2026-05-28: when present, the palette filters to ONLY the
   *  compartments commander ticked on this Model (Backend → Products →
   *  Modular → [Model] → Allowed Options), and per-row images resolve from
   *  the master maintenance config's sofaCompartmentMeta (uploaded photos
   *  via Backend → Maintenance → Sofa Compartments). Absent the prop the
   *  builder falls back to its legacy pricing.compartments filter + bundled
   *  /sofa-modules/*.png assets. */
  modelCustomizer?: SofaCustomizerData | null;
  /** Initial module/price readiness; cached data stays usable during refresh. */
  modelCustomizerState?: 'pending' | 'error' | 'ready';
  onRetryCustomizer?: () => void;
  /** The product's fabric gate can arrive before module prices/accessories. */
  enabledFabricCodes?: string[];
  /** Module choices may render before initial combo/fabric pricing is ready. */
  sellingDataReady?: boolean;
  /** mfg_products.base_model — pins the saved Quick Pick to this Model so
   *  it only appears in Quick Pick for this exact sofa Model. Empty/absent
   *  = wildcard (shows for all models). */
  baseModel?: string;
  /** product_models.id of this sofa Model — snapshotted onto each built line
   *  so the handover can resolve a special delivery fee / PWP eligibility. */
  modelId?: string | null;
  /** Sofa leg-height (Loo 2026-06-03): the parent owns the state so the SAME
   *  picker shows in Quick Pick + Customize. `legBlock` is rendered in this
   *  rail; `legHeight`/`legSurchargeRm` feed each split group's snapshot + total. */
  legBlock?: ReactNode;
  /** PWP voucher section, rendered at the top of the module palette. Moved
   *  out of the topbar 2026-09-13 (it was the widest thing in a bar that
   *  overflows an 11" iPad); Quick Pick renders the same block in its rail. */
  pwpBlock?: ReactNode;
  /** The same voucher on a phone, for the Promo tab of Fabric & options. */
  voucher?: Voucher;
  legHeight?: string | null;
  legSurchargeRm?: number;
  /** Product-page item remark + special add-on (note + extra charge) — parent-
   *  owned, like legBlock/legHeight. remarkBlock renders in the left rail;
   *  remark / extraAddonNote / extra land on the FIRST seamless group's snapshot
   *  only (a canvas usually holds one sofa; the extra must never multiply across
   *  groups). remark → variants.remark; extraAddonNote → variants.extraAddonNote. */
  remarkBlock?: ReactNode;
  remark?: string;
  extraAddonNote?: string;
  extraAmountRm?: number;
  /** Special Add-ons (owner 2026-10-26) — parent-owned like the leg height, so a
   *  pick survives the Quick Pick ⇄ Customize toggle. They go on the FIRST
   *  sofa's line only, as the remark and extra do, and are priced on that
   *  sofa's compartments (an add-on can be priced by compartment). */
  specialAddons?: SpecialAddonRow[];
  specialSel?: SpecialSel[];
  onSpecialSelChange?: (next: SpecialSel[]) => void;
  /** TBC sofa exchange (Loo 2026-06-12) — when set, the footer button reads
   *  "Confirm Change" and a SINGLE-group build is handed to this callback
   *  instead of the cart (the Configurator then replaces the SO build via
   *  tbc-swap-sofa). Multi-group canvases can't confirm: one sofa per
   *  exchange. */
  onSwapConfirm?: (snapshot: SofaConfigSnapshot) => void;
  swapPending?: boolean;
  /** Add-to-placed-SO mode (Task 6, free-item-campaign) — when set, the
   *  footer button reads "Add to this order" and hands the single-group
   *  build to this callback instead of the cart. Single-group only (same
   *  constraint as swap). */
  onAddToOrderConfirm?: (snapshot: SofaConfigSnapshot) => void;
  addToOrderPending?: boolean;
  /** When in add-to-order mode, true if the target SO is eligible for adds. */
  addEligible?: boolean;
  /** Marketing's New product form (owner 2026-10-09: "same as the original
   *  space planning — can rotate and edit"). The SAME canvas — drag, snap,
   *  rotate, whole-sofa select, Edit modules, dims, the arm check, auto-flip,
   *  Expand room — laying out a sofa that is being BOUGHT, not sold. So
   *  nothing that prices or sells shows: no palette prices, no fabric picker
   *  (`railBlock` takes its place), no depth chip, no Quick Pick / Combo
   *  saving, no price bar. And the canonical auto-convert stays OFF: it
   *  rewrites a build into a combo's SKU breakdown so the combo price
   *  matches, but procurement needs exactly the compartments laid out. The
   *  parent owns `cells`, as it always does, and saves them itself. */
  layoutOnly?: { railBlock?: ReactNode };
  /** Sofa Accessory pieces of the cart line being edited (its config.accessories),
   *  put back on the canvas once its modules are. lib/sofa-accessories.ts. */
  initialAccessories?: PlacedAccessory[];
  onAccessoriesChange?: (pieces: PlacedAccessory[]) => void;
  /** Exchange only: the pieces already on the order, by accessory Model, which
   *  it keeps — they count toward the Model's "Needed to order" rule
   *  (orderPiecesByModel). */
  orderPieces?: ReadonlyMap<string, number> | null;
}

// Cell ids must survive HMR (which resets module locals) and a future cells-
// persistence layer (where cells may be hydrated with ids generated in an
// earlier session). A monotonic module-level counter fails both — after HMR
// the counter resets to 0 but the in-memory `cells` keeps its old ids, and
// freshly minted ids collide with the existing ones, breaking any code that
// looks cells up by id (notably the composite overlay's group-cell filter).
// crypto.randomUUID is supported on every tablet+browser we target.
const nextCellId = (): string =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

const ACCESSORY_CLASS: Record<SofaAccessoryRole, string | undefined> = {
  back: styles.accessoryBack,
  'back-support': styles.accessorySupport,
  lumbar: styles.accessoryLumbar,
  arm: styles.accessoryArm,
};

/** Where to drop a Sofa Accessory, said when it is let go somewhere it can't stay. */
const ACCESSORY_DROP_NOTE: Record<SofaAccessoryRole, string> = {
  back: 'Drop it on a seat to attach it.',
  'back-support': 'Drop it on a back cushion that has no back support yet.',
  lumbar: 'Drop it on a seat to attach it.',
  arm: 'Drop an extra arm at an armless end.',
};

/** Where a Sofa Accessory goes, on its row in Add module. */
const ACCESSORY_PLACE: Record<SofaAccessoryRole, string> = {
  back: 'Along the back',
  'back-support': 'Behind a back cushion',
  lumbar: 'On the seat',
  arm: 'On an open end',
};

/** In place of a price for a module that has none of its own but is in a priced combo. */
const SET_ONLY = 'Only sold in a set';

/** What a module is, in the few words of its tile: "Left hand", "Right, wide arm", "213 cm base". */
const moduleWords = (m: SofaModuleSpec): string => {
  if (m.bare) return `${m.w} cm ${m.corner ? 'curved ' : ''}base`;
  const words = moduleNote(m.id, m.label);
  const { hand } = splitHand(m.id);
  if (!hand) return words;
  const side = hand === 'LHF' ? 'Left' : 'Right';
  return words === 'One arm' ? `${side} hand` : words === 'Chaise' ? `${side} chaise` : `${side}, ${words[0]!.toLowerCase()}${words.slice(1)}`;
};

const PALETTE_GROUPS: SofaModuleSpec['group'][] = [
  '1-seater',
  '2-seater',
  '3-seater',
  'By length',
  'Corner',
  'L-Shape',
  'Accessory',
];

export const CustomBuilder = ({ toolbarTarget, productId, productName, pricing, depth, cells, setCells, onAdded, onFabricChange, editingKey, initialFabric, startedFrom, modelCustomizer, modelCustomizerState = 'ready', onRetryCustomizer, enabledFabricCodes, sellingDataReady = true, baseModel, modelId = null, pwpBlock, voucher, legBlock, legHeight = null, legSurchargeRm = 0, remarkBlock, remark = '', extraAddonNote = '', extraAmountRm = 0, specialAddons, specialSel = [], onSpecialSelChange, pwpCode = null, pwpComboIds = [], onSwapConfirm, swapPending = false, onAddToOrderConfirm, addToOrderPending = false, addEligible = true, layoutOnly, initialAccessories, onAccessoriesChange, orderPieces = null }: CustomBuilderProps) => {
  const PriceBarTag = toolbarTarget ? 'div' : 'footer';
  // On a phone (owner 2026-12-27) the palette is two windows, "Add module" and "Fabric &
  // options"; + joins a module to the sofa, a tap picks the whole sofa and Edit its modules.
  const isPhone = useMediaQuery('(max-width: 767px)');
  const [phoneWindow, setPhoneWindow] = useState<'modules' | 'options' | null>(null);
  const adding = isPhone && phoneWindow === 'modules';
  // The canvas moves into the Add module window while that is open.
  const [roomSlot, setRoomSlot] = useState<HTMLElement | null>(null);
  // Which module of the sofa was tapped, for Edit; and the one just added, outlined until the next tap.
  const [tappedId, setTappedId] = useState<string | null>(null);
  const [freshId, setFreshId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Whole-sofa group selection — when set, dragging any cell inside moves all
  // cells in the group together by the same delta. Tools above the outline let
  // staff remove the whole sofa or exit group mode.
  const [selectedGroupIds, setSelectedGroupIds] = useState<string[] | null>(null);
  // When the "Edit modules" toolbar button fires, we stash the group's cell ids
  // here. While the set is non-null and matches a closed group, the outline +
  // dim labels are suppressed so individual cells receive pointer events and
  // the per-cell rotate/remove toolbar can appear. Cleared by tapping empty
  // canvas, mirroring the existing selection-clear behavior.
  const [editingGroupIds, setEditingGroupIds] = useState<Set<string> | null>(null);
  // draftDelta carries the live translation for the dragging cell OR group.
  // `ids` is one cell id for single-cell drag, or the full group's ids for a
  // group drag. Display applies (dx, dy) to each listed cell.
  const [draftDelta, setDraftDelta] = useState<{ ids: string[]; dx: number; dy: number } | null>(null);
  // group: starting (x, y) of every cell moving with this drag. For single-cell
  // drag, length is 1. For group drag, length matches selectedGroupIds.
  const dragRef = useRef<{
    id: string;
    pid: number;
    sx: number;
    sy: number;
    moved: boolean;
    group: { id: string; x: number; y: number }[];
  } | null>(null);
  /* PR — Commander 2026-05-28: per-module art resolver. When the parent
   * Configurator passes a modelCustomizer (Model's allowed-options +
   * resolved compartment meta), individual module imageUrls override the
   * legacy /sofa-modules/<id>.png path. Falls back to the bundled asset so
   * unconfigured Models and unmapped module ids still render.
   *
   * Looks up by the canonical code (1A(LHF)) — module ids and the pool now
   * share the ONE parens vocabulary; normalizedCode covers a stray legacy
   * dash entry.
   *
   * Hoisted above the bbox-measuring effect so JS's TDZ doesn't blow up
   * the dependency array. */
  const resolveModuleArtSrc = useCallback((moduleId: string): string => {
    if (modelCustomizer) {
      const norm = normalizeCompartmentCode(moduleId);
      const hit = modelCustomizer.compartments.find(
        (cc) => cc.code === moduleId || cc.normalizedCode === norm,
      );
      if (hit?.imageUrl) return hit.imageUrl;
    }
    return `${ASSET_BASE}/${representativeArtCode(moduleId)}.png`;
  }, [modelCustomizer]);

  // Force a re-render once a PNG's silhouette bbox finishes measuring so the
  // img can switch from the placeholder fit to the cropped-to-silhouette sizing.
  const [, setBboxVer] = useState(0);
  useEffect(() => {
    const srcs = new Set<string>(cells.map((c) => resolveModuleArtSrc(c.moduleId)));
    srcs.forEach((src) => {
      if (bboxCache.has(src)) return;
      measureArtBbox(src).then(() => setBboxVer((v) => v + 1));
    });
  }, [cells, resolveModuleArtSrc]);

  // Room scale — multiplier on the base 600×480cm room. 1× = single sofa
  // layout (default), 2.5× = multi-sofa layout (visually ~40% per module).
  // Staff toggle this via the canvas-head "Room" pill when they need to lay
  // out more than one sofa set in the same view.
  const [roomScale, setRoomScale] = useState(1);
  const room = useMemo(() => roomOf(roomScale), [roomScale]);
  const { w: roomW, h: roomH } = room;

  // Visual scale — stage stays roomW×roomH px internally (1px=1cm, real-cm
  // scale), but transform: scale(visualScale) zooms it to fit the
  // viewport. ResizeObserver tracks the viewport so the room fills the
  // canvas column without breaking module positioning math. Recomputes on
  // roomScale changes so the bigger room stays fitted.
  const viewportRef = useRef<HTMLDivElement>(null);
  const [visualScale, setVisualScale] = useState(1);
  const visualScaleRef = useRef(1);
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const { width, height } = entry.contentRect;
      if (width <= 0 || height <= 0) return;
      const s = Math.min(width / (roomW * SCALE), height / (roomH * SCALE));
      visualScaleRef.current = s;
      setVisualScale(s);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [roomW, roomH, isPhone, roomSlot]);

  const addConfigured = useCart((s) => s.addConfigured);
  const setSofaAccessories = useCart((s) => s.setSofaAccessories);

  /* ─── Sofa Accessories (owner 2026-10-16, lib/sofa-accessories.ts) ──
     Pieces that attach to the modules — back cushion, back support, lumbar
     pillow, extra arm — offered by this Model (Modular › Sofa accessories).
     Not in a TBC exchange or an add to a placed order, which hand ONE sofa line
     to a callback with nowhere for accessory lines. Marketing's layout places
     them too (2026-11-05: "not aligned with pos portal"), without their prices. */
  const accessoriesOn = !onSwapConfirm && !onAddToOrderConfirm;
  const accessoryOptions = useMemo<SofaAccessoryOption[]>(
    () => (accessoriesOn ? modelCustomizer?.accessories ?? [] : []),
    [accessoriesOn, modelCustomizer],
  );
  const accessoryById = useMemo(
    () => new Map(accessoryOptions.map((o) => [o.modelId, o] as const)),
    [accessoryOptions],
  );
  const [accessories, setAccessories] = useState<PlacedAccessory[]>(() => initialAccessories?.map((p) => ({ ...p })) ?? []);
  const [selectedAccessoryId, setSelectedAccessoryId] = useState<string | null>(null);
  const [accessoryColourFor, setAccessoryColourFor] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const noteTimerRef = useRef<number | undefined>(undefined);
  const flashNote = (msg: string) => {
    setNote(msg);
    window.clearTimeout(noteTimerRef.current);
    noteTimerRef.current = window.setTimeout(() => setNote(null), 4000);
  };
  useEffect(() => () => window.clearTimeout(noteTimerRef.current), []);
  // Editing a cart line: its pieces go back once its modules are on the canvas
  // (the parent hydrates cells in an effect; earlier, every piece would prune).
  const accessoriesHydratedRef = useRef(!!initialAccessories?.length);
  useEffect(() => {
    if (accessoriesHydratedRef.current || !initialAccessories?.length || cells.length === 0) return;
    accessoriesHydratedRef.current = true;
    setAccessories(initialAccessories.map((p) => ({ ...p })));
  }, [initialAccessories, cells.length]);
  useEffect(() => {
    onAccessoriesChange?.(accessories);
  }, [accessories, onAccessoriesChange]);
  // Keep pieces in step with the modules — a module removed, turned against
  // another, or an accessory switched off for this Model. Waits for the Model's
  // data (not just the object: Marketing's pool exists before its accessory
  // list loads), and for a drag to end (draft positions are transient).
  useEffect(() => {
    if (draftDelta || !modelCustomizer || modelCustomizerState !== 'ready') return;
    setAccessories((prev) => pruneAccessories(prev, cells, accessoryById, depth));
  }, [cells, accessoryById, depth, draftDelta, modelCustomizer, modelCustomizerState]);


  /* ─── Module-add (palette → canvas) ─────────────────────────────── */

  const spawnPos = useCallback((modId: string): { x: number; y: number } => {
    const m = findModule(modId);
    const fp = m ? moduleFootprint(m, 0, depth) : { w: 95, h: 95 };
    /* Loo 2026-06-09 — every tapped module drops at the EXACT center of the
       room, regardless of what's already placed (previously the 2nd+ module
       auto-rowed to the right of the existing bbox, drifting the sofa off
       to one side). The operator then drags each piece into position. */
    return { x: roomW / 2 - fp.w / 2, y: roomH / 2 - fp.h / 2 };
  }, [depth, roomW, roomH]);

  const addCell = useCallback((modId: string) => {
    const pos = spawnPos(modId);
    const id = nextCellId();
    setCells((prev) => [...prev, { id, moduleId: modId, x: pos.x, y: pos.y, rot: 0 }]);
    setSelectedId(id);
  }, [spawnPos]);

  const removeCell = (id: string) => {
    setCells((prev) => prev.filter((c) => c.id !== id));
    if (selectedId === id) setSelectedId(null);
    if (selectedGroupIds?.includes(id)) {
      // Removing a cell mid-group-selection invalidates the selection.
      setSelectedGroupIds(null);
    }
  };

  const removeGroup = (ids: string[]) => {
    const set = new Set(ids);
    setCells((prev) => prev.filter((c) => c.id == null || !set.has(c.id)));
    setSelectedId(null);
    setSelectedGroupIds(null);
  };

  // Modular › Mix seat sizes: one module in a size of its own. Its cushions follow by
  // themselves (pruneAccessories).
  const seatSizes = modelCustomizer?.mixedSizes && !layoutOnly ? modelCustomizer.sizes : [];
  const canSizeModule = (c: Cell) => seatSizes.length > 1 && c.moduleId !== 'HEADREST';
  const sizeModule = (id: string, size: Depth) => setCells((prev) => resizeModules(prev, new Set([id]), size, depth));
  const mixed = isMixed(cells, depth);

  const rotateCell = (id: string) => {
    setCells((prev) => prev.map((c) =>
      c.id === id ? { ...c, rot: (((c.rot + 90) % 360) as Rot) } : c,
    ));
  };

  // Rotate every cell in a group 90° clockwise (turnSofa). Auto-convert
  // (canonical SKU swap) intentionally does NOT re-trigger on this —
  // moduleIds don't change, only positions.
  const rotateGroup = (ids: string[]) => setCells((prev) => turnSofa(prev, depth, new Set(ids)));

  // Toggle a per-seat recliner upgrade on/off (the +RM 990/seat option).
  // Removing an upgrade also forgets its open/closed state.
  const toggleSeatRecliner = (cellId: string, seatIdx: number) => {
    setCells((prev) => prev.map((c) => {
      if (c.id !== cellId) return c;
      const cur = c.recliners ?? [];
      const has = cur.some((r) => r.seatIdx === seatIdx);
      const next = has
        ? cur.filter((r) => r.seatIdx !== seatIdx)
        : [...cur, { seatIdx, open: false }];
      return { ...c, recliners: next };
    }));
  };

  // Open / close the footrest on an already-upgraded seat. Open seats add
  // 35cm footrest + 25cm safety zone in the FRONT direction (handled by
  // cellEffectiveBbox for math; rendered as overlay divs inside .cellArt).
  const toggleSeatReclinerOpen = (cellId: string, seatIdx: number) => {
    setCells((prev) => prev.map((c) => {
      if (c.id !== cellId) return c;
      const cur = c.recliners ?? [];
      return {
        ...c,
        recliners: cur.map((r) => r.seatIdx === seatIdx ? { ...r, open: !r.open } : r),
      };
    }));
  };

  const clearAll = () => {
    setCells([]); setSelectedId(null); setSelectedGroupIds(null);
    setAccessories([]); setSelectedAccessoryId(null);
  };

  /* ─── Sofa Accessory actions ─────────────────────────────────────── */

  // Tap "+": the first free slot, left to right. Back cushions and lumbar
  // pillows have no limit — past the usual places the sofa is shared out again.
  const addAccessory = (o: SofaAccessoryOption) => {
    const to = nextSlotFor(o, cells, accessories, accessoryById, depth);
    if (!to) {
      flashNote(
        o.role === 'arm' ? 'There is no armless end for an extra arm.'
          : o.role === 'back-support'
            ? (accessories.some((p) => accessoryById.get(p.modelId)?.role === 'back')
              ? 'Every back cushion already has a back support — add another back cushion first.'
              : 'Add a back cushion first — a back support goes behind one.')
            : cells.length === 0 ? 'Add a sofa first.'
              : o.role === 'lumbar' ? 'There is no seat here for a lumbar pillow.'
                : 'This sofa has no back for a cushion.',
      );
      return;
    }
    const id = nextCellId();
    setAccessories((prev) => pruneAccessories([...prev, { id, modelId: o.modelId, ...to }], cells, accessoryById, depth));
    setSelectedAccessoryId(isPhone ? null : id);
    setSelectedId(null);
    setSelectedGroupIds(null);
    setFreshId(null);
  };

  const removeAccessory = (id: string) => {
    // A back support behind a removed cushion goes with it, and the cushions
    // left re-spread along the back (pruneAccessories).
    setAccessories((prev) => pruneAccessories(prev.filter((p) => p.id !== id), cells, accessoryById, depth));
    setSelectedAccessoryId(null);
  };

  const setAccessoryFabric = (id: string, fabric: AccessoryFabric | undefined) => {
    setAccessories((prev) => prev.map((p) => {
      if (p.id !== id) return p;
      const { fabric: _old, ...rest } = p;
      return fabric ? { ...rest, fabric } : rest;
    }));
  };

  // Drag a piece to another seat / end: it lands on the nearest free slot.
  const accDragRef = useRef<{ id: string; pid: number; sx: number; sy: number; moved: boolean } | null>(null);
  const [accDrag, setAccDrag] = useState<{ id: string; dx: number; dy: number } | null>(null);
  const onAccessoryPointerDown = (id: string, e: PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest(`.${styles.accessoryTools}`)) return; // let buttons work
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    accDragRef.current = { id, pid: e.pointerId, sx: e.clientX, sy: e.clientY, moved: false };
  };
  const onAccessoryPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const s = accDragRef.current;
    if (!s) return;
    const vs = visualScaleRef.current || 1;
    const dx = (e.clientX - s.sx) / SCALE / vs;
    const dy = (e.clientY - s.sy) / SCALE / vs;
    const still = isPhone ? 4 / vs : 3; // a finger is never quite still
    if (Math.abs(dx) > still || Math.abs(dy) > still) s.moved = true;
    if (s.moved) setAccDrag({ id: s.id, dx, dy });
  };

  /* ─── Drag handling ────────────────────────────────────────────── */

  // A headrest attached to a sofa moves WITH it: when a dragged set includes a
  // sofa whose back this headrest sits on, pull the headrest into the drag group
  // so they translate together (and stay linked).
  const attachedHeadrestExtras = (draggedIds: Set<string>): { id: string; x: number; y: number }[] => {
    const extras: { id: string; x: number; y: number }[] = [];
    for (const h of cells) {
      if (h.moduleId !== 'HEADREST' || h.id == null || draggedIds.has(h.id)) continue;
      const back = headrestBackTarget(h, cells, depth);
      if (!back) continue;
      const sofaInGroupDragged = cells.some((c) => {
        if (c.id == null || !draggedIds.has(c.id) || isAccessoryModule(c.moduleId)) return false;
        const m = findModule(c.moduleId);
        if (!m) return false;
        const fp = moduleFootprint(m, c.rot, cellDepth(c, depth));
        const cx = c.x + fp.w / 2, cy = c.y + fp.h / 2;
        return cx >= back.x && cx <= back.x + back.w && cy >= back.y && cy <= back.y + back.h;
      });
      if (sofaInGroupDragged) extras.push({ id: h.id, x: h.x, y: h.y });
    }
    return extras;
  };

  const onCellPointerDown = (id: string, e: PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest(`.${styles.tools}`)) return; // let buttons work
    const cell = cells.find((c) => c.id === id);
    if (!cell) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setSelectedAccessoryId(null);

    // If the tapped cell is part of an active whole-group selection, drag the
    // whole group. Otherwise drag the cell solo and clear any group selection.
    // On a phone the tap itself decides which of the two it is.
    const wholeIds = isPhone ? pickOnPhone(id) : selectedGroupIds?.includes(id) ? selectedGroupIds : null;
    let baseGroup: { id: string; x: number; y: number }[];
    if (wholeIds) {
      const groupSet = new Set(wholeIds);
      baseGroup = cells
        .filter((c) => c.id != null && groupSet.has(c.id))
        .map((c) => ({ id: c.id as string, x: c.x, y: c.y }));
    } else {
      setSelectedId(id);
      setSelectedGroupIds(null);
      baseGroup = [{ id, x: cell.x, y: cell.y }];
    }
    const group = [...baseGroup, ...attachedHeadrestExtras(new Set(baseGroup.map((g) => g.id)))];
    dragRef.current = { id, pid: e.pointerId, sx: e.clientX, sy: e.clientY, moved: false, group };
  };

  const onCellPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const s = dragRef.current;
    if (!s) return;
    const vs = visualScaleRef.current || 1;
    const dx = (e.clientX - s.sx) / SCALE / vs;
    const dy = (e.clientY - s.sy) / SCALE / vs;
    const ids = s.group.map((g) => g.id);
    if (isPhone) {
      // A finger is never quite still, and what it moves stops at the walls.
      if (!s.moved && Math.hypot(dx, dy) * vs < 4) return;
      s.moved = true;
      const from = cells.filter((c) => c.id != null && ids.includes(c.id));
      const [to] = moveSofa(from, dx, dy, depth, room);
      if (to) setDraftDelta({ ids, dx: to.x - from[0]!.x, dy: to.y - from[0]!.y });
      return;
    }
    if (Math.abs(dx) > 1 || Math.abs(dy) > 1) s.moved = true;
    setDraftDelta({ ids, dx, dy });
  };

  const onCellPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const s = dragRef.current;
    if (!s) return;
    dragRef.current = null;
    try { e.currentTarget.releasePointerCapture(s.pid); } catch { /* swallow */ }
    const delta = draftDelta;
    setDraftDelta(null);
    if (!delta || !s.moved) return;

    // Single-cell drop: same as before — snap, clamp, auto-flip, commit.
    if (s.group.length === 1) {
      const primary = s.group[0]!;
      const cell = cells.find((c) => c.id === primary.id);
      if (!cell) return;
      const m = findModule(cell.moduleId);
      if (!m) return;
      const fp = moduleFootprint(m, cell.rot, cellDepth(cell, depth));
      const draftX = primary.x + delta.dx;
      const draftY = primary.y + delta.dy;
      const snap = findSnap({ x: draftX, y: draftY, w: fp.w, h: fp.h }, cells, primary.id, depth);
      let finalX = draftX + snap.dx;
      let finalY = draftY + snap.dy;
      finalX = Math.max(0, Math.min(finalX, roomW - fp.w));
      finalY = Math.max(0, Math.min(finalY, roomH - fp.h));

      // Headrest snaps flush to ONE seat of a sofa's back on drop (2026-06-30):
      // centre it over the cushion it covers, sitting ABOVE the back. Render
      // then draws the band across that single seat (not the whole sofa).
      if (cell.moduleId === 'HEADREST') {
        const seat = headrestSeatRect({ ...cell, x: finalX, y: finalY }, cells, depth);
        if (seat) { finalX = seat.x + (seat.w - fp.w) / 2; finalY = seat.y - fp.h; }
      }

      let flippedId: string | null = null;
      const swapId = MIRROR_PAIR[cell.moduleId];
      if (swapId) {
        const placed = cells.map((c) => c.id === primary.id ? { ...c, x: finalX, y: finalY } : c);
        const cur = placed.find((c) => c.id === primary.id)!;
        if (hasArmConflict(cur, placed, depth) && !hasArmConflict({ ...cur, moduleId: swapId }, placed, depth)) {
          flippedId = swapId;
        }
      }
      setCells((prev) => prev.map((c) =>
        c.id === primary.id
          ? { ...c, x: finalX, y: finalY, ...(flippedId ? { moduleId: flippedId } : null) }
          : c,
      ));
      return;
    }

    // Group drop: translate every group cell by the same delta. No snap, no
    // auto-flip — those would need to reason about the group bbox. Clamp the
    // group as a whole so no cell leaves the room.
    const ids = new Set(s.group.map((g) => g.id));
    // Compute group bbox at draft positions for clamping.
    const groupCells = cells.filter((c) => c.id != null && ids.has(c.id)).map((c) => ({ ...c, x: c.x + delta.dx, y: c.y + delta.dy }));
    const bb = cellsBbox(groupCells, depth);
    let dxClamp = 0;
    let dyClamp = 0;
    if (bb) {
      if (bb.x < 0) dxClamp = -bb.x;
      if (bb.y < 0) dyClamp = -bb.y;
      if (bb.x + bb.w > roomW) dxClamp = roomW - (bb.x + bb.w);
      if (bb.y + bb.h > roomH) dyClamp = roomH - (bb.y + bb.h);
    }
    setCells((prev) => prev.map((c) =>
      c.id != null && ids.has(c.id) ? { ...c, x: c.x + delta.dx + dxClamp, y: c.y + delta.dy + dyClamp } : c,
    ));
  };

  /* ─── Display cells (apply draft override during drag) ─────────── */

  const displayCells = useMemo(() => {
    if (!draftDelta) return cells;
    const ids = new Set(draftDelta.ids);
    return cells.map((c) =>
      c.id != null && ids.has(c.id) ? { ...c, x: c.x + draftDelta.dx, y: c.y + draftDelta.dy } : c,
    );
  }, [cells, draftDelta]);

  // Where each Sofa Accessory piece is drawn — off the LIVE module positions,
  // so a piece rides along while its sofa is dragged.
  const accRects = useMemo(
    () => accessoryRects(accessories, displayCells, accessoryById, depth),
    [accessories, displayCells, accessoryById, depth],
  );
  const onAccessoryPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const s = accDragRef.current;
    if (!s) return;
    accDragRef.current = null;
    try { e.currentTarget.releasePointerCapture(s.pid); } catch { /* swallow */ }
    const d = accDrag;
    setAccDrag(null);
    if (!s.moved || !d) {
      // A tap selects (or deselects) the piece.
      setSelectedAccessoryId((cur) => (cur === s.id ? null : s.id));
      setSelectedId(null);
      setSelectedGroupIds(null);
      setFreshId(null);
      return;
    }
    const piece = accessories.find((p) => p.id === s.id);
    const o = piece ? accessoryById.get(piece.modelId) : undefined;
    const r = accRects.find((x) => x.id === s.id);
    if (!piece || !o || !r) return;
    const point = { x: r.rect.x + r.rect.w / 2 + d.dx, y: r.rect.y + r.rect.h / 2 + d.dy };
    const to = nearestSlotFor(o, point, cells, accessories, accessoryById, depth, piece.id);
    if (to) setAccessories((prev) => pruneAccessories(moveAccessory(prev, piece.id, to, accessoryById), cells, accessoryById, depth));
    else flashNote(ACCESSORY_DROP_NOTE[o.role]);
  };

  /* ─── Group + price + violations ───────────────────────────────── */

  const groups = useMemo(() => groupSofas(cells, depth), [cells, depth]);
  // An extra arm (Sofa Accessory) on an armless end closes that end.
  const extraArms = useMemo(() => extraArmsOf(accessories, cells, accessoryById), [accessories, cells, accessoryById]);
  // Modular › Complete without arms (owner 2026-12-12): this Model's sofas
  // stand without an arm at each end (Uborr), so an armless end doesn't stop
  // the order. Arms that collide still do. lib/sofa-arms-optional.ts.
  const armsOptional = modelCustomizer?.armsOptional === true;
  const analyses = useMemo(
    () => groups.map((g) => {
      const a = { group: g, ...analyzeSofa(g, depth, { extraArms }), armsWaived: false };
      // An attached headrest (renders as a band on a sofa back) counts as
      // closed — it no longer needs its own "needs a sofa" prompt.
      if (!a.closed && g.length === 1 && g[0]!.moduleId === 'HEADREST'
          && headrestBackTarget(g[0]!, cells, depth)) {
        return { ...a, closed: true, reason: null };
      }
      // `armsWaived` marks a sofa that is complete only by this setting.
      if (!a.closed && armsOptional && completeWithoutArms(a)) {
        return { ...a, closed: true, reason: null, armsWaived: true };
      }
      return a;
    }),
    [groups, depth, cells, extraArms, armsOptional],
  );
  // PWP Code Voucher (Phase 2) — the redeem control + voucher state now live in
  // the parent Configurator's shared top bar (2026-06-02). `pricing` arrives
  // already PWP-effective (the matched reward combo charged its PWP price), so
  // the builder just prices off it; `pwpCode`/`pwpComboIds` (props) drive the
  // per-group stamp in handleAdd. With no code applied the parent passes the
  // plain pricing → zero change to the normal builder.
  /* UNIT BOUNDARY (2026-08-17). computeSofaPrice works in SEN now — ported from
     Houzs's 2026-08-14 change so both copies of sofa-build.ts agree. This
     builder is whole-ringgit throughout (cart lines, PriceTag, the combo-savings
     cue), so the money fields are converted ONCE here and every consumer below
     is unchanged. Rounding still happens, but now AFTER the engine has summed
     exactly rather than on each module before summing — which is the part-
     ringgit defect this port fixes.
     Keep `priceResultSen` for anything that genuinely wants sen/centi. */
  const priceResultSen = useMemo(() => computeSofaPrice(cells, depth, {
    ...pricing, accessories: pricedAccessories(accessories, accessoryById),
  }), [cells, depth, pricing, accessories, accessoryById]);
  const includedAccessoryIds = useMemo(() => new Set(priceResultSen.groups.flatMap((g) => g.comboMatchedAccessoryIds ?? [])), [priceResultSen]);
  // What can be picked at this seat size in this fabric, and what on the canvas
  // nothing charges for (owner 2026-12-25, lib/sofa-offer.ts). Marketing lays out a sofa to buy,
  // so everything on in Modular shows there. Until the combos have loaded, a
  // module priced only in a combo looks the same as one with no price at all.
  const offer = useMemo(
    () => (layoutOnly || !modelCustomizer ? null : sofaOffer(
      modelCustomizer.compartments.map((c) => c.normalizedCode), depth, pricing,
      (modelId) => { const o = accessoryById.get(modelId); return !!o && isPriced(o); },
    )),
    [layoutOnly, modelCustomizer, depth, pricing, accessoryById],
  );
  const noPrice = useMemo(
    () => (!offer || !sellingDataReady ? null : describeUnsold(
      unsoldModules(priceResultSen, cells, offer, accessories, (modelId) => accessoryById.get(modelId)?.code ?? modelId, depth),
      depth, pricing.fabricTier,
    )),
    [offer, sellingDataReady, priceResultSen, cells, accessories, depth, pricing.fabricTier, accessoryById],
  );
  /* PR — Commander 2026-05-28: when the parent passed a
   * modelCustomizer, use its compartment list (Backend allowed
   * options ∩ master sofaCompartments pool) as the source of
   * truth for palette membership AND per-row price. Falls back
   * to the legacy pricing.compartments tick map when the
   * customizer isn't available (orphan SKUs / unmigrated Models).
   *
   * Membership rule: a SOFA_MODULES row is shown when its id (or
   * its normalized code) matches a ticked compartment. Price
   * resolves from the customizer's per-row defaultPriceCenti
   * (cents → ringgit). Legacy pricing.compartments still
   * supplies the price when no customizer hit exists, so partial
   * migrations (commander mid-edit) don't blank every cell.
   *
   * When selling, ticked is not enough (owner 2026-12-25): `offer`
   * keeps the ones with a price at this seat size in this fabric,
   * and the ones sold only in a combo that has one. */
  const palette = useMemo(() => {
    const customizerByNormId = new Map(
      (modelCustomizer?.compartments ?? []).map((cc) => [cc.normalizedCode, cc] as const),
    );
    // One-shot / custom compartments (activated in Modular) are NOT in the
    // static SOFA_MODULES list. Synthesize their spec from the base family
    // (findModule → base geometry) so they render in their natural group,
    // reusing base art. Additive only — no snap-math / PNG change (Loo
    // sign-off 2026-06-08, UI_REFERENCE deviation).
    const stdIds = new Set(SOFA_MODULES.map((m) => m.id));
    const customModuleSpecs = (modelCustomizer?.compartments ?? [])
      .map((cc) => cc.normalizedCode)
      .filter((nc) => !stdIds.has(nc))
      .map((nc) => findModule(nc))
      .filter((m): m is SofaModuleSpec => !!m);
    return [...SOFA_MODULES, ...customModuleSpecs].filter((m) => {
      if (offer) return offer.prices.has(m.id);
      if (modelCustomizer) return customizerByNormId.has(m.id);
      return pricing.compartments.find((cc) => cc.compartmentId === m.id)?.active;
    }).map((m) => {
      const legacyRow = pricing.compartments.find((cc) => cc.compartmentId === m.id);
      const customRow = customizerByNormId.get(m.id);
      // Prefer the customizer's defaultPriceCenti (cents → RM).
      // Both sources are SEN now (2026-08-17), so both divide.
      // `offer` has read them already, a price on the other hand too.
      const offeredSen = offer?.prices.get(m.id);
      const priceRm = offer
        ? (offeredSen != null ? Math.round(offeredSen / 100) : null)
        : customRow?.priceSen != null && customRow.priceSen > 0
          ? Math.round(customRow.priceSen / 100)
          : legacyRow != null && legacyRow.priceSen > 0 ? legacyRow.priceSen / 100 : null;
      return {
        m, priceRm, custom: !stdIds.has(m.id),
        // Its words in Maintenance, when it was given any.
        label: customRow?.label && customRow.label !== m.id ? customRow.label : null,
        // Decision 6 (Chairman 2026-06-01): palette art is the
        // PNG uploaded in Maintenance (compartment.imageUrl),
        // falling back to the bundled module art only when no
        // upload exists.
        src: customRow?.imageUrl ?? resolveModuleArtSrc(m.id),
      };
    });
  }, [modelCustomizer, offer, pricing.compartments, resolveModuleArtSrc]);
  /** What stands in place of the modules while there are none to add. */
  const paletteWaiting = modelCustomizerState === 'pending' || (modelCustomizerState === 'ready' && offer && palette.length === 0 && !sellingDataReady) ? (
    <p className={styles.hint} role="status">Loading modules…</p>
  ) : modelCustomizerState === 'error' ? (
    <div role="alert">
      <p className={styles.hint}>Could not load modules.</p>
      {onRetryCustomizer && <Button variant="secondary" onClick={onRetryCustomizer}>Retry</Button>}
    </div>
  ) : offer && palette.length === 0 ? (
    <p className={styles.hint} role="status">
      No module has a price{whereSold(depth, pricing.fabricTier)} yet. Try another fabric{(modelCustomizer?.sizes.length ?? 0) > 1 ? ' or seat size' : ''}.
    </p>
  ) : null;
  // The tiles of Add module crop their art like the canvas does, once it is measured.
  useEffect(() => {
    if (!adding) return;
    for (const { src } of palette) if (!bboxCache.has(src)) void measureArtBbox(src).then(() => setBboxVer((v) => v + 1));
  }, [adding, palette]);
  const priceResult = useMemo(() => {
    const rm = (v: number | null | undefined): number | null | undefined =>
      v == null ? v : v / 100;
    return {
      total: priceResultSen.total / 100,
      groups: priceResultSen.groups.map((g) => ({
        ...g,
        bundlePrice:          rm(g.bundlePrice) ?? null,
        aLaCarteTotal:        g.aLaCarteTotal / 100,
        reclinerExtra:        g.reclinerExtra / 100,
        finalPrice:           g.finalPrice / 100,
        comboPrice:           rm(g.comboPrice),
        comboSubsetALaCarte:  rm(g.comboSubsetALaCarte),
        comboExtrasALaCarte:  rm(g.comboExtrasALaCarte),
      })),
    };
  }, [priceResultSen]);

  // Fold plan: an attached-headrest group (single HEADREST cell sitting on a
  // sofa's back) is NOT its own cart line — it merges into that sofa's line.
  // `skip` = group indices to drop; `foldInto` = sofaGroupIdx → [headrestGroupIdx].
  const headrestFold = useMemo(() => {
    const skip = new Set<number>();
    const foldInto = new Map<number, number[]>();
    const byId = new Map<string, Cell>();
    for (const c of cells) { if (c.id) byId.set(c.id, c); }
    const cellsOf = (gi: number): Cell[] =>
      (priceResult.groups[gi]?.cellIds ?? []).map((id) => byId.get(id)).filter((c): c is Cell => c != null);
    const bboxes = priceResult.groups.map((_, gi) => cellsBbox(cellsOf(gi), depth));
    priceResult.groups.forEach((_, gi) => {
      const gc = cellsOf(gi);
      if (gc.length !== 1 || gc[0]!.moduleId !== 'HEADREST') return;
      const back = headrestBackTarget(gc[0]!, cells, depth);
      if (!back) return;
      const si = bboxes.findIndex((bb, bi) =>
        bi !== gi && bb != null
        && Math.abs(bb.x - back.x) < 1 && Math.abs(bb.y - back.y) < 1 && Math.abs(bb.w - back.w) < 1);
      if (si < 0) return;
      skip.add(gi);
      foldInto.set(si, [...(foldInto.get(si) ?? []), gi]);
    });
    return { skip, foldInto };
  }, [priceResult.groups, cells, depth]);
  const effectiveBuildCount = priceResult.groups.length - headrestFold.skip.size;

  // The cells of each sofa handleAdd emits, in emit order: its own cells plus
  // any headrest folded onto it. The first one carries the line's add-ons.
  const emittedBuilds = useMemo(() => {
    const byId = new Map<string, Cell>();
    for (const c of cells) { if (c.id) byId.set(c.id, c); }
    const cellsOf = (gi: number): Cell[] =>
      (priceResult.groups[gi]?.cellIds ?? []).map((id) => byId.get(id)).filter((c): c is Cell => c != null);
    return priceResult.groups.flatMap((_, gi) => {
      if (headrestFold.skip.has(gi)) return [];
      const own = cellsOf(gi);
      if (own.length === 0) return [];
      return [[...own, ...(headrestFold.foldInto.get(gi) ?? []).flatMap(cellsOf)]];
    });
  }, [cells, priceResult.groups, headrestFold]);
  // An add-on priced by compartment reads the lead sofa's compartments — the
  // ones Houzs reads off that line's cells.
  const leadCompartments = useMemo(() => sofaBuildCompartments(emittedBuilds[0]), [emittedBuilds]);
  const specialsRm = specialSelsSurchargeFor(specialSel, specialAddons ?? [], leadCompartments);

  // Eagerly load bbox for any matched-bundle composite PNG so the overlay
  // image scales correctly the moment it appears (avoids a fall-back-to-cells
  // flicker between drop and overlay render).
  useEffect(() => {
    priceResult.groups.forEach((g, i) => {
      const groupCells = analyses[i]?.group;
      if (!groupCells) return;
      // Seamless overlay shows for any recognised bundle SHAPE, priced or not
      // (Chairman 2026-06-01), so resolve the shape from detectBundle when the
      // group isn't priced as a bundle — same source the render path uses.
      const bundle = g.bundle ?? detectBundle(groupCells.map((c) => c.moduleId));
      if (!bundle) return;
      // Same gate the render path uses — don't measure art for a group whose
      // compartments aren't the bundle's canonical breakdown, because that
      // group will be code-drawn, not painted with this PNG.
      if (!canonicalMatchesCells(groupCells, bundle)) return;
      const flip = groupCells.find((c) => c.moduleId === 'L(LHF)') ? 'L' : 'R';
      const id = bundle.id;
      const isLShape = id === '2+L' || id === '3+L';
      const src = `${ASSET_BASE}/${id}${isLShape ? `-${flip}` : ''}.png`;
      if (bboxCache.has(src)) return;
      measureArtBbox(src).then(() => setBboxVer((v) => v + 1));
    });
  }, [priceResult, analyses]);

  // Auto-convert to canonical bundle layout: when a closed group matches a
  // known bundle but the cells aren't in the canonical SKU breakdown (e.g.
  // user dragged 1A(LHF) + 2NA + L(RHF), but the 3+L canonical is 2A(LHF) +
  // 1NA + L(RHF)), replace the user's cells with the canonical layout at the
  // same anchor. Skipped during drag and during per-module edit mode — both
  // are explicit user-control moments where rewriting cells would feel like
  // the system is fighting the user.
  //
  // What it may and may not rewrite (module-id resolution included) lives in
  // ../lib/sofa-canonical — headline rule: it may re-express a build with the
  // SAME number of compartments, never merge two of them into one.
  useEffect(() => {
    if (draftDelta) return; // don't rewrite mid-drag
    // Laying out a sofa to BUY (Marketing): the compartments chosen are the
    // order, so never swap them for a combo's breakdown (owner 2026-10-09).
    if (layoutOnly) return;
    // On a phone it waits until Add module closes, or the numbers in it would jump.
    if (adding) return;
    type ConvertOp = { removeIds: Set<string>; addCells: Cell[] };
    const ops: ConvertOp[] = [];
    priceResult.groups.forEach((g, i) => {
      const analysis = analyses[i];
      // A sofa complete only because its Model's arms are optional is built as
      // the salesperson laid it out — never swapped for a bundle's breakdown.
      if (!analysis?.closed || analysis.armsWaived) return;
      const groupCells = analysis.group;
      if (groupCells.length === 0) return;
      // A module with a seat size of its own stays as it was laid out.
      if (groupCells.some((c) => cellDepth(c, depth) !== depth)) return;
      // Auto-convert applies to any recognised bundle SHAPE, priced or not. mfg
      // sofas have no product_bundles rows, so groupPrice never sets g.bundle for
      // them; fall back to detectBundle (the same source the seamless-overlay
      // effect uses) so a hand-built 1A(LHF) + 2NA + L(RHF) still normalises to
      // the canonical 2A(LHF) + 1NA + L(RHF) and a Combo defined on that
      // breakdown matches. A build with MORE compartments than the canonical
      // (1A + 1NA + 1A) is left alone and prices à-la-carte — it is a different
      // sofa from the Quick Pick, not the same one drawn differently.
      const bundle = g.bundle ?? detectBundle(groupCells.map((c) => c.moduleId));
      if (!bundle) return;
      const groupIds = new Set(
        groupCells.map((c) => c.id).filter((x): x is string => x != null),
      );
      // Skip groups currently in per-module edit mode.
      if (editingGroupIds && Array.from(groupIds).every((id) => editingGroupIds.has(id))) return;
      // Every "leave the user's cells alone" rule (accessory / functional /
      // wide-arm / never-merge / canonical-not-closed) lives in
      // canonicalConversion so it is unit-testable without mounting this page.
      const addCells = canonicalConversion(groupCells, bundle, depth, nextCellId);
      if (!addCells) return;
      // Never into modules nothing charges for at this seat size: the sofa as
      // laid out may have a price where the rewritten one has none.
      if (offer && computeSofaPrice(addCells, depth, pricing).unpricedCellIds.length > 0) return;
      ops.push({ removeIds: groupIds, addCells });
    });

    if (ops.length === 0) return;
    const apply = (base: Cell[]): Cell[] => {
      let next = base;
      for (const op of ops) {
        // Already rewritten: a second time would put the same sofa down twice.
        if (!next.some((c) => c.id != null && op.removeIds.has(c.id))) continue;
        next = next.filter((c) => c.id == null || !op.removeIds.has(c.id));
        next = next.concat(op.addCells);
      }
      return next;
    };
    setCells((prev) => apply(prev));
    // The rewrite mints new modules; carry each Sofa Accessory piece across to
    // the same spot on them (lib/sofa-accessories.ts remapAccessories).
    const nextCells = apply(cells);
    setAccessories((prev) => remapAccessories(prev, cells, nextCells, accessoryById, depth));
    setSelectedId(null);
    setSelectedGroupIds(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- cells/accessoryById are read for the remap only; this effect is driven by priceResult/analyses, as before
  }, [priceResult, analyses, draftDelta, editingGroupIds, depth, layoutOnly, offer, pricing, adding]);
  const violationCellIds = useMemo(() => {
    const set = new Set<string>();
    for (const a of analyses) {
      for (const v of a.violations) { set.add(v.aId); set.add(v.bId); }
    }
    return set;
  }, [analyses]);

  const allClosed = analyses.every((a) => a.closed);
  // What this Model's sofas must carry before they can be ordered — Modular ›
  // Needed to order (owner 2026-10-16): kinds ticked out of those it offers,
  // here as every offered piece of them (any one will do). Checked on every
  // path that orders a sofa (not Marketing's layout). Pieces can be added only
  // here, on a new order; an exchange also counts the pieces already on the
  // order, which it keeps (`orderPieces`).
  const accessoriesNeeded = useMemo(
    () => (layoutOnly ? [] : modelCustomizer?.accessoriesNeeded ?? []),
    [layoutOnly, modelCustomizer],
  );
  const stillNeeded = useMemo(() => {
    if (accessoriesNeeded.length === 0) return null;
    const armIds = new Set(accessoriesNeeded.filter((n) => n.role === 'arm').map((n) => n.modelId));
    // A clipped-on arm counts only if it is one of the needed arm rests; an arm
    // built into the module always does.
    const neededArms = extraArmsOf(accessories.filter((p) => armIds.has(p.modelId)), cells, accessoryById);
    const fromOrder = orderHave(accessoriesNeeded, orderPieces);
    for (const a of analyses) {
      if (!a.group.some((c) => !isAccessoryModule(c.moduleId))) continue; // a stool on its own
      const ends = armIds.size > 0 ? analyzeSofa(a.group, depth, { extraArms: neededArms }) : a;
      const ids = new Set(a.group.map((c) => c.id));
      const reason = accessoriesStillNeeded(accessoriesNeeded, {
        armEachEnd: (ends.leftArm && ends.rightArm) || fromOrder.arms >= 2,
        pieces: new Set([...accessories.filter((p) => ids.has(p.cellId)).map((p) => p.modelId), ...fromOrder.pieces]),
      });
      if (reason) return reason;
    }
    return null;
  }, [analyses, accessoriesNeeded, accessories, accessoryById, cells, depth, orderPieces]);
  // Where the missing pieces can be added, when not on this canvas.
  const stillNeededWhere = !stillNeeded || accessoriesOn ? null
    : onSwapConfirm ? 'this order doesn’t have them, and pieces can only be added on a new order.'
      : 'pieces can only be added on a new order.';
  // Fabric + colour — required before Add-to-Cart; the tier Δ folds onto each
  // sofa line. Fabrics are a SERIES/COLOUR library synced from the Backend
  // Fabric Converter (migration 0127). mfg sofas read the Model's enabled colour
  // codes from modelCustomizer.fabricIds (allowed_options.fabrics); legacy UUID
  // products keep their product_fabrics rows. Empty → "No fabrics enabled".
  const fabricLib = useFabricLibrary();
  const fabricColours = useFabricColours();
  const productFabrics = useProductFabrics(productId);
  const addonCfgQ = useFabricTierAddonConfig();  // migration 0124 — fabric-tier Δ
  // migration 0172 — per-Model Δ override for this build's Model (modelId prop).
  const modelOverridesQ = useModelFabricTierOverrides();
  const baseModelOverride = useMemo(() => {
    if (!modelId) return null;
    const row = (modelOverridesQ.data ?? []).find((r) => r.modelId === modelId);
    return row ? { tier2Delta: row.tier2Delta, tier3Delta: row.tier3Delta } : null;
  }, [modelOverridesQ.data, modelId]);
  // migration 0184 — per-compartment Δ overrides. The effective whole-sofa Δ is
  // the MAX over the SET special values (the Model override + every override
  // whose compartment code is in THIS build's cells), resolved by the shared
  // resolveFabricTierOverride so the live figure matches the server recompute.
  const compartmentOverridesQ = useCompartmentFabricTierOverrides();
  const compartmentOverrideMap = useMemo(
    () => new Map((compartmentOverridesQ.data ?? []).map((r) => [r.compartmentId, { tier2Delta: r.tier2Delta, tier3Delta: r.tier3Delta }])),
    [compartmentOverridesQ.data],
  );
  const modelFabricOverride = useMemo(
    () => resolveFabricTierOverride(cells.map((c) => c.moduleId).filter(Boolean), baseModelOverride, compartmentOverrideMap),
    [cells, baseModelOverride, compartmentOverrideMap],
  );
  const fabricCodes = useMemo<string[]>(
    () => (productId?.startsWith('mfg-') ? (enabledFabricCodes ?? modelCustomizer?.fabricIds ?? []) : []),
    [productId, enabledFabricCodes, modelCustomizer],
  );
  const fabricSeriesRows = useMemo<ProductFabricRow[]>(() => {
    if (!productId?.startsWith('mfg-')) return productFabrics.data ?? [];
    const enabled = new Set(fabricCodes);
    const seriesWithColour = new Set(
      (fabricColours.data ?? []).filter((c) => enabled.has(c.colourId)).map((c) => c.fabricId),
    );
    return (fabricLib.data ?? [])
      .filter((f) => seriesWithColour.has(f.id))
      .map((f) => ({ fabricId: f.id, active: f.active, surcharge: f.defaultSurcharge }));
  }, [productId, productFabrics.data, fabricCodes, fabricColours.data, fabricLib.data]);
  const [fabricSel, setFabricSel] = useState<FabricSelection | null>(null);
  /* Commander 2026-05-28 — "Save as Quick Pick" modal. Lets the staff
     persist the current cell composition as a new Sofa Combo Pricing row
     so it appears in the Quick Pick row next time. */
  const [saveComboOpen, setSaveComboOpen] = useState(false);
  // Combo selling prices and the Quick Picks everyone sees use the same resolved
  // permission as Products, as Houzs does for both.
  const [createComboOpen, setCreateComboOpen] = useState(false);
  const { canMaintain } = useMaintainAccess();
  // Combos match within one sofa; disconnected sofas cannot share one rule.
  const canCreateCombo = canMaintain && !layoutOnly && sellingDataReady
    && modelCustomizerState === 'ready' && cells.length > 0
    && accessories.every((piece) => { const option = accessoryById.get(piece.modelId); return option && isPriced(option); })
    && allClosed && priceResult.groups.length === 1 && (baseModel ?? '').trim() !== '';
  // Restore the parent's selection after a mode switch or cart-line hydration.
  // Guarded so manual changes aren't clobbered while the builder is mounted.
  const fabricHydratedRef = useRef(false);
  useEffect(() => {
    if (initialFabric && !fabricHydratedRef.current) {
      setFabricSel(initialFabric);
      fabricHydratedRef.current = true;
    }
  }, [initialFabric]);
  // Fabric-tier add-on (migration 0124): per-item flat Δ from the chosen
  // fabric's SELLING tier — replaces the old per-fabric surcharge. Server adds
  // the same Δ per line via the shared fabricTierAddon, so it can't drift.
  const sofaFabricDelta = fabricSel && addonCfgQ.data
    ? fabricTierAddon('SOFA', fabricSel.sofaTier as FabricTier | null, addonCfgQ.data, modelFabricOverride)
    : 0;
  const tierExtraRM = useMemo(
    () => sofaTierExtras({ cells, accessories }, depth, pricing, accessoryById),
    [cells, accessories, depth, pricing, accessoryById],
  );
  // Fabric is OPTIONAL at Add-to-Cart (Loo 2026-06-11) — some customers can't
  // confirm it yet. The SO-side rule still demands fabricCode before a
  // Processing date / Proceed (shared so-variant-rule, API 409), so the order
  // can't reach production without it. Leg height stays compulsory.
  // Leg height is OPTIONAL at Add-to-Cart too (Loo 2026-06-11) — the SO-side
  // so-variant-rule legHeight axis still blocks a Processing date / Proceed.
  // TBC sofa exchange + add-to-order: single sofa only (one line per call).
  // A piece whose accessory lost its selling price can't be sold — Houzs would
  // book whatever the tablet sent for it, RM 0 included.
  const unpricedPieces = useMemo(() => unpricedAccessories(accessories, accessoryById), [accessories, accessoryById]);
  // Pieces on the canvas, in ringgit — added to the Total, sold as their own lines.
  const accessoriesRm = accessoriesTotalSen(accessories.filter((p) => !includedAccessoryIds.has(p.id)), accessoryById) / 100;
  /** "BC06 × 2 · SB01 × 1", for the two save dialogs. */
  const accessoryCodes = (pieces: { modelId: string; qty: number }[] | undefined) =>
    (pieces ?? []).map((p) => `${accessoryById.get(p.modelId)?.code ?? p.modelId} × ${p.qty}`).join(' · ');
  const canAdd = sellingDataReady && modelCustomizerState === 'ready' && cells.length > 0 && allClosed && !stillNeeded && !noPrice && unpricedPieces.length === 0
    && (!onSwapConfirm || effectiveBuildCount === 1)
    && (!onAddToOrderConfirm || effectiveBuildCount === 1);

  /** What still stops the order, in a few words. */
  const problem = !allClosed ? analyses.find((a) => !a.closed)?.reason ?? 'sofa not closed'
    : stillNeeded?.short ?? noPrice?.short ?? null;

  // Per-seat upgrade (F3) — this Model offers one named upgrade or none.
  // offersUpgrade gates the per-seat add button; footrest distinguishes
  // power (opens a footrest) from headrest (no footrest). Price comes from
  // pricing.reclinerUpgradeSen, which is SEN as of 2026-08-17 — divided here
  // because this value is only ever rendered, never summed into a total.
  const upgradeLabel = pricing.seatUpgradeLabel ?? null;
  const upgradeHasFootrest = pricing.seatUpgradeFootrest ?? true;
  const upgradePrice = pricing.reclinerUpgradeSen / 100;
  const offersUpgrade = !!upgradeLabel;

  const handleAdd = () => {
    if (!canAdd) return;
    // Split per sofa group → one cart line per physical sofa (Loo, 2026-05-16).
    // A configurator session can place several adjacency-independent sofas in
    // the same room view (e.g. a 2-Seater main piece + a corner Custom L
    // alongside). Each one ships, prices, and pulls a PO line on its own, so
    // they should land in the cart as separate items the customer can
    // adjust (qty / remove) individually rather than as one merged blob.
    const cellById = new Map<string, Cell>();
    for (const c of cells) { if (c.id) cellById.set(c.id, c); }
    // When editing, the first emitted line replaces the original; extra groups
    // (staff added a second sofa during the edit) append as new lines.
    let usedEditKey = false;
    // The sofa's fabric, for its Sofa Accessory pieces that have none of their own.
    const sofaFabric: AccessoryFabric | null = fabricSel
      ? { fabricId: fabricSel.fabricId, colourId: fabricSel.colourId, fabricLabel: fabricSel.fabricLabel, colourLabel: fabricSel.colourLabel, colourHex: fabricSel.colourHex }
      : null;
    for (let i = 0; i < priceResult.groups.length; i++) {
      if (headrestFold.skip.has(i)) continue; // folded into its sofa's line below
      const g = priceResult.groups[i]!;
      const groupCells = g.cellIds
        .map((id) => cellById.get(id))
        .filter((c): c is Cell => c != null)
        .map((c) => ({ ...c }));
      if (groupCells.length === 0) continue;
      // Fold any headrest(s) attached to this sofa into the same line: their
      // cell joins this build and their price adds to the line total.
      let foldedPrice = g.finalPrice;
      for (const hi of headrestFold.foldInto.get(i) ?? []) {
        const hg = priceResult.groups[hi]!;
        for (const id of hg.cellIds) {
          const hc = cellById.get(id);
          if (hc) groupCells.push({ ...hc });
        }
        foldedPrice += hg.finalPrice;
      }
      // Single source of truth for sofa-line labels — see summarizeSofaCells.
      // Note this is also re-derived at cart-render time, so updating the
      // rule here propagates to existing cart items too.
      const fabricSuffix = fabricSel ? ` · ${fabricSel.fabricLabel}/${fabricSel.colourLabel ?? 'Colour KIV'}` : '';
      const summary = summarizeSofaCells(groupCells, depth, pricing.seatUpgradeLabel) + fabricSuffix;
      // PWP (换购, Phase 2) — flag the line whose build matches the applied reward
      // combo; its `total` already reflects the combo's PWP price (the parent
      // passes PWP-effective `pricing`). `pwpCode`/`pwpComboIds` are props.
      const isPwpGroup = !!pwpCode && g.comboIds.some((id) => pwpComboIds.includes(id));
      // This sofa's Sofa Accessory pieces: kept on the line for Edit, sold as
      // their own lines below — never in `total`.
      const groupCellIds = new Set(groupCells.map((c) => c.id).filter((id): id is string => id != null));
      const groupPieces = accessories.filter((p) => groupCellIds.has(p.cellId));
      const snapshot: SofaConfigSnapshot = {
        kind: 'sofa',
        productId,
        productName,
        ...(modelId ? { modelId } : {}),
        ...settleSizes(groupCells, depth),
        seatUpgradeLabel: pricing.seatUpgradeLabel ?? null,
        // Fabric + colour applies to each sofa line in the build; the tier Δ
        // (migration 0124) folds onto each line (the server adds the same Δ).
        // Colour KIV (Loo 2026-06-12): fabric set, colour keys omitted until filled.
        fabricId: fabricSel?.fabricId,
        colourId: fabricSel?.colourId ?? undefined,
        fabricLabel: fabricSel?.fabricLabel,
        colourLabel: fabricSel?.colourLabel ?? undefined,
        colourHex: fabricSel?.colourHex ?? undefined,
        fabricTierDelta: sofaFabricDelta,
        ...(isPwpGroup && pwpCode ? { pwp: true, pwpCode } : {}),
        ...(legHeight ? { sofaLegHeight: legHeight } : {}),
        // Per-line remark + extra charge (spec 2026-06-06). A canvas usually
        // holds one sofa; when staff placed several, the remark/extra land on
        // the FIRST emitted group only (usedEditKey is still false here for the
        // lead group — it flips after addConfigured below) so the extra never
        // multiplies across groups.
        ...(!usedEditKey && remark.trim() ? { remark: remark.trim() } : {}),
        ...(!usedEditKey && extraAddonNote.trim() ? { extraAddonNote: extraAddonNote.trim() } : {}),
        ...(!usedEditKey && extraAmountRm > 0 ? { extraAddonAmountRM: extraAmountRm } : {}),
        // Special Add-ons ride the same lead line, priced on ITS cells.
        ...(!usedEditKey && specialSel.length > 0 ? {
          specialIds: specialSel.map((s) => s.id),
          specialLabels: specialSel.map((s) => s.label),
          specialChoices: Object.fromEntries(specialSel.map((s) => [s.id, s.choices ?? []])),
        } : {}),
        ...(groupPieces.length > 0 ? { accessories: groupPieces.map((p) => ({ ...p })) } : {}),
        total: foldedPrice + sofaFabricDelta + legSurchargeRm
          + (!usedEditKey ? extraAmountRm + specialSelsSurchargeFor(specialSel, specialAddons ?? [], sofaBuildCompartments(groupCells)) : 0),
        summary,
      };
      /* TBC sofa exchange — hand the (single) build to the Configurator's
         confirm instead of the cart. canAdd already pinned groups to 1. */
      if (onSwapConfirm) { onSwapConfirm(snapshot); return; }
      /* Add-to-placed-SO — hand the single build to the Configurator's
         confirmAddToOrder. canAdd already pinned groups to 1. */
      if (onAddToOrderConfirm) { onAddToOrderConfirm(snapshot); return; }
      const lineKey = addConfigured(snapshot, !usedEditKey && editingKey ? { editingKey } : undefined);
      // Always set, even to none — an edit that took every piece off must drop
      // the line's old accessory lines.
      if (lineKey) setSofaAccessories(lineKey, accessoryLines(groupPieces, accessoryById, sofaFabric, includedAccessoryIds));
      usedEditKey = true;
    }
    onAdded();
  };

  /* ─── Seamless composite overlays ──────────────────────────────────
     Computed once here, used by BOTH the cell render (to hide the modules
     sitting behind an active composite, so they don't ghost out past its
     edges) and the overlay render below. A group shows the unified Quick-Pick
     artwork when it forms a recognised closed bundle shape and isn't a
     recliner / edit-mode / mid-drag case. Accessories (console / stool) are
     split off and drawn as their own pieces, so they no longer suppress the
     sofa's seamless overlay. Unlike before, a ROTATED
     group is no longer skipped — the composite is rotated to match (mirroring
     how each module's cellArt rotates), so rotating a sofa keeps it whole
     instead of snapping back to separated module silhouettes. */
  const activeComposites = priceResult.groups.flatMap((g, i): ActiveComposite[] => {
    const groupCells = analyses[i]?.group;
    if (!groupCells || groupCells.length === 0) return [];
    const sofaCells = groupCells.filter((c) => !isAccessoryModule(c.moduleId));
    if (sofaCells.length === 0) return [];
    // The seamless RUN spans seats + any interior consoles (a console between
    // seats is part of a centre-console sofa). Free stools stay separate.
    const runCells = groupCells.filter((c) => !isAccessoryModule(c.moduleId) || c.moduleId === 'Console');
    const sofaIds = new Set(sofaCells.map((c) => c.id).filter((x): x is string => x != null));
    const runIds = new Set(runCells.map((c) => c.id).filter((x): x is string => x != null));
    // ── Gates shared by the PNG and the code-drawn paths ──
    // While its modules are edited a sofa is drawn as separate pieces; on a phone it stays
    // whole, with the picked module outlined.
    if (!isPhone && editingGroupIds && Array.from(runIds).every((id) => editingGroupIds.has(id))) return [];
    // During a drag, KEEP the seamless overlay (it tracks the group via
    // displayCells) when the WHOLE group is being moved; only fall back to
    // individual silhouettes for a PARTIAL drag (pulling one module out).
    if (draftDelta != null) {
      const someDragging = draftDelta.ids.some((id) => runIds.has(id));
      const allDragging = Array.from(runIds).every((id) => draftDelta.ids.includes(id));
      if (someDragging && !allDragging) return [];
    }
    // NOTE: a sofa with per-seat recliner/power upgrades STILL goes seamless.
    // The composite hides each covered cell's module art but NOT its per-seat
    // overlays (wash / "P" badge / footrest), which render on top of the
    // seamless body because recliner cells get a higher z-index than the
    // composite (styles.cellRecliner). So power sofas link like any other run
    // instead of falling back to separate boxes.
    // 0) A CORNER (Corner + 2/3-seater + 1-seater chaise) is an L with MIXED
    //    cell rotations (the chaise turns 90°), so it must be handled before the
    //    uniform-rot straight-run gate below. Draws the same connected L as the
    //    Quick Pick preview so the canvas matches it. Uses the drag-aware
    //    displayCells so the overlay tracks a whole-group drag.
    const cornerCells = displayCells.filter((c) => c.id != null && runIds.has(c.id));
    const cornerComp = cornerCompositeFromCells(cornerCells, depth);
    if (cornerComp) return [{ kind: 'corner' as const, key: i, ...cornerComp, ids: runIds }];
    const runFilter = displayCells.filter((c) => c.id != null && runIds.has(c.id));
    // The PNG (gate 1) and single-row seamless (gate 2) paths assume ONE uniform
    // rotation. A mixed-rotation arrangement — an L built from straight modules
    // (the chaise turned 90°), a rotated leg — skips them and goes straight to
    // the universal group renderer (gate 3) below.
    const rot = sofaCells[0]!.rot;
    const uniformRot = !runCells.some((c) => c.rot !== rot);
    if (uniformRot) {
      // 1) A recognised CLOSED bundle SHAPE with dedicated artwork (2S/3S/2+L/3+L)
      //    → rasterised PNG (Loo's tuned art). Skipped for functional (power/
      //    recliner) and wide-arm 1B/2B seats — the bundle PNG would paint generic
      //    art and drop the badge / wide bench; those fall through to code-drawn.
      //    ALSO skipped when the group's compartments aren't the bundle's
      //    canonical breakdown (canonicalMatchesCells): detectBundle matches a
      //    multiset of families, so a hand-built 1A(LHF) + 1NA + 1A(RHF) signs as
      //    3S — and the 3S art draws the canonical TWO compartments, i.e. a sofa
      //    the customer is not buying (Loo 2026-09-01). Those fall through to the
      //    code-drawn seamless run below, which draws every real module boundary.
      const runHasFunctional = sofaCells.some((c) => isFunctionalSeat(c.moduleId));
      const runHasWideArm = sofaCells.some((c) => isWideArmSeat(c.moduleId));
      if (sofaCells.length >= 2 && !runHasFunctional && !runHasWideArm && analyzeSofa(sofaCells, depth).closed) {
        const bundle = g.bundle ?? detectBundle(sofaCells.map((c) => c.moduleId));
        const bbSofa = cellsBbox(displayCells.filter((c) => c.id != null && sofaIds.has(c.id)), depth);
        if (bundle && bbSofa && canonicalMatchesCells(sofaCells, bundle)) {
          const flip: 'L' | 'R' = sofaCells.find((c) => c.moduleId === 'L(LHF)') ? 'L' : 'R';
          const isLShape = bundle.id === '2+L' || bundle.id === '3+L';
          const src = `${ASSET_BASE}/${bundle.id}${isLShape ? `-${flip}` : ''}.png`;
          const compBbox = bboxCache.get(src);
          if (compBbox) return [{ kind: 'png' as const, key: i, src, bb: bbSofa, rot, compBbox, ids: sofaIds }];
          return []; // art not measured yet — wait one frame, don't code-draw a shape that has art
        }
      }
      // 2) A single straight ROW (incl. interior console, wide-arm 1B/2B, power
      //    seats) → one continuous code-drawn sofa via buildSeamlessRun.
      const run = buildSeamlessRun(runFilter, depth, rot);
      const bbRun = cellsBbox(runFilter, depth);
      if (run && bbRun) return [{ kind: 'generic' as const, key: i, bb: bbRun, rot, run, ids: runIds }];
    }
    // 3) UNIVERSAL gap-free fallback for ANY OTHER contiguous arrangement built
    //    from plain seats, interior consoles AND corner (CNR) pieces: L from
    //    straight modules, mixed rotation, 2-row, a partial corner-in-progress
    //    (2A + CNR awaiting its chaise) or a 4+-piece corner (2A + 1NA + CNR +
    //    1B) that the exact-3 corner composite can't represent (Loo 2026-06-04,
    //    "should be link together"). renderSeamlessGroup draws the CNR's two
    //    backed edges as wrapped band, and the L-Shape chaise's outer arm from
    //    its lCap edge — so an L now joins the run too instead of falling back
    //    to detached per-module art (Loo 2026-06-09). Replaces the old
    //    per-module tiling that left gaps at the seams. rot:0 — each cell's
    //    rotation is baked in.
    const bbGroup = cellsBbox(runFilter, depth);
    if (isDrawnAsGroup(runCells) && bbGroup) {
      return [{ kind: 'group' as const, key: i, bb: bbGroup, rot: 0 as Rot, cells: runFilter, ids: runIds }];
    }
    return [];
  });
  const compositeCoveredIds = new Set<string>(
    activeComposites.flatMap((c) => Array.from(c.ids)),
  );

  /* ─── On a phone (owner 2026-12-27) ──────────────────────────────
     + and − of Add module, the pill by what is picked, and a room that keeps the
     sofa inside. Where a module goes is lib/sofa-room.ts. */

  const pickNothing = () => {
    setSelectedId(null);
    setSelectedGroupIds(null);
    setEditingGroupIds(null);
    setSelectedAccessoryId(null);
    setFreshId(null);
  };

  /** A tap on a module: a finished sofa is picked whole, unless its modules are being edited.
   *  Gives the modules a drag moves. */
  const pickOnPhone = (id: string): string[] => {
    const sofa = analyses.find((a) => a.closed && a.group.some((c) => c.id === id))?.group ?? [];
    const ids = sofa.flatMap((c) => c.id ?? []);
    const whole = ids.length > 0 && !ids.every((x) => editingGroupIds?.has(x)) && sofa[0]!.moduleId !== 'HEADREST';
    setSelectedAccessoryId(null);
    setFreshId(null);
    setTappedId(id);
    setSelectedId(whole ? null : id);
    setSelectedGroupIds(whole ? ids : null);
    if (!editingGroupIds?.has(id)) setEditingGroupIds(null);
    return whole ? ids : [id];
  };

  /** Without a finger: Enter or space picks, the arrows move by 10cm. */
  const onModuleKey = (id: string, e: KeyboardEvent) => {
    const step = { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, -10], ArrowDown: [0, 10] }[e.key];
    if (!step && e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    const ids = new Set(pickOnPhone(id));
    if (step) setCells((prev) => moveSofa(prev, step[0]!, step[1]!, depth, room, ids));
  };

  const editModules = (ids: string[]) => {
    setEditingGroupIds(new Set(ids));
    setSelectedGroupIds(null);
    setSelectedId(tappedId && ids.includes(tappedId) ? tappedId : ids[0] ?? null);
  };

  const addFromWindow = (moduleId: string) => {
    const id = nextCellId();
    let next = addModule(cells, moduleId, id, depth, room, extraArms);
    if (!next && roomScale === 1) {
      // The sofa outgrows the room: so does the room.
      const big = roomOf(BIG_ROOM);
      next = addModule(moveSofa(cells, (big.w - roomW) / 2, (big.h - roomH) / 2, depth, big), moduleId, id, depth, big, extraArms);
      if (next) setRoomScale(BIG_ROOM);
    }
    if (!next) {
      flashNote('There is no space left in the room.');
      return;
    }
    pickNothing();
    setCells(next.cells);
    if (next.loose) setSelectedId(id); else setFreshId(id);
  };

  const takeModuleOff = (id: string) => {
    pickNothing();
    setCells(takeOff(cells, id, depth, room, extraArms));
  };

  /** The arrows of the pill. To the left is three turns to the right. */
  const turnPicked = (left: boolean) => {
    for (let i = left ? 3 : 1; i > 0; i -= 1) {
      if (selectedGroupIds) rotateGroup(selectedGroupIds);
      else if (selectedId) rotateCell(selectedId);
    }
  };

  const toggleRoom = () => {
    const scale = roomScale === 1 ? BIG_ROOM : 1;
    if (isPhone) {
      const next = roomOf(scale);
      const box = cellsBbox(cells, depth);
      if (box && (box.w > next.w || box.h > next.h)) {
        flashNote('The sofa does not fit the small room.');
        return;
      }
      // What was in the middle stays there.
      setCells((prev) => moveSofa(prev, (next.w - roomW) / 2, (next.h - roomH) / 2, depth, next));
    }
    setRoomScale(scale);
  };

  // A sofa can come to lie outside the room: turned at the wall, laid out in the bigger
  // room before, or wider at another seat size.
  useEffect(() => {
    const box = isPhone && !draftDelta ? cellsBbox(cells, depth) : null;
    if (!box || (box.x > -1 && box.y > -1 && box.x + box.w < roomW + 1 && box.y + box.h < roomH + 1)) return;
    const grow = roomScale === 1 && (box.w > roomW || box.h > roomH);
    const next = grow ? roomOf(BIG_ROOM) : room;
    setCells((prev) => moveSofa(prev, (next.w - roomW) / 2, (next.h - roomH) / 2, depth, next));
    if (grow) setRoomScale(BIG_ROOM);
  }, [isPhone, draftDelta, cells, depth, room, roomW, roomH, roomScale, setCells]);

  const countOf = (moduleId: string) => cells.filter((c) => c.moduleId === moduleId).length;
  const tileOf = ({ m, label, src, priceRm, custom }: (typeof palette)[number]): Tile => {
    const k = Math.min(42 / m.w, 38 / m.d);
    return {
      id: m.id,
      name: m.id,
      note: custom && label ? label : moduleWords(m),
      price: layoutOnly ? undefined : priceRm != null ? fmtRM(priceRm) : SET_ONLY,
      picture: (
        <span className={styles.tileArt} style={{ width: m.w * k, height: m.d * k }}>
          <img src={src} style={fillBox(src, m.w * k, m.d * k)} alt="" draggable={false} />
        </span>
      ),
      count: countOf(m.id),
      onAdd: () => addFromWindow(m.id),
      onTake: () => {
        const last = cells.filter((c) => c.moduleId === m.id).pop();
        if (last?.id) takeModuleOff(last.id);
      },
    };
  };
  const accessoryTileOf = (o: SofaAccessoryOption): Tile => {
    const mine = accessories.filter((p) => p.modelId === o.modelId);
    const placed = (role: SofaAccessoryRole) => accessories.filter((p) => accessoryById.get(p.modelId)?.role === role);
    const hasPlace = nextSlotFor(o, cells, accessories, accessoryById, depth) !== null;
    // Marketing lays a sofa out to buy it: a missing selling price stops nothing there.
    const priced = !!layoutOnly || isPriced(o);
    return {
      id: o.modelId,
      name: o.name,
      note: hasPlace ? ACCESSORY_PLACE[o.role]
        : cells.length === 0 ? 'Add a module first'
          : o.role === 'arm' ? 'Both ends have one'
            : o.role !== 'back-support' ? 'No back to put it on'
              : placed('back').length > 0 ? 'One behind each cushion' : 'Add a back cushion first',
      price: layoutOnly ? o.code : `${priced ? fmtAccessoryPrice(o.priceSen as number) : 'Price not set'} · ${o.code}`,
      picture: <SofaAccessoryArt role={o.role} />,
      count: mine.length,
      full: !hasPlace || !priced,
      onAdd: () => addAccessory(o),
      onTake: () => {
        // The cushions with a back support behind them last: that one goes with them.
        const alone = mine.filter((p) => o.role !== 'back' || !placed('back-support').some((q) => q.cellId === p.cellId && q.slot === p.slot));
        const last = alone.pop() ?? mine.pop();
        if (last) removeAccessory(last.id);
      },
    };
  };
  // Never more than three tabs. The accessories get their own only on a sofa sold by its length.
  const moduleTabs = (): TileTab[] => {
    if (paletteWaiting) return [];
    const tiles = PALETTE_GROUPS.flatMap((g) => palette.filter(({ m }) => m.group === g));
    const [ones, twos] = (['1-seater', '2-seater'] as const).map((g) => tiles.filter(({ m }) => m.group === g).map(tileOf)) as [Tile[], Tile[]];
    const others = tiles.filter(({ m }) => m.group !== '1-seater' && m.group !== '2-seater').map(tileOf);
    const pieces = accessoryOptions.map(accessoryTileOf);
    const bySeats = ones.length + twos.length > 0;
    return [
      { value: 'one', label: '1-seater', modules: ones, accessories: [] },
      { value: 'two', label: '2-seater', modules: twos, accessories: [] },
      { value: 'others', label: 'Others', modules: others, accessories: bySeats ? pieces : [] },
      { value: 'accessory', label: 'Sofa accessory', modules: [], accessories: bySeats ? [] : pieces },
    ].filter((t) => t.modules.length + t.accessories.length > 0);
  };

  const pill = (() => {
    if (!isPhone || draftDelta || accDrag) return null;
    // The window's white panel lies over the last 10px of the room.
    const view = { w: roomW, h: adding ? roomH - 10 / visualScale : roomH, scale: visualScale, zoom: roomScale };
    const piece = accessories.find((p) => p.id === selectedAccessoryId);
    const lead = piece?.cellId ?? selectedGroupIds?.[0] ?? selectedId;
    const sofa = analyses.find((a) => a.group.some((c) => c.id === lead));
    if (!lead || !sofa) return null;
    const ids = sofa.group.flatMap((c) => c.id ?? []);
    const box = boundsWithArms(cellsBbox(sofa.group, depth)!, new Set(ids), accRects);
    const around = ids.length > 1 ? box : null;
    const picked = piece ? [] : selectedGroupIds ?? [selectedId];
    const others = cells.flatMap((c) => (picked.includes(c.id!) ? [] : cellBbox(c, depth) ?? []));
    if (piece) {
      const option = accessoryById.get(piece.modelId);
      const rect = accRects.find((r) => r.id === piece.id)?.rect;
      return option && rect && (
        <RoomPill
          label={`${option.name} on the sofa`} name={option.code} picked={rect} sofa={box} others={others} view={view}
          // Marketing's colour is the form's, for the whole sofa.
          onColour={layoutOnly ? undefined : () => setAccessoryColourFor(piece.id)}
          onRemove={() => removeAccessory(piece.id)} removeLabel={`Remove ${option.name}`}
        />
      );
    }
    if (selectedGroupIds) {
      return (
        <RoomPill
          label="Whole sofa" picked={box} sofa={around} others={others} view={view} onTurn={turnPicked}
          // One sofa is cleared with "Clear all".
          onRemove={effectiveBuildCount > 1 ? () => removeGroup(selectedGroupIds) : undefined} removeLabel="Remove whole sofa"
          word={{ text: 'Edit', onClick: () => editModules(ids) }}
        />
      );
    }
    const cell = sofa.group.find((c) => c.id === selectedId)!;
    return (
      <RoomPill
        label={`${cell.moduleId} module`} picked={cellBbox(cell, depth)!} sofa={around} others={others} view={view} onTurn={turnPicked}
        seat={canSizeModule(cell) ? { sizes: seatSizes, value: cellDepth(cell, depth), onChange: (size) => sizeModule(cell.id!, size) } : undefined}
        onRemove={() => takeModuleOff(cell.id!)} removeLabel={`Remove ${cell.moduleId}`}
        word={sofa.closed && cell.moduleId !== 'HEADREST' ? {
          text: 'Done',
          onClick: () => { setEditingGroupIds(null); setSelectedId(null); setSelectedGroupIds(ids); },
        } : undefined}
      />
    );
  })();

  /* ─── Render ───────────────────────────────────────────────────── */

  const fabricPicker = productId?.startsWith('mfg-') && enabledFabricCodes === undefined && modelCustomizerState !== 'ready' ? (
    <p className={styles.hint}>{modelCustomizerState === 'pending' ? 'Loading fabrics…' : 'Could not load fabrics.'}</p>
  ) : (
    <FabricColourPicker
      productFabrics={fabricSeriesRows}
      fabricId={fabricSel?.fabricId ?? null}
      fabricLabel={fabricSel?.fabricLabel ?? null}
      colourId={fabricSel?.colourId ?? null}
      onChange={(next) => {
        setFabricSel(next);
        onFabricChange?.(next);
      }}
      category="SOFA"
      addonConfig={addonCfgQ.data ?? null}
      modelOverride={modelFabricOverride}
      levelExtraRM={tierExtraRM}
      enabledColourIds={productId?.startsWith('mfg-') ? fabricCodes : null}
      optional
      onClear={() => { setFabricSel(null); onFabricChange?.(null); }}
      grid={isPhone}
    />
  );
  const addonsPicker = !layoutOnly && specialAddons && onSpecialSelChange && (
    <SpecialAddonsPicker addons={specialAddons} value={specialSel} onChange={onSpecialSelChange} buildCompartments={leadCompartments} />
  );
  const total = (
    <div>
      <span className="t-eyebrow">{allClosed && cells.length > 0 && !noPrice ? 'Total' : 'Provisional'}</span>
      {/* extraAmountRm and the add-ons are per-unit on the LEAD group only
          (see handleAdd), so they're added ONCE here — not × groups.length
          like fabric/leg. */}
      {noPrice ? <span className={styles.footerPrice}>—</span> : (
        <PriceTag className={styles.footerPrice} amount={Math.round(priceResult.total + (sofaFabricDelta + legSurchargeRm) * priceResult.groups.length + extraAmountRm + specialsRm + accessoriesRm)} size="lg" />
      )}
      {/* Combo cue (HOOKKA parity) — when any group priced via a combo,
          show the savings the combo gave over the matched subset's own
          à-la-carte sum. Extra modules outside the combo subset stay at
          full price and are already folded into the Total above. */}
      {(() => {
        const comboSavings = priceResult.groups.reduce(
          (s, g) =>
            g.basis === 'combo' && g.comboSubsetALaCarte != null && g.comboPrice != null
              ? s + Math.max(0, g.comboSubsetALaCarte - g.comboPrice)
              : s,
          0,
        );
        const hasExtras = priceResult.groups.some(
          (g) => g.basis === 'combo' && (g.comboExtrasALaCarte ?? 0) > 0,
        );
        if (comboSavings <= 0) return null;
        return (
          <span className={styles.comboCue}>
            Combo applied · saves RM {comboSavings.toLocaleString('en-MY', { maximumFractionDigits: 0 })}
            {hasExtras ? ' · extras at full price' : ''}
          </span>
        );
      })()}
      {/* PWP (换购) redeem moved to the shared top bar (Configurator's
          sofaCenterSlot, 2026-06-02) so BOTH Quick Pick + Customize can
          apply a code. The line still carries pwp/pwpCode via handleAdd's
          per-group stamp (props from the parent). */}
    </div>
  );
  const closeWindow = () => {
    setFreshId(null);
    setPhoneWindow(null);
  };
  /** The bar of the two windows on a phone: the total goes on, Done goes back to the page. */
  const windowBar = (
    <div role="group" className={`${styles.priceBar} ${styles.windowBar}`} aria-label="Configuration total and actions">
      {!layoutOnly && total}
      <div className={styles.priceActions}>
        <Button variant="primary" onClick={closeWindow}>Done</Button>
      </div>
    </div>
  );
  const optionsChosen = [
    legHeight && (/^\d/.test(legHeight) ? `${legHeight} legs` : legHeight),
    ...specialSel.map((x) => x.label),
    (extraAddonNote.trim() || extraAmountRm > 0) && 'Special order',
  ].filter(Boolean);
  const optionTabs: OptionsTab[] = [
    { value: 'fabric', label: 'Fabric', sub: fabricSel ? fabricSel.colourLabel ?? `${fabricSel.fabricLabel} · KIV` : 'Confirm later', content: fabricPicker },
    {
      value: 'legs', label: 'Legs & add-ons', sub: optionsChosen.length > 1 ? `${optionsChosen.length} chosen` : optionsChosen[0] || 'None',
      content: <>{legBlock}{addonsPicker}{remarkBlock}</>,
    },
    ...(voucher ? [{
      value: 'promo', label: 'Promo', sub: voucher.code ?? (voucher.ready ? 'Code ready' : 'None'), subBurnt: !voucher.code && !!voucher.ready,
      content: <VoucherTab voucher={voucher} />,
    }] : []),
  ];

  return (
    <div className={styles.shell} data-fit-sofa={toolbarTarget ? '' : undefined}>
      {!isPhone && (
      <dialog open className={styles.palette} aria-label="Modules and sofa options">
        {pwpBlock && <div className={styles.palettePwp}>{pwpBlock}</div>}
        <div className={styles.paletteHead}>
          <span className="t-eyebrow">Modules</span>
          <span className={styles.hint}>Tap to add</span>
        </div>
        <div className={styles.paletteList} aria-busy={modelCustomizerState === 'pending'}>
          {paletteWaiting ?? PALETTE_GROUPS.map((g) => {
            const items = palette.filter(({ m }) => m.group === g);
            if (items.length === 0) return null;
            return (
              <div key={g} className={styles.paletteGroup}>
                <div className={styles.paletteGroupHead}>{g}</div>
                {items.map(({ m, label, src, priceRm }) => (
                  <button
                    key={m.id}
                    type="button"
                    className={styles.paletteItem}
                    onClick={() => addCell(m.id)}
                    title={m.label}
                  >
                    <div className={styles.paletteArt}>
                      <img src={src} alt={m.label} draggable={false} />
                    </div>
                    <div className={styles.paletteInfo}>
                      <div className={styles.paletteCode}>{m.id}</div>
                      <div className={styles.paletteSub}>{label ?? m.label.replace(`${m.id} · `, '')}</div>
                      {!layoutOnly && <div className={styles.palettePrice}>{priceRm != null ? fmtRM(priceRm) : SET_ONLY}</div>}
                    </div>
                    <span className={styles.paletteAdd} aria-hidden>+</span>
                  </button>
                ))}
              </div>
            );
          })}
          {/* Sofa Accessories this Model offers (Modular › Sofa accessories).
              Tap to attach to the next free seat / armless end (back cushions
              and lumbar pillows: no limit); drag a piece on the canvas to move
              it. One without a selling price can't be added — Houzs would book
              whatever the tablet sent for it. */}
          {modelCustomizerState === 'ready' && accessoryOptions.length > 0 && (
            <div className={styles.paletteGroup}>
              <div className={styles.paletteGroupHead}>Sofa accessories</div>
              {accessoryOptions.map((o) => {
                // Marketing lays a sofa out to buy it: a missing selling price stops nothing there.
                const priced = !!layoutOnly || isPriced(o);
                return (
                  <button
                    key={o.modelId}
                    type="button"
                    className={styles.paletteItem}
                    disabled={!priced}
                    onClick={() => addAccessory(o)}
                    title={priced ? `${o.name} · ${SOFA_ACCESSORY_ROLE_LABEL[o.role]}` : 'No selling price yet — set it in Products › SKU Master'}
                  >
                    <div className={styles.paletteArt}><SofaAccessoryArt role={o.role} /></div>
                    <div className={styles.paletteInfo}>
                      <div className={styles.paletteCode}>{o.code}</div>
                      <div className={styles.paletteSub}>{SOFA_ACCESSORY_ROLE_LABEL[o.role]}</div>
                      {!layoutOnly && <div className={styles.palettePrice}>{priced ? fmtAccessoryPrice(o.priceSen as number) : 'Price not set'}</div>}
                    </div>
                    <span className={styles.paletteAdd} aria-hidden>+</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
        {layoutOnly ? layoutOnly.railBlock : fabricPicker}
        {addonsPicker}
        {legBlock}
        {remarkBlock}
      </dialog>
      )}

      <section className={styles.canvasCol}>
        <div className={styles.mobileCanvasActions}>
          <Button variant="secondary" onClick={() => setPhoneWindow('modules')}>
            <Plus size={18} strokeWidth={1.75} /> Add module
          </Button>
          {!layoutOnly && (
            <Button variant="ghost" onClick={() => { pickNothing(); setPhoneWindow('options'); }}>
              <SlidersHorizontal size={18} strokeWidth={1.75} /> Fabric &amp; options
            </Button>
          )}
        </div>
        {!layoutOnly && (
          <div className={styles.mobilePreviewPrice}>
            {allClosed && cells.length > 0 && !noPrice ? 'Total ' : 'Provisional '}
            {noPrice ? '—' : fmtRM(priceResult.total + (sofaFabricDelta + legSurchargeRm) * priceResult.groups.length + extraAmountRm + specialsRm + accessoriesRm)}
          </div>
        )}
        <header className={styles.canvasHead}>
          <div>
            <span className="t-eyebrow">Custom build · drag to lay out</span>
            <h2 className={styles.canvasTitle}>
              {cells.length === 0 ? 'Empty room' : `${cells.length} module${cells.length === 1 ? '' : 's'}`}
            </h2>
          </div>
          <div className={styles.headTools}>
            {!layoutOnly && <span className={styles.depthChip}>{[...new Set(cells.length ? cells.map((c) => cellDepth(c, depth)) : [depth])].map((s) => seatSizeText(s).replace('"', '″')).join(' + ')} seat</span>}
            <button
              type="button"
              className={styles.clearBtn}
              onClick={toggleRoom}
              title={roomScale === 1 ? 'Expand room (lay out multiple sofas)' : 'Reset to single-sofa room'}
            >
              {roomScale === 1 ? (
                <><Maximize2 size={14} strokeWidth={1.75} /> Expand room</>
              ) : (
                <><Minimize2 size={14} strokeWidth={1.75} /> {isPhone ? 'Shrink room' : 'Reset room'}</>
              )}
            </button>
            {analyses.map((a, i) => {
              const g = priceResult.groups[i];
              if (!a.closed) return null;
              return g?.bundle && g.bundlePrice != null && g.basis === 'bundle' ? (
                <span key={i} className={styles.bundlePill}>
                  {analyses.length > 1 ? `${String.fromCharCode(65 + i)}: ` : ''}{g.bundle.label} · {fmtRM(g.bundlePrice)}
                </span>
              ) : null;
            })}
            {analyses.some((a) => !a.closed) && (
              <span className={styles.notMatchPill}>
                {analyses.find((a) => !a.closed)?.reason ?? 'Not closed'}
              </span>
            )}
            {allClosed && stillNeeded && (
              <span className={styles.notMatchPill}>{stillNeeded.full}{stillNeededWhere ? ` — ${stillNeededWhere}` : ''}</span>
            )}
            {noPrice && <span className={styles.notMatchPill}>{noPrice.full}</span>}
            {unpricedPieces.length > 0 && (
              <span className={styles.notMatchPill}>
                No selling price: {unpricedPieces.map((o) => o.code).join(', ')}
              </span>
            )}
            {note && !adding && (
              <span className={styles.accessoryNotePill} role="status">{note}</span>
            )}
            {cells.length > 0 && (
              <button type="button" className={styles.clearBtn} onClick={clearAll}>
                <Eraser size={14} strokeWidth={1.75} /> Clear all
              </button>
            )}
          </div>
        </header>

        {startedFrom && cells.length > 0 && (
          <p className={styles.startedFrom} role="status">
            {startedFrom.said}
            {/* The canvas tidies 2A + 1A into 1A + 2A by itself, and the salesperson changes what they like. */}
            {[...startedFrom.parts].sort().join() !== cells.map((c) => c.moduleId).sort().join() && ` Now on the canvas: ${layoutName(orderSofaCellsLeftToRight(cells, depth).map((c) => c.moduleId))}.`}
          </p>
        )}

        <RoomPlacement phone={isPhone} slot={roomSlot}>
        <div
          ref={viewportRef}
          className={`${styles.stageViewport} ${roomSlot ? styles.inWindow : ''}`}
          style={isPhone ? { '--square': `${50 * visualScale}px` } as CSSProperties : undefined}
        >
        <div
          className={styles.stage}
          style={{
            // How much bigger the room is, for what keeps its size on a phone's screen.
            ...(isPhone ? { '--z': roomScale } as CSSProperties : null),
            width: roomW * SCALE,
            height: roomH * SCALE,
            transform: `scale(${visualScale})`,
            transformOrigin: 'top left',
            left: toolbarTarget ? `calc(50% - ${roomW * SCALE * visualScale / 2}px)` : undefined,
            top: toolbarTarget ? `calc(50% - ${roomH * SCALE * visualScale / 2}px)` : undefined,
          }}
          onPointerDown={(e) => {
            // Click on empty stage (not on a cell or group outline) — deselect.
            if (e.target === e.currentTarget) pickNothing();
          }}
        >
          {/* Closed sofa group outlines. Tap to select the whole sofa; when
              active, the outline becomes pointer-events:none so the inner
              modules receive drag events (and move together via the
              selectedGroupIds membership check in onCellPointerDown). */}
          {analyses.map((a, gi) => {
            if (!a.closed) return null;
            // An attached headrest renders as a band; it shouldn't get its own
            // tappable group outline (it would float at the 50×30 footprint).
            // Use the LIVE (display) position so it stays hidden mid-drag too.
            if (a.group.length === 1 && a.group[0]!.moduleId === 'HEADREST') {
              const dh = displayCells.find((c) => c.id === a.group[0]!.id);
              if (dh && headrestBackTarget(dh, displayCells, depth)) return null;
            }
            // Cell.id is technically optional on the type but every cell we
            // create goes through nextCellId(), so the filter is just a TS
            // narrowing aid — it never actually drops anything.
            const groupIds = a.group.map((c) => c.id).filter((id): id is string => id != null);
            const groupSet = new Set(groupIds);
            // Skip rendering the outline + toolbar while this group is in
            // per-module edit mode — outline would otherwise block per-cell
            // clicks (the whole point of the mode is to access cells). On a
            // phone it only shows, and takes no taps.
            if (!isPhone && editingGroupIds && groupIds.every((id) => editingGroupIds.has(id))) return null;
            // Use displayCells (with draft drag delta applied) so the outline
            // tracks the moving sofa instead of orphaning at the start position.
            const displayedGroupCells = displayCells.filter((c) => c.id != null && groupSet.has(c.id));
            const cellsBb = cellsBbox(displayedGroupCells, depth);
            if (!cellsBb) return null;
            // Extra arms (Sofa Accessory) are part of the sofa's outline.
            const bb = boundsWithArms(cellsBb, groupSet, accRects);
            const isActive = selectedGroupIds != null
              && selectedGroupIds.length === groupIds.length
              && groupIds.every((id) => selectedGroupIds.includes(id));
            const isDraggingThisGroup =
              draftDelta != null && draftDelta.ids.some((id) => groupSet.has(id));
            return (
              <div
                key={`grp-${gi}`}
                className={`${styles.groupOutline} ${isActive ? styles.groupOutlineActive : ''}`}
                style={{
                  left: bb.x * SCALE - 6,
                  top: bb.y * SCALE - 6,
                  width: bb.w * SCALE + 12,
                  height: bb.h * SCALE + 12,
                }}
                onPointerDown={(e) => {
                  if (isActive) return; // pass through to inner module
                  e.stopPropagation();
                  setSelectedId(null);
                  setSelectedGroupIds(groupIds);
                }}
                title={isActive ? 'Whole sofa selected — drag any module to move together' : 'Tap to select the whole sofa'}
              >
                {!isActive && !isPhone && (
                  <div className={styles.groupBadge} aria-hidden>
                    Whole sofa
                  </div>
                )}
                {isActive && !isDraggingThisGroup && !isPhone && (
                  <div className={styles.groupTools} onPointerDown={(e) => e.stopPropagation()}>
                    <span className={styles.groupToolsLabel}>Whole sofa · drag to move</span>
                    <button
                      type="button"
                      className={styles.groupToolsBtn}
                      onClick={() => rotateGroup(Array.from(groupSet))}
                      title="Rotate whole sofa 90°"
                      aria-label="Rotate whole sofa"
                    >
                      <RotateCw size={12} strokeWidth={2} />
                    </button>
                    <button
                      type="button"
                      className={styles.groupToolsBtn}
                      onClick={() => removeGroup(Array.from(groupSet))}
                      title="Remove whole sofa"
                      aria-label="Remove whole sofa"
                    >
                      <Trash2 size={12} strokeWidth={2} />
                    </button>
                    <button
                      type="button"
                      className={`${styles.groupToolsBtn} ${styles.groupToolsBtnGhost}`}
                      onClick={() => {
                        setEditingGroupIds(new Set(groupIds));
                        setSelectedGroupIds(null);
                      }}
                    >
                      Edit modules
                    </button>
                  </div>
                )}
              </div>
            );
          })}

          {/* Per-group length × depth dim labels. Top callout = length (w),
              right callout = depth (h). bbox derived from displayCells so the
              callouts track the live drag delta and stay glued to the sofa. */}
          {groups.map((g, gi) => {
            const ids = new Set(g.map((c) => c.id).filter((id): id is string => id != null));
            // An attached headrest renders as a band on the sofa; hide its own
            // 50/30 callouts so they don't duplicate the sofa's. Use the LIVE
            // (display) position so the label stays hidden mid-drag too.
            if (g.length === 1 && g[0]!.moduleId === 'HEADREST') {
              const dh = displayCells.find((c) => c.id === g[0]!.id);
              if (dh && headrestBackTarget(dh, displayCells, depth)) return null;
            }
            // Suppress dim callouts while this group is in per-module edit
            // mode — they belong to the "fixed complete sofa" view that the
            // user has just stepped out of.
            if (!isPhone && editingGroupIds && Array.from(ids).every((id) => editingGroupIds.has(id))) return null;
            // A loose module beside a sofa has no measure on a phone: there is no room for it.
            if (isPhone && g.length === 1 && groups.length > 1 && !analyses[gi]?.closed) return null;
            const displayedGroup = displayCells.filter((c) => c.id != null && ids.has(c.id));
            const cellsBb = cellsBbox(displayedGroup, depth);
            if (!cellsBb) return null;
            // The length includes any extra arm (Sofa Accessory) — the sofa is wider.
            const bb = boundsWithArms(cellsBb, ids, accRects);
            // If a headrest band sits above this sofa group, lift the length
            // callout above the band so the "…cm" label doesn't overlap it.
            // (Band thickness = headrest depth, 30cm.) Matched on the modules'
            // own box — the headrest knows nothing of extra arms.
            const bandAbove = displayCells.some((c) => {
              if (c.moduleId !== 'HEADREST') return false;
              const back = headrestBackTarget(c, displayCells, depth);
              return !!back && Math.abs(back.x - cellsBb.x) < 1 && Math.abs(back.y - cellsBb.y) < 1 && Math.abs(back.w - cellsBb.w) < 1;
            });
            // In a phone's bigger room they are drawn larger, and they stay inside it.
            const wide = isPhone && roomScale > 1;
            const calloutY = bb.y * SCALE - (wide ? 40 : 30) - (bandAbove ? 30 * SCALE : 0);
            const topCalloutY = isPhone ? Math.max(calloutY, 4 * roomScale) : calloutY;
            const calloutX = (bb.x + bb.w) * SCALE + (wide ? 26 : 12);
            return (
              <Fragment key={`dim-${gi}`}>
                <div
                  className={`${styles.groupDim} ${styles.groupDimTop}`}
                  style={{
                    left: bb.x * SCALE,
                    top: topCalloutY,
                    width: bb.w * SCALE,
                  }}
                  aria-hidden
                >
                  <span className={styles.groupDimTickV} />
                  <span className={styles.groupDimLine} />
                  <span className={styles.groupDimLabel}>
                    {Math.round(bb.w)}<span className={styles.groupDimUnit}>cm</span>
                  </span>
                  <span className={styles.groupDimTickV} />
                </div>
                <div
                  className={`${styles.groupDim} ${styles.groupDimRight}`}
                  style={{
                    left: isPhone ? Math.min(calloutX, roomW * SCALE - 28 * roomScale) : calloutX,
                    top: bb.y * SCALE,
                    height: bb.h * SCALE,
                  }}
                  aria-hidden
                >
                  <span className={styles.groupDimTickH} />
                  <span className={styles.groupDimLineV} />
                  <span className={`${styles.groupDimLabel} ${styles.groupDimLabelV}`}>
                    {Math.round(bb.h)}<span className={styles.groupDimUnit}>cm</span>
                  </span>
                  <span className={styles.groupDimTickH} />
                </div>
              </Fragment>
            );
          })}

          {displayCells.map((c) => {
            const m = findModule(c.moduleId);
            if (!m) return null;
            const fp = moduleFootprint(m, c.rot, cellDepth(c, depth));
            const isSelected = c.id === selectedId;
            const inViolation = c.id != null && violationCellIds.has(c.id);
            // Attached headrest → draw as a band over ONE seat of the sofa back.
            const headrestSeat = c.moduleId === 'HEADREST'
              ? headrestSeatRect(c, displayCells, depth) : null;
            const px = (headrestSeat ? headrestSeat.x : (c.x ?? 0)) * SCALE;
            const py = (headrestSeat ? headrestSeat.y - fp.h : (c.y ?? 0)) * SCALE;
            const w = (headrestSeat ? headrestSeat.w : fp.w) * SCALE;
            const h = fp.h * SCALE; // band thickness = headrest depth (30cm)
            // cellArt size & position depends on rotation:
            //   rot 0 / 180: silhouette stretches to fill the cell (w × h) so
            //     adjacent cells abut without the 5px-each-side padding gap
            //     that the 28" depth extension would otherwise introduce.
            //   rot 90 / 270: cellArt uses the PRE-rotation module dims
            //     (m.w × m.d) so the silhouette PNG keeps its drawn aspect
            //     when rotated by transform:rotate — otherwise stretching to
            //     fp.w × fp.h would warp the silhouette before the CSS
            //     rotation snaps it sideways. cellArt is centered inside the
            //     cell so the rotation pivot stays at the cell center.
            const isSideways = c.rot === 90 || c.rot === 270;
            const nativeW = isSideways ? m.w * SCALE : w;
            const nativeH = isSideways ? m.d * SCALE : h;
            return (
              <div
                key={c.id}
                className={`${styles.cell} ${isSelected || c.id === freshId ? styles.cellSelected : ''} ${inViolation ? styles.cellViolation : ''} ${(c.recliners ?? []).length > 0 ? styles.cellRecliner : ''}`}
                style={{ left: px, top: py, width: w, height: h }}
                {...(isPhone ? {
                  role: 'button',
                  tabIndex: 0,
                  'aria-label': selectedGroupIds?.includes(c.id!) ? `Whole sofa, ${c.moduleId}` : `${c.moduleId} module`,
                  'aria-pressed': isSelected || !!selectedGroupIds?.includes(c.id!),
                  onKeyDown: (e: KeyboardEvent) => onModuleKey(c.id!, e),
                } : null)}
                onPointerDown={(e) => onCellPointerDown(c.id!, e)}
                onPointerMove={onCellPointerMove}
                onPointerUp={onCellPointerUp}
                onPointerCancel={onCellPointerUp}
              >
                <div
                  className={styles.cellArt}
                  style={{
                    width: nativeW,
                    height: nativeH,
                    left: (w - nativeW) / 2,
                    top: (h - nativeH) / 2,
                    transform: `rotate(${c.rot}deg)`,
                    // When a footrest is open, let the recliner overlay
                    // extend BELOW the seat (out of the rotated cellArt box).
                    overflow: (c.recliners ?? []).some((r) => r.open) ? 'visible' : 'hidden',
                  }}
                >
                  {(() => {
                    // Hidden behind an active seamless composite — skip the
                    // module art so it can't peek out past the composite's
                    // edges as a faint double-image / ghost. The cell div still
                    // renders (keeps drag + selection working underneath the
                    // pointer-events:none composite).
                    if (c.id != null && compositeCoveredIds.has(c.id)) return null;
                    if (headrestSeat) {
                      // One-seat backrest band — matches the sofa's band colour
                      // so it reads as a backrest for that single seat.
                      return (
                        <div
                          style={{
                            position: 'absolute',
                            inset: 0,
                            background: SOFA_BAND,
                            border: `1px solid ${SOFA_INK}`,
                            borderRadius: 8,
                          }}
                        />
                      );
                    }
                    const artSrc = resolveModuleArtSrc(c.moduleId);
                    return <img src={artSrc} style={fillBox(artSrc, nativeW, nativeH)} alt={m.label} draggable={false} />;
                  })()}

                  {/* Per-seat upgrade overlays — render inside the rotated
                      cellArt so wash + badge + footrest auto-orient with the
                      module. Positioned in NATIVE module cm coords. Only shown
                      when this Model offers an upgrade (F3). */}
                  {offersUpgrade && (() => {
                    const rects = seatRectsCm(m, cellDepth(c, depth));
                    const recs = c.recliners ?? [];
                    return rects.map((rect, i) => {
                      const recState = recs.find((r) => r.seatIdx === i);
                      if (!recState) return null;
                      const sx = rect.x * SCALE;
                      const sy = rect.y * SCALE;
                      const sw = rect.w * SCALE;
                      const sh = rect.h * SCALE;
                      const vx = rect.visX * SCALE;
                      const vw = rect.visW * SCALE;
                      return (
                        <Fragment key={`rec-${i}`}>
                          <div
                            className={styles.reclineWash}
                            aria-hidden
                            style={{ left: vx, top: sy, width: vw, height: sh }}
                          />
                          <div
                            className={styles.reclineBadge}
                            aria-hidden
                            style={{ left: sx + sw / 2, top: sy + sh / 2 }}
                          >
                            {upgradeLabel}
                          </div>
                          {upgradeHasFootrest && recState.open && (
                            <div
                              className={styles.reclineFootrestWrap}
                              aria-hidden
                              style={{
                                left: vx,
                                top: sy + sh,
                                width: vw,
                                height: 35 * SCALE,
                              }}
                            >
                              <div className={styles.reclineFootrest} />
                              <div
                                className={styles.reclineSafety}
                                style={{ top: 35 * SCALE, height: 25 * SCALE }}
                              >
                                <span className={styles.reclineSafetyLabel}>Safety 25cm</span>
                              </div>
                            </div>
                          )}
                        </Fragment>
                      );
                    });
                  })()}

                  {/* Per-seat controls — only on the selected cell, and only
                      when this Model offers an upgrade (F3). Each eligible seat
                      gets an add (+) button; once added, a footrest open/close
                      toggle (power upgrades only — not headrest) plus a ✕ to
                      drop it. Label + price come from the Model's pricing. */}
                  {isSelected && c.id != null && offersUpgrade && (() => {
                    const rects = seatRectsCm(m, cellDepth(c, depth));
                    const recs = c.recliners ?? [];
                    const cid = c.id;
                    return rects.map((rect, i) => {
                      const recState = recs.find((r) => r.seatIdx === i);
                      const isRec = recState != null;
                      const isOpenSeat = recState?.open ?? false;
                      const vx = rect.visX * SCALE;
                      const vy = rect.y * SCALE;
                      const vw = rect.visW * SCALE;
                      const vh = rect.h * SCALE;
                      return (
                        <div
                          key={`seatctl-${i}`}
                          className={styles.seatCtl}
                          style={{ left: vx, top: vy, width: vw, height: vh }}
                          onPointerDown={(e) => e.stopPropagation()}
                        >
                          {!isRec && (
                            <button
                              type="button"
                              className={`${styles.seatBtn} ${styles.seatBtnAdd}`}
                              onClick={() => toggleSeatRecliner(cid, i)}
                              title={`Add ${upgradeLabel}${upgradePrice > 0 ? ` (+RM ${upgradePrice.toLocaleString('en-MY')})` : ''}`}
                            >
                              +
                            </button>
                          )}
                          {isRec && (
                            <div className={styles.seatCtlStack}>
                              {upgradeHasFootrest && (
                                <button
                                  type="button"
                                  className={`${styles.seatBtn} ${isOpenSeat ? styles.seatBtnOn : ''}`}
                                  onClick={() => toggleSeatReclinerOpen(cid, i)}
                                  title={isOpenSeat ? 'Close footrest' : 'Open footrest'}
                                >
                                  {isOpenSeat ? 'R.O' : 'R'}
                                </button>
                              )}
                              <button
                                type="button"
                                className={`${styles.seatBtn} ${styles.seatBtnRemove}`}
                                onClick={() => toggleSeatRecliner(cid, i)}
                                title={`Remove ${upgradeLabel}`}
                              >
                                ✕
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    });
                  })()}
                </div>
                {isSelected && !isPhone && (
                  <div className={styles.tools}>
                    {canSizeModule(c) && (
                      <span role="group" aria-label={`Seat size of ${c.moduleId}`} className={styles.seatSizes}>
                        {seatSizes.map((s) => (
                          <button
                            key={s}
                            type="button"
                            aria-pressed={cellDepth(c, depth) === s}
                            onClick={(e) => { e.stopPropagation(); sizeModule(c.id!, s); }}
                          >
                            {seatSizeText(s)}
                          </button>
                        ))}
                      </span>
                    )}
                    <IconButton
                      icon={<RotateCw size={14} strokeWidth={1.75} />}
                      aria-label="Rotate"
                      size="sm"
                      onClick={(e) => { e.stopPropagation(); rotateCell(c.id!); }}
                    />
                    <IconButton
                      icon={<Trash2 size={14} strokeWidth={1.75} />}
                      aria-label="Remove"
                      size="sm"
                      variant="secondary"
                      onClick={(e) => { e.stopPropagation(); removeCell(c.id!); }}
                    />
                  </div>
                )}
              </div>
            );
          })}

          {/* Bundle composite overlay — a group that forms a recognised closed
              shape renders as ONE continuous sofa (Quick Pick's artwork:
              continuous top frame, internal cushion lines, no module-to-module
              crack). The modules behind it are hidden (see compositeCoveredIds
              in the cell render) so nothing ghosts past its edges, and the art
              rotates with the group — see activeComposites above for the gating.
              pointer-events:none lets drags fall through to the hidden cells. */}
          {activeComposites.map((comp) => {
            const { key, bb, rot } = comp;
            const boxW = bb.w * SCALE;
            const boxH = bb.h * SCALE;
            // The composite art is drawn for the sofa's natural (un-rotated)
            // orientation. When the group is rotated 90/270 its bbox axes swap,
            // so lay the art out at its natural footprint, centre it on the
            // group box, then CSS-rotate it to fill the rotated footprint —
            // exactly how each module's cellArt rotates.
            const sideways = rot === 90 || rot === 270;
            const natW = sideways ? boxH : boxW;
            const natH = sideways ? boxW : boxH;
            return (
              <div
                key={`composite-${key}`}
                aria-hidden
                style={{
                  position: 'absolute',
                  left: bb.x * SCALE,
                  top: bb.y * SCALE,
                  width: boxW,
                  height: boxH,
                  pointerEvents: 'none',
                  zIndex: 1,
                  // PNG path crops its oversized img via overflow:hidden; the
                  // code-drawn path lets a functional seat's footrest extend
                  // past the sofa's front edge, so it must NOT clip.
                  overflow: comp.kind === 'png' ? 'hidden' : 'visible',
                }}
              >
                <div
                  style={{
                    position: 'absolute',
                    width: natW,
                    height: natH,
                    left: (boxW - natW) / 2,
                    top: (boxH - natH) / 2,
                    transform: `rotate(${rot}deg)`,
                    overflow: comp.kind === 'png' ? 'hidden' : 'visible',
                  }}
                >
                  {comp.kind === 'png' ? (() => {
                    const bw = comp.compBbox.r - comp.compBbox.l;
                    const bh = comp.compBbox.b - comp.compBbox.t;
                    const imgW = natW / bw;
                    const imgH = natH / bh;
                    return (
                      <img
                        src={comp.src}
                        alt=""
                        draggable={false}
                        style={{
                          position: 'absolute',
                          left: -comp.compBbox.l * imgW,
                          top: -comp.compBbox.t * imgH,
                          width: imgW,
                          height: imgH,
                        }}
                      />
                    );
                  })() : comp.kind === 'corner' ? renderCornerSofa(comp.geo)
                    : comp.kind === 'group' ? renderSeamlessGroup(comp.cells, depth, comp.bb, resolveModuleArtSrc, (src) => bboxCache.get(src))
                    : renderSeamlessSofa(comp.run, natW, natH, resolveModuleArtSrc, (src) => bboxCache.get(src))}
                </div>
              </div>
            );
          })}

          {/* A sofa of several seat sizes says which module is which. */}
          {mixed && !isPhone && displayCells.map((c) => {
            const box = c.moduleId === 'HEADREST' ? null : cellBbox(c, depth);
            return box && (
              <span key={`size-${c.id}`} className={styles.sizeTag} style={{ left: (box.x + box.w / 2) * SCALE, top: (box.y + box.h) * SCALE }}>
                {seatSizeText(cellDepth(c, depth))}
              </span>
            );
          })}

          {/* Sofa Accessory pieces — above the modules and any composite art,
              so a tap reaches them. Drawn off the live module positions; the
              piece being dragged follows the pointer until it lands. */}
          {accRects.map((r) => {
            const piece = accessories.find((p) => p.id === r.id);
            const o = piece ? accessoryById.get(piece.modelId) : undefined;
            if (!piece || !o) return null;
            const drag = accDrag?.id === r.id ? accDrag : null;
            const isSel = selectedAccessoryId === r.id;
            return (
              <div
                key={r.id}
                className={`${styles.accessory} ${ACCESSORY_CLASS[r.role]} ${isSel ? styles.accessorySelected : ''}`}
                style={{
                  left: (r.rect.x + (drag?.dx ?? 0)) * SCALE,
                  top: (r.rect.y + (drag?.dy ?? 0)) * SCALE,
                  width: r.rect.w * SCALE,
                  height: r.rect.h * SCALE,
                }}
                onPointerDown={(e) => onAccessoryPointerDown(r.id, e)}
                onPointerMove={onAccessoryPointerMove}
                onPointerUp={onAccessoryPointerUp}
                onPointerCancel={onAccessoryPointerUp}
                title={`${o.name} · ${SOFA_ACCESSORY_ROLE_LABEL[o.role]}`}
                aria-label={`${o.name} · ${SOFA_ACCESSORY_ROLE_LABEL[o.role]}`}
              >
                <span className={styles.accessorySeam} aria-hidden />
                {piece.fabric?.colourHex && (
                  <span className={styles.accessoryDot} style={{ background: piece.fabric.colourHex }} aria-hidden />
                )}
                {isSel && !drag && !isPhone && (
                  <div className={styles.accessoryTools} onPointerDown={(e) => e.stopPropagation()}>
                    <span className={styles.groupToolsLabel}>{o.code}</span>
                    {/* Marketing's colour is the form's, for the whole sofa. */}
                    {!layoutOnly && (
                      <button
                        type="button"
                        className={styles.accessoryToolBtn}
                        onClick={() => setAccessoryColourFor(piece.id)}
                        title="Colour"
                        aria-label={`Colour of ${o.name}`}
                      >
                        <Palette size={12} strokeWidth={2} />
                      </button>
                    )}
                    <button
                      type="button"
                      className={styles.groupToolsBtn}
                      onClick={() => removeAccessory(piece.id)}
                      title="Remove"
                      aria-label={`Remove ${o.name}`}
                    >
                      <Trash2 size={12} strokeWidth={2} />
                    </button>
                  </div>
                )}
              </div>
            );
          })}

          {isPhone && <ModuleCodes cells={displayCells} pieces={accRects} depth={depth} />}

          {cells.length === 0 && (
            <div className={styles.emptyOverlay}>
              <div className={styles.emptyTitle}>Empty room</div>
              <div className={styles.emptyBody}>
                {adding ? 'Tap + below to add a module.' : isPhone ? 'Tap Add module to start building.' : 'Pick modules from the left to start building.'}
              </div>
            </div>
          )}

          {/* TV block — fixed 140×30 at bottom-center. Sofas face the TV. */}
          <div
            className={styles.tv}
            style={{
              left: ((roomW - TV_W) / 2) * SCALE,
              top: (roomH - TV_H - TV_BOTTOM_MARGIN) * SCALE,
              width: TV_W * SCALE,
              height: TV_H * SCALE,
            }}
            aria-hidden
            title="TV — sofas face this way"
          >
            <div className={styles.tvScreen} />
            <div className={styles.tvLabel}>TV</div>
          </div>
          {/* Sight-line beam — small orange triangle above the TV, pointing up
              at the sofa zone. Renders TV_GAP/2 above the TV's top edge. */}
          <div
            className={styles.tvBeam}
            style={{
              left: (roomW / 2 - 6) * SCALE,
              top: (roomH - TV_H - TV_BOTTOM_MARGIN - 14) * SCALE,
            }}
            aria-hidden
          />
        </div>
        {pill}
        </div>
        </RoomPlacement>

        {isPhone && <div className={styles.mobileModuleTools}>
          {cells.length > 0 && (
            <p>
              {analyses.some((a) => a.closed) && !editingGroupIds
                ? 'Tap the sofa to move or rotate it as one piece. Tap Edit to change a single module.'
                : 'Tap a module to rotate it, or drag it to move. It snaps to the next module when close.'}
            </p>
          )}
          {selectedId && offersUpgrade && (() => {
            const cell = cells.find((item) => item.id === selectedId);
            const spec = cell ? findModule(cell.moduleId) : null;
            if (!cell || !spec) return null;
            return seatRectsCm(spec, depth).map((_, seatIndex) => {
              const upgrade = cell.recliners?.find((item) => item.seatIdx === seatIndex);
              return (
                <div key={seatIndex} className={styles.mobileToolRow}>
                  <span>Seat {seatIndex + 1}</span>
                  <Button variant="secondary" onClick={() => toggleSeatRecliner(selectedId, seatIndex)}>
                    {upgrade ? 'Remove ' + upgradeLabel : 'Add ' + upgradeLabel + ' · ' + fmtRM(upgradePrice)}
                  </Button>
                  {upgrade && upgradeHasFootrest && (
                    <Button variant="ghost" onClick={() => toggleSeatReclinerOpen(selectedId, seatIndex)}>
                      {upgrade.open ? 'Close footrest' : 'Open footrest'}
                    </Button>
                  )}
                </div>
              );
            });
          })()}
          {cells.length > 0 && allClosed && !layoutOnly && (
            <div className={styles.mobileToolRow}>
              <Button variant="ghost" onClick={() => setSaveComboOpen(true)}>Save as Quick Pick</Button>
              {canCreateCombo && (
                <Button variant="ghost" onClick={() => setCreateComboOpen(true)}>Add to Combo Price</Button>
              )}
            </div>
          )}
          {layoutOnly?.railBlock}
        </div>}

        {!layoutOnly && <ToolbarPlacement target={toolbarTarget}><PriceBarTag className={`${styles.priceBar} ${toolbarTarget ? styles.toolbarPriceBar : ''}`} aria-label="Configuration total and actions">
          {total}
          <div className={styles.priceActions}>
            {/* Commander 2026-05-28: save the current layout as a Quick Pick
                Combo so it auto-renders for future sales. Only visible when
                the sofa is closed (no point persisting an unfinishable
                layout) and has at least one cell. */}
            {cells.length > 0 && allClosed && (
              <Button
                className={styles.desktopSaveAction}
                variant="ghost"
                onClick={() => setSaveComboOpen(true)}
              >
                Save as Quick Pick
              </Button>
            )}
            {/* Authorized price editors can save this sofa's module set as a
                selling-price rule that applies to future matching builds. */}
            {canCreateCombo && (
              <Button
                className={styles.desktopSaveAction}
                variant="ghost"
                onClick={() => setCreateComboOpen(true)}
              >
                Add to Combo Price
              </Button>
            )}
            <Button variant="primary" disabled={!canAdd || swapPending || addToOrderPending || (onAddToOrderConfirm && !addEligible)} onClick={handleAdd}>
              {!cells.length
                ? 'Add modules to start'
                : problem
                  ? `Resolve · ${problem}`
                  : (onSwapConfirm || onAddToOrderConfirm) && priceResult.groups.length !== 1
                    ? (onSwapConfirm ? 'One sofa per exchange' : 'One sofa at a time')
                    : onSwapConfirm
                      ? (swapPending ? 'Saving…' : 'Confirm Change')
                      : onAddToOrderConfirm
                        ? (addToOrderPending ? 'Adding…' : 'Add to this order')
                        : editingKey
                          ? 'Save changes'
                          : 'Add to cart'}
            </Button>
          </div>
        </PriceBarTag></ToolbarPlacement>}
        {saveComboOpen && (
          <SaveQuickPickModal
            layout={makeSofaQuickPickLayout(cells, accessories)}
            accessorySummary={accessoryCodes(comboAccessories(accessories))}
            modules={orderSofaCellsLeftToRight(cells, depth).map((c) => c.moduleId)}
            depth={depth}
            baseModel={baseModel ?? ''}
            curator={canMaintain}
            onClose={() => setSaveComboOpen(false)}
            onSaved={() => setSaveComboOpen(false)}
          />
        )}
        {createComboOpen && canCreateCombo && (
          <ComposerModal
            draft={{
              baseModel: baseModel ?? '',
              modules: orderSofaCellsLeftToRight(cells, depth).map((c) => [c.moduleId]),
              accessories: comboAccessories(accessories),
              height: mixedSizeKey(orderSofaCellsLeftToRight(cells, depth).map((c) => cellDepth(c, depth))),
              // SEN, without the upgrades charged separately. 0 while a module has no
              // price: what the others add up to is not what this sofa sells at.
              priceSen: priceResultSen.unpricedCellIds.length > 0 ? 0
                : priceResultSen.total + Math.round(accessoriesRm * 100) - priceResultSen.groups.reduce((sum, group) => sum + group.reclinerExtra, 0),
            }}
            /* The level that price is: the combo is saved at the same one, so a
               leather sofa's price never becomes the ordinary fabric's. */
            startTier={pricing.fabricTier ?? ORDINARY_SOFA_TIER}
            modelName={(code) => modelCustomizer?.modelName || code}
            heightsOf={() => modelCustomizer?.sizes}
            mixesSizes={() => modelCustomizer?.mixedSizes === true}
            accessoryText={accessoryCodes}
            onClose={() => setCreateComboOpen(false)}
          />
        )}
        {/* A Sofa Accessory piece's colour (owner 2026-10-16: it may differ
            from the sofa's). Same fabric range as the sofa; no tier add-on —
            Houzs adds none to a Sofa Accessory. */}
        {accessoryColourFor && (() => {
          const piece = accessories.find((p) => p.id === accessoryColourFor);
          const o = piece ? accessoryById.get(piece.modelId) : undefined;
          if (!piece || !o) return null;
          const sofaColour = fabricSel ? `${fabricSel.fabricLabel} / ${fabricSel.colourLabel ?? 'Colour KIV'}` : 'not chosen yet';
          const done = <Button variant="primary" onClick={() => setAccessoryColourFor(null)}>Done</Button>;
          const choice = (
            <>
              {isPhone ? <>
              <p style={{ margin: 0, fontSize: 'var(--fs-13)', color: 'var(--fg-soft)' }}>
                This piece is made in the sofa&apos;s fabric ({sofaColour}) unless you choose another here.
              </p>
              <div>
                <Button
                  variant={piece.fabric ? 'ghost' : 'secondary'}
                  size="sm"
                  onClick={() => setAccessoryFabric(piece.id, undefined)}
                >
                  Same as the sofa
                </Button>
              </div>
              </> : (
                <button
                  type="button"
                  aria-pressed={!piece.fabric}
                  className={styles.asSofa}
                  onClick={() => setAccessoryFabric(piece.id, undefined)}
                >
                  Same as the sofa <span>{fabricSel ? sofaColour : 'Sofa fabric not chosen yet'}</span>
                </button>
              )}
              <FabricColourPicker
                productFabrics={fabricSeriesRows}
                fabricId={piece.fabric?.fabricId ?? null}
                fabricLabel={piece.fabric?.fabricLabel ?? null}
                colourId={piece.fabric?.colourId ?? null}
                onChange={(sel) => setAccessoryFabric(piece.id, {
                  fabricId: sel.fabricId,
                  colourId: sel.colourId,
                  fabricLabel: sel.fabricLabel,
                  colourLabel: sel.colourLabel,
                  colourHex: sel.colourHex,
                })}
                category="SOFA"
                enabledColourIds={productId?.startsWith('mfg-') ? fabricCodes : null}
                grid={isPhone}
                stepped={!isPhone}
              />
            </>
          );
          if (isPhone) {
            return (
              <Window title={`Colour · ${o.name}`} onClose={() => setAccessoryColourFor(null)} footer={done}>
                <Options>{choice}</Options>
              </Window>
            );
          }
          return (
            <div
              className={styles.dialogBackdrop}
              style={{
                position: 'fixed', inset: 0, background: 'rgba(34, 31, 32, 0.3)',
                display: 'flex', alignItems: 'flex-start', justifyContent: 'center',
                padding: '8vh 16px', zIndex: 1000,
              }}
              onClick={() => setAccessoryColourFor(null)}
            >
              <div
                className={`${styles.dialogPanel} ${styles.colourPanel}`}
                role="dialog"
                aria-modal="true"
                aria-label={`Colour · ${o.name}`}
                onClick={(e) => e.stopPropagation()}
                style={{
                  borderRadius: 'var(--radius-md)',
                  padding: 24, width: '100%', maxWidth: 520, maxHeight: '84vh', overflowY: 'auto',
                  display: 'flex', flexDirection: 'column', gap: 16,
                }}
              >
                <h3 style={{ margin: 0, fontFamily: 'var(--font-display)', fontSize: 'var(--fs-18)' }}>
                  Colour · {o.name}
                </h3>
                {choice}
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>{done}</div>
              </div>
            </div>
          );
        })()}
        {adding && (
          <AddModuleWindow
            status={[
              cells.length === 0 ? 'Empty room' : `${cells.length} module${cells.length === 1 ? '' : 's'}`,
              note ?? (cells.length > 0 ? problem ?? (unpricedPieces.length > 0 ? `No selling price: ${unpricedPieces.map((o) => o.code).join(', ')}` : null) : null),
            ].filter(Boolean).join(' · ')}
            wide={roomScale > 1}
            onRoom={toggleRoom}
            onClear={cells.length > 0 ? clearAll : undefined}
            onClose={closeWindow}
            roomRef={setRoomSlot}
            tabs={moduleTabs()}
            waiting={paletteWaiting}
            footer={windowBar}
          />
        )}
        {isPhone && phoneWindow === 'options' && (
          <FabricOptionsWindow tabs={optionTabs} footer={windowBar} onClose={closeWindow} />
        )}
      </section>
    </div>
  );
};

/* ─── SaveQuickPickModal ─────────────────────────────────────────────────
   "Save as Quick Pick" — saves the current build as a LAYOUT (Chairman
   2026-05-31: a Quick Pick is a visible saved layout, NOT a Combo, and may be
   unpriced). A curator (whoever may edit Products) saves to the GLOBAL layer
   (sofa_quick_picks, every tablet sees it); anyone else saves to their PERSONAL
   layer (DB-backed, RLS-scoped per salesperson so it follows them across
   devices — lib/personal-quick-picks.ts). The card's price is computed by the
   engine when shown — nothing is priced here. */
function SaveQuickPickModal({
  modules, layout, accessorySummary, depth, baseModel, curator, onClose, onSaved,
}: {
  modules: string[];
  layout: SofaQuickPickLayout;
  accessorySummary: string;
  depth: string;
  /** mfg_products.base_model — pins the saved pick to this sofa Model. */
  baseModel: string;
  /** true → save to the global layer; false → personal. */
  curator: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const createGlobal = useCreateSofaQuickPick();
  // Personal picks are DB-backed now (WS1): the server derives the owner from
  // the JWT and RLS-scopes the row, so the pick follows the salesperson across
  // devices. No staffId to thread through.
  const addPersonal = useAddPersonalQuickPick();
  const [label, setLabel] = useState('');

  const submit = async () => {
    try {
      if (curator) {
        // Global layer — every tablet sees it. OR-set storage: each module
        // code becomes its own singleton slot (a save is a concrete build).
        await createGlobal.mutateAsync({
          baseModel,
          modules: modules.map((m) => [m]),
          layout,
          depth: String(depth),
          label: label.trim() || null,
        });
      } else {
        // Personal layer — DB-backed, RLS-scoped to this salesperson, so it
        // follows them across devices. Server derives the owner from the JWT
        // and canonicalises each module code into its own singleton OR-set slot.
        await addPersonal.mutateAsync({
          baseModel,
          modules: modules.map((m) => [m]),
          layout,
          depth: String(depth),
          label: label.trim() || modules.join(' + '),
        });
      }
      onSaved();
    } catch (e) {
      alert(`Save failed: ${String(e)}`);
    }
  };

  const pending = createGlobal.isPending || addPersonal.isPending;
  return (
    <div className={styles.dialogBackdrop} style={{
      position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)',
      display: 'flex', alignItems: 'flex-start', justifyContent: 'center',
      padding: '8vh 16px', zIndex: 1000,
    }} onClick={onClose}>
      <div className={styles.dialogPanel} role="dialog" aria-modal="true" aria-label="Save as Quick Pick" onClick={(e) => e.stopPropagation()} style={{
        background: 'var(--c-paper)', borderRadius: 'var(--radius-md)',
        padding: 24, width: '100%', maxWidth: 480,
        display: 'flex', flexDirection: 'column', gap: 16,
      }}>
        <h3 style={{ margin: 0, fontFamily: 'var(--font-display)', fontSize: 'var(--fs-18)' }}>
          Save as Quick Pick
        </h3>
        <p style={{ margin: 0, fontSize: 'var(--fs-13)', color: 'var(--fg-soft)' }}>
          Saves this {modules.length}-compartment layout{accessorySummary ? ' with its sofa accessories' : ''} so it&apos;s one tap away next time.
          {curator
            ? ' Everyone sees it, on every tablet.'
            : ' It is saved under “Yours” across your devices.'}
          {' '}The price shown follows the live module + combo pricing — nothing is fixed here.
        </p>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span style={{ fontSize: 'var(--fs-12)', textTransform: 'uppercase', letterSpacing: 1, color: 'var(--fg-soft)' }}>
            Name (optional)
          </span>
          <input
            autoFocus
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { void submit(); } }}
            placeholder={modules.join(' + ')}
            style={inputStyle}
          />
        </label>
        <div style={{ fontSize: 'var(--fs-12)', color: 'var(--fg-muted)' }}>
          Modules: {modules.join(' · ')}
          {accessorySummary && <div>Included sofa accessories: {accessorySummary}</div>}
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={() => { void submit(); }} disabled={pending}>
            {pending ? 'Saving…' : curator ? 'Save for everyone' : 'Save to “Yours”'}
          </Button>
        </div>
      </div>
    </div>
  );
}

const inputStyle: CSSProperties = {
  fontFamily: 'var(--font-sans)',
  fontSize: 'var(--fs-14)',
  padding: '8px 10px',
  border: '1px solid var(--line-strong)',
  borderRadius: 'var(--radius-sm)',
  background: 'var(--c-cream)',
  outline: 'none',
  width: '100%',
};
