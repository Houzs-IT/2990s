// Combo Pricing (screens 29 and 30): the sofas, each with the lowest price of its combos.
import { useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { shownProducts } from '../../../lib/products/products-list';
import { useSofaCombos } from '../../../lib/products/sofa-combos-queries';
import { serverWords } from '../../../lib/server-words';
import { PhoneHeader } from '../../phone/PhoneHeader';
import { RowList } from '../../phone/RowList';
import { writeRm } from './BigPrice';
import { combosBySofa, lowestCombo } from './ComboData';
import { ComboSofa } from './ComboSofa';
import { ListHead, ListNote, Page, ProductLine, ViewOnly, productAddress, useBack, useListFilter, type PhonePageProps } from './parts';
import { useProducts } from './products-to-check';
import styles from './Combos.module.css';

export function Combos({ readonly }: PhonePageProps) {
  const id = useSearchParams()[0].get('m');
  const navigate = useNavigate();
  const back = useBack(id ? '/products/combos' : '/products');
  const filter = useListFilter();
  const { products, error } = useProducts();
  const combos = useSofaCombos({ customerId: null });
  const sofas = useMemo(() => (products && combos.data ? combosBySofa(products, combos.data) : undefined), [products, combos.data]);
  const problem = error ?? combos.error;

  const open = id ? sofas?.find((s) => s.product.id === id) : undefined;
  if (open) return <ComboSofa key={id} product={open.product} products={products!} combos={open.combos} readonly={readonly} />;

  const found = new Set(shownProducts((sofas ?? []).map((s) => s.product), filter));
  const shown = (sofas ?? []).filter((s) => found.has(s.product));
  return (
    <>
      <PhoneHeader title="Combo Pricing" back={back} backLabel={id ? 'Back to the list' : 'Back to Products'}>{readonly && <ViewOnly />}</PhoneHeader>
      <Page>
        {!id && <ListHead filter={filter} placeholder="Search a sofa" />}
        {!sofas ? <ListNote problem={!!problem}>{problem ? serverWords(problem) : 'Loading…'}</ListNote>
          : id ? <ListNote problem>This sofa is no longer in the list.</ListNote>
            : !shown.length ? <ListNote>No sofa found.</ListNote> : (
              <div className={styles.sofas}>
                <RowList>
                  {shown.map((s) => {
                    const sen = lowestCombo(s);
                    return (
                      <ProductLine
                        key={s.product.id}
                        product={s.product}
                        value={sen === null ? '–' : `from ${writeRm(sen)}`}
                        tone={sen === null ? 'muted' : 'ink'}
                        onClick={() => void navigate(productAddress('combos', s.product.id))}
                      />
                    );
                  })}
                </RowList>
              </div>
            )}
      </Page>
    </>
  );
}
