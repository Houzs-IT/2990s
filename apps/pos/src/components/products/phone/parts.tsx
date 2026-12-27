// What the phone screens of Products share: the page, its lists and the header of one product.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { ChevronRight, Search, X } from 'lucide-react';
import { CategoryArtwork } from '../../CategoryArtwork';
import { ProductPhoto } from '../../ProductPhoto';
import { PhoneHeader } from '../../phone/PhoneHeader';
import { UnderlineTabs } from '../../phone/UnderlineTabs';
import { resolveCompartmentMeta } from '../../../lib/products/compartment-meta';
import { useMaintenanceConfig } from '../../../lib/products/mfg-products-queries';
import { resolveCompartmentImageSrc } from '../../../lib/products/product-photos';
import type { Product } from '../../../lib/products/products-list';
import { useSofaCombos } from '../../../lib/products/sofa-combos-queries';
import { resolvePhotoUrl } from '../../../lib/queries';
import styles from './parts.module.css';

/** What every phone page of Products is given. */
export interface PhonePageProps {
  /** Someone who may look but not change: no plus, no Save, prices are only text. */
  readonly: boolean;
}

/** The page under a <PhoneHeader>: its background, and the end above the phone's bottom line. */
export const Page = ({ children, bar }: { children: ReactNode; /** Leave room for a bar at the bottom. */ bar?: boolean }) => (
  <main className={`${styles.page} ${bar ? styles.withBar : ''}`}>{children}</main>
);

export const ViewOnly = () => <span className={styles.viewOnly}>View only</span>;

/** The arrow of a header: back to where one came from, or to `otherwise` for a page opened by its address. */
export function useBack(otherwise: string): () => void {
  const navigate = useNavigate();
  return () => {
    if ((window.history.state as { idx?: number } | null)?.idx) void navigate(-1);
    else void navigate(otherwise, { replace: true });
  };
}

/** The search words and the category of a list. In the address, so that coming back from a
 *  product finds the list as it was. */
export function useListFilter() {
  const [params, setParams] = useSearchParams();
  const set = (values: { q?: string; cat?: string }) => setParams((old) => {
    const next = new URLSearchParams(old);
    for (const [key, value] of Object.entries(values)) if (value) next.set(key, value); else next.delete(key);
    return next;
  }, { replace: true, preventScrollReset: true });
  return {
    text: params.get('q') ?? '',
    category: params.get('cat') ?? 'all',
    setText: (text: string) => set({ q: text }),
    /** A category puts an end to a search, which looks through all of them. */
    setCategory: (category: string) => set({ q: '', cat: category === 'all' ? '' : category }),
  };
}

export interface FilterChip { value: string; label: string; count: number; /** Something to look at: in burnt. */ alert?: boolean }

