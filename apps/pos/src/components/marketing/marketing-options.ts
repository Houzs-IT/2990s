// ----------------------------------------------------------------------------
// Every option list the Marketing forms offer, from the SAME sources a Sales
// Order line reads — the design's rule ("same options as a Sales Order line").
// The prototype hard-coded sample lists (four showrooms, three fabric series,
// 2"/4"/6" legs…); each one is replaced by its live source:
//
//   showrooms          → NOT here: the Marketing section keeps its own list
//                        (owner 2026-10-09, migration 0218) and it arrives
//                        with the rest of its state (lib/marketing-api.ts)
//   models + photos    → the POS catalogue (/pos-pools/mfg-catalog)
//   fabric / colour    → the fabric library + colours
//   legs, seat, divan,
//   sizes, compartments→ the master Maintenance config
//
// Values are stored as the human-readable text the screens print ('4"',
// 'No leg', 'AM275', 'AM275-05 BROWN', 'Queen'): a display record is read by
// people, and the prototype stores them the same way.
// ----------------------------------------------------------------------------

import { useMemo } from 'react';
import { maintActiveValues } from '@2990s/shared';
import { marketingLists, sofaAccessoriesFromCatalog, type MarketingLists } from '@2990s/shared/pos/marketing-options';
import { normalizeCompartmentCode, representativeArtCode } from '@2990s/shared/sofa-build';
import {
  classifyCompartmentCode, resolveCompartmentPhoto, resolvePhotoUrl, useFabricColours, useFabricLibrary,
  useMfgCatalogSnapshot, type SofaCustomizerData,
} from '../../lib/queries';
import { useMaintenanceConfig } from '../../lib/products/mfg-products-queries';
import type { SofaAccessoryOption } from '../../lib/sofa-accessories';

/* The lists themselves are @2990s/shared/pos/marketing-options: the AI Connector offers the same. */
export * from '@2990s/shared/pos/marketing-options';

/* ── the hook ───────────────────────────────────────────────────────────── */

export interface MarketingOptions extends MarketingLists {
  isLoading: boolean;
  moduleLabel: (code: string) => string | null;
  /** The master compartment pool in the shape the POS Custom build takes a
   *  Model's ticked compartments (its `modelCustomizer`), resolved the same
   *  way — Maintenance photo and description per code — so the Marketing
   *  canvas draws the same art. Every active compartment: a new product has
   *  no Model to narrow it. No prices: Marketing lays out, it does not sell. */
  sofaPool: SofaCustomizerData;
  /** The pool's Sofa Accessories by accessory Model id, so a preview can draw
   *  the pieces placed on a laid-out sofa. */
  sofaAccessoryById: ReadonlyMap<string, SofaAccessoryOption>;
  /** Whether the pool has loaded — the canvas drops placed pieces it has no
   *  accessory for, so it must not tidy them before the list arrives. */
  sofaPoolState: 'pending' | 'error' | 'ready';
  /** The art a compartment draws with, for previews of a laid-out sofa: the
   *  pool's Maintenance image, else the bundled module art. */
  moduleArt: (code: string) => string;
}

// Nothing is "Needed to order" in Marketing's builder: it lays out, it does not sell.
const EMPTY_POOL: Omit<SofaCustomizerData, 'compartments' | 'accessories'> = {
  sellingRows: [], sizes: [], legHeights: [], specials: [], fabricIds: [], accessoriesNeeded: [], modelId: '', modelName: '', modelCode: '',
};

export function useMarketingOptions(): MarketingOptions {
  // The same ['mfg-catalog'] list the Catalog page and the cart hold, not a
  // second copy of the same megabyte under a key of its own. Marketing reads
  // the Models and their Sofa Accessories off it, and it already skips a
  // deactivated Model's rows itself — which is the only row the shared list
  // leaves out.
  const catalog = useMfgCatalogSnapshot();
  const rows = useMemo(
    // `sourceRow` is optional: an optimistic cache write (a Modular save) can
    // drop a card's raw row, and Marketing reads the raw row's own fields.
    () => (catalog.data ?? []).flatMap((r) => (r.sourceRow ? [r.sourceRow] : [])),
    [catalog.data],
  );
  const fabrics = useFabricLibrary();
  const colours = useFabricColours();
  const maint = useMaintenanceConfig('master');

  return useMemo<MarketingOptions>(() => {
    const cfg = (maint.data?.data ?? {}) as unknown as Record<string, unknown>;
    const values = (key: string) => maintActiveValues((cfg[key] ?? []) as Parameters<typeof maintActiveValues>[0]);
    const meta = (cfg.sofaCompartmentMeta ?? {}) as Record<string, { description?: string; imageKey?: string }>;
    const pool = values('sofaCompartments');

    // The selling configurator's per-Model resolution (lib/queries.ts,
    // useSofaCustomizer), applied to the whole pool.
    const compartments = pool.map((code) => {
      const m = meta[code] ?? {};
      return {
        code,
        normalizedCode: normalizeCompartmentCode(code),
        label: m.description ?? code,
        priceSen: 0,
        imageUrl: resolveCompartmentPhoto(code, m.imageKey ?? `sofa-modules/${representativeArtCode(code)}.svg`),
        group: classifyCompartmentCode(code),
      };
    });
    const artByCode = new Map(compartments.map((c) => [c.normalizedCode, c.imageUrl] as const));
    const accessories = sofaAccessoriesFromCatalog(rows);
    const moduleArt = (code: string) =>
      artByCode.get(normalizeCompartmentCode(code)) ?? `/sofa-modules/${representativeArtCode(code)}.png`;

    return {
      isLoading: catalog.isLoading || fabrics.isLoading || colours.isLoading || maint.isLoading,
      ...marketingLists({ rows, library: fabrics.data ?? [], colours: colours.data ?? [], config: cfg, photoAt: resolvePhotoUrl }),
      moduleLabel: (code: string) => meta[code]?.description ?? null,
      sofaPool: { ...EMPTY_POOL, compartments, accessories },
      sofaAccessoryById: new Map(accessories.map((o) => [o.modelId, o] as const)),
      sofaPoolState: catalog.isError || maint.isError ? 'error' : catalog.data && maint.data ? 'ready' : 'pending',
      moduleArt,
    };
  }, [rows, catalog.data, catalog.isLoading, catalog.isError, maint.isError, fabrics.data, fabrics.isLoading, colours.data, colours.isLoading, maint.data, maint.isLoading]);
}
