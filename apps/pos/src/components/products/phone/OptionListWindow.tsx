import { useState } from 'react';
import { todayMY } from '@2990s/shared';
import { shortDay } from '../../phone/days';
import { AskWindow, EditWindow } from './EditWindow';
import { BigField, StartsField, TextField } from './fields';
import { CompartmentPhoto } from './CompartmentPhoto';
import { isEmpty, useDraft } from './draft';
import { listsOn, type ListVersions, type OptionEdit } from '../../../lib/products/option-list-changes';
import { entriesOf, entryName, listInfo, nameToKeep, optionName, optionTitle, optionValues, sizeToKeep, sizeWords, OPTION_LISTS, type OptionListKey, type OptionValues } from '../../../lib/products/option-lists';
import type { OptionListState } from './useOptionList';
import { useSaid } from './useSaid';

const NEW: OptionValues = { name: '', active: true, sellingPriceSen: null, label: '', dimensions: '', description: '' };
/** Houzs takes no other as a compartment's code. */
const IS_CODE = /^[^()\s]+(\([^()\s]*\))*$/;

/** One entry of an option list: a height with its price, a size, a compartment, a name. */
export function OptionListWindow({ list, lists, versions, name, readonly, onAdded, onClose }: {
  list: OptionListKey;
  lists: OptionListState;
  versions: ListVersions;
  /** As it is kept; '' = a new one. */
  name: string;
  readonly: boolean;
  onAdded: (name: string) => void;
  onClose: () => void;
}) {
  const info = listInfo(list);
  const isNew = name === '';
  const isCompartment = list === 'sofaCompartments';
  const [day, setDay] = useState(todayMY);
  const [asking, setAsking] = useState(false);
  const { said } = useSaid();
  const later = day > todayMY();
  /** What is there on the day it starts. undefined: by then it is off the list. */
  const kept = isNew ? NEW : optionValues(listsOn(versions, day), list, name);
  const was = kept ?? { ...NEW, name };
  const { now, changes, set } = useDraft({
    name: optionName(list, was.name), price: was.sellingPriceSen, label: was.label, dimensions: sizeWords(was.dimensions), description: was.description,
  });

  const names = entriesOf(versions.now, list).map(entryName);
  const to = isNew || changes.name !== undefined ? nameToKeep(list, now.name, names.filter((n) => n !== name)) : name;
  const renamed = to !== name;
  const title = isNew ? `New ${info.one.toLowerCase()}` : optionTitle(list, was);
  const beside = info.sized ? { label: now.label.trim(), dimensions: sizeToKeep(now.dimensions) } : isCompartment ? { description: now.description.trim() } : {};
  // These are kept by the name: under a new one they are saved again. A compartment's go with it.
  const words = Object.fromEntries(Object.entries(beside).filter(([key, text]) => key in changes || (renamed && !isCompartment && text)));
  const edit: OptionEdit = {
    ...(renamed ? { name: to } : {}),
    ...('price' in changes ? { sellingPriceSen: now.price } : {}),
    ...(isEmpty(words) ? {} : { words }),
  };
  const badCode = isCompartment && renamed && to !== '' && !IS_CODE.test(to);

  const save = async () => {
    if (isNew) {
      await lists.add(day, edit);
      onAdded(to);
      return said(`${optionTitle(list, { name: to, label: now.label })} ${later ? `starts on ${shortDay(day)}` : `added${isCompartment ? '. A sofa can have it once its SKU is made on the computer' : ''}`}`);
    }
    await lists.edit(day, name, edit);
    if (later) return said(`${title} changes on ${shortDay(day)}`);
    // Houzs renamed it everywhere, and dropped its photo: that is not put back with one tap.
    if (isCompartment && renamed) return said(`${name} is called ${to} now`);
    const back: OptionEdit = {
      ...(edit.name ? { name } : {}),
      ...('sellingPriceSen' in edit ? { sellingPriceSen: was.sellingPriceSen } : {}),
      ...(edit.words ? { words: Object.fromEntries(Object.keys(words).map((key) => [key, was[key as 'label' | 'dimensions' | 'description']])) } : {}),
    };
    said(`${title} saved`, () => lists.edit(day, to, back));
  };

  const twin = list === 'bedframeSizes' ? 'mattressSizes' : 'bedframeSizes';
  const shared = info.sized && !isNew && ('label' in changes || 'dimensions' in changes) && entriesOf(versions.now, twin).some((e) => entryName(e) === name);
  const price = info.priced && (
    // + goes to RM 90 first: these prices end in 90.
    <BigField key="price" label="Extra charge" sen={now.price} from={-1000} plus onChange={(sen) => set({ price: sen || null })} />
  );
  const nameField = (
    <TextField
      key="name"
      label={info.inch ? 'Size' : info.sized || isCompartment ? 'Code' : 'Name'}
      placeholder={info.inch ? '15″' : info.sized ? 'K' : isCompartment ? '1A(LHF)' : undefined}
      value={now.name}
      onChange={(text) => set({ name: text })}
      hint={badCode ? 'A code has no spaces, as in 1A(LHF).'
        : isCompartment && renamed && !isNew && to ? 'Only a code that nothing uses yet can be renamed.'
          : renamed && !isNew && to && info.forProducts ? `Products with ${optionName(list, name)} on stop offering it, until ${optionName(list, to)} is turned on in Modular.` : undefined}
    />
  );
  return (
    <>
      <EditWindow
        title={title}
        sub={was.active ? undefined : 'Off: not offered on a new order'}
        changed={!!kept && !!to && !badCode && (isNew || !isEmpty(edit))}
        onSave={save}
        onRemove={isNew ? undefined : () => setAsking(true)}
        readOnly={readonly}
        onClose={onClose}
      >
        {isNew ? [nameField, price] : [price, nameField]}
        {info.sized && (
          <>
            <TextField label="Name" placeholder="6FT" value={now.label} onChange={(label) => set({ label })} />
            <TextField label="Size in cm" placeholder="183 × 190 cm" value={now.dimensions} onChange={(dimensions) => set({ dimensions })} hint={shared ? `${OPTION_LISTS[twin].title} show the same for ${name}.` : undefined} />
          </>
        )}
        {isCompartment && <TextField label="Description" value={now.description} onChange={(description) => set({ description })} />}
        {isCompartment && !isNew && <CompartmentPhoto code={name} readonly={readonly} change={lists.changePhoto} />}
        {!readonly && !(isNew && isCompartment) && (
          <StartsField value={day} onChange={setDay} note={!kept ? `${optionName(list, name)} is off the list by then.` : isCompartment && renamed && later ? 'A new code counts at once. Only the description waits.' : undefined} />
        )}
      </EditWindow>
      {asking && (
        <AskWindow
          title={`Remove ${title}${later ? ` on ${shortDay(day)}` : ''}?`}
          yes="Remove"
          onYes={async () => {
            await lists.remove(day, name);
            said(`${title} ${later ? `goes on ${shortDay(day)}` : 'removed'}`);
            onClose();
          }}
          onClose={() => setAsking(false)}
        >
          <p>{info.forProducts ? 'No product can offer it any more. Orders already placed keep it.' : 'It can no longer be chosen. What has it now keeps it.'}</p>
        </AskWindow>
      )}
    </>
  );
}
