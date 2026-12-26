// Modular, a product that is sold in one form (screen 27's window): an accessory, a service.
// It has no options, only whether the POS sells it. A Sofa Accessory goes on the sofa, and is
// then sold with each sofa that ticks it, or is sold on its own in its own colours.
import { useMemo, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { bulkModelOf, bulkPlanOf, planChanges, setBulkEdits, toggleBulkEdit, type BulkEditKey } from '../../../lib/products/modular-bulk';
import { useMaintenanceConfig, type MaintenanceConfig } from '../../../lib/products/mfg-products-queries';
import { productCategoryLabel } from '../../../lib/products/product-categories';
import { useProductModel, type ModelSkuRow, type ProductModelRow } from '../../../lib/products/product-models-queries';
import type { Product } from '../../../lib/products/products-list';
import { sofasOffering } from '../../../lib/products/show-in-pos';
import { serverWords } from '../../../lib/server-words';
import {
  DEFAULT_ARM_WIDTH_CM, NEEDED_KIND_LABEL, SOFA_ACCESSORY_ROLES, guessAccessoryRole, listAnd, readAccessoryOnSofa, readAccessoryPlacement, type SofaAccessoryPlacement,
} from '../../../lib/sofa-accessories';
import { useMessage } from '../../phone/Message';
import { PhoneButton } from '../../phone/PhoneButton';
import { Switch } from '../../phone/Switch';
import { Window } from '../../phone/Window';
import { NumberField } from './fields';
import { NO_CHANGES, modularContext, modularView, useSaveModular, type ModularChanges } from './ModularChanges';
import { FabricRows, fabricCount, useFabricSeries } from './ModularWindows';
import { ListNote } from './parts';
import styles from './Modular.module.css';

type Props = { product: Product; products: readonly Product[]; readonly: boolean; onClose: () => void };

export function ModularOne(props: Props) {
  const { product, onClose } = props;
  const model = useProductModel(product.model?.id);
  const config = useMaintenanceConfig('master');
  const error = model.error ?? config.error;
  if (model.data && config.data?.data) return <One {...props} row={model.data.model} skus={model.data.skus} cfg={config.data.data} />;
  return (
    <Window title={product.name} sub={productCategoryLabel(product.category)} onClose={onClose}>
      <ListNote problem={!!error}>{error ? serverWords(error) : 'Loading…'}</ListNote>
    </Window>
  );
}

const samePlace = (a: SofaAccessoryPlacement, b: SofaAccessoryPlacement) => a.role === b.role && a.armWidthCm === b.armWidthCm;

function One({ product, products, readonly, onClose, row, skus, cfg }: Props & { row: ProductModelRow; skus: readonly ModelSkuRow[]; cfg: MaintenanceConfig }) {
  const say = useMessage();
  const save = useSaveModular();
  const fabrics = useFabricSeries();
  const [changes, setChanges] = useState<ModularChanges>(NO_CHANGES);
  const [colours, setColours] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const ctx = useMemo(() => modularContext(products, cfg), [products, cfg]);
  const model = useMemo(() => bulkModelOf(row, skus), [row, skus]);
  const view = modularView(model, changes, ctx);
  const { before, after, shown } = view;
  const changed = planChanges(bulkPlanOf(view, changes.edits));
  const edit = (key: BulkEditKey) => setChanges((c) => ({ ...c, edits: toggleBulkEdit([model], c.edits, key, ctx) }));

  const isPiece = product.category === 'FABRIC_ACCESSORY';
  const onSofa = isPiece && readAccessoryOnSofa(after);
  const placed: SofaAccessoryPlacement = readAccessoryPlacement(before) ?? { role: guessAccessoryRole(row.name, row.model_code) };
  const place = changes.placement ?? placed;
  const width = place.armWidthCm ?? DEFAULT_ARM_WIDTH_CM;
  const goTo = (next: SofaAccessoryPlacement) => setChanges((c) => ({ ...c, placement: samePlace(next, placed) ? undefined : next }));
  const offeredOn = sofasOffering(row.id, products.flatMap((p) => p.model ?? [])).map((m) => m.name);
  const isOn = (colour: string) => !!after.fabrics?.includes(colour);
  const ticked = fabricCount(fabrics.series ?? [], isOn).colours;

  const run = async () => {
    if (!changed) return onClose();
    setSaving(true);
    setProblem(null);
    try {
      const undo = await save(row.id, changes, ctx);
      say(`Saved. ${product.name}${shown === null ? '' : shown ? ' is on the POS' : ' is hidden from the POS'}`, undo && (() => {
        undo().then(() => say(`${product.name} is as it was`), (error: unknown) => say(`Not undone. ${serverWords(error)}`));
      }));
      onClose();
    } catch (error) {
      setProblem(serverWords(error));
      setSaving(false);
    }
  };

  if (colours) {
    return (
      <Window key="colours" from={104} title="Colours it comes in" onBack={() => setColours(false)} onClose={onClose} footer={<PhoneButton wide onClick={() => setColours(false)}>Done</PhoneButton>}>
        {fabrics.series && !ticked && <p className={styles.note}>None ticked, so every colour can be picked.</p>}
        <FabricRows
          {...fabrics}
          wasOn={(colour) => !!before.fabrics?.includes(colour)}
          isOn={isOn}
          disabled={readonly}
          onToggle={(value) => edit({ kind: 'chip', pool: 'fabrics', value })}
          onSet={(all, on) => setChanges((c) => ({ ...c, edits: setBulkEdits([model], c.edits, all.map((value): BulkEditKey => ({ kind: 'chip', pool: 'fabrics', value })), on, ctx) }))}
        />
      </Window>
    );
  }
  return (
    <Window
      key="one"
      title={product.name}
      sub={[productCategoryLabel(product.category), row.model_code].join(' · ')}
      onClose={onClose}
      footer={(
        <>
          {problem && <p role="alert" className={styles.problem}>Not saved. {problem}</p>}
          <PhoneButton wide disabled={saving} onClick={() => void run()}>{saving ? 'Saving…' : changed ? 'Save' : 'Done'}</PhoneButton>
        </>
      )}
    >
      {isPiece && (
        <div className={styles.option}>
          <span>
            Goes on the sofa
            <small>{!onSofa ? 'Sold on its own, in its own colours' : offeredOn.length ? `Offered on ${listAnd(offeredOn)}` : 'No sofa ticks it yet, so it is not on the POS'}</small>
          </span>
          <Switch label="Goes on the sofa" on={onSofa} disabled={readonly} onChange={() => edit({ kind: 'onSofa' })} />
        </div>
      )}
      {onSofa && (
        <div className={styles.places}>
          <h3>Where it goes</h3>
          <div role="group" aria-label="Where it goes">
            {SOFA_ACCESSORY_ROLES.map((role) => (
              <button key={role} type="button" aria-pressed={place.role === role} disabled={readonly}
                onClick={() => goTo(role === placed.role ? placed : role === 'arm' ? { role, armWidthCm: width } : { role })}
              >{NEEDED_KIND_LABEL[role]}</button>
            ))}
          </div>
          {place.role === 'arm' && (
            <fieldset disabled={readonly} className={styles.width}>
              <NumberField label="Width in cm" value={width} min={1} max={60} onChange={(armWidthCm) => goTo(armWidthCm === (placed.armWidthCm ?? DEFAULT_ARM_WIDTH_CM) && placed.role === 'arm' ? placed : { role: 'arm', armWidthCm })} />
            </fieldset>
          )}
        </div>
      )}
      {shown !== null && (
        <div className={styles.option}>
          <span>Show in POS</span>
          <Switch label="Show in POS" on={shown} disabled={readonly} onChange={() => edit({ kind: 'showInPos' })} />
        </div>
      )}
      {isPiece && !onSofa && (
        <button type="button" className={styles.option} onClick={() => setColours(true)}>
          <span>Colours it comes in<small>{!fabrics.series ? (fabrics.error ? 'Could not load the fabrics' : 'Loading…') : ticked ? `${ticked} ${ticked === 1 ? 'colour' : 'colours'}` : 'Every colour'}</small></span>
          <ChevronRight size={18} strokeWidth={1.75} aria-hidden />
        </button>
      )}
    </Window>
  );
}
