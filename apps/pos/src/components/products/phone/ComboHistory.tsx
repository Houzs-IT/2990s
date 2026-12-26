import { useState } from 'react';
import { todayMY } from '@2990s/shared';
import { useCancelComboVersion, useSofaComboHistory, type SofaComboRule } from '../../../lib/products/sofa-combos-queries';
import { serverWords } from '../../../lib/server-words';
import { shortDay } from '../../phone/days';
import { useMessage } from '../../phone/Message';
import { setOf } from './ComboData';
import { comboHistory, comboWords } from './ComboWords';
import { AskWindow } from './EditWindow';
import { HistoryWindow, type HistoryDay } from './HistoryWindow';

/** What a combo's prices were, and the ones that wait for their day, which can be taken back. */
export function ComboHistory({ rule, readonly, onClose }: { rule: SofaComboRule; readonly: boolean; onClose: () => void }) {
  const say = useMessage();
  const history = useSofaComboHistory(setOf(rule));
  const cancel = useCancelComboVersion();
  const [asking, setAsking] = useState<HistoryDay | null>(null);
  const days = comboHistory(history.data ?? [], todayMY());
  return (
    <>
      <HistoryWindow
        days={days.map((d) => (d.waiting && !readonly ? { ...d, onCancel: () => setAsking(d) } : d))}
        loading={history.isLoading}
        problem={history.error && serverWords(history.error)}
        onClose={onClose}
      />
      {asking && (
        <AskWindow
          title="Take these prices back?"
          yes="Take them back"
          onYes={async () => {
            // The one that counts last, in case it stops halfway.
            const saved = (history.data ?? []).filter((v) => !v.deletedAt && v.effectiveFrom === asking.day);
            for (const { id } of saved.sort((a, b) => a.createdAt.localeCompare(b.createdAt))) await cancel.mutateAsync(id);
            say(`The prices for ${shortDay(asking.day)} will not start`);
          }}
          onClose={() => setAsking(null)}
        >
          <p>{comboWords(rule.modules)} goes on selling as it does now. What was saved for {shortDay(asking.day)} will not start.</p>
        </AskWindow>
      )}
    </>
  );
}
