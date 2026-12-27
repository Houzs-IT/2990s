import { useState } from 'react';
import { History, Plus } from 'lucide-react';
import { moduleGroup, MODULE_GROUPS, type ModuleGroup } from '../../../lib/sofa-module-words';
import { HeaderButton } from '../../phone/HeaderButton';
import { PhoneHeader } from '../../phone/PhoneHeader';
import { Row, RowList } from '../../phone/RowList';
import { writeRm } from './BigPrice';
import { ChangeHistory, WaitingNote } from './ChangeHistory';
import { entriesOf, entryName, listInfo, optionName, optionTitle, optionValues, sizeWords, type OptionListKey } from '../../../lib/products/option-lists';
import { OptionListWindow } from './OptionListWindow';
import { ListNote, ModulePicture, Page, ViewOnly, useBack, type PhonePageProps } from './parts';
import { StayingTabs } from './StayingTabs';
import { useOptionList } from './useOptionList';
import styles from './OptionList.module.css';

/**
 * One option list of Special Add-ons or Maintenance: heights and gaps as tiles, compartments
 * with their picture, the others as rows. A tap opens the entry.
 */
export function OptionList({ list, address, readonly }: { list: OptionListKey; /** The page the list is on. */ address: string } & PhonePageProps) {
  const info = listInfo(list);
  const lists = useOptionList(list);
  const back = useBack(address);
  /** '' = a new one. */
  const [open, setOpen] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [group, setGroup] = useState<ModuleGroup>('1-seater');
  const compartments = list === 'sofaCompartments';
  const config = lists.versions?.now;
  const entries = (config ? entriesOf(config, list) : []).map((e) => optionValues(config!, list, entryName(e))!);
  const plus = <Plus size={22} strokeWidth={1.75} aria-hidden />;

  return (
    <>
      <PhoneHeader title={info.title} back={back} backLabel="Back to the lists">
        {readonly && <ViewOnly />}
        <HeaderButton label="History" icon={<History size={20} strokeWidth={1.75} />} onClick={() => setShowHistory(true)} />
        {!readonly && !info.inch && config && <HeaderButton burnt label={`New ${info.one.toLowerCase()}`} icon={plus} onClick={() => setOpen('')} />}
      </PhoneHeader>
      <Page>
        {compartments && <StayingTabs label="Kind" options={MODULE_GROUPS.map((g) => ({ value: g, label: g }))} value={group} onChange={setGroup} />}
        <WaitingNote days={lists.days} onOpen={() => setShowHistory(true)} />
        {lists.note ?? (!config ? <ListNote>There are no lists yet.</ListNote> : info.inch ? (
          <div className={styles.tiles} data-priced={info.priced ? '' : undefined}>
            {entries.map((e) => (
              <button key={e.name} type="button" className={styles.tile} data-off={e.active ? undefined : ''} data-long={optionName(list, e.name).length > 6 ? '' : undefined}
                aria-label={[optionTitle(list, e), e.sellingPriceSen && `+${writeRm(e.sellingPriceSen)}`, !e.active && 'off'].filter(Boolean).join(', ')} onClick={() => setOpen(e.name)}
              >
                {optionName(list, e.name)}
                {e.sellingPriceSen && <small>+{writeRm(e.sellingPriceSen)}</small>}
              </button>
            ))}
            {!readonly && <button type="button" className={styles.add} aria-label={`New ${info.one.toLowerCase()}`} onClick={() => setOpen('')}>{plus}</button>}
          </div>
        ) : compartments ? (
          <div className={styles.tiles} data-priced="">
            {entries.filter((e) => moduleGroup(e.name) === group).map((e) => (
              <button key={e.name} type="button" className={styles.compartment} data-off={e.active ? undefined : ''} onClick={() => setOpen(e.name)}>
                <ModulePicture code={e.name} />
                {e.name}
              </button>
            ))}
          </div>
        ) : entries.length === 0 ? <ListNote>Nothing here yet. {info.empty}</ListNote> : (
          <div className={styles.rows}>
            <RowList card>
              {entries.map((e) => {
                const [name, size] = [sizeWords(e.label), sizeWords(e.dimensions)];
                return (
                  <Row
                    key={e.name}
                    picture={info.sized && <span className={styles.code}>{e.name}</span>}
                    name={<span data-off={e.active ? undefined : ''}>{info.sized ? name || size : e.name}</span>}
                    value={name && size !== name ? size : undefined}
                    muted
                    onClick={() => setOpen(e.name)}
                  />
                );
              })}
            </RowList>
          </div>
        ))}
      </Page>
      {open !== null && lists.versions && (
        <OptionListWindow
          list={list}
          lists={lists}
          versions={lists.versions}
          name={open}
          readonly={readonly}
          onAdded={(name) => setGroup(moduleGroup(name))}
          onClose={() => setOpen(null)}
        />
      )}
      {showHistory && (
        <ChangeHistory days={lists.days} loading={lists.history.loading} error={lists.history.error} readonly={readonly} stop={(d) => lists.stop(d.day)} onClose={() => setShowHistory(false)} />
      )}
    </>
  );
}
