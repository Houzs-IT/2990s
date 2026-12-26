import type { ReactNode } from 'react';
import styles from './OnTheComputer.module.css';

/** Small grey lines at the end of a window or a page: what is changed on the computer. */
export const OnTheComputer = ({ children }: { children: ReactNode }) => <div className={styles.lines}>{children}</div>;
