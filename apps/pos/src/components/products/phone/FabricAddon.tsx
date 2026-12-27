import { useMemo, useState } from 'react';
import { History } from 'lucide-react';
import { groupFabricPricingSeries } from '../../../lib/fabric-series-groups';
import { useFabricSeriesNames } from '../../../lib/fabric-series-queries';
import { useProductModels } from '../../../lib/products/product-models-queries';
import {
  useCancelUpgradePrice, useCompartmentFabricTierOverrides, useFabricColours, useFabricLibrary, useFabricTierAddonConfig, useModelFabricTierOverrides,
} from '../../../lib/queries';
import { useUpgradePrices, type UpgradePriceChange } from '../../../lib/upgrade-prices';
import { HeaderButton } from '../../phone/HeaderButton';
import { PhoneHeader } from '../../phone/PhoneHeader';
import { ListTitle, Row, RowList } from '../../phone/RowList';
import { extraCharge, priceDays } from './addon-prices';
import { ChangeHistory, WaitingNote } from './ChangeHistory';
import { amountsOf, CORNER, levelOf, levelWords, type AmountRow } from './fabric-addon';
import { FabricAmountWindow, FabricLevelWindow } from './FabricAddonWindows';
import { FabricTabs } from './FabricTabs';
import { OnTheComputer } from './OnTheComputer';
import { loadingNote } from './loadingNote';
import { Page, ViewOnly, useBack, type PhonePageProps } from './parts';
import styles from './FabricAddon.module.css';

const ROWS: readonly AmountRow[] = ['Sofa', 'Sofa with CNR', 'Bedframe'];
/** A list whose rows have two values, each under the head of its column. */
const TwoColumns = ({ title, heads, rows, onOpen }: {
  title: string;
  heads: readonly [string, string];
  rows: readonly { id: string; name: string; sub?: string; values: readonly { words: string; soft: boolean }[] }[];
  onOpen: (id: string) => void;
}) => (
  <section>
    <div className={styles.head}><ListTitle>{title}</ListTitle><span className={styles.two}>{heads.map((h) => <span key={h}>{h}</span>)}</span></div>
    <RowList card>
      {rows.map((r) => (
        <Row
          key={r.id}
          name={r.name}
          sub={r.sub}
          value={<span className={styles.two}>{r.values.map((v, i) => <span key={heads[i]} data-soft={v.soft ? '' : undefined}>{v.words}</span>)}</span>}
          label={`${r.name}, ${r.values.map((v, i) => `${heads[i]} ${v.words}`).join(', ')}`}
          onClick={() => onOpen(r.id)}
        />
      ))}
    </RowList>
  </section>
);

/** Products › Fabrics › Fabric Add-on: what a fabric adds to a sofa or a bedframe (A and B),
 *  and which of the two each series has. */
export function FabricAddon({ readonly }: PhonePageProps) {
  const config = useFabricTierAddonConfig();
  const compartments = useCompartmentFabricTierOverrides();
  const models = useModelFabricTierOverrides();
  const allModels = useProductModels();
  const fabrics = useFabricLibrary();
  const colours = useFabricColours();
  const names = useFabricSeriesNames();
  const dated = useUpgradePrices();
  const cancel = useCancelUpgradePrice();
  const back = useBack('/products');
  /** One of ROWS, or the id of a series. */
  const [open, setOpen] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);

  const series = useMemo(() => groupFabricPricingSeries(fabrics.data ?? [], colours.data ?? [], names.data ?? []), [fabrics.data, colours.data, names.data]);
  const live = config.data && compartments.data && { config: config.data, corner: compartments.data.find((c) => c.compartmentId === CORNER) };
  // The ones with an add-on first, as the owner drew it.
  const inOrder = [...series].sort((a, b) => levelOf(b.fabrics) - levelOf(a.fabrics));
  const others = [...(models.data ?? []).map((m) => m.modelName), ...(compartments.data ?? []).filter((c) => c.compartmentId !== CORNER).map((c) => `sofas with ${c.compartmentId}`)];
  const nameOf = ({ kind, ref }: UpgradePriceChange): string => (kind === 'compartment' ? `Sofa with ${ref}`
    : kind === 'model' ? allModels.data?.find((m) => m.id === ref)?.name ?? ref
      : series.find((s) => s.fabrics.some((f) => f.id === ref))?.label ?? ref);
  const days = priceDays((dated.data?.changes ?? []).filter((c) => c.kind !== 'special'), nameOf);

  const openSeries = series.find((s) => s.id === open);
  return (
    <>
      <PhoneHeader title="Fabrics" back={back} backLabel="Back to Products">
        {readonly && <ViewOnly />}
        <HeaderButton label="History" icon={<History size={20} strokeWidth={1.75} />} onClick={() => setShowHistory(true)} />
      </PhoneHeader>
      <Page>
        <FabricTabs on="Fabric Add-on" />
        <WaitingNote days={days} onOpen={() => setShowHistory(true)} />
        <div className={styles.lists}>
          {live ? (
            <TwoColumns
              title="Amount"
              heads={['A', 'B']}
              rows={ROWS.map((row) => {
                const { a, b, inherited } = amountsOf(row, live);
                return { id: row, name: row, values: [a, b].map((rm, i) => ({ words: extraCharge(rm * 100), soft: !rm || inherited[i]! })) };
              })}
              onOpen={setOpen}
            />
          ) : loadingNote(config, compartments)}
          {loadingNote(fabrics, colours, names) ?? (
            <div className={styles.series}>
              <TwoColumns
                title="Series"
                heads={['Sofa', 'Bedframe']}
                rows={inOrder.map((s) => ({
                  id: s.id, name: s.label, sub: s.shared ? 'Shared add-on' : undefined,
                  values: (['sofaTier', 'bedframeTier'] as const).map((field) => levelWords(s.fabrics, field)).map((words) => ({ words, soft: words === '–' })),
                }))}
                onOpen={setOpen}
              />
            </div>
          )}
          <OnTheComputer>
            <p>{others.length
              ? `${others.join(', ')} ${others.length > 1 ? 'have amounts of their own' : 'has amounts of its own'}, changed on the computer.`
              : 'Amounts for one Model or for another compartment are set on the computer.'}</p>
          </OnTheComputer>
        </div>
      </Page>
      {live && ROWS.map((row) => open === row && <FabricAmountWindow key={row} row={row} live={live} readonly={readonly} onClose={() => setOpen(null)} />)}
      {openSeries && <FabricLevelWindow series={openSeries} readonly={readonly} onClose={() => setOpen(null)} />}
      {showHistory && (
        <ChangeHistory
          days={days} loading={dated.isLoading} error={dated.error} readonly={readonly}
          stop={async (d) => { for (const id of d.ids) await cancel.mutateAsync(id); }}
          onClose={() => setShowHistory(false)}
        />
      )}
    </>
  );
}
