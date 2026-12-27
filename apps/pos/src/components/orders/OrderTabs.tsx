import { ChevronRight } from 'lucide-react';
import { Segment } from '../phone/Segment';
import styles from './orders.module.css';

/** The four parts of an order on a phone (owner 2026-12-27). */
export type OrderTab = 'items' | 'customer' | 'delivery' | 'payment';

export function OrderTabs({ value, onChange, pieces, customerNeeds, deliveryNeeds, paidPct, paidOk }: {
  value: OrderTab;
  onChange: (tab: OrderTab) => void;
  pieces: number;
  /** The first thing missing there ("email", "address"), or null. */
  customerNeeds: string | null;
  deliveryNeeds: string | null;
  paidPct: number;
  paidOk: boolean;
}) {
  return (
    <div className={styles.tabs}>
      <Segment
        label="Order sections"
        value={value}
        onChange={onChange}
        options={[
          { value: 'items', label: 'Items', sub: `${pieces} ${pieces === 1 ? 'piece' : 'pieces'}` },
          { value: 'customer', label: 'Customer', sub: customerNeeds ? `Needs ${customerNeeds}` : 'Complete', subBurnt: !!customerNeeds },
          { value: 'delivery', label: 'Delivery', sub: deliveryNeeds ? `Needs ${deliveryNeeds}` : 'Set', subBurnt: !!deliveryNeeds },
          { value: 'payment', label: 'Payment', sub: `${paidPct}% paid`, subBurnt: !paidOk },
        ]}
      />
    </div>
  );
}

/** Something "Move to Proceed" waits for, and the tab where it is filled in. */
export interface OrderCheck {
  label: string;
  ok: boolean;
  tab: OrderTab;
}

/** The tablet's checklist as one line: only what is missing. A tap goes to the first of it. */
export function StillNeeds({ checklist, onGo }: { checklist: readonly OrderCheck[]; onGo: (tab: OrderTab) => void }) {
  const missing = checklist.filter((c) => !c.ok);
  if (!missing[0]) return null;
  const { tab } = missing[0];
  return (
    <button type="button" className={styles.needs} onClick={() => onGo(tab)}>
      <span>Still needs: {missing.map((c) => c.label).join(', ')}</span>
      <ChevronRight size={18} strokeWidth={1.75} aria-hidden />
    </button>
  );
}