/** Search and category chips, which stay under the header while the list scrolls. */
export function ListHead({ placeholder = 'Search a product or SKU', filter, chips }: {
  placeholder?: string;
  filter: ReturnType<typeof useListFilter>;
  chips?: readonly FilterChip[];
}) {
  // The chip that is on may be off the screen: the last ones are when one comes back to the list.
  const row = useRef<HTMLDivElement>(null);
  const loaded = !!chips;
  useEffect(() => {
    const on = row.current?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (on) row.current!.scrollLeft = on.offsetLeft - (row.current!.clientWidth - on.offsetWidth) / 2;
  }, [loaded, filter.category]);
  // The letters stay in the field itself. The address, which the list goes by, follows a moment
  // later: a field that showed it would lose what is typed meanwhile.
  const field = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState(filter.text);
  useEffect(() => { if (document.activeElement !== field.current) setTyped(filter.text); }, [filter.text]);
  const type = (text: string) => { setTyped(text); filter.setText(text); };
  return (
    <div className={styles.listHead}>
      <label className={styles.search}>
        <Search size={18} strokeWidth={1.75} />
        <input ref={field} type="search" inputMode="search" enterKeyHint="search" autoComplete="off" aria-label="Search" placeholder={placeholder}
          value={typed} onChange={(e) => type(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
        {typed && <button type="button" aria-label="Clear search" onClick={() => type('')}><X size={18} strokeWidth={1.75} /></button>}
      </label>
      {chips && (
        <div ref={row} role="group" aria-label="Category" className={styles.chips}>
          {chips.map((c) => (
            <button key={c.value} type="button" aria-pressed={!filter.text.trim() && filter.category === c.value} data-alert={c.alert ? '' : undefined} onClick={() => { setTyped(''); filter.setCategory(c.value); }}>
              {c.label}<span>{c.count}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const ARTWORK: Record<string, 'sofa' | 'mattress' | 'bedframe'> = { SOFA: 'sofa', MATTRESS: 'mattress', BEDFRAME: 'bedframe' };
/** The Model's photo, or the drawn picture of its category. */
export const ProductPicture = ({ product }: { product: Pick<Product, 'photoUrl' | 'category'> }) => (product.photoUrl
  ? <ProductPhoto src={resolvePhotoUrl(product.photoUrl) ?? ''} alt="" loading="lazy" />
  : <span className={styles.artwork}><CategoryArtwork category={ARTWORK[product.category] ?? 'accessory'} /></span>);

/** One product in a list: picture, name, a small line, something to look at, a value at the right. */
export function ProductLine({ product, name, sub, alert, value, valueSub, tone = 'ink', onClick }: {
  product: Product;
  /** In place of the product's: one of its SKUs. */
  name?: ReactNode;
  sub?: ReactNode;
  alert?: ReactNode;
  value?: ReactNode;
  valueSub?: ReactNode;
  tone?: 'ink' | 'burnt' | 'muted';
  /** Left out: only to look at. */
  onClick?: () => void;
}) {
  const inside = (
    <>
      <span className={styles.linePicture}><ProductPicture product={product} /></span>
      <span className={styles.lineName}>
        <span>{name ?? product.name}</span>
        {sub && <small>{sub}</small>}
        {alert && <small className={styles.alert}>{alert}</small>}
      </span>
      <span className={`${styles.lineValue} ${styles[tone]}`}>{value}{valueSub && <small>{valueSub}</small>}</span>
      {onClick && <ChevronRight size={18} strokeWidth={1.75} className={styles.chevron} aria-hidden />}
    </>
  );
  return onClick ? <button type="button" className={styles.line} onClick={onClick}>{inside}</button> : <div className={styles.line}>{inside}</div>;
}

/** The plan view of a sofa module: the picture saved in Maintenance, else the POS's own. */
export function ModulePicture({ code, small }: { code: string; small?: boolean }) {
  const saved = useMaintenanceConfig('master').data?.data?.sofaCompartmentMeta?.[code];
  const src = resolveCompartmentImageSrc(code, resolveCompartmentMeta(code, saved).imageKey);
  return <span className={`${styles.module} ${small ? styles.small : ''}`} aria-hidden>{src && <img src={src} alt="" loading="lazy" />}</span>;
}

/** The code combos and SKUs know a product by. */
export const modelCodeOf = (product: Product): string => product.skus.find((s) => s.base_model)?.base_model ?? product.model?.model_code ?? product.name;

const SECTIONS = { sku: 'SKU prices', modular: 'Modular', combos: 'Combos' } as const;
export type ProductSection = keyof typeof SECTIONS;
/** The address of one product, on one of its pages. */
export const productAddress = (section: ProductSection, id: string) => `/products/${section}?m=${encodeURIComponent(id)}`;

/** The pages one product has. */
const sectionsOf = (product: Product): ProductSection[] => (!product.model ? ['sku']
  : product.category === 'SOFA' ? ['sku', 'modular', 'combos']
    : product.category === 'BEDFRAME' || product.category === 'MATTRESS' ? ['sku', 'modular'] : ['sku']);

/** The header of one product, with its pages as tabs: a sofa has its SKU prices, Modular and Combos. */
export function ProductHeader({ product, section, sub, children }: { product: Product; section: ProductSection; sub?: ReactNode; /** One button at the right. */ children?: ReactNode }) {
  const navigate = useNavigate();
  const back = useBack(`/products/${section}`);
  const combos = useSofaCombos({ customerId: null }).data;
  const code = modelCodeOf(product);
  const count = useMemo(() => (combos ?? []).filter((c) => c.baseModel === code).length, [combos, code]);
  const sections = sectionsOf(product);
  return (
    <PhoneHeader
      title={product.name}
      sub={sub}
      back={back}
      backLabel="Back to the list"
      picture={<ProductPicture product={product} />}
      below={sections.length > 1 && (
        <UnderlineTabs
          label="About this product"
          value={section}
          // In place of this page: the arrow still goes back to the list it was opened from.
          onChange={(to) => void navigate(productAddress(to, product.id), { replace: true })}
          options={sections.map((s) => ({ value: s, label: SECTIONS[s], ...(s === 'combos' && count ? { count } : {}) }))}
        />
      )}
    >
      {children}
    </PhoneHeader>
  );
}

/** The rows of a "…" window. */
export const MenuRow = ({ children, danger, onClick }: { children: ReactNode; danger?: boolean; onClick: () => void }) => (
  <button type="button" className={`${styles.menuRow} ${danger ? styles.danger : ''}`} onClick={onClick}>{children}</button>
);
/** …and what cannot be done here. */
export const MenuNote = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className={styles.menuNote}><strong>{title}</strong><span>{children}</span></div>
);

/** In place of a list: loading, empty, or what went wrong. */
export const ListNote = ({ children, problem }: { children: ReactNode; problem?: boolean }) => (
  <p className={`${styles.listNote} ${problem ? styles.problem : ''}`} role={problem ? 'alert' : 'status'}>{children}</p>
);
