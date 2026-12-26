import type { KeyboardEvent, ReactNode } from 'react';

export interface TabOption<T extends string> {
  value: T;
  label: ReactNode;
  /** What a screen reader says, when the label alone is not enough. */
  spoken?: string;
  /** A second, small line. */
  sub?: ReactNode;
  /** The second line in burnt: something is still needed there. */
  subBurnt?: boolean;
  count?: number;
  disabled?: boolean;
}

/** The arrow keys, Home and End on a row of tabs. */
export function tabKeys<T extends string>(options: readonly TabOption<T>[], value: T, onChange: (value: T) => void) {
  return (e: KeyboardEvent<HTMLElement>) => {
    const open = options.filter((o) => !o.disabled);
    const at = open.findIndex((o) => o.value === value);
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    const next = step ? open[(at + step + open.length) % open.length]
      : e.key === 'Home' ? open[0]
        : e.key === 'End' ? open[open.length - 1] : undefined;
    if (!next) return;
    e.preventDefault();
    onChange(next.value);
    Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[data-tab]')).find((tab) => tab.dataset.tab === next.value)?.focus();
  };
}
