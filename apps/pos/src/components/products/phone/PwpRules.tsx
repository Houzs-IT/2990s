// The PWP and promo rules (screen 35) and the window of one (35b). They are read, checked and
// saved by the tablet's own rules (@2990s/shared/pos/promotions).
import { useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { emptyPwpRule, pwpRuleBody, pwpRuleDraft, pwpRuleProblem, type PwpRuleType } from '@2990s/shared/pos/promotions';
import { useCreatePwpRule, useDeletePwpRule, usePwpRules, useUpdatePwpRule, type PwpRuleRow } from '../../../lib/products/pwp-queries';
import { CategoryArtwork } from '../../CategoryArtwork';
import { Segment } from '../../phone/Segment';
import { AskWindow, EditWindow } from './EditWindow';
import { NumberField, OpenField } from './fields';
import { ListNote } from './parts';
import type { PwpListProps } from './Pwp';
import { SavedSwitch, Waiting, useSave, type Save } from './PwpSave';
import { COMBO, sideOf, sideWords, withSide, type SideName, type SideWords } from './pwp-sides';
import { choices, comboChoices, kindLabel, useRuleThings, type RuleThings } from './pwp-things';
import { thingsStep, type Things } from './ThingsStep';
import styles from './Pwp.module.css';

const TYPES = [{ value: 'pwp', label: 'PWP' }, { value: 'promo', label: 'Promo' }] as const;
const typeOf = (rule: PwpRuleRow): PwpRuleType => rule.type ?? 'pwp';
const nameOf = (type: PwpRuleType, place: number) => `${type === 'promo' ? 'Promo' : 'PWP'} ${place}`;

/** A rule has no name: "PWP 1" is only its place among its kind, PWP before promo as on the tablet. */
const named = (rules: readonly PwpRuleRow[]) => TYPES.flatMap(({ value }) =>
  rules.filter((r) => typeOf(r) === value).map((rule, i) => ({ rule, name: nameOf(value, i + 1) })));

export function PwpRules({ readonly, adding, onAdded }: PwpListProps) {
  const rules = usePwpRules();
  const { things, error } = useRuleThings();
  const update = useUpdatePwpRule();
  const save = useSave(() => rules.refetch({ cancelRefetch: false }));
  const [openId, setOpenId] = useState<string | null>(null);

  if (!rules.data || !things) return <Waiting error={rules.error ?? error} />;

  const list = named(rules.data);
  const open = list.find(({ rule }) => rule.id === openId);
  const turn = (rule: PwpRuleRow, active: boolean) => () => update.mutateAsync({ id: rule.id, active });
  return (
    <>
      {list.length === 0 && <ListNote>No PWP or Promo rules yet.</ListNote>}
      {list.map(({ rule, name }) => {
        const draft = pwpRuleDraft(rule);
        const [buy, get] = [sideWords(draft, 'buy', things), sideWords(draft, 'get', things)];
        const price = typeOf(rule) === 'promo' ? 'Free' : 'PWP price';
        const each = rule.qtyPerTrigger > 1 ? `${rule.qtyPerTrigger} for each` : '';
        return (
          <section key={rule.id} className={`${styles.card} ${rule.active ? '' : styles.off}`}>
            <div className={styles.head}>
              <h2>{name}</h2>
              <SavedSwitch label={name} on={rule.active} disabled={readonly} save={(on) => save(`${name} ${on ? 'on' : 'off'}`, turn(rule, on), turn(rule, !on))} />
            </div>
            <button type="button" className={`${styles.open} ${styles.sides}`} aria-label={`Change ${name}: buy ${buy.long}, get ${[get.long, each, price].filter(Boolean).join(', ')}`} onClick={() => setOpenId(rule.id)}>
              <Side words={buy}><span>{buy.short}</span>{buy.only && <span>{buy.only}</span>}</Side>
              <ArrowRight size={20} strokeWidth={1.75} aria-hidden />
              <Side words={get}>{each && <span>{each}</span>}<span className={styles.burnt}>{price}</span></Side>
            </button>
          </section>
        );
      })}
      {(open || adding) && (
        <RuleWindow
          rule={open?.rule}
          name={open?.name}
          rules={rules.data}
          things={things}
          save={save}
          readonly={readonly}
          onClose={() => { setOpenId(null); onAdded(); }}
        />
      )}
    </>
  );
}

const ARTWORK: Record<string, 'mattress' | 'bedframe' | 'sofa'> = { MATTRESS: 'mattress', BEDFRAME: 'bedframe', SOFA: 'sofa' };
const Side = ({ words, children }: { words: SideWords; children: React.ReactNode }) => (
  <span className={styles.side}>
    <CategoryArtwork category={ARTWORK[words.kind] ?? 'accessory'} />
    <span className={styles.words}><strong>{kindLabel(words.kind)}</strong>{children}</span>
  </span>
);

const SIDES: Record<SideName, string> = { buy: 'Buy', get: 'Get' };
const sideKinds = ['MATTRESS', 'BEDFRAME', 'SOFA'];

function RuleWindow({ rule, name, rules, things, save, readonly, onClose }: {
  /** Left out: a new one. */
  rule?: PwpRuleRow;
  name?: string;
  rules: readonly PwpRuleRow[];
  things: RuleThings;
  save: Save;
  readonly: boolean;
  onClose: () => void;
}) {
  const create = useCreatePwpRule();
  const update = useUpdatePwpRule();
  const remove = useDeletePwpRule();
  const [was] = useState(() => (rule ? pwpRuleDraft(rule) : emptyPwpRule()));
  const [type, setType] = useState(was.type);
  const [qty, setQty] = useState(was.qty);
  // Only a side that was changed: the other is saved as it is.
  const [changedSides, setChangedSides] = useState<Partial<Record<SideName, Things>>>({});
  const [choosing, setChoosing] = useState<{ side: SideName; kind: string } | null>(null);
  const [asking, setAsking] = useState(false);

  const side = (at: SideName): Things => changedSides[at]
    ?? (rule ? sideOf(was, at, things) : { kind: at === 'buy' ? 'MATTRESS' : 'BEDFRAME', ids: [] });
  let next = { ...was, type, qty };
  for (const at of ['buy', 'get'] as const) if (changedSides[at]) next = withSide(next, at, changedSides[at], things);
  const complete = side('buy').ids.length > 0 && side('get').ids.length > 0;
  const changed = complete && (!rule || JSON.stringify(pwpRuleBody(next)) !== JSON.stringify(pwpRuleBody(was)));

  const onSave = async () => {
    const problem = pwpRuleProblem(next, things.comboRules);
    if (problem) throw new Error(problem);
    if (!rule) {
      const place = rules.filter((r) => typeOf(r) === type).length + 1;
      return save(`${nameOf(type, place)} saved. It is on for new orders.`, () => create.mutateAsync(pwpRuleBody(next)));
    }
    // The switch is on the card, so it is not saved from here.
    const put = ({ active: _switch, ...body }: ReturnType<typeof pwpRuleBody>) => () => update.mutateAsync({ id: rule.id, ...body });
    return save('Saved', put(pwpRuleBody(next)), put(pwpRuleBody(was)));
  };

  const field = (at: SideName) => {
    const words = sideWords(next, at, things);
    const all = readonly && words.names.length > 2 ? words.names.join(', ') : ''; // the list cannot be opened then
    return (
      <OpenField
        label={SIDES[at]}
        value={side(at).ids.length ? words.long : ''}
        hint={[words.only, all].filter(Boolean).join('. ') || undefined}
        onOpen={() => setChoosing({ side: at, kind: side(at).kind === COMBO ? 'SOFA' : side(at).kind })}
      />
    );
  };
  return (
    <>
      <EditWindow
        title={name ?? 'New rule'}
        changed={changed}
        onSave={onSave}
        onRemove={rule && (() => setAsking(true))}
        onClose={onClose}
        readOnly={readonly}
        step={choosing && thingsStep({
          title: SIDES[choosing.side],
          kinds: sideKinds.map((id) => {
            const chosen = side(choosing.side);
            const ids = chosen.kind === id ? chosen.ids : [];
            // A sofa is bought by its Model, and can only be got as a combo.
            return { id, label: kindLabel(id), items: id === 'SOFA' && choosing.side === 'get' ? comboChoices(things, ids) : choices(things.products[id] ?? [], ids) };
          }),
          value: side(choosing.side),
          kind: choosing.kind,
          onKind: (kind) => setChoosing({ ...choosing, kind }),
          onChange: (choice) => setChangedSides({ ...changedSides, [choosing.side]: choice }),
          onBack: () => setChoosing(null),
        })}
      >
        <div className={styles.kind}><Segment tall label="Kind of rule" options={TYPES} value={type} onChange={setType} /></div>
        {field('buy')}
        {field('get')}
        <NumberField label="Quantity" min={1} value={qty} onChange={setQty} />
      </EditWindow>
      {asking && rule && (
        <AskWindow
          title={`Remove ${name}?`}
          yes={`Remove ${name}`}
          onClose={() => setAsking(false)}
          onYes={async () => { await save(`${name} removed`, () => remove.mutateAsync(rule.id)); onClose(); }}
        >
          <p>Buy {sideWords(was, 'buy', things).long}, get {sideWords(was, 'get', things).long}.</p>
          <p>It ends for new orders. Vouchers customers already have can still be used. To stop it for a while, switch it off instead.</p>
        </AskWindow>
      )}
    </>
  );
}
