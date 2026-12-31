// What the cards and windows of one sofa's combos work with (screen 30).
import { ORDINARY_SOFA_TIER, SOFA_PRICE_TIERS } from '@2990s/shared';
import { byHeight, pricesAt, sellsHeight } from '@2990s/shared/pos/sofa-combo-rule';
import { accessoryTextOf, type AccessoryText } from '../../../lib/products/combo-changes';
import { comboPartsSen } from '../../../lib/products/combo-parts';
import type { Product } from '../../../lib/products/products-list';
import type { ComboSet, SofaComboRule } from '../../../lib/products/sofa-combos-queries';
import { modelCodeOf } from './parts';

export interface ComboSofaData {
  product: Product;
  /** The code a new combo is kept under. */
  code: string;
  combos: readonly SofaComboRule[];
  /** The seat sizes the sofa sells. */
  sizes: readonly string[];
  /** The Sofa Accessories there are, whatever the sofa ticks. */
  accessories: readonly Product[];
  accessoryText: AccessoryText;
  /** What a set's pieces cost one by one. null = one of them has no price. */
  partsSen: ReturnType<typeof comboPartsSen>;
}

export function comboSofaData(product: Product, products: readonly Product[], combos: readonly SofaComboRule[]): ComboSofaData {
  const accessories = products.filter((p) => p.category === 'FABRIC_ACCESSORY' && p.model);
  const sen = new Map(accessories.map((p) => [p.model!.id, p.skus.find((s) => s.sell_price_sen)?.sell_price_sen]));
  return {
    product, combos, accessories,
    code: modelCodeOf(product),
    sizes: product.model?.allowed_options.sizes ?? [],
    accessoryText: accessoryTextOf(accessories.map((p) => p.model!), accessories.flatMap((p) => p.skus)),
    partsSen: comboPartsSen(product.skus, (id) => sen.get(id)),
  };
}

/** The combos of one sofa. */
export const combosOf = (product: Product, combos: readonly SofaComboRule[]): SofaComboRule[] => {
  const codes = new Set([...product.skus.map((s) => s.base_model), modelCodeOf(product), product.model?.model_code]);
  return combos.filter((c) => codes.has(c.baseModel));
};

export interface SofaCombos { product: Product; combos: SofaComboRule[] }

/** The sofas, each with its combos. A combo whose sofa is no longer in the list still gets a
 *  row, under the code it is kept by. */
export function combosBySofa(products: readonly Product[], combos: readonly SofaComboRule[]): SofaCombos[] {
  const sofas = products.filter((p) => p.category === 'SOFA')
    .map((product) => ({ product, combos: combosOf(product, combos) }))
    .filter((s) => s.product.skus.length > 0 || s.combos.length > 0);
  const known = new Set(sofas.flatMap((s) => s.combos));
  const gone = new Map<string, SofaComboRule[]>();
  for (const c of combos) if (!known.has(c)) gone.set(c.baseModel, [...(gone.get(c.baseModel) ?? []), c]);
  return [...sofas, ...[...gone].map(([code, its]) => ({
    product: { id: `combo-${code}`, name: code, code: null, category: 'SOFA', photoUrl: null, model: null, skus: [] }, combos: its,
  }))];
}

/** The lowest Price 2 of its combos, in sen, at the seat sizes it sells: a price at any other never applies. */
export function lowestCombo({ product, combos }: SofaCombos): number | null {
  const sizes = product.model?.allowed_options.sizes ?? [];
  const all = combos.flatMap((c) => Object.entries(pricesAt(c, ORDINARY_SOFA_TIER).selling ?? {}))
    .flatMap(([height, sen]) => (sen && (!sizes.length || sellsHeight(sizes, height)) ? [sen] : []));
  return all.length ? Math.min(...all) : null;
}

/** Every seat size a combo has a price at, at any Price 1-6. */
export const pricedHeights = (rule: SofaComboRule): string[] => SOFA_PRICE_TIERS
  .flatMap((t) => { const at = pricesAt(rule, t); return [...Object.entries(at.selling ?? {}), ...Object.entries(at.pwp ?? {})]; })
  .flatMap(([height, sen]) => (sen == null ? [] : [height]));

/** The seat sizes of its card: the ones the sofa sells, and any other with a price. */
export const heightsOf = (rule: SofaComboRule, sizes: readonly string[]): string[] => [...new Set([...sizes, ...pricedHeights(rule)])].sort(byHeight);

/** A combo without its version: what its history is asked by. */
export const setOf = ({ baseModel, modules, accessories, tier, customerId }: ComboSet): ComboSet => ({ baseModel, modules, accessories, tier, customerId });
