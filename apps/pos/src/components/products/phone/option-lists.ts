// The option lists of Products › Special Add-ons and Maintenance on a phone: what each is
// called, what an entry of it has, and how its values are written on the screen.
import { maintEntryActive, maintEntryValue, type MaintPoolEntry } from '@2990s/shared';
import { resolveCompartmentMeta } from '../../../lib/products/compartment-meta';
import type { MaintenanceConfig, PricedOption } from '../../../lib/products/mfg-products-queries';
import { resolveSizeInfo } from '../../../lib/products/size-info';

export interface OptionListInfo {
  title: string;
  /** One of them: "Divan 10″", "New divan". */
  one: string;
  /** Measured in inches: shown as tiles, 10″. */
  inch?: boolean;
  priced?: boolean;
  /** Has a label and dimensions, kept in sizeLabels by its code. */
  sized?: boolean;
  /** Modular says for each product which of them it offers. */
  forProducts?: boolean;
  /** What counts while there is nothing in it. */
  empty?: string;
}

export const OPTION_LISTS = {
  divanHeights: { title: 'Divan Heights', one: 'Divan', inch: true, priced: true, forProducts: true },
  totalHeights: { title: 'Total Heights', one: 'Total height', inch: true, priced: true },
  gaps: { title: 'Gaps', one: 'Gap', inch: true, forProducts: true },
  legHeights: { title: 'Leg Heights', one: 'Leg', inch: true, priced: true, forProducts: true },
  sofaSizes: { title: 'Sizes', one: 'Size', inch: true, forProducts: true },
  sofaLegHeights: { title: 'Leg Heights', one: 'Leg', inch: true, priced: true, forProducts: true },
  bedframeSizes: { title: 'Bedframe Sizes', one: 'Size', sized: true, forProducts: true },
  mattressSizes: { title: 'Mattress Sizes', one: 'Size', sized: true, forProducts: true },
  sofaCompartments: { title: 'Sofa Compartments', one: 'Compartment', forProducts: true },
  brandings: { title: 'Brandings', one: 'Branding' },
  supplierCategories: { title: 'Supplier Categories', one: 'Category', empty: 'Until one is added, suppliers have Sofa, Bedframe, Mattress, Accessory and Service.' },
} as const satisfies Record<string, OptionListInfo>;
export type OptionListKey = keyof typeof OPTION_LISTS;
export const isOptionList = (key: string | null): key is OptionListKey => !!key && key in OPTION_LISTS;
export const listInfo = (list: OptionListKey): OptionListInfo => OPTION_LISTS[list];

export type OptionEntry = MaintPoolEntry | PricedOption;
export const entryName = (entry: OptionEntry): string => maintEntryValue(entry);
export const entriesOf = (config: MaintenanceConfig, list: OptionListKey): readonly OptionEntry[] => config[list] ?? [];

/** 10" as the drawings write it, 10″. Some lists keep the mark, some only the number. */
export const optionName = (list: OptionListKey, name: string): string => (listInfo(list).inch ? name.replace(/^(\d+(?:\.\d+)?)"?$/, '$1″') : name);

/** What was typed, written as the rest of the list is: products find their choices by these very letters. */
export const nameToKeep = (list: OptionListKey, typed: string, others: readonly string[]): string => {
  const name = typed.trim().replace(/[″”]+/g, '"');
  const inches = listInfo(list).inch ? /^(\d+(?:\.\d+)?)"*$/.exec(name)?.[1] : undefined;
  if (inches === undefined || !others.some((o) => /^\d/.test(o))) return name;
  return others.some((o) => /^\d.*"$/.test(o)) ? `${inches}"` : inches;
};

/** "183X190CM" as people write it, and back: it is printed in the names of SKUs as it is kept. */
export const sizeWords = (kept: string): string => kept.replace(/^(\d+)\s*[x×]\s*(\d+)\s*cm$/i, '$1 × $2 cm');
export const sizeToKeep = (typed: string): string => typed.trim().replace(/^(\d+)\s*[x×*]\s*(\d+)\s*(cm)?$/i, '$1X$2CM');

/** Everything one entry says, as it is kept. */
export interface OptionValues {
  name: string;
  active: boolean;
  /** null = no extra charge. The cost beside it (priceSen) is never shown. */
  sellingPriceSen: number | null;
  label: string;
  dimensions: string;
  description: string;
}
/** undefined: it is not in the list. */
export function optionValues(config: MaintenanceConfig, list: OptionListKey, name: string): OptionValues | undefined {
  const entry = entriesOf(config, list).find((e) => entryName(e) === name);
  if (!entry) return undefined;
  const { sized, priced } = listInfo(list);
  const size = sized ? resolveSizeInfo(name, config) : null;
  return {
    name,
    active: maintEntryActive(entry),
    sellingPriceSen: (priced && (entry as PricedOption).sellingPriceSen) || null,
    label: size && size.label !== name ? size.label : '',
    dimensions: size?.dim ?? '',
    description: list === 'sofaCompartments' ? resolveCompartmentMeta(name, config.sofaCompartmentMeta?.[name]).description ?? '' : '',
  };
}

/** "Divan 10″", "No Leg", "K · 6FT", "1A(LHF)". */
export function optionTitle(list: OptionListKey, { name, label }: Pick<OptionValues, 'name' | 'label'>): string {
  const { one, inch } = listInfo(list);
  return inch && /^\d/.test(name) ? `${one} ${optionName(list, name)}` : [name, sizeWords(label)].filter(Boolean).join(' · ');
}
