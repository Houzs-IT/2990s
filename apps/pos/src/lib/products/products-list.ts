// The phone's Products screens show one row per product (a Model with its SKUs), where the
// tablet's SKU Master shows one per SKU.
import { compareProductCategories, productCategoryLabel } from './product-categories';
import type { MfgProductRow } from './mfg-products-queries';
import type { ProductModelRow } from './product-models-queries';

export interface Product {
  /** The Model's id. An SKU without a Model is a product by itself: "sku-<its id>". */
  id: string;
  name: string;
  /** Its code, where that says something the name does not. */
  code: string | null;
  category: string;
  photoUrl: string | null;
  model: ProductModelRow | null;
  /** None yet: a Model whose SKUs were never made. */
  skus: MfgProductRow[];
}

const same = (a: string, b: string) => a.trim().toUpperCase() === b.trim().toUpperCase();

/** Every Model and every SKU without one, in the order of the category chips and then by name. */
export function productsOf(skus: readonly MfgProductRow[], models: readonly ProductModelRow[]): Product[] {
  const products = new Map<string, Product>();
  const byCode = new Map<string, Product>();
  for (const model of models) {
    const name = model.name.trim() || model.model_code;
    const product: Product = {
      id: model.id, name, code: same(name, model.model_code) ? null : model.model_code,
      category: model.category, photoUrl: model.photo_url, model, skus: [],
    };
    products.set(model.id, product);
    byCode.set(model.model_code, product);
  }
  for (const sku of skus) {
    const product = (sku.model_id ? products.get(sku.model_id) : undefined) ?? (sku.base_model ? byCode.get(sku.base_model) : undefined);
    if (product) product.skus.push(sku);
    else {
      products.set(`sku-${sku.id}`, {
        id: `sku-${sku.id}`, name: sku.name, code: same(sku.name, sku.code) ? null : sku.code,
        category: sku.category, photoUrl: null, model: null, skus: [sku],
      });
    }
  }
  return [...products.values()].sort((a, b) =>
    compareProductCategories(a.category, b.category)
    || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
    || a.id.localeCompare(b.id));
}

const wordsOf = (text: string) => text.toUpperCase().split(/\s+/).filter(Boolean);
const holds = (words: readonly string[], ...texts: readonly (string | null | undefined)[]) => {
  const all = texts.filter(Boolean).join(' ').toUpperCase();
  return words.every((w) => all.includes(w));
};
const aboutProduct = (p: Product) => [p.name, p.code, p.model?.model_code, productCategoryLabel(p.category), p.skus[0]?.branding];

/** The products with every one of these words in their name, code, brand or category. */
export const findProducts = (products: readonly Product[], text: string): Product[] => {
  const words = wordsOf(text);
  return words.length ? products.filter((p) => holds(words, ...aboutProduct(p))) : [...products];
};

/** The SKUs with every one of them, for when no product has. */
export const findSkus = (products: readonly Product[], text: string): { product: Product; sku: MfgProductRow }[] => {
  const words = wordsOf(text);
  return words.length ? products.flatMap((product) => product.skus.filter((s) => holds(words, ...aboutProduct(product), s.code, s.name, s.size_label)).map((sku) => ({ product, sku }))) : [];
};

/** What a list with search and category chips shows: a search looks through every category. */
export const shownProducts = (products: readonly Product[], { text, category }: { text: string; category: string }): Product[] =>
  (text.trim() ? findProducts(products, text) : category === 'all' ? [...products] : products.filter((p) => p.category === category));
