import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Blocks, CirclePlus, Gift, ListChecks, Search, Sofa, SwatchBook, Tag, Ticket, Truck } from 'lucide-react';
import { PhoneHeader } from '../../phone/PhoneHeader';
import { Row, RowList } from '../../phone/RowList';
import { Page, ViewOnly, useBack, type PhonePageProps } from './parts';
import { useProductsToCheck } from './products-to-check';
import styles from './ProductsHome.module.css';

const PAGES = [
  ['sku', 'SKU Master', Tag],
  ['modular', 'Modular', Blocks],
  ['specialAddons', 'Special Add-ons', CirclePlus],
  ['fabrics', 'Fabrics', SwatchBook],
  ['maintenance', 'Maintenance', ListChecks],
  ['combos', 'Combo Pricing', Sofa],
  ['delivery', 'Delivery fee', Truck],
  ['pwp', 'PWP & Promo', Gift],
  ['campaignPromos', 'Campaign Promos', Ticket],
] as const;

/** Products on a phone: the nine tabs of the tablet as a list, with a search that opens SKU Master. */
export function ProductsHome({ readonly }: PhonePageProps) {
  const navigate = useNavigate();
  const back = useBack('/catalog');
  const [text, setText] = useState('');
  const toCheck = useProductsToCheck()?.size ?? 0;
  return (
    <>
      <PhoneHeader title="Products" back={back} backLabel="Back to the catalog">{readonly && <ViewOnly />}</PhoneHeader>
      <Page>
        <form
          role="search"
          className={styles.search}
          onSubmit={(e) => { e.preventDefault(); void navigate(text.trim() ? `/products/sku?q=${encodeURIComponent(text.trim())}` : '/products/sku'); }}
        >
          <Search size={18} strokeWidth={1.75} />
          <input type="search" inputMode="search" enterKeyHint="search" autoComplete="off" aria-label="Search a product" placeholder="Search a product" value={text} onChange={(e) => setText(e.target.value)} />
        </form>
        <RowList card>
          {PAGES.map(([tab, name, Icon]) => (
            <Row
              key={tab}
              to={`/products/${tab}`}
              picture={<span className={styles.icon}><Icon size={20} strokeWidth={1.75} /></span>}
              name={name}
              badge={tab === 'sku' && toCheck > 0 ? toCheck : undefined}
              label={tab === 'sku' && toCheck > 0 ? `${name}, ${toCheck} to check` : undefined}
            />
          ))}
        </RowList>
      </Page>
    </>
  );
}
