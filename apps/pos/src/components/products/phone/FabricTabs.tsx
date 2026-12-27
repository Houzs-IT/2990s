import { useNavigate } from 'react-router';
import { StayingTabs } from './StayingTabs';

const TABS = [{ value: '/products/fabrics', label: 'Fabrics' }, { value: '/products/fabrics?list=addon', label: 'Fabric Add-on' }] as const;

/** The two pages of Products › Fabrics. The arrow of both goes back to Products. */
export function FabricTabs({ on }: { on: 'Fabrics' | 'Fabric Add-on' }) {
  const navigate = useNavigate();
  return <StayingTabs label="Fabrics" options={TABS} value={TABS.find((t) => t.label === on)!.value} onChange={(to) => void navigate(to, { replace: true })} />;
}
