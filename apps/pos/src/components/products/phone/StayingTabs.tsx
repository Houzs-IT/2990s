import { Segment } from '../../phone/Segment';
import type { TabOption } from '../../phone/tabKeys';
import styles from './StayingTabs.module.css';

/** Tabs that stay under the header while the list scrolls away beneath them. */
export function StayingTabs<T extends string>(props: { label: string; options: readonly TabOption<T>[]; value: T; onChange: (value: T) => void }) {
  return <div className={styles.tabs}><Segment tall {...props} /></div>;
}
