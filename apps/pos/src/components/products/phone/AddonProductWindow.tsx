import { useState } from 'react';
import { todayMY } from '@2990s/shared';
import { emptySpecialAddon } from '../../../lib/products/addons';
import { productCategoryLabel } from '../../../lib/products/product-categories';
import {
  useCreateSpecialAddon, useDeleteSpecialAddon, useScheduleUpgradePrices, useSpecialAddons, useUpdateSpecialAddon, type SpecialAddonInput, type SpecialAddonRow,
} from '../../../lib/queries';
import { upgradePricesOn, useUpgradePrices } from '../../../lib/upgrade-prices';
import { shortDay } from '../../phone/days';
import { extraCharge } from './addon-prices';
import { AskWindow, EditWindow } from './EditWindow';
import { BigField, NumberField, StartsField, TextField } from './fields';
import { isEmpty, useDraft } from './draft';
import { OnTheComputer } from './OnTheComputer';
import { useSaid } from './useSaid';

/** One product add-on: what it adds to the price, also on a sofa with a compartment, and its name. */
export function AddonProductWindow({ addon, category, readonly, onClose }: {
  /** Left out: a new one. */
  addon?: SpecialAddonRow;
  category: string;
  readonly: boolean;
  onClose: () => void;
}) {
  const all = useSpecialAddons().data ?? [];
  const dated = useUpgradePrices();
  const create = useCreateSpecialAddon();
  const update = useUpdateSpecialAddon();
  const remove = useDeleteSpecialAddon();
  const schedule = useScheduleUpgradePrices();
  const { said } = useSaid();
  const [day, setDay] = useState(todayMY);
  const [asking, setAsking] = useState(false);
  const later = day > todayMY();
  const then = later ? upgradePricesOn(dated.data?.prices ?? [], day)?.specialAddons.find((a) => a.code === addon?.code) : undefined;
  const was = { ...emptySpecialAddon(), ...addon, ...then };
  const { now, changes, set } = useDraft({ label: was.label, sellingPriceSen: was.sellingPriceSen });
  const own = useDraft<Record<string, number>>(Object.fromEntries(was.compartmentPrices.map((p) => [p.compartment, p.sellingPriceSen])));

  const label = now.label.trim();
  const prices: Partial<SpecialAddonInput> = {
    ...('sellingPriceSen' in changes ? { sellingPriceSen: now.sellingPriceSen } : {}),
    ...(isEmpty(own.changes) ? {} : { compartmentPrices: was.compartmentPrices.map((p) => ({ ...p, sellingPriceSen: own.now[p.compartment]! })) }),
  };
  const words: Partial<SpecialAddonInput> = 'label' in changes ? { label } : {};

  const save = async () => {
    if (!addon) {
      if (all.some((a) => a.label.trim().toLowerCase() === label.toLowerCase())) throw new Error(`${label} is already in the list.`);
      // The code is what products and orders know it by. It never changes.
      await create.mutateAsync({ ...emptySpecialAddon(), code: label, label, categories: [category], ...prices });
      return said(`${label} added. Turn it on for a product in Modular`);
    }
    const { id, code } = addon;
    if (later && !isEmpty(prices)) {
      await schedule.mutateAsync([{ kind: 'special', ref: code, startsOn: day, changes: prices }]);
      if (!isEmpty(words)) await update.mutateAsync({ id, patch: words });
      return said(`The price of ${label} changes on ${shortDay(day)}`);
    }
    const patch = { ...prices, ...words };
    await update.mutateAsync({ id, patch });
    said(`${label} saved`, () => update.mutateAsync({ id, patch: Object.fromEntries(Object.keys(patch).map((key) => [key, addon[key as keyof typeof addon]])) }));
  };

  const name = <TextField key="name" label="Name" value={now.label} onChange={(text) => set({ label: text })} />;
  const price = (
    // + goes to RM 90 first: these prices end in 90.
    <BigField key="price" label="Extra charge" sen={now.sellingPriceSen || null} from={-1000} plus minus onChange={(sen) => set({ sellingPriceSen: sen ?? 0 })} />
  );
  const others = was.categories.filter((c) => c !== category);
  return (
    <>
      <EditWindow
        title={addon?.label ?? 'New product add-on'}
        sub={[!was.active && 'Off: not offered on a new order', addon && others.length > 0 && `Also for ${others.map(productCategoryLabel).join(', ')}`].filter(Boolean).join('. ') || undefined}
        changed={!!label && (!addon || !isEmpty(prices) || !isEmpty(words))}
        onSave={save}
        onRemove={addon && (() => setAsking(true))}
        readOnly={readonly}
        onClose={onClose}
      >
        {addon ? price : [name, price]}
        {was.compartmentPrices.map(({ compartment }) => (
          <NumberField
            key={compartment}
            label={`With ${compartment}`}
            money
            plus={own.now[compartment]! > 0}
            min={-99999}
            step={100}
            first={90}
            value={own.now[compartment]! / 100}
            onChange={(rm) => own.set({ [compartment]: rm * 100 })}
          />
        ))}
        {addon && name}
        {addon && !readonly && (
          <StartsField
            value={day}
            onChange={setDay}
            disabled={!dated.data}
            note={dated.error ? 'The start days could not be loaded, so this price starts today.' : later ? 'Only the price waits. A new name counts at once.' : undefined}
          />
        )}
        {addon && (
          <OnTheComputer>
            {addon.soDescription && addon.soDescription !== addon.label && <p>On the order it says “{addon.soDescription}”.</p>}
            {addon.optionGroups.map((g) => <p key={g.label}>{g.label}: {g.choices.map((c) => `${c.label} ${extraCharge(c.extraSen)}`).join(', ')}.</p>)}
            <p>Follow-up choices, categories, the text on the order and prices for more compartments are changed on the computer.</p>
          </OnTheComputer>
        )}
      </EditWindow>
      {asking && addon && (
        <AskWindow
          title={`Remove ${addon.label}?`}
          yes="Remove"
          onYes={async () => { await remove.mutateAsync(addon.id); said(`${addon.label} removed`); onClose(); }}
          onClose={() => setAsking(false)}
        >
          <p>No product can have it any more. Orders already placed keep what they say.</p>
        </AskWindow>
      )}
    </>
  );
}
