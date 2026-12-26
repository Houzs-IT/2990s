// Who used a home voucher, and the only way to put one back. The order lives in Houzs, which
// cannot reach this list: a cancelled order keeps its voucher until it is released here by hand.
import { useState } from 'react';
import { fmtDate } from '@2990s/shared';
import { useCampaignRedemptions, useReleaseCampaignPromo, type CampaignPromo, type CampaignRedemption } from '../../../lib/products/campaign-promo-queries';
import { PhoneButton } from '../../phone/PhoneButton';
import { Row, RowList } from '../../phone/RowList';
import { writeRm } from './BigPrice';
import { AskWindow } from './EditWindow';
import { ListNote } from './parts';
import { Waiting } from './PwpSave';
import styles from './Vouchers.module.css';

const orderOf = (use: CampaignRedemption) => use.so_doc_no ?? 'Order not completed';

export function VoucherUses({ voucher, readonly }: { voucher: CampaignPromo; readonly?: boolean }) {
  const uses = useCampaignRedemptions(voucher.id);
  const release = useReleaseCampaignPromo();
  const [asking, setAsking] = useState<CampaignRedemption | null>(null);
  if (!uses.data) return <Waiting error={uses.error} />;
  if (uses.data.length === 0) return <ListNote>Not redeemed yet.</ListNote>;
  return (
    <>
      <p className={styles.note}>Cancelling an order does not put its voucher back. Release it here.</p>
      <RowList>
        {uses.data.map((use) => {
          const back = use.status === 'RELEASED';
          return (
            <div key={use.id} className={`${styles.use} ${back ? styles.back : ''}`}>
              <Row
                name={orderOf(use)}
                sub={[
                  back ? 'Put back' : use.status === 'RESERVED' ? 'Reserved, but the order never landed' : '',
                  use.customer_name, use.customer_phone, use.redeemed_by_name && `by ${use.redeemed_by_name}`,
                  fmtDate(use.created_at), back && use.release_reason,
                ].filter(Boolean).join(' · ')}
                value={writeRm(use.applied_centi)}
                muted
                end={!readonly && !back && <PhoneButton look="burntText" className={styles.release} aria-label={`Release the voucher of ${orderOf(use)}`} onClick={() => setAsking(use)}>Release</PhoneButton>}
              />
            </div>
          );
        })}
      </RowList>
      {asking && (
        <AskWindow
          title="Put this voucher back?"
          yes="Put 1 back"
          onClose={() => setAsking(null)}
          onYes={async () => {
            const { ok } = await release.mutateAsync({ redemptionId: asking.id, reason: `released by hand from the admin ledger (was ${asking.status})` });
            await uses.refetch({ cancelRefetch: false });
            if (!ok) throw new Error('It was put back already.');
          }}
        >
          <p><strong>{orderOf(asking)}</strong>, {writeRm(asking.applied_centi)}{asking.customer_name ? `, ${asking.customer_name}` : ''}.</p>
          <p>
            It can then be used on another order.{' '}
            {asking.status === 'APPLIED' && 'Do this only once the order really is cancelled in Houzs ERP: nothing here can check that for you.'}
          </p>
        </AskWindow>
      )}
    </>
  );
}
