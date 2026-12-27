import { useSearchParams } from 'react-router';
import { MessageProvider } from '../../phone/Message';
import { AddonOrders } from './AddonOrders';
import { AddonProducts } from './AddonProducts';
import { isOptionList } from '../../../lib/products/option-lists';
import { OptionList } from './OptionList';
import { OptionLists } from './OptionLists';
import type { PhonePageProps } from './parts';

const ADDRESS = '/products/specialAddons';
const GROUPS = [
  { label: 'Bedframe', lists: ['divanHeights', 'totalHeights', 'gaps', 'legHeights'] },
  { label: 'Sofa', lists: ['sofaSizes', 'sofaLegHeights'] },
  { label: 'Add-ons', lists: ['product', 'order'], names: { product: 'Product Add-ons', order: 'Order Add-ons' } },
];

/** Products › Special Add-ons: its lists, and one of them (`?list=`). */
export function Addons(props: PhonePageProps) {
  const list = useSearchParams()[0].get('list');
  return (
    <MessageProvider>
      {list === 'product' ? <AddonProducts {...props} />
        : list === 'order' ? <AddonOrders {...props} />
          : isOptionList(list) ? <OptionList key={list} list={list} address={ADDRESS} {...props} />
            : <OptionLists title="Special Add-ons" address={ADDRESS} groups={GROUPS} {...props} />}
    </MessageProvider>
  );
}
