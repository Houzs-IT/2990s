import { useSearchParams } from 'react-router';
import { MessageProvider } from '../../phone/Message';
import { isOptionList } from '../../../lib/products/option-lists';
import { OptionList } from './OptionList';
import { OptionLists } from './OptionLists';
import type { PhonePageProps } from './parts';

const ADDRESS = '/products/maintenance';
const GROUPS = [{ lists: ['bedframeSizes', 'mattressSizes', 'sofaCompartments', 'brandings', 'supplierCategories'] }];

/** Products › Maintenance: its lists, and one of them (`?list=`). */
export function Maintenance(props: PhonePageProps) {
  const list = useSearchParams()[0].get('list');
  return (
    <MessageProvider>
      {isOptionList(list) ? <OptionList key={list} list={list} address={ADDRESS} {...props} />
        : <OptionLists title="Maintenance" address={ADDRESS} groups={GROUPS} {...props} />}
    </MessageProvider>
  );
}
