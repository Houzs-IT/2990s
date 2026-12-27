import { useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Search, X } from 'lucide-react';
import { HeaderButton } from '../../phone/HeaderButton';
import { PhoneHeader } from '../../phone/PhoneHeader';
import { Row, RowList } from '../../phone/RowList';
import { fabricLevels } from './fabric-series';
import { FabricTabs } from './FabricTabs';
import { FabricTiers } from './FabricTiers';
import { OnTheComputer } from './OnTheComputer';
import { ListHead, ListNote, Page, ViewOnly, useBack, type PhonePageProps } from './parts';
import { useFabrics } from './useFabrics';
import styles from './FabricList.module.css';

/** The series and the price a sofa or a bedframe in each sells at. The magnifier finds one colour. */
export function FabricList({ readonly }: PhonePageProps) {
  const { series, note } = useFabrics();
  const back = useBack('/products');
  const [searching, setSearching] = useState(false);
  const [text, setText] = useState('');
  const head = useRef<HTMLDivElement>(null);
  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const found = words.length ? series.flatMap((s) => s.fabrics.filter((f) => {
    const said = [f.fabric_code, f.fabric_description, f.supplier_code, s.label].join(' ').toLowerCase();
    return words.every((w) => said.includes(w));
  })) : null;
  const toggle = () => {
    // At once, or the phone does not open its keyboard for the field.
    flushSync(() => setSearching(!searching));
    if (searching) setText('');
    else head.current?.querySelector('input')?.focus();
  };

  return (
    <>
      <PhoneHeader title="Fabrics" back={back} backLabel="Back to Products">
        {readonly && <ViewOnly />}
        <HeaderButton label={searching ? 'Close search' : 'Search a fabric'} icon={searching ? <X size={20} strokeWidth={1.75} /> : <Search size={20} strokeWidth={1.75} />} onClick={toggle} />
      </PhoneHeader>
      <Page>
        {searching ? <div ref={head} className={styles.search}><ListHead placeholder="Search a colour or code" filter={{ text, setText, category: 'all', setCategory: () => {} }} /></div> : <FabricTabs on="Fabrics" />}
        {note ?? (found?.length === 0 ? <ListNote>Nothing found.</ListNote> : found ? <FabricTiers fabrics={found} readonly={readonly} /> : (
          <>
            <div className={styles.series}>
              <RowList card>
                {series.map((s) => {
                  const { words: tiers, ordinary } = fabricLevels(s.fabrics);
                  return <Row key={s.id} to={`/products/fabrics?series=${encodeURIComponent(s.id)}`} name={s.label} value={<span data-plain={ordinary ? '' : undefined}>{tiers}</span>} />;
                })}
              </RowList>
            </div>
            <OnTheComputer><p>New fabrics, their names, series and suppliers are changed on the computer.</p></OnTheComputer>
          </>
        ))}
      </Page>
    </>
  );
}
