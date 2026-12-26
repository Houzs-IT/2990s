import type { ButtonHTMLAttributes } from 'react';
import styles from './PhoneButton.module.css';

/**
 * The buttons of a window or a bar. `ink`, `orange` and `burnt` are the big ones, `line` is
 * white with a line, `text` and `burntText` are words only.
 */
export function PhoneButton({ look = 'ink', wide, className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & {
  look?: 'ink' | 'orange' | 'burnt' | 'line' | 'text' | 'burntText';
  /** The whole width, and 52px high instead of 48. */
  wide?: boolean;
}) {
  return <button type="button" {...rest} className={`${styles.button} ${styles[look]} ${wide ? styles.wide : ''} ${className}`} />;
}
