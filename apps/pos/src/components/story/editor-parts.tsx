// What the Product story editor's panels share: its button and field styles, and
// the upload button.

import { useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { ACCEPT, uploadMedia } from '../../lib/product-story-api';
import { Icon, ICON } from './parts';
import { SANS, SERIF, type StoryMedia } from './story-model';

export const line = '1px solid #E4DCCB';
export const field: CSSProperties = { width: '100%', boxSizing: 'border-box', minHeight: 46, padding: '10px 14px', border: '1px solid #CFC4AE', borderRadius: 10, background: '#FFFFFF', color: '#221F20', font: `400 15px ${SANS}` };
export const label: CSSProperties = { fontSize: 14, fontWeight: 600 };
export const quiet: CSSProperties = { minHeight: 46, padding: '0 12px', border: '1px solid #CFC4AE', borderRadius: 10, background: '#FFFFFF', color: '#221F20', font: `600 14px ${SANS}`, cursor: 'pointer', whiteSpace: 'nowrap' };
export const small: CSSProperties = { ...quiet, minHeight: 44, padding: '0 10px', font: `600 13px ${SANS}` };
export const pill: CSSProperties = { minHeight: 46, padding: '0 22px', border: '1.5px solid #221F20', borderRadius: 999, background: 'transparent', color: '#221F20', font: `600 14px ${SANS}`, cursor: 'pointer', whiteSpace: 'nowrap' };
export const text: CSSProperties = { minHeight: 44, padding: 0, border: 0, background: 'transparent', color: '#A6471E', font: `600 14px ${SANS}`, cursor: 'pointer' };
export const dashed: CSSProperties = { minHeight: 44, border: '1.5px dashed #A6471E', borderRadius: 10, background: 'transparent', color: '#A6471E', font: `600 13px ${SANS}`, cursor: 'pointer' };
export const heading: CSSProperties = { margin: 0, fontFamily: SERIF, fontWeight: 400, fontSize: 26, lineHeight: 1.2, letterSpacing: '-.01em' };
export const said: CSSProperties = { margin: '4px 0 0', fontSize: 15, lineHeight: 1.5, color: '#5C5455', textWrap: 'pretty' };

export const Choice = ({ on, onClick, style, children }: { on: boolean; onClick: () => void; style?: CSSProperties; children: ReactNode }) => (
  <button type="button" onClick={onClick} aria-pressed={on} style={{ border: `2px solid ${on ? '#A6471E' : '#E4DCCB'}`, borderRadius: 10, background: on ? '#FBEFE3' : '#FFFFFF', color: '#221F20', font: `500 13px ${SANS}`, cursor: 'pointer', ...style }}>{children}</button>
);

/** Uploads what is chosen, one file after another, and hands each back as it
 *  lands. `busy` tells the editor not to save or leave half way. */
export const Upload = ({ children, multiple = false, photosOnly = false, plus = false, style, busy, onBusy, onDone, onError }: {
  children: string; multiple?: boolean; photosOnly?: boolean; plus?: boolean; style: CSSProperties; busy: boolean;
  onBusy: (on: boolean) => void; onDone: (m: StoryMedia, index: number) => void; onError: (message: string) => void;
}) => {
  const input = useRef<HTMLInputElement>(null);
  const [said, say] = useState('');
  const send = async (files: File[]) => {
    onBusy(true);
    try {
      for (const [i, f] of files.entries()) {
        const of = files.length > 1 ? `${i + 1} of ${files.length}, ` : '';
        say(`Uploading ${of}0%`);
        onDone(await uploadMedia(f, (d) => say(`Uploading ${of}${Math.round(d * 100)}%`)), i);
      }
    } catch (e) {
      onError(e instanceof Error ? e.message : 'The upload did not finish. Please try again.');
    } finally { say(''); onBusy(false); }
  };
  return (
    <>
      <input ref={input} type="file" accept={photosOnly ? 'image/*' : `image/*,${ACCEPT}`} multiple={multiple} hidden aria-label={children}
        onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ''; if (files.length) void send(files); }} />
      <button type="button" disabled={busy} onClick={() => input.current?.click()} style={{ ...style, ...(plus ? { display: 'inline-flex', alignItems: 'center', gap: 8 } : {}), ...(busy && !said ? { opacity: 0.6 } : {}) }}>
        {plus && !said && <Icon d={ICON.plus} w={2} />}<span role="status">{said || children}</span>
      </button>
    </>
  );
};
