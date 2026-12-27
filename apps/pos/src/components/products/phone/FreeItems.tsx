// The free item campaigns (screen 35d): items a salesperson may give at RM 0 while one is on.
import { useState } from 'react';
import { finalizeRuleTargets } from '@2990s/shared/pos/rule-targets';
import { ACCESSORY_COMBO_TARGET_NOTICE, hasUnsupportedComboTargets } from '../../../lib/sofa-combo-rule-support';
import { useCreateFreeItemCampaign, useDeleteFreeItemCampaign, useFreeItemCampaigns, useUpdateFreeItemCampaign, type FreeItemCampaignRow } from '../../../lib/queries';
import { AskWindow, EditWindow } from './EditWindow';
import { NumberField, TextField } from './fields';
import { ListNote } from './parts';
import type { PwpListProps } from './Pwp';
import { SavedSwitch, Waiting, useSave, type Save } from './PwpSave';
import { useTargets } from './PwpTargets';
import { OTHERS, onlyWords, useRuleThings, type RuleThings } from './pwp-things';
import styles from './Pwp.module.css';

export function FreeItems({ readonly, adding, onAdded }: PwpListProps) {
  const campaigns = useFreeItemCampaigns();
  const { things, error } = useRuleThings();
  const update = useUpdateFreeItemCampaign();
  const save = useSave(() => campaigns.refetch({ cancelRefetch: false }));
  const [openId, setOpenId] = useState<string | null>(null);

  if (!campaigns.data || !things) return <Waiting error={campaigns.error ?? error} />;

  const open = campaigns.data.find((c) => c.id === openId);
  // The server takes a campaign whole.
  const turn = (c: FreeItemCampaignRow, active: boolean) => () =>
    update.mutateAsync({ id: c.id, name: c.name, maxFreeQty: c.maxFreeQty, eligible: finalizeRuleTargets(c.eligible), active });
  return (
    <>
      {campaigns.data.length === 0 && <ListNote>No free item campaigns yet.</ListNote>}
      {campaigns.data.map((c) => {
        const items = c.eligible.length > 0
          ? c.eligible.map((t) => [t.modelId ? things.model(t.modelId) : 'Any sofa', onlyWords(t, things)].filter(Boolean).join(' · '))
          : ['No items yet'];
        return (
          <section key={c.id} className={`${styles.card} ${c.active ? '' : styles.off}`}>
            <div className={styles.head}>
              <h2>{c.name}</h2>
              <SavedSwitch label={c.name} on={c.active} disabled={readonly} save={(on) => save(`${c.name} ${on ? 'on' : 'off'}`, turn(c, on), turn(c, !on))} />
            </div>
            <button type="button" className={`${styles.open} ${styles.items}`} aria-label={`Change ${c.name}: ${items.join(', ')}`} onClick={() => setOpenId(c.id)}>
              {items.map((item) => <span key={item}>{item}</span>)}
            </button>
          </section>
        );
      })}
      {(open || adding) && (
        <CampaignWindow campaign={open} things={things} save={save} readonly={readonly} onClose={() => { setOpenId(null); onAdded(); }} />
      )}
    </>
  );
}

function CampaignWindow({ campaign, things, save, readonly, onClose }: {
  /** Left out: a new one. */
  campaign?: FreeItemCampaignRow;
  things: RuleThings;
  save: Save;
  readonly: boolean;
  onClose: () => void;
}) {
  const create = useCreateFreeItemCampaign();
  const update = useUpdateFreeItemCampaign();
  const remove = useDeleteFreeItemCampaign();
  // As on the tablet, a new one starts switched off.
  const [was] = useState(() => (campaign
    ? { name: campaign.name, active: campaign.active, maxFreeQty: campaign.maxFreeQty, eligible: finalizeRuleTargets(campaign.eligible) }
    : { name: '', active: false, maxFreeQty: 1, eligible: [] }));
  const [name, setName] = useState(was.name);
  const [most, setMost] = useState(was.maxFreeQty);
  const [targets, setTargets] = useState(was.eligible);
  const [asking, setAsking] = useState(false);
  const { field, step } = useTargets({ label: 'Items', start: OTHERS, targets, onChange: setTargets, things });

  const next = { ...was, name: name.trim(), maxFreeQty: most, eligible: targets };
  const onSave = async () => {
    if (hasUnsupportedComboTargets(targets, things.comboRules)) throw new Error(ACCESSORY_COMBO_TARGET_NOTICE);
    if (!campaign) return save(`${next.name} saved. Switch it on when it may be used.`, () => create.mutateAsync(next));
    const put = (all: typeof next) => () => update.mutateAsync({ id: campaign.id, ...all });
    return save('Saved', put(next), put(was));
  };
  return (
    <>
      <EditWindow
        title={campaign?.name ?? 'New free items'}
        changed={next.name !== '' && targets.length > 0 && JSON.stringify(next) !== JSON.stringify(was)}
        onSave={onSave}
        onRemove={campaign && (() => setAsking(true))}
        onClose={onClose}
        readOnly={readonly}
        step={step}
      >
        <TextField label="Name" value={name} placeholder="Lucky Draw" onChange={setName} />
        {field}
        <NumberField label="Most of one item" min={1} value={most} onChange={setMost} />
      </EditWindow>
      {asking && campaign && (
        <AskWindow
          title={`Remove ${campaign.name}?`}
          yes="Remove the campaign"
          onClose={() => setAsking(false)}
          onYes={async () => { await save(`${campaign.name} removed`, () => remove.mutateAsync(campaign.id)); onClose(); }}
        >
          <p>Its items can no longer be given free. Those already given stay free. To stop it for a while, switch it off instead.</p>
        </AskWindow>
      )}
    </>
  );
}
