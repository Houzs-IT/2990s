// What someone has changed on a product in Modular and not saved yet (screens 27 and 28).
//
// It is held as edits, never as a copy of the product's options: the edits of the tablet's
// "Edit several models" (lib/products/modular-bulk), and the two settings that drawer leaves
// to one product. Save reads the product again and makes the edits to what it finds, so that
// what someone else saved meanwhile stays.
import { useQueryClient } from '@tanstack/react-query';
import {
  NO_BULK_EDITS, bulkAccessoryOf, bulkModelOf, bulkOffered, bulkPlanOf, bulkView, hasCompartmentSku,
  type BulkContext, type BulkEdits, type BulkModel, type BulkPlan, type BulkView,
} from '../../../lib/products/modular-bulk';
import { useSetSkusOnPos, type MaintenanceConfig } from '../../../lib/products/mfg-products-queries';
import { fetchProductModel, useUpdateProductModel, type AllowedOptions } from '../../../lib/products/product-models-queries';
import type { Product } from '../../../lib/products/products-list';
import { readSofaAccessoriesNeeded, readSofaAccessoryIds, type SofaAccessoryPlacement, type SofaAccessoryRole } from '../../../lib/sofa-accessories';
import { readArmsOptional, writeArmsOptional } from '../../../lib/sofa-arms-optional';
import { readAccessorySizes, readMixedSizes, toggleAccessorySize, writeMixedSizes } from '../../../lib/sofa-mixed-sizes';

export interface ModularChanges {
  edits: BulkEdits;
  /** A sofa's "Complete without arms". */
  arms?: boolean;
  /** Its "Mix seat sizes". */
  mixed?: boolean;
  /** The seats an accessory goes on, by its Model: [accessory, seat size], each tap flips one. */
  seats?: readonly (readonly [string, string])[];
  /** Where a Sofa Accessory goes on the sofa. */
  placement?: SofaAccessoryPlacement;
}
export const NO_CHANGES: ModularChanges = { edits: NO_BULK_EDITS };

/** What the rules need beside the product itself: the option lists, and every Sofa Accessory. */
export function modularContext(products: readonly Product[], cfg: MaintenanceConfig): BulkContext {
  const pieces = products.filter((p) => p.category === 'FABRIC_ACCESSORY');
  return {
    cfg,
    accessories: pieces.flatMap((p) => (p.model ? [bulkAccessoryOf(p.model)] : [])),
    accessorySkus: pieces.flatMap((p) => p.skus),
  };
}

/** The product before and after the changes. */
export function modularView(model: BulkModel, { edits, arms, mixed, seats, placement }: ModularChanges, ctx: BulkContext): BulkView {
  const view = bulkView(model, edits, ctx);
  let { after } = view;
  if (arms !== undefined) after = writeArmsOptional(after, arms);
  if (mixed !== undefined) after = writeMixedSizes(after, mixed);
  for (const [id, size] of seats ?? []) after = toggleAccessorySize(after, id, size, after.sizes ?? []);
  if (placement) after = { ...after, placement };
  return { ...view, after };
}

/** The kinds of accessory a sofa cannot be ordered without. */
export const neededOf = (options: AllowedOptions, ctx: BulkContext): SofaAccessoryRole[] =>
  readSofaAccessoriesNeeded(options, bulkOffered(readSofaAccessoryIds(options), ctx));

const POOLS = ['sizes', 'compartments', 'leg_heights', 'gaps', 'divan_heights', 'specials', 'sofa_accessories'] as const;
const flips = <T>(a: readonly T[] = [], b: readonly T[] = []): T[] => [...a.filter((v) => !b.includes(v)), ...b.filter((v) => !a.includes(v))];

/** How many options are different. A fabric series counts as one, however many of its colours changed. */
export const countChanges = ({ before, after }: BulkView, ctx: BulkContext, seriesOf: (colour: string) => string): number =>
  POOLS.reduce((n, pool) => n + flips(before[pool], after[pool]).length, 0)
  + new Set(flips(before.fabrics, after.fabrics).map(seriesOf)).size
  + flips(neededOf(before, ctx), neededOf(after, ctx)).length
  + (readArmsOptional(before) === readArmsOptional(after) ? 0 : 1)
  + (readMixedSizes(before) === readMixedSizes(after) ? 0 : 1)
  + flips(seatsSaid(before), seatsSaid(after)).length;
/** The accessories that are not for every seat, each with its seats. */
const seatsSaid = (options: AllowedOptions): string[] => Object.entries(readAccessorySizes(options)).flatMap(([id, sizes]) => sizes.map((s) => `${id} ${s}`));

/** Whether saving the old options again puts everything back. Not where a save makes Houzs do
 *  more than keep them. */
export function canPutBack({ model, before, after }: BulkView): boolean {
  // A module that was on without a SKU: switched on again, Houzs makes one, without a price.
  if (flips(before.compartments, after.compartments).some((c) => !hasCompartmentSku(model, c))) return false;
  // Ticking sizes takes the others off the POS. With none ticked, as it was, nothing puts them on again.
  return model.category === 'SOFA' || !!before.sizes?.length || !after.sizes?.length;
}

type Write = Pick<BulkPlan, 'patch' | 'shelve'>;

/** Saves the changes of one product. The answer puts them back; none = that cannot be done. */
export function useSaveModular() {
  const qc = useQueryClient();
  const update = useUpdateProductModel().mutateAsync;
  const shelve = useSetSkusOnPos().mutateAsync;
  const write = async (id: string, { patch, shelve: shelf }: Write) => {
    if (patch) await update({ id, ...patch });
    if (shelf) await shelve(shelf);
    // The lists are read again before anything is called saved.
    await Promise.all([['product-models'], ['mfg-products']].map((queryKey) => qc.refetchQueries({ queryKey, type: 'active' }, { cancelRefetch: false })));
  };
  return async (id: string, changes: ModularChanges, ctx: BulkContext): Promise<(() => Promise<void>) | undefined> => {
    const { model, skus } = await fetchProductModel(id);
    const view = modularView(bulkModelOf(model, skus), changes, ctx);
    const { patch, shelve: shelf } = bulkPlanOf(view, changes.edits);
    // A sofa's save also puts the accessories it offers on the POS: Marketing's builder and
    // the KPI items list only what is there.
    const plan: Write = { patch, shelve: shelf ?? (view.offShelf.length ? { skuIds: view.offShelf, on: true } : null) };
    await write(id, plan);
    if (!canPutBack(view)) return undefined;
    return () => write(id, {
      patch: patch && {
        ...(patch.allowedOptions ? { allowedOptions: model.allowed_options ?? {} } : {}),
        ...(patch.active === undefined ? {} : { active: model.active }),
      },
      shelve: plan.shelve && { skuIds: plan.shelve.skuIds, on: !plan.shelve.on },
    });
  };
}
