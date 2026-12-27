import { useState } from 'react';
import { History, Plus } from 'lucide-react';
import { productCategoryLabel } from '../../../lib/products/product-categories';
import { useCancelUpgradePrice, useSpecialAddons, useUpdateSpecialAddon } from '../../../lib/queries';
import { useUpgradePrices } from '../../../lib/upgrade-prices';
import { HeaderButton } from '../../phone/HeaderButton';
import { PhoneHeader } from '../../phone/PhoneHeader';
import { extraCharge, priceDays } from './addon-prices';
import { AddonProductWindow } from './AddonProductWindow';
import { AddonRows } from './AddonRows';
import { ChangeHistory, WaitingNote } from './ChangeHistory';
import { loadingNote } from './loadingNote';
import { ListNote, Page, ViewOnly, useBack, type PhonePageProps } from './parts';
import { StayingTabs } from './StayingTabs';
import { useSaid } from './useSaid';

/** Special Add-ons › Product Add-ons: what a sofa or a bedframe can have for an extra charge. */
export function AddonProducts({ readonly }: PhonePageProps) {
  const list = useSpecialAddons();
  const dated = useUpgradePrices();
  const update = useUpdateSpecialAddon();
  const cancel = useCancelUpgradePrice();
  const back = useBack('/products/specialAddons');
  const { saveNow } = useSaid();
  const [category, setCategory] = useState('SOFA');
  /** An id. '' = a new one. */
  const [open, setOpen] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const addons = list.data ?? [];
  const here = addons.filter((a) => a.categories.includes(category));
  // A mattress, or anything else, gets its tab with its first add-on.
  const categories = [...new Set(['SOFA', 'BEDFRAME', ...addons.flatMap((a) => a.categories)])];
  const days = priceDays((dated.data?.changes ?? []).filter((c) => c.kind === 'special'), (c) => addons.find((a) => a.code === c.ref)?.label ?? c.ref);

  return (
    <>
      <PhoneHeader title="Product Add-ons" back={back} backLabel="Back to the lists">
        {readonly && <ViewOnly />}
        <HeaderButton label="History" icon={<History size={20} strokeWidth={1.75} />} onClick={() => setShowHistory(true)} />
        {!readonly && <HeaderButton burnt label="New product add-on" icon={<Plus size={22} strokeWidth={1.75} />} onClick={() => setOpen('')} />}
      </PhoneHeader>
      <Page>
        <StayingTabs label="For" options={categories.map((c) => ({ value: c, label: productCategoryLabel(c) }))} value={category} onChange={setCategory} />
        <WaitingNote days={days} onOpen={() => setShowHistory(true)} />
        {loadingNote(list) ?? (here.length === 0 ? <ListNote>No add-ons here yet.</ListNote> : (
          <AddonRows
            rows={here.map((a) => ({
              id: a.id, name: a.label, amount: extraCharge(a.sellingPriceSen), on: a.active,
              sub: a.compartmentPrices.map((p) => `With ${p.compartment} ${extraCharge(p.sellingPriceSen)}`).join(' · '),
            }))}
            readonly={readonly}
            onOpen={setOpen}
            onSwitch={(id, active) => {
              const turn = (to: boolean) => update.mutateAsync({ id, patch: { active: to } });
              return saveNow(() => turn(active), `${addons.find((a) => a.id === id)!.label} ${active ? 'on' : 'off'}`, () => turn(!active));
            }}
          />
        ))}
      </Page>
      {open !== null && <AddonProductWindow addon={addons.find((a) => a.id === open)} category={category} readonly={readonly} onClose={() => setOpen(null)} />}
      {showHistory && (
        <ChangeHistory
          days={days} loading={dated.isLoading} error={dated.error} readonly={readonly}
          stop={async (d) => { for (const id of d.ids) await cancel.mutateAsync(id); }}
          onClose={() => setShowHistory(false)}
        />
      )}
    </>
  );
}
