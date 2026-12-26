import { useSearchParams } from 'react-router';
import { MessageProvider } from '../../phone/Message';
import { FabricAddon } from './FabricAddon';
import { FabricList } from './FabricList';
import { FabricColours } from './FabricColours';
import type { PhonePageProps } from './parts';

/** Products › Fabrics: the series, one of them (`?series=`), or the Fabric Add-on (`?list=addon`). */
export function Fabrics(props: PhonePageProps) {
  const [params] = useSearchParams();
  const series = params.get('series');
  return (
    <MessageProvider>
      {series !== null ? <FabricColours series={series} {...props} />
        : params.get('list') === 'addon' ? <FabricAddon {...props} />
          : <FabricList {...props} />}
    </MessageProvider>
  );
}
