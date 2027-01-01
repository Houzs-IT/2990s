// SKU Master on a phone (screens 24 to 26): one row for each product, and the prices of one.
import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { MoreHorizontal } from 'lucide-react';
import { ORDINARY_SOFA_TIER } from '@2990s/shared';
import { exportSkusCsv, skusCsvFile } from '../../../lib/products/skus-csv';
import { isSingleSkuCategory, productCategoryLabel } from '../../../lib/products/product-categories';
import { findSkus, shownProducts, type Product } from '../../../lib/products/products-list';
import { seatSizesOf } from '../../../lib/products/seat-sizes';
import { pricedElsewhere } from '../../../lib/products/service-prices';
import { moduleCodeOf } from '../../../lib/products/sku-prices';
import { sofaModuleCharges } from '../../../lib/products/sofa-tier-charges';
import { useStories } from '../../../lib/product-story-api';
import { useAllAddons } from '../../../lib/queries';
import { serverWords } from '../../../lib/server-words';
import { hasLevels } from '../../../lib/sofa-price-tiers';
import { HeaderButton } from '../../phone/HeaderButton';
import { MessageProvider, useMessage } from '../../phone/Message';
import { PhoneHeader } from '../../phone/PhoneHeader';
import { ListTitle } from '../../phone/RowList';
import { Window } from '../../phone/Window';
import { AtelierPrices } from '../AtelierPrices';
import { ImportPrices } from '../ImportPrices';
import { writeRm, writeSen } from './BigPrice';
import { ListHead, ListNote, MenuNote, MenuRow, Page, ProductLine, ViewOnly, productAddress, useBack, useListFilter, type FilterChip, type PhonePageProps } from './parts';
import { useProducts } from './products-to-check';
import { useSizeWords } from './size-words';
import { SkuPriceWindow, useSaver } from './SkuPriceWindow';
import { SkuProduct } from './SkuProduct';

/** Many SKUs can match a search, such as "1A": the first ones, and how to find the rest. */
const MOST_SKUS = 60;

export function SkuMaster({ readonly }: PhonePageProps) {
  const id = useSearchParams()[0].get('m');
  return <MessageProvider>{id ? <SkuProduct key={id} id={id} readonly={readonly} /> : <SkuList readonly={readonly} />}</MessageProvider>;
}

/** "RM 990 – 1,990", or one amount. */
const writeRange = ([low, high]: readonly [number, number]) => (low === high ? writeRm(low) : `${writeRm(low)} – ${writeSen(high)}`);

