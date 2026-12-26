import { useState, type ReactNode } from 'react';
import { PhoneButton } from '../../phone/PhoneButton';
import { Window } from '../../phone/Window';
import { serverWords } from '../../../lib/server-words';
import styles from './EditWindow.module.css';

/**
 * The one window that changes a row of Add-ons, Fabrics, Maintenance, Delivery, PWP and
 * Vouchers. What is in it comes from ./fields. Save is faded until something changed; the
 * window closes itself after a save, and stays open with the server's words when one is
 * refused. `step` replaces the fields by a second page of the same window (choose products).
 */
export function EditWindow({ title, sub, changed, onSave, onRemove, removeWords = 'Remove', saveWords = 'Save', onClose, readOnly, children, step }: {
  title: string;
  sub?: ReactNode;
  /** Something is different from what is saved, and complete enough to save. */
  changed: boolean;
  onSave: () => Promise<unknown>;
  /** Only for what exists. It asks first by itself where that is needed. */
  onRemove?: () => void;
  removeWords?: string;
  saveWords?: string;
  onClose: () => void;
  /** For someone who may only look: no buttons. */
  readOnly?: boolean;
  children: ReactNode;
  step?: { title: string; onBack: () => void; body: ReactNode; footer: ReactNode } | null;
}) {
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const save = async () => {
    setSaving(true);
    setProblem(null);
    try {
      await onSave();
      onClose();
    } catch (error) {
      setProblem(serverWords(error));
      setSaving(false);
    }
  };
  if (step) return <Window key="step" from={64} title={step.title} onBack={step.onBack} onClose={onClose} footer={step.footer}>{step.body}</Window>;
  return (
    <Window
      key="fields"
      title={title}
      sub={sub}
      onClose={onClose}
      footer={readOnly ? undefined : (
        <>
          {problem && <p role="alert" className={styles.problem}>{problem}</p>}
          <PhoneButton wide disabled={!changed || saving} onClick={() => void save()}>{saving ? 'Saving…' : saveWords}</PhoneButton>
          {onRemove && <PhoneButton look="burntText" disabled={saving} onClick={onRemove}>{removeWords}</PhoneButton>}
        </>
      )}
    >
      {readOnly ? <fieldset disabled className={styles.look}>{children}</fieldset> : children}
    </Window>
  );
}

/** Asks before something that cannot be put back. `onYes` may fail: its words are shown here. */
export function AskWindow({ title, children, yes, onYes, onClose }: {
  title: string;
  children: ReactNode;
  /** "Delete this combo" */
  yes: string;
  onYes: () => Promise<unknown>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const go = async () => {
    setBusy(true);
    setProblem(null);
    try {
      await onYes();
      onClose();
    } catch (error) {
      setProblem(serverWords(error));
      setBusy(false);
    }
  };
  return (
    <Window
      title={title}
      onClose={onClose}
      footer={(
        <>
          {problem && <p role="alert" className={styles.problem}>{problem}</p>}
          <PhoneButton look="burnt" wide disabled={busy} onClick={() => void go()}>{yes}</PhoneButton>
          <PhoneButton look="text" disabled={busy} onClick={onClose}>Cancel</PhoneButton>
        </>
      )}
    >
      <div className={styles.ask}>{children}</div>
    </Window>
  );
}
