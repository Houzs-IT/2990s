// PWP & Promo on a phone (screens 35 to 35d): the rules, the free gifts and the free items.
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { Plus } from 'lucide-react';
import { HeaderButton } from '../../phone/HeaderButton';
import { MessageProvider } from '../../phone/Message';
import { PhoneHeader } from '../../phone/PhoneHeader';
import { Segment } from '../../phone/Segment';
import { FreeItems } from './FreeItems';
import { Gifts } from './Gifts';
import { Page, ViewOnly, useBack, type PhonePageProps } from './parts';
import { PwpRules } from './PwpRules';
import styles from './Pwp.module.css';

export interface PwpListProps extends PhonePageProps {
  /** The plus in the header was tapped: the window for a new one is open. */
  adding: boolean;
  onAdded: () => void;
}

const TABS = [
  { value: 'rules', label: 'Rules', add: 'New PWP or promo rule', List: PwpRules },
  { value: 'gifts', label: 'Free gifts', add: 'New free gift', List: Gifts },
  { value: 'items', label: 'Free items', add: 'New free items', List: FreeItems },
] as const;

export function Pwp({ readonly }: PhonePageProps) {
  const back = useBack('/products');
  const [params, setParams] = useSearchParams();
  const [adding, setAdding] = useState(false);
  // In the address, so that a reload (the POS updates itself between screens) finds it again.
  const tab = TABS.find((t) => t.value === params.get('show')) ?? TABS[0];
  return (
    <MessageProvider>
      <PhoneHeader title="PWP & Promo" back={back} backLabel="Back to Products">
        {readonly ? <ViewOnly /> : <HeaderButton burnt label={tab.add} icon={<Plus size={24} strokeWidth={1.75} />} onClick={() => setAdding(true)} />}
      </PhoneHeader>
      <Page>
        <div className={styles.tabs}>
          <Segment tall label="PWP and promo" value={tab.value} options={TABS} onChange={(show) => setParams({ show }, { replace: true, preventScrollReset: true })} />
        </div>
        <tab.List key={tab.value} readonly={readonly} adding={adding} onAdded={() => setAdding(false)} />
      </Page>
    </MessageProvider>
  );
}
