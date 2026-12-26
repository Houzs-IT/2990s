import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { todayMY, type SofaPriceTier } from '@2990s/shared';
import { pricedTiers, withoutTier } from '@2990s/shared/pos/sofa-combo-rule';
import { deletingAt, versionAfter } from '../../../lib/products/combo-changes';
import { useChangeSofaCombo, useDeleteSofaCombo, useSofaComboHistory, type SofaComboRule } from '../../../lib/products/sofa-combos-queries';
import { serverWords } from '../../../lib/server-words';
import { SOFA_TIER_NAME } from '../../../lib/sofa-price-tiers';
import { shortDay } from '../../phone/days';
import { useMessage } from '../../phone/Message';
import { PhoneButton } from '../../phone/PhoneButton';
import { Window } from '../../phone/Window';
import { setOf, type ComboSofaData } from './ComboData';
import { comboWords } from './ComboWords';
import styles from './Combos.module.css';

/** The tablet's question (DeleteModal in SofaComboTab.tsx): only the price of the tier on the
 *  screen, or the whole combo. */
export function ComboDelete({ rule, sofa, tier, onClose }: { rule: SofaComboRule; sofa: ComboSofaData; tier: SofaPriceTier; onClose: () => void }) {
  const say = useMessage();
  const qc = useQueryClient();
  const change = useChangeSofaCombo();
  const remove = useDeleteSofaCombo();
  const waiting = versionAfter(useSofaComboHistory(setOf(rule)).data ?? [], todayMY());
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const name = comboWords(rule.modules);
  const priced = pricedTiers(rule);
  const here = priced.includes(tier);
  const { others, words } = deletingAt(rule, tier, sofa.product.skus);
  const only = here && others.length > 0;

  const run = async (deletion: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setProblem(null);
    try {
      await deletion();
      say(done);
      onClose();
    } catch (error) {
      setProblem(serverWords(error));
      setBusy(false);
    }
  };
  const deleteTier = () => run(() => change(setOf(rule), (now) => withoutTier(now, tier)), `Deleted ${SOFA_TIER_NAME[tier]} of ${name}`);
  const deleteCombo = () => run(async () => {
    await remove.mutateAsync(rule);
    await qc.refetchQueries({ queryKey: ['sofa-combos'] }, { cancelRefetch: false });
  }, `${name} deleted`);

  return (
    <Window
      title={only ? 'Delete combo price' : 'Delete this combo?'}
      sub={`${name} · ${sofa.product.name}`}
      onClose={onClose}
      footer={(
        <>
          {problem && <p role="alert" className={styles.problem}>Not deleted. {problem}</p>}
          {only && <PhoneButton look="burnt" wide disabled={busy} onClick={() => void deleteTier()}>{busy ? 'Deleting…' : `Delete ${SOFA_TIER_NAME[tier]} only`}</PhoneButton>}
          <PhoneButton look={only ? 'line' : 'burnt'} wide disabled={busy} onClick={() => void deleteCombo()}>
            {busy && !only ? 'Deleting…' : priced.length > 1 ? 'Delete the combo, every price' : 'Delete the combo'}
          </PhoneButton>
          <PhoneButton look="text" disabled={busy} onClick={onClose}>Cancel</PhoneButton>
        </>
      )}
    >
      <div className={styles.ask}>
        <p>{here ? words : `It has no ${SOFA_TIER_NAME[tier]} of its own. This deletes its ${others.map((t) => SOFA_TIER_NAME[t]).join(', ')}, and its modules then sell at their own prices.`}</p>
        {only && waiting && <p>The prices saved for {shortDay(waiting.effectiveFrom)} still start that day.</p>}
      </div>
    </Window>
  );
}