function SkuList({ readonly }: PhonePageProps) {
  const navigate = useNavigate();
  const back = useBack('/products');
  const filter = useListFilter();
  const { products, prices, old, error } = useProducts();
  const addons = useAllAddons().data;
  const sizes = useSizeWords();
  const saver = useSaver();
  const [more, setMore] = useState<'menu' | 'import' | 'saving' | 'atelier' | null>(null);
  // Typed here once the stories are written in Marketing View; until then, in the story itself.
  const atelierHere = useStories(!readonly).data?.fromMarketing === true;
  const [asking, setAsking] = useState<string | null>(null);

  // A Model whose SKUs were never made has no price to show.
  const list = useMemo(() => products?.filter((p) => p.skus.length > 0), [products]);
  const toCheck = useMemo(() => (list ?? []).filter((p) => prices?.get(p.id)?.reasons.length), [list, prices]);
  const checking = filter.category === 'check' && !filter.text.trim();
  const shown = useMemo(() => (checking ? toCheck : shownProducts(list ?? [], filter)), [checking, toCheck, list, filter.text, filter.category]); // eslint-disable-line react-hooks/exhaustive-deps
  const skus = useMemo(() => (shown.length || !list ? [] : findSkus(list, filter.text)), [shown, list, filter.text]);
  const charges = useMemo(() => sofaModuleCharges((list ?? []).filter((p) => p.category === 'SOFA').flatMap((p) => p.skus)), [list]);

  const categories = [...new Set((list ?? []).map((p) => p.category))];
  const chips: FilterChip[] = [
    { value: 'all', label: 'All', count: list?.length ?? 0 },
    ...(toCheck.length || filter.category === 'check' ? [{ value: 'check', label: 'To check', count: toCheck.length, alert: true }] : []),
    ...categories.map((c) => ({ value: c, label: productCategoryLabel(c), count: list!.filter((p) => p.category === c).length })),
  ];

  /** Only a sofa and a bedframe have more to their price than one window shows. */
  const oneSku = (p: Product) => (!hasLevels(p.category) && p.skus.length === 1 ? p.skus[0]! : null);

  const productLine = (p: Product) => {
    const price = prices?.get(p.id);
    const sku = oneSku(p);
    const elsewhere = sku ? pricedElsewhere(sku, addons) : null;
    const about = sku ? [sku.code === p.name ? null : sku.code]
      : p.category === 'SOFA' ? [p.code, `${p.skus.length} SKUs`]
        : [p.category === 'MATTRESS' ? p.skus[0]!.branding : null, `${p.skus.length} ${isSingleSkuCategory(p.category) ? 'SKUs' : 'sizes'}`];
    if (elsewhere) return <ProductLine key={p.id} product={p} sub={`Priced in ${elsewhere.name}`} onClick={() => void navigate(elsewhere.address)} />;
    return (
      <ProductLine
        key={p.id}
        product={p}
        sub={about.filter(Boolean).join(' · ')}
        alert={price?.reasons.join(' · ')}
        value={!price ? undefined : price.range ? writeRange(price.range) : price.combosOnly ? 'Combos only' : readonly ? 'No price' : 'Set price'}
        valueSub={price && !price.onPos ? 'not on the POS' : undefined}
        tone={price?.range ? 'ink' : readonly ? 'muted' : 'burnt'}
        onClick={!sku ? () => void navigate(productAddress('sku', p.id)) : readonly ? undefined : () => setAsking(sku.id)}
      />
    );
  };

  const skuLine = ({ product: p, sku }: (typeof skus)[number]) => {
    const sen = (p.category === 'SOFA' ? seatSizesOf(p).map(({ size }) => charges(sku, size, ORDINARY_SOFA_TIER)) : [sku.sell_price_sen]).filter((x): x is number => !!x);
    return (
      <ProductLine
        key={sku.id}
        product={p}
        name={`${p.name} ${p.category === 'SOFA' ? moduleCodeOf(sku) : sizes.name(sku)}`}
        sub={sku.code}
        value={sen.length ? writeRange([Math.min(...sen), Math.max(...sen)]) : readonly ? 'No price' : 'Set price'}
        tone={sen.length ? 'ink' : readonly ? 'muted' : 'burnt'}
        onClick={hasLevels(p.category) || readonly ? () => void navigate(productAddress('sku', p.id)) : () => setAsking(sku.id)}
      />
    );
  };

  const asked = asking ? list?.flatMap((product) => product.skus.filter((s) => s.id === asking).map((sku) => ({ product, sku })))[0] : undefined;
  return (
    <>
      <PhoneHeader title="SKU Master" back={back} backLabel="Back to Products">
        {readonly && <ViewOnly />}
        <HeaderButton label="More" icon={<MoreHorizontal size={22} strokeWidth={1.75} />} disabled={old} onClick={() => setMore('menu')} />
      </PhoneHeader>
      <Page>
        <ListHead filter={filter} chips={list && chips} />
        {!list ? <ListNote problem={!!error}>{error ? serverWords(error) : 'Loading…'}</ListNote>
          : skus.length > 0 ? (
            <>
              <ListTitle>SKUs</ListTitle>
              {skus.slice(0, MOST_SKUS).map(skuLine)}
              {skus.length > MOST_SKUS && <ListNote>And {skus.length - MOST_SKUS} more. Type the product’s name as well.</ListNote>}
            </>
          ) : shown.length === 0 ? <ListNote>{filter.text.trim() ? `Nothing matches “${filter.text.trim()}”. Try the name, the SKU or the brand.` : 'Nothing here.'}</ListNote>
            : filter.category === 'all' && !filter.text.trim() ? categories.map((c) => (
              <section key={c}>
                <ListTitle>{productCategoryLabel(c)}</ListTitle>
                {shown.filter((p) => p.category === c).map(productLine)}
              </section>
            )) : shown.map(productLine)}
      </Page>
      {more === 'menu' && <MoreWindow products={list ?? []} onImport={readonly || !products ? undefined : () => setMore('import')} onAtelier={atelierHere ? () => setMore('atelier') : undefined} onClose={() => setMore(null)} />}
      {more === 'atelier' && <Window title="Atelier prices" sub="SKU Master" onClose={() => setMore(null)}><AtelierPrices /></Window>}
      {(more === 'import' || more === 'saving') && (
        <Window title="Import prices" sub="SKU Master" onClose={() => { if (more !== 'saving') setMore(null); }}>
          <ImportPrices phone products={products!} onBusy={(busy) => setMore(busy ? 'saving' : 'import')} />
        </Window>
      )}
      {asked && (
        <SkuPriceWindow
          sku={asked.sku}
          title={asked.product.skus.length > 1 ? `${asked.product.name} · ${sizes.name(asked.sku)}` : asked.product.name}
          sub={`${productCategoryLabel(asked.product.category)} · ${asked.sku.code}`}
          name={asked.product.skus.length > 1 ? `${asked.product.name} ${sizes.name(asked.sku)}` : asked.product.name}
          save={saver.save}
          onClose={() => setAsking(null)}
        />
      )}
      {saver.window}
    </>
  );
}

function MoreWindow({ products, onImport, onAtelier, onClose }: { products: readonly Product[]; /** Left out for someone who may only look. */ onImport?: () => void; onAtelier?: () => void; onClose: () => void }) {
  const say = useMessage();
  const give = async () => {
    const file = skusCsvFile(products);
    onClose();
    // An installed iPhone app cannot download: there the phone's own share list saves or sends it.
    if (!navigator.canShare?.({ files: [file] })) {
      exportSkusCsv(products);
      return say(`Price list saved: ${products.reduce((n, p) => n + p.skus.length, 0)} SKUs`);
    }
    try {
      await navigator.share({ files: [file], title: 'Price list' });
    } catch (problem) {
      if (!(problem instanceof DOMException && problem.name === 'AbortError')) exportSkusCsv(products);
    }
  };
  return (
    <Window title="More" sub="SKU Master" onClose={onClose}>
      <MenuRow onClick={() => void give()}>Export the price list (CSV)</MenuRow>
      {onImport && <MenuRow onClick={onImport}>Import prices (CSV)</MenuRow>}
      {onAtelier && <MenuRow onClick={onAtelier}>Atelier prices</MenuRow>}
      <MenuNote title="Only on the computer">
        Deleting, suppliers, unit (m³), branding, code and name. New SKUs are in Houzs ERP.
      </MenuNote>
    </Window>
  );
}
