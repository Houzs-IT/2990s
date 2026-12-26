import { useState, type ReactNode } from 'react';
import { Segment } from '../phone/Segment';
import type { TabOption } from '../phone/tabKeys';
import { Window } from '../phone/Window';
import styles from './FabricOptionsWindow.module.css';

export interface OptionsTab extends TabOption<string> { content: ReactNode }

/** Sections of the product page in a window of a phone: here they get one look. */
export const Options = ({ children }: { children: ReactNode }) => <div className={styles.tab}>{children}</div>;

/** Fabric, legs, add-ons and the voucher of a sofa being laid out on a phone (owner 2026-12-27). */
export function FabricOptionsWindow({ tabs, footer, onClose }: { tabs: OptionsTab[]; footer: ReactNode; onClose: () => void }) {
  const [value, setValue] = useState(tabs[0]!.value);
  return (
    <Window title="Fabric & options" from={104} onClose={onClose} footer={footer}>
      <div className={styles.tabs}><Segment label="Options" options={tabs} value={value} onChange={setValue} /></div>
      <div role="tabpanel"><Options>{tabs.find((t) => t.value === value)?.content}</Options></div>
    </Window>
  );
}
