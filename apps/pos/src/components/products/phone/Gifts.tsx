// The free gifts (screen 35c): what comes with a mattress, a bedframe or a sofa, and the
// window of one product. Giving one gift to many products at once stays on the computer.
import { useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import type { TargetRefinement } from '@2990s/shared';
import { modelSizeCodes, sizeLabel } from '@2990s/shared/pos/rule-targets';
import { useMfgProducts } from '../../../lib/products/mfg-products-queries';
import { productCategoryLabel } from '../../../lib/products/product-categories';
import { useProductModels, type ProductModelRow } from '../../../lib/products/product-models-queries';
import { ACCESSORY_COMBO_TARGET_NOTICE, hasUnsupportedComboTargets } from '../../../lib/sofa-combo-rule-support';
import { useDeleteModelDefaultGifts, useModelDefaultGifts, useUpsertModelDefaultGifts, type ModelDefaultGiftRow } from '../../../lib/queries';
import { ListTitle, Row, RowList } from '../../phone/RowList';
import { Segment } from '../../phone/Segment';
import { Window } from '../../phone/Window';
import { AskWindow, EditWindow } from './EditWindow';
import { ChipsField, NumberField } from './fields';
import { bySize, giftBlocks, giftSummary, giftsOf, withBlock, withGift, type GiftBlock } from './gift-blocks';
import { ListNote } from './parts';
import type { PwpListProps } from './Pwp';
import { Waiting, useSave, type Save } from './PwpSave';
import { useRuleThings, type RuleThings, type Thing } from './pwp-things';
import styles from './Gifts.module.css';

const KINDS = ['MATTRESS', 'BEDFRAME', 'SOFA'] as const;
/** Mattresses first, as they are most of them. */
const inOrder = (a: ModelDefaultGiftRow, b: ModelDefaultGiftRow) => {
  const place = (r: ModelDefaultGiftRow) => (KINDS as readonly string[]).indexOf(r.category ?? '') + 1 || 9;
  return place(a) - place(b) || a.modelName.localeCompare(b.modelName, undefined, { numeric: true, sensitivity: 'base' });
};

/** The accessories that can be given, by the name the POS sells them under. */
function useGiftables() {
  const { data, error } = useMfgProducts({ category: 'ACCESSORY' });
  const models = useProductModels().data;
  const list = useMemo(() => {
    if (!data || !models) return undefined;
    return data.map((sku) => {
      const model = models.find((m) => m.id === sku.model_id);
      const only = data.filter((s) => s.model_id === sku.model_id).length === 1;
      return { id: sku.id, name: (model && only ? model.name.trim() : '') || sku.name, active: sku.status !== 'INACTIVE' && !sku.one_shot };
    }).sort((a, b) => a.name.localeCompare(b.name));
  }, [data, models]);
  return { list, error, nameOf: (id: string) => list?.find((g) => g.id === id)?.name ?? 'An accessory no longer there' };
}

/** The sizes a gift can go by. A sofa's gifts go by its layout instead. */
const sizesOf = (model: ProductModelRow | undefined) => (!model || model.category === 'SOFA' ? [] : [...modelSizeCodes(model)].sort(bySize));

/** "Every size", "King, Queen", "With CNR": who a block of gifts is for. */
function blockName(c: TargetRefinement | null, category: string, things: RuleThings): string {
  if (c?.scope === 'variant') return (c.sizeCodes ?? []).map(sizeLabel).join(', ');
  if (c?.scope === 'compartment') return `With ${(c.compartments ?? []).join(' or ')}`;
  if (c?.scope === 'combo') return `As ${(c.comboIds ?? []).map(things.combo).join(' or ')}`;
  return category === 'SOFA' ? 'Any layout' : 'Every size';
}

export function Gifts({ readonly, adding, onAdded }: PwpListProps) {
  const rows = useModelDefaultGifts();
  const models = useProductModels();
  const giftables = useGiftables();
  const { things, error } = useRuleThings();
  const save = useSave(() => rows.refetch({ cancelRefetch: false }));
  const [openId, setOpenId] = useState<string | null>(null);

  if (!rows.data || !giftables.list || !things) return <Waiting error={rows.error ?? giftables.error ?? error} />;

  const given = rows.data.filter((r) => r.gifts.length > 0).sort(inOrder);
  const open = openId ? models.data?.find((m) => m.id === openId) : undefined;
  const close = () => { setOpenId(null); onAdded(); };
  return (
    <>
      {given.length === 0 && <ListNote>No product comes with a gift yet.</ListNote>}
      {given.length > 0 && (
        <RowList card>
          {given.map((row) => {
            const said = giftSummary(giftBlocks(row.gifts), sizesOf(models.data?.find((m) => m.id === row.modelId)), giftables.nameOf);
            const category = row.category ?? '';
            // One short answer goes at the right, as drawn. More of them go under the name.
            const one = said.length === 1 && !said[0]!.condition && said[0]!.words.length < 26 ? said[0]!.words : undefined;
            const lines = [
              category === 'MATTRESS' ? '' : productCategoryLabel(category),
              ...(one ? [] : said.map((s) => (s.condition ? `${blockName(s.condition, category, things)}: ${s.words}` : s.words))),
            ].filter(Boolean);
            return (
              <Row
                key={row.modelId}
                name={row.modelName}
                sub={lines.length > 0 ? lines.map((line) => <span key={line} className={styles.line}>{line}</span>) : undefined}
                value={one}
                muted
                onClick={() => setOpenId(row.modelId)}
              />
            );
          })}
        </RowList>
      )}
      {adding && !open && <NewGift things={things} has={new Set(given.map((r) => r.modelId))} onPick={(id) => setOpenId(id)} onClose={close} />}
      {open && (
        <GiftWindow
          key={open.id}
          model={open}
          row={given.find((r) => r.modelId === open.id)}
          giftables={giftables.list}
          nameOf={giftables.nameOf}
          things={things}
          save={save}
          readonly={readonly}
          onClose={close}
        />
      )}
    </>
  );
}

/** Which product gets its first gift. */
function NewGift({ things, has, onPick, onClose }: { things: RuleThings; has: ReadonlySet<string>; onPick: (id: string) => void; onClose: () => void }) {
  const [kind, setKind] = useState<(typeof KINDS)[number]>('MATTRESS');
  const list = things.products[kind]!.filter((p) => p.active && !has.has(p.id));
  return (
    <Window title="New gift" sub="Choose the product it comes with" from={64} onClose={onClose}>
      <div className={styles.kinds}>
        <Segment tall label="Kind" value={kind} onChange={setKind} options={KINDS.map((k) => ({ value: k, label: productCategoryLabel(k) }))} />
      </div>
      {list.length > 0
        ? <RowList>{list.map((p) => <Row key={p.id} name={p.name} onClick={() => onPick(p.id)} />)}</RowList>
        : <ListNote>Every one of them has its gifts already.</ListNote>}
    </Window>
  );
}

function GiftWindow({ model, row, giftables, nameOf, things, save, readonly, onClose }: {
  model: ProductModelRow;
  /** Left out: it has no gifts yet. */
  row?: ModelDefaultGiftRow;
  giftables: readonly Thing[];
  nameOf: (id: string) => string;
  things: RuleThings;
  save: Save;
  readonly: boolean;
  onClose: () => void;
}) {
  const upsert = useUpsertModelDefaultGifts();
  const remove = useDeleteModelDefaultGifts();
  const [was] = useState(row?.gifts ?? []);
  const [blocks, setBlocks] = useState(() => (was.length ? giftBlocks(was) : withBlock([], null)));
  /** The block that is getting another gift. */
  const [adding, setAdding] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);

  const gifts = giftsOf(blocks);
  const put = (key: string, block: GiftBlock) => setBlocks((all) => all.map((b) => (b.key === key ? block : b)));
  const count = (block: GiftBlock, place: number, qty: number) => put(block.key, { ...block, gifts: block.gifts.map((g, i) => (i === place ? { ...g, qty } : g)) });

  const more = [null, ...sizesOf(model)].filter((size) => withBlock(blocks, size).length > blocks.length);
  const getting = blocks.find((b) => b.key === adding);
  /** A block of its own for a size, and at once the list to choose its first gift from. */
  const start = (size: string | null) => {
    const all = withBlock(blocks, size);
    setBlocks(all);
    setAdding(all.find((b) => !blocks.includes(b))!.key);
  };

  const send = (all: typeof was) => () => (all.length ? upsert.mutateAsync({ modelId: model.id, gifts: all }) : remove.mutateAsync(model.id));
  return (
    <>
      <EditWindow
        title={model.name}
        changed={JSON.stringify(gifts) !== JSON.stringify(giftsOf(giftBlocks(was)))}
        onSave={async () => {
          if (hasUnsupportedComboTargets(gifts.map((g) => g.condition), things.comboRules)) throw new Error(ACCESSORY_COMBO_TARGET_NOTICE);
          await save('Saved', send(gifts), send(was));
        }}
        onRemove={was.length ? () => setAsking(true) : undefined}
        onClose={onClose}
        readOnly={readonly}
        step={getting && {
          title: `Add a gift · ${blockName(getting.condition, model.category, things)}`,
          onBack: () => setAdding(null),
          footer: null,
          body: (
            <RowList>
              {giftables.filter((g) => g.active && !getting.gifts.some((x) => x.giftProductId === g.id && x.qty > 0)).map((g) => (
                <Row key={g.id} name={g.name} onClick={() => { put(getting.key, withGift(getting, g.id)); setAdding(null); }} />
              ))}
            </RowList>
          ),
        }}
      >
        {blocks.map((block) => {
          const name = blockName(block.condition, model.category, things);
          return (
            <section key={block.key} aria-label={name}>
              <div className={styles.title}><ListTitle>{name}</ListTitle></div>
              {block.gifts.map((g, i) => (
                // Its place is its key: one gift can be there twice, and it stays there at 0.
                <div key={i} className={g.campaignName ? styles.named : undefined}>
                  <NumberField label={nameOf(g.giftProductId)} value={g.qty} max={99} onChange={(qty) => count(block, i, qty)} />
                  {g.campaignName && <p className={styles.campaign}>{g.campaignName}</p>}
                </div>
              ))}
              {!readonly && <button type="button" className={styles.add} onClick={() => setAdding(block.key)}><Plus size={18} strokeWidth={1.75} />Add a gift</button>}
            </section>
          );
        })}
        {!readonly && more.length > 0 && (
          <ChipsField
            label="More gifts for"
            options={more.map((size) => ({ value: size ?? '', label: blockName(size ? { scope: 'variant', sizeCodes: [size] } : null, model.category, things) }))}
            on={[]}
            onChange={([size]) => start(size || null)}
          />
        )}
      </EditWindow>
      {asking && (
        <AskWindow
          title={`Remove the gifts of ${model.name}?`}
          yes="Remove the gifts"
          onClose={() => setAsking(false)}
          onYes={async () => { await save(`${model.name} comes without a gift now`, send([]), send(was)); onClose(); }}
        >
          <p>New orders of {model.name} come without a gift then.</p>
        </AskWindow>
      )}
    </>
  );
}
