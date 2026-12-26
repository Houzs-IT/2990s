// Modular (screens 27 and 28): what the salesperson can pick on each product.
import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { MoreHorizontal } from 'lucide-react';
import { useMaintenanceConfig } from '../../../lib/products/mfg-products-queries';
import { hiddenFromPos, inModular } from '../../../lib/products/modular-list';
import { modularChipPools } from '../../../lib/products/modular-options';
import { isSingleSkuCategory, productCategoryLabel } from '../../../lib/products/product-categories';
import { findSkus, shownProducts, type Product } from '../../../lib/products/products-list';
import { sofasDecide } from '../../../lib/products/show-in-pos';
import { serverWords } from '../../../lib/server-words';
import { HeaderButton } from '../../phone/HeaderButton';
import { MessageProvider } from '../../phone/Message';
import { PhoneHeader } from '../../phone/PhoneHeader';
import { ListTitle, RowList } from '../../phone/RowList';
import { Window } from '../../phone/Window';
import { ModularOne } from './ModularOne';
import { ModularProduct } from './ModularProduct';
import { ListHead, ListNote, MenuNote, Page, ProductLine, ViewOnly, productAddress, useBack, useListFilter, type PhonePageProps } from './parts';
import { useProducts } from './products-to-check';

export function Modular({ readonly }: PhonePageProps) {
  const id = useSearchParams()[0].get('m');
  const back = useBack('/products/modular');
  const { products, error } = useProducts();
  const listed = useMemo(() => products?.filter((p) => p.model && inModular(p.model)), [products]);
  const open = id ? listed?.find((p) => p.id === id) : undefined;
  if (!id || (open && isSingleSkuCategory(open.category))) return <ModularList products={products} listed={listed} error={error} readonly={readonly} />;
  if (open) return <ModularProduct key={open.id} product={open} products={products!} readonly={readonly} />;
  return (
    <>
      <PhoneHeader title="Modular" back={back} backLabel="Back to the list" />
      <Page><ListNote problem={!!error || !!products}>{error ? serverWords(error) : products ? 'This product is no longer in the list.' : 'Loading…'}</ListNote></Page>
    </>
  );
}

function ModularList({ products, listed, error, readonly }: {
  /** Every product: the ones an accessory goes on, and the accessories themselves. */
  products: readonly Product[] | undefined;
  listed: readonly Product[] | undefined;
  error: Error | null;
  readonly: boolean;
}) {
  const navigate = useNavigate();
  const back = useBack('/products');
  const filter = useListFilter();
  const cfg = useMaintenanceConfig('master').data?.data;
  const [more, setMore] = useState(false);
  const [asking, setAsking] = useState<string | null>(null);

  const values = useMemo(() => {
    const models = (products ?? []).flatMap((p) => p.model ?? []);
    const on = (ticked: readonly string[] = [], pool: readonly string[]) => pool.filter((v) => ticked.includes(v)).length;
    return new Map((listed ?? []).map((p): [string, { words: string; hidden?: boolean }] => {
      const m = p.model!;
      if (isSingleSkuCategory(p.category)) {
        const hidden = hiddenFromPos(m, p.skus, models);
        return [p.id, { hidden, words: hidden ? 'Hidden' : sofasDecide(m, m.allowed_options) ? 'On the sofa' : 'In POS' }];
      }
      if (!cfg) return [p.id, { words: '' }];
      const pools = modularChipPools(p.category, cfg, []);
      if (p.category === 'SOFA') { const n = on(m.allowed_options.compartments, pools.compartments); return [p.id, { words: `${n} ${n === 1 ? 'module' : 'modules'}` }]; }
      const n = on(m.allowed_options.sizes, pools.sizes);
      return [p.id, { words: !m.allowed_options.sizes?.length ? 'All sizes' : `${n} ${n === 1 ? 'size' : 'sizes'} on` }];
    }));
  }, [products, listed, cfg]);

  const categories = [...new Set((listed ?? []).map((p) => p.category))];
  const chips = [
    { value: 'all', label: 'All', count: listed?.length ?? 0 },
    ...categories.map((c) => ({ value: c, label: productCategoryLabel(c), count: (listed ?? []).filter((p) => p.category === c).length })),
  ];
  const searching = !!filter.text.trim();
  const found = shownProducts(listed ?? [], filter);
  // Nothing by that name: the products that have such an SKU.
  const shown = searching && !found.length ? [...new Set(findSkus(listed ?? [], filter.text).map((f) => f.product))] : found;
  const groups = searching ? [{ category: '', of: shown }] : categories.map((c) => ({ category: c, of: shown.filter((p) => p.category === c) }));
  const asked = asking ? listed?.find((p) => p.id === asking) : undefined;

  return (
    <MessageProvider>
      <PhoneHeader title="Modular" back={back} backLabel="Back to Products">
        {readonly && <ViewOnly />}
        <HeaderButton label="More" icon={<MoreHorizontal size={20} strokeWidth={1.75} />} onClick={() => setMore(true)} />
      </PhoneHeader>
      <Page>
        <ListHead filter={filter} chips={listed && chips} />
        {!listed ? <ListNote problem={!!error}>{error ? serverWords(error) : 'Loading models…'}</ListNote> : !shown.length && <ListNote>No models found.</ListNote>}
        {groups.map((g) => g.of.length > 0 && (
          <section key={g.category}>
            {!searching && filter.category === 'all' && <ListTitle>{productCategoryLabel(g.category)}</ListTitle>}
            <RowList>
              {g.of.map((p) => {
                const value = values.get(p.id);
                return (
                  <ProductLine
                    key={p.id}
                    product={p}
                    value={value?.words}
                    tone={value?.hidden ? 'muted' : 'ink'}
                    onClick={() => (isSingleSkuCategory(p.category) ? setAsking(p.id) : void navigate(productAddress('modular', p.id)))}
                  />
                );
              })}
            </RowList>
          </section>
        ))}
      </Page>
      {asked && products && <ModularOne product={asked} products={products} readonly={readonly} onClose={() => setAsking(null)} />}
      {more && (
        <Window title="More" sub="Modular" onClose={() => setMore(false)}>
          <MenuNote title="Only on the computer">Change an option on many models at once (Edit several models), and tick a module that has no SKU yet.</MenuNote>
        </Window>
      )}
    </MessageProvider>
  );
}
