// Campaign Promos on a phone (screens 36 and 36b): the home vouchers. This is the one part of
// Products that talks to 2990's own server; see lib/products/campaign-promo-queries.ts.
// There is no delete, on purpose: off is the way out.
import { useState } from 'react';
import { Plus } from 'lucide-react';
import { DEFAULT_VOUCHER_TERMS } from '@2990s/shared/pos/promotions';
import {
  useCampaignPromos, useCreateCampaignPromo, useUpdateCampaignPromo, type CampaignPromo, type CampaignPromoInput,
} from '../../../lib/products/campaign-promo-queries';
import { HeaderButton } from '../../phone/HeaderButton';
import { MessageProvider } from '../../phone/Message';
import { PhoneHeader } from '../../phone/PhoneHeader';
import { Row, RowList } from '../../phone/RowList';
import { Window } from '../../phone/Window';
import { writeRm, writeSen } from './BigPrice';
import { EditWindow } from './EditWindow';
import { BigField, NumberField, TextField } from './fields';
import { ListNote, Page, ViewOnly, useBack, type PhonePageProps } from './parts';
import { SavedSwitch, Waiting, useSave, type Save } from './PwpSave';
import { VoucherUses } from './VoucherUses';
import styles from './Vouchers.module.css';

export const Vouchers = (props: PhonePageProps) => <MessageProvider><VoucherList {...props} /></MessageProvider>;

function VoucherList({ readonly }: PhonePageProps) {
  const back = useBack('/products');
  const campaigns = useCampaignPromos();
  const update = useUpdateCampaignPromo();
  const save = useSave(() => campaigns.refetch({ cancelRefetch: false }));
  /** null = a new one. */
  const [openId, setOpenId] = useState<string | null | undefined>(undefined);

  const list = [...(campaigns.data ?? [])].sort((a, b) => a.valueCenti - b.valueCenti || a.name.localeCompare(b.name));
  const open = list.find((c) => c.id === openId);
  const turn = (c: CampaignPromo, active: boolean) => () => update.mutateAsync({ id: c.id, patch: { active } });
  const close = () => setOpenId(undefined);
  return (
    <>
      <PhoneHeader title="Campaign Promos" back={back} backLabel="Back to Products">
        {readonly ? <ViewOnly /> : <HeaderButton burnt label="New voucher" icon={<Plus size={24} strokeWidth={1.75} />} onClick={() => setOpenId(null)} />}
      </PhoneHeader>
      <Page>
        {!campaigns.data && <Waiting error={campaigns.error} />}
        {campaigns.data && list.length === 0 && <ListNote>No campaign promos yet.</ListNote>}
        <div className={styles.tickets}>
          {list.map((c) => {
            const value = writeSen(c.valueCenti);
            const share = c.stockTotal > 0 ? Math.round((c.remaining / c.stockTotal) * 100) : 0;
            const usedUp = c.remaining === 0 && c.stockTotal > 0;
            return (
              <div key={c.id} className={`${styles.ticket} ${c.active ? '' : styles.off}`}>
                <button type="button" aria-label={`Change ${c.name}: RM ${value}, ${usedUp ? 'all used' : `${c.remaining} left`}`} onClick={() => setOpenId(c.id)}>
                  <span className={`${styles.value} ${value.length > 5 ? styles.long : ''}`}><small>RM</small>{value}</span>
                  <span className={styles.about}>
                    <strong>{c.name}</strong>
                    <span className={styles.bar}><span style={{ width: `${share}%` }} /></span>
                    <span className={usedUp ? styles.used : ''}>{usedUp ? 'All used' : `${c.remaining} left`}</span>
                  </span>
                </button>
                <SavedSwitch label={c.name} on={c.active} disabled={readonly} save={(on) => save(`${c.name} ${on ? 'on' : 'off'}`, turn(c, on), turn(c, !on))} />
              </div>
            );
          })}
        </div>
      </Page>
      {readonly && open && (
        <Window
          title={open.name}
          sub={[writeRm(open.valueCenti), `${open.remaining} of ${open.stockTotal} left`, open.minPurchaseQty > 0 ? `at least ${open.minPurchaseQty} items` : '', '1 per order'].filter(Boolean).join(' · ')}
          from={64}
          onClose={close}
        >
          <VoucherUses voucher={open} readonly />
        </Window>
      )}
      {!readonly && (open || openId === null) && <VoucherWindow key={openId} voucher={open} save={save} onClose={close} />}
    </>
  );
}

