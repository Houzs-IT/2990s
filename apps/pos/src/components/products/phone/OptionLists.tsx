import { useMaintenanceConfig } from '../../../lib/products/mfg-products-queries';
import { PhoneHeader } from '../../phone/PhoneHeader';
import { ListTitle, Row, RowList } from '../../phone/RowList';
import { entriesOf, isOptionList, listInfo } from '../../../lib/products/option-lists';
import { Page, ViewOnly, useBack, type PhonePageProps } from './parts';
import styles from './OptionLists.module.css';

/** Special Add-ons and Maintenance: their lists, with how many entries each has. */
export function OptionLists({ title, address, groups, readonly }: {
  title: string;
  address: string;
  /** `names`: of a list that is no option list. */
  groups: readonly { label?: string; lists: readonly string[]; names?: Record<string, string> }[];
} & PhonePageProps) {
  const back = useBack('/products');
  const config = useMaintenanceConfig('master').data?.data;
  return (
    <>
      <PhoneHeader title={title} back={back} backLabel="Back to Products">{readonly && <ViewOnly />}</PhoneHeader>
      <Page>
        {groups.map(({ label, lists, names }) => (
          <section key={label ?? title} className={styles.group}>
            {label && <ListTitle>{label}</ListTitle>}
            <RowList card>
              {lists.map((key) => {
                const count = config && isOptionList(key) ? entriesOf(config, key).length : undefined;
                return <Row key={key} to={`${address}?list=${key}`} name={isOptionList(key) ? listInfo(key).title : names?.[key]} value={count} muted />;
              })}
            </RowList>
          </section>
        ))}
      </Page>
    </>
  );
}
