import { useState } from 'react';
import { Plus } from 'lucide-react';
import { fmtRM } from '@2990s/shared';
import { orderAddonAmount, orderAddonCharge } from '@2990s/shared/pos/order-addons';
import { oaSlugify, usedOnOrders } from '../../../lib/products/addons';
import { useAllAddons, useCreateAddon, useDeleteAddon, useUpdateAddon, type AdminAddonRow } from '../../../lib/queries';
import { serverWords } from '../../../lib/server-words';
import { HeaderButton } from '../../phone/HeaderButton';
import { PhoneHeader } from '../../phone/PhoneHeader';
import { Segment } from '../../phone/Segment';
import { AddonRows } from './AddonRows';
import { AskWindow, EditWindow } from './EditWindow';
import { BigField, TextField } from './fields';
import { isEmpty, useDraft } from './draft';
import { OnTheComputer } from './OnTheComputer';
import { loadingNote } from './loadingNote';
import { ListNote, Page, ViewOnly, useBack, type PhonePageProps } from './parts';
import { useSaid } from './useSaid';
import styles from './AddonOrders.module.css';

const KINDS = [{ value: 'qty', label: 'Per piece' }, { value: 'floors_items', label: 'Per floor' }, { value: 'flat', label: 'Once' }] as const;
type AddonPatch = Parameters<ReturnType<typeof useUpdateAddon>['mutateAsync']>[0]['patch'];

/** Special Add-ons › Order Add-ons: what an order can have for a fee, such as taking away an old mattress. */
export function AddonOrders({ readonly }: PhonePageProps) {
  const list = useAllAddons();
  const update = useUpdateAddon();
  const back = useBack('/products/specialAddons');
  const { saveNow } = useSaid();
  /** An id. '' = a new one. */
  const [open, setOpen] = useState<string | null>(null);
  const addons = list.data ?? [];
  const save = async (id: string, patch: AddonPatch) => {
    await update.mutateAsync({ id, patch });
    await list.refetch();
  };

  return (
    <>
      <PhoneHeader title="Order Add-ons" back={back} backLabel="Back to the lists">
        {readonly ? <ViewOnly /> : <HeaderButton burnt label="New order add-on" icon={<Plus size={22} strokeWidth={1.75} />} onClick={() => setOpen('')} />}
      </PhoneHeader>
      <Page>
        {loadingNote(list) ?? (addons.length === 0 ? <ListNote>No order add-ons yet.</ListNote> : (
          <AddonRows
            rows={addons.map((a) => ({ id: a.id, name: a.label, amount: fmtRM(orderAddonAmount(a)), on: a.enabled }))}
            readonly={readonly}
            onOpen={setOpen}
            onSwitch={(id, on) => {
              // One switch (Loo 2026-06-06): for sale and shown at checkout, or neither.
              const turn = (to: boolean) => save(id, { enabled: to, showAtHandover: to });
              return saveNow(() => turn(on), `${addons.find((a) => a.id === id)!.label} ${on ? 'on' : 'off'}`, () => turn(!on));
            }}
          />
        ))}
      </Page>
      {open !== null && (
        <AddonOrderWindow addon={addons.find((a) => a.id === open)} addons={addons} save={save} readAgain={list.refetch} readonly={readonly} onClose={() => setOpen(null)} />
      )}
    </>
  );
}

function AddonOrderWindow({ addon, addons, save, readAgain, readonly, onClose }: {
  /** Left out: a new one. */
  addon?: AdminAddonRow;
  addons: readonly AdminAddonRow[];
  save: (id: string, patch: AddonPatch) => Promise<void>;
  readAgain: () => Promise<unknown>;
  readonly: boolean;
  onClose: () => void;
}) {
  const create = useCreateAddon();
  const remove = useDeleteAddon();
  const { said } = useSaid();
  const [asking, setAsking] = useState(false);
  const { now, changes, set } = useDraft({ label: addon?.label ?? '', kind: addon?.kind ?? 'qty', amount: addon ? orderAddonAmount(addon) : 0 });
  const label = now.label.trim();

  const add = async () => {
    const id = oaSlugify(label) || `addon-${addons.length + 1}`;
    if (addons.some((a) => a.id === id || a.label.trim().toLowerCase() === label.toLowerCase())) throw new Error(`${label} is already in the list.`);
    await create.mutateAsync({
      id, label, description: null, icon: 'package', category: null, unit: null, stock: null, ...orderAddonCharge(now.kind, now.amount),
      // Without a code of its own it is on the order as SVC-ADDON.
      enabled: true, showAtHandover: true, serviceSku: null, sortOrder: Math.max(0, ...addons.map((a) => a.sortOrder)) + 1,
    });
    await readAgain();
    said(`${label} added`);
  };
  const change = async (row: AdminAddonRow) => {
    const patch: AddonPatch = {
      ...('label' in changes ? { label } : {}),
      ...('kind' in changes || 'amount' in changes ? orderAddonCharge(now.kind, now.amount) : {}),
    };
    await save(row.id, patch);
    said(`${label} saved`, () => save(row.id, Object.fromEntries(Object.keys(patch).map((key) => [key, row[key as keyof AddonPatch]]))));
  };

  const name = <TextField key="name" label="Name" value={now.label} onChange={(text) => set({ label: text })} />;
  const charge = (
    <div key="charge">
      <BigField label="Fee" sen={now.amount ? now.amount * 100 : null} step={10} onChange={(sen) => set({ amount: Math.round((sen ?? 0) / 100) })} />
      <div className={styles.kind}><Segment tall label="Charged" options={KINDS} value={now.kind} onChange={(kind) => set({ kind })} /></div>
    </div>
  );
  return (
    <>
      <EditWindow
        title={addon?.label ?? 'New order add-on'}
        sub={addon?.description}
        // At RM 0 nothing would go on the order, without a word.
        changed={!!label && now.amount > 0 && (!addon || !isEmpty(changes))}
        onSave={() => (addon ? change(addon) : add())}
        onRemove={addon && (() => setAsking(true))}
        readOnly={readonly}
        onClose={onClose}
      >
        {addon ? [charge, name] : [name, charge]}
        {addon && !now.amount && <OnTheComputer><p>At RM 0 it is not on the order at all. Turn it off instead.</p></OnTheComputer>}
        {addon && <OnTheComputer><p>On the order as {addon.serviceSku ?? 'SVC-ADDON'}. The code is changed on the computer.</p></OnTheComputer>}
      </EditWindow>
      {asking && addon && (
        <AskWindow
          title={`Remove ${addon.label}?`}
          yes="Remove"
          onYes={async () => {
            try {
              await remove.mutateAsync(addon.id);
            } catch (error) {
              const refusal = serverWords(error);
              throw new Error(usedOnOrders(addon.label, refusal) ?? refusal, { cause: error });
            }
            await readAgain();
            said(`${addon.label} removed`);
            onClose();
          }}
          onClose={() => setAsking(false)}
        >
          <p>This cannot be undone. One that is on orders already cannot be removed: turn it off instead.</p>
        </AskWindow>
      )}
    </>
  );
}