function VoucherWindow({ voucher, save, onClose }: { /** Left out: a new one. */ voucher?: CampaignPromo; save: Save; onClose: () => void }) {
  const create = useCreateCampaignPromo();
  const update = useUpdateCampaignPromo();
  // The list is read again while the window is open: what it is held against stays.
  const [was] = useState(() => ({
    name: voucher?.name ?? '', valueCenti: voucher?.valueCenti ?? 0, stockTotal: voucher?.stockTotal ?? 0,
    minPurchaseQty: voucher?.minPurchaseQty ?? 0, terms: voucher?.terms ?? DEFAULT_VOUCHER_TERMS,
  }));
  const [now, setNow] = useState(was);
  const [seeingUses, setSeeingUses] = useState(false);
  const set = (part: Partial<typeof now>) => setNow({ ...now, ...part });

  const next = { ...now, name: now.name.trim() };
  /** Only what is different. */
  const change = (from: typeof was, to: typeof was) =>
    Object.fromEntries(Object.entries(to).filter(([key, value]) => value !== from[key as keyof typeof was])) as Partial<CampaignPromoInput>;
  const used = voucher?.stockUsed ?? 0;

  const onSave = async () => {
    // As on the tablet: off until someone switches it on, and one voucher an order.
    if (!voucher) return save(`${next.name} saved. Switch it on when it may be used.`, () => create.mutateAsync({ ...next, maxPerOrder: 1, active: false }));
    const put = (patch: Partial<CampaignPromoInput>) => () => update.mutateAsync({ id: voucher.id, patch });
    try {
      return await save('Saved', put(change(was, next)), put(change(next, was)));
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('stock_below_used')) throw new Error('More of them are used by now than this quantity. Raise it.', { cause: error });
      throw error;
    }
  };
  return (
    <EditWindow
      title={voucher?.name ?? 'New voucher'}
      changed={next.name !== '' && next.valueCenti > 0 && Object.keys(change(was, next)).length > 0}
      onSave={onSave}
      onClose={onClose}
      step={voucher && seeingUses ? { title: 'Redemptions', onBack: () => setSeeingUses(false), body: <VoucherUses voucher={voucher} />, footer: null } : null}
    >
      <BigField label="Value" sen={now.valueCenti || null} step={now.valueCenti >= 10_000 ? 50 : 10} onChange={(sen) => set({ valueCenti: sen ?? 0 })} />
      <TextField label="Name" value={now.name} placeholder="RM 100 Home Voucher" onChange={(name) => set({ name })} />
      <NumberField label="Quantity" min={used} step={now.stockTotal > 40 ? 10 : 1} value={now.stockTotal} onChange={(stockTotal) => set({ stockTotal })} />
      <NumberField label="Min items" value={now.minPurchaseQty} onChange={(minPurchaseQty) => set({ minPurchaseQty })} />
      {/* The cart holds one voucher, whatever number is saved (stage 0 notes, 36b). */}
      <p className={styles.limit}><span>Limit</span><span>1 per order</span></p>
      <TextField long label="Terms" value={now.terms} hint={used > 0 && 'Customers who used one keep the terms they agreed to.'} onChange={(terms) => set({ terms })} />
      {voucher && <RowList><Row name="Redemptions" value={used > 0 ? `${used} used` : 'None yet'} muted onClick={() => setSeeingUses(true)} /></RowList>}
    </EditWindow>
  );
}
