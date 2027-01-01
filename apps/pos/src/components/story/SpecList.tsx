// A product's specifications, as Marketing View has them: in the sales view, on the long
// page, and in a window of their own from the Catalog while the product has no story.

import { useId } from 'react';
import { Icon, ICON } from './parts';
import { useDialog } from '../phone/useDialog';
import { LOOK, type Series, type SpecLine } from './story-model';
import css from './story.module.css';

export const SpecList = ({ spec, series, large = false }: { spec: SpecLine[]; series: Series; /** As the long page has them: ruled, in larger letters. */ large?: boolean }) => {
  const k = LOOK[series];
  return (
    <dl style={{ margin: 0, fontSize: large ? 17 : 15, lineHeight: 1.5 }}>
      {spec.map((x, i) => (
        <div key={i} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 38fr) minmax(0, 62fr)', columnGap: 16, padding: large ? '16px 0' : '7px 0', borderTop: large ? `1px solid ${k.line}` : 0 }}>
          <dt style={{ fontWeight: 500, overflowWrap: 'anywhere' }}>{x.name}</dt>
          <dd style={{ margin: 0, color: k.soft, whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>{x.text}</dd>
        </div>
      ))}
    </dl>
  );
};

export const SpecWindow = ({ name, spec, onClose }: { name: string; spec: SpecLine[]; onClose: () => void }) => {
  const id = useId();
  return (
    <dialog {...useDialog(onClose)} className={`${css.root} ${css.specWindow}`} aria-labelledby={id}>
      <header>
        <h2 id={id}>{name}</h2>
        <button type="button" aria-label="Close" onClick={onClose}><Icon d={ICON.cross} size={20} /></button>
      </header>
      <SpecList spec={spec} series={0} large />
    </dialog>
  );
};
