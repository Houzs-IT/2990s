// Delivery fee on a phone (screen 34): the two fees, the products with a fee of their own, and
// how many days ahead a delivery can be picked. Amounts are whole RM.
import { useEffect, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { fmtRM } from '@2990s/shared';
import { ACCESSORY_COMBO_TARGET_NOTICE, hasUnsupportedComboTargets } from '../../../lib/sofa-combo-rule-support';
import {
  useDeleteSpecialDeliveryFee, useDeliveryFeeConfig, useSpecialDeliveryFees, useUpdateDeliveryFeeConfig, useUpsertSpecialDeliveryFee,
  type DeliveryFeeConfigRow, type SpecialDeliveryFeeRow,
} from '../../../lib/queries';
import { serverWords } from '../../../lib/server-words';
import { HeaderButton } from '../../phone/HeaderButton';
import { MessageProvider, useMessage } from '../../phone/Message';
import { PhoneHeader } from '../../phone/PhoneHeader';
import { ListTitle, Row, RowList } from '../../phone/RowList';
import { Stepper } from '../../phone/Stepper';
import { AskWindow, EditWindow } from './EditWindow';
import { BigField, NumberField, TextField } from './fields';
import { ListNote, Page, ViewOnly, useBack, type PhonePageProps } from './parts';
import { Waiting, useSave, type Save } from './PwpSave';
import { useTargets } from './PwpTargets';
import { targetWords, useRuleThings, type RuleThings } from './pwp-things';
import styles from './Delivery.module.css';

export const Delivery = (props: PhonePageProps) => <MessageProvider><DeliveryFees {...props} /></MessageProvider>;

type Fee = 'baseFee' | 'crossCategoryFee';
const FEES: Record<Fee, { name: string; about: string }> = {
  baseFee: { name: 'Base fee', about: 'Charged on every order' },
  crossCategoryFee: { name: 'Cross-category', about: 'Added once when an order has a sofa and a mattress or bedframe' },
};

function DeliveryFees({ readonly }: PhonePageProps) {
  const back = useBack('/products');
  const config = useDeliveryFeeConfig();
  const special = useSpecialDeliveryFees();
  const { things, error } = useRuleThings();
  const update = useUpdateDeliveryFeeConfig();
  const save = useSave(() => config.refetch({ cancelRefetch: false }));
  const saveSpecial = useSave(() => special.refetch({ cancelRefetch: false }));
  const [open, setOpen] = useState<Fee | { special: string | null } | null>(null);

  /** One of the four numbers. Undo saves the old one. */
  const change = (field: keyof DeliveryFeeConfigRow, to: number, was: number, words = 'Saved') =>
    save(words, () => update.mutateAsync({ [field]: to }), () => update.mutateAsync({ [field]: was }));
  const leadTime = (name: string, field: 'mattressBedframeLeadDays' | 'sofaLeadDays', saved: number) => (
    <LeadTime name={name} saved={saved} readonly={readonly} save={(days, was) => change(field, days, was, `${name}: ${inDays(days)}`)} />
  );
  const fees = config.data;
  const close = () => setOpen(null);
  const opened = open && typeof open === 'object' ? special.data?.find((s) => s.id === open.special) : undefined;
  return (
    <>
      <PhoneHeader title="Delivery fee" back={back} backLabel="Back to Products">
        {readonly ? <ViewOnly /> : <HeaderButton burnt label="New special fee" icon={<Plus size={24} strokeWidth={1.75} />} disabled={!things || !special.data} onClick={() => setOpen({ special: null })} />}
      </PhoneHeader>
      <Page>
        {!fees && <Waiting error={config.error} />}
        {fees && (
          <div className={styles.lists}>
            <RowList card>
              <Row name="Base fee" value={fmtRM(fees.baseFee)} onClick={() => setOpen('baseFee')} />
              <Row name="Cross-category" value={`+${fmtRM(fees.crossCategoryFee)}`} onClick={() => setOpen('crossCategoryFee')} />
            </RowList>

            <div className={styles.specialHead}>
              <ListTitle>Special</ListTitle>
              <span>Standalone</span>
              <span>Cross-cat</span>
            </div>
            {!special.data || !things
              ? <Waiting error={special.error ?? error} />
              : special.data.length === 0
                ? <ListNote>No product has a fee of its own.</ListNote>
                : <RowList card>{special.data.map((fee) => <SpecialRow key={fee.id} fee={fee} things={things} onClick={() => setOpen({ special: fee.id })} />)}</RowList>}

            <div className={styles.title}><ListTitle>Lead time</ListTitle></div>
            <RowList card>
              {leadTime('Mattress + bedframe', 'mattressBedframeLeadDays', fees.mattressBedframeLeadDays)}
              {leadTime('Sofa', 'sofaLeadDays', fees.sofaLeadDays)}
            </RowList>
          </div>
        )}
      </Page>
      {fees && typeof open === 'string' && <FeeWindow {...FEES[open]} plus={open === 'crossCategoryFee'} was={fees[open]} save={(rm) => change(open, rm, fees[open])} readonly={readonly} onClose={close} />}
      {things && open && typeof open === 'object' && <SpecialWindow key={open.special} fee={opened} things={things} baseFee={fees?.baseFee} save={saveSpecial} readonly={readonly} onClose={close} />}
    </>
  );
}

function FeeWindow({ name, about, plus, was, save, readonly, onClose }: {
  name: string;
  about: string;
  plus: boolean;
  was: number;
  save: (rm: number) => Promise<unknown>;
  readonly: boolean;
  onClose: () => void;
}) {
  const [rm, setRm] = useState<number | null>(was);
  return (
    <EditWindow
      title={name}
      sub={about}
      changed={rm !== null && rm !== was}
      onSave={() => save(rm!)}
      onClose={onClose}
      readOnly={readonly}
    >
      {/* Fees have no sen. */}
      <BigField label={name} plus={plus} step={25} sen={rm === null ? null : rm * 100} onChange={(sen) => setRm(sen === null ? null : Math.floor(sen / 100))} />
    </EditWindow>
  );
}

/** Its name if it was given one, else its products. */
function SpecialRow({ fee, things, onClick }: { fee: SpecialDeliveryFeeRow; things: RuleThings; onClick: () => void }) {
  const { who, only } = targetWords(fee.target, things);
  return (
    <Row
      name={fee.label || who}
      sub={[fee.label && fee.label !== who ? who : '', only].filter(Boolean).join(' · ')}
      value={<span className={styles.fees}><span>{fmtRM(fee.standaloneFee)}</span><span>{fmtRM(fee.crossCatFollowupFee)}</span></span>}
      onClick={onClick}
    />
  );
}

function SpecialWindow({ fee, things, baseFee, save, readonly, onClose }: {
  /** Left out: a new one. */
  fee?: SpecialDeliveryFeeRow;
  things: RuleThings;
  baseFee?: number;
  save: Save;
  readonly: boolean;
  onClose: () => void;
}) {
  const upsert = useUpsertSpecialDeliveryFee();
  const remove = useDeleteSpecialDeliveryFee();
  const [was] = useState(() => (fee
    ? { target: fee.target, standaloneFee: fee.standaloneFee, crossCatFollowupFee: fee.crossCatFollowupFee, label: fee.label ?? '' }
    : { target: [], standaloneFee: 500, crossCatFollowupFee: 250, label: '' }));
  const [target, setTarget] = useState(was.target);
  const [alone, setAlone] = useState(was.standaloneFee);
  const [cross, setCross] = useState(was.crossCatFollowupFee);
  const [label, setLabel] = useState(was.label);
  const [asking, setAsking] = useState(false);
  const { field, step } = useTargets({ label: 'Products', start: 'MATTRESS', targets: target, onChange: setTarget, things });

  const next = { target, standaloneFee: alone, crossCatFollowupFee: cross, label: label.trim() };
  // Left out, the server takes the name off.
  const put = (row: typeof next) => () => upsert.mutateAsync({ id: fee?.id, ...row, label: row.label || undefined });
  const { who } = targetWords(was.target, things);
  return (
    <>
      <EditWindow
        title={fee ? fee.label || who : 'New special fee'}
        changed={target.length > 0 && JSON.stringify(next) !== JSON.stringify(was)}
        onSave={async () => {
          if (hasUnsupportedComboTargets(target, things.comboRules)) throw new Error(ACCESSORY_COMBO_TARGET_NOTICE);
          await save('Saved', put(next), fee && put(was));
        }}
        onRemove={fee && (() => setAsking(true))}
        onClose={onClose}
        readOnly={readonly}
        step={step}
      >
        {field}
        <NumberField label="Standalone" money step={50} value={alone} onChange={setAlone} />
        <NumberField label="Cross-category" money step={50} value={cross} onChange={setCross} />
        <TextField label="Name (optional)" value={label} placeholder={targetWords(target, things).who || 'Full-latex mattresses'} onChange={setLabel} />
      </EditWindow>
      {asking && fee && (
        <AskWindow
          title={`Remove the fee of ${fee.label || who}?`}
          yes="Remove the fee"
          onClose={() => setAsking(false)}
          onYes={async () => { await save(`The fee of ${fee.label || who} is removed`, () => remove.mutateAsync(fee.id)); onClose(); }}
        >
          <p>New orders pay the base fee again{baseFee === undefined ? '' : `, ${fmtRM(baseFee)}`}.</p>
        </AskWindow>
      )}
    </>
  );
}

const PAUSE_MS = 600;
const inDays = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;

/** Saved once after the last tap, not on every one. Leaving the page does not lose it. */
function LeadTime({ name, saved, readonly, save }: { name: string; saved: number; readonly: boolean; save: (days: number, was: number) => Promise<unknown> }) {
  const say = useMessage();
  const [to, setTo] = useState<number | null>(null);
  const waiting = useRef<{ timer: ReturnType<typeof setTimeout>; go: () => void } | null>(null);
  /** What was sent last, or read since: a tap may come while a save is on its way. */
  const last = useRef(saved);
  useEffect(() => { last.current = saved; }, [saved]);
  useEffect(() => () => {
    if (!waiting.current) return;
    clearTimeout(waiting.current.timer);
    waiting.current.go();
  }, []);

  const change = (days: number) => {
    setTo(days);
    if (waiting.current) clearTimeout(waiting.current.timer);
    const go = () => {
      waiting.current = null;
      const was = last.current;
      const done = () => setTo((now) => (now === days ? null : now)); // unless it was tapped again meanwhile
      if (days === was) { done(); return; }
      last.current = days;
      save(days, was).catch((error: unknown) => { last.current = was; say(serverWords(error)); }).finally(done);
    };
    waiting.current = { timer: setTimeout(go, PAUSE_MS), go };
  };
  const days = to ?? saved;
  return readonly
    ? <Row name={name} value={inDays(days)} muted />
    : <Row name={name} end={<Stepper label={`days, ${name}`} value={days} max={365} show={<span className={styles.days}>{inDays(days)}</span>} onChange={change} />} />;
}
