// Showroom display — what is physically on the floor in each showroom.
// Design screens 02 (page), 03 (detail drawer), 04–06 (Add on display). The
// showroom list itself is kept here too (Add showroom / Edit showroom — owner
// 2026-10-09, migration 0218), which the design did not have.

import { useMemo, useState, type ChangeEvent } from 'react';
import { PartsRow, ShowPartsChoice } from './ShowPartsChoice';
import { ImageUp, Pencil, Plus, Store, Trash2, Upload, X } from 'lucide-react';
import { TakePhoto } from './TakePhoto';
import {
  detailRows, diagramSizeProblem, lengthText, moduleInfo, partsFor, partsTotal, photoSourceOf, seatDepth, shapeName, specOf, tagsOf, typeOf, TYPES,
  type DisplayItem, type DisplayType,
} from './marketing-model';
import { useMarketingOptions, type MarketingOptions } from './marketing-options';
import {
  prepareFloorplan, preparePhoto, useDeleteFloorplan, useDisplayPhoto, useEditDisplay, useFloorplan, usePutFloorplan, useRemoveDisplay, useRequestPhoto, type DisplayEdit, type MarketingState,
} from '../../lib/marketing-api';
import { SofaLayoutPreview } from './SofaLayoutPreview';
import { layoutAxisParts } from '../../lib/sofa-dim-parts';
import { cellsFromComboModules } from '../../lib/sofa-combo-cells';
import type { Depth } from '@2990s/shared';
import { RequestPhotoTile } from './RequestPhotoTile';
import { AddDisplayModal } from './AddDisplayModal';
import { ShowroomDialog } from './ShowroomDialog';
import { photoAt } from '../ProductPhoto';
import s from './marketing.module.css';

type CatFilter = 'all' | DisplayType;

/** A display's picture: the live catalogue photo for its Model, else the one
 *  snapshotted when it was added. Sofas draw their blueprint instead. */
const photoOf = (it: DisplayItem, opts: MarketingOptions): string | null => {
  if (it.type === 'sofa') return null;
  const live = it.modelId ? opts.models[it.type].find((m) => m.id === it.modelId)?.photoUrl : null;
  return live ?? it.photoUrl ?? null;
};
const initialOf = (name: string) => (name || '?').charAt(0).toUpperCase();
const bg = (url: string | null) => (url ? { backgroundImage: `url("${url}")` } : undefined);

/** The photo a piece's launch request was filed with (0219), and whether the
 *  piece is exactly the sofa in it. Read by its version, so a request still
 *  open whose photo is replaced is read again. */
const RequestPhoto = ({ requestId, version }: { requestId: string; version: string }) => {
  const p = useRequestPhoto(requestId, version).data;
  if (!p) return null;
  return (
    <div className={s.compsBlock}>
      <div className={s.compsTitle}>Photo · {p.match === 'exact' ? 'Exact' : p.match === 'non_exact' ? 'Non-exact' : 'from the launch request'}</div>
      <img src={p.dataUrl} alt="" className={s.refPhotoImg} />
      {p.match === 'non_exact' && p.note && <div className={s.refPhotoNote}>{p.note}</div>}
    </div>
  );
};

/** What Marketing keeps on a piece (2990-0021): its own photo (attached,
 *  replaced or removed here too — YH 2026-11-05), its remarks, and — on a sofa —
 *  the W × D printed on its diagram. Saved on this display only; the product's
 *  own size is never touched. */
const DisplayExtras = ({ it, toast }: { it: DisplayItem; toast: (t: string) => void }) => {
  const photo = useDisplayPhoto(it.id, it.ownPhotoAt).data;
  const edit = useEditDisplay();
  const [remarks, setRemarks] = useState(it.remarks);
  const [w, setW] = useState(it.dimsWidthCm == null ? '' : String(it.dimsWidthCm));
  const [d, setD] = useState(it.dimsDepthCm == null ? '' : String(it.dimsDepthCm));
  // YH 2026-11-06: the diagram width and depth can be typed per component;
  // each box starts at that module's own size, and the side is their sum.
  const auto = useMemo(() => {
    if (it.type !== 'sofa') return { x: [], y: [] };
    const depth = seatDepth(it.seat) as Depth;
    const cells = it.layout?.length ? it.layout : cellsFromComboModules(it.modules.map((m) => [m]), depth);
    return { x: layoutAxisParts(cells, depth, 'x'), y: layoutAxisParts(cells, depth, 'y') };
  }, [it]);
  const [parts, setParts] = useState<string[]>(() => (partsFor(it.lengthParts, it.dimsWidthCm) ?? auto.x).map(String));
  const [dParts, setDParts] = useState<string[]>(() => (partsFor(it.depthParts, it.dimsDepthCm) ?? auto.y).map(String));
  const onParts = (next: string[], set: (p: string[]) => void, setSide: (v: string) => void) => {
    set(next);
    // Width and depth save together: a blank other side takes its parts' sum
    // (set first, so the side being typed wins below).
    if (!w.trim()) setW(String(partsTotal(parts) ?? ''));
    if (!d.trim()) setD(String(partsTotal(dParts) ?? ''));
    const sum = partsTotal(next);
    if (sum != null) setSide(String(sum));
  };
  const wn = Number(w), dn = Number(d);
  const blank = !w.trim() && !d.trim();
  const problem = diagramSizeProblem(w, d);
  // Saved only while they add up to the width typed.
  const typedParts = !blank && parts.length >= 2 ? partsFor(parts, w) : null;
  const typedDParts = !blank && dParts.length >= 2 ? partsFor(dParts, d) : null;
  const dimsOk = !problem;
  const save = (p: DisplayEdit, done: string) =>
    edit.mutate({ id: it.id, ...p }, { onSuccess: () => toast(done), onError: (e) => toast((e as Error).message) });
  const [photoBusy, setPhotoBusy] = useState(false);
  const onPhotoFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setPhotoBusy(true);
    try {
      save({ ownPhoto: await preparePhoto(f) }, 'Photo saved');
    } catch (x) {
      toast(`Photo not saved — ${(x as Error).message}`);
    } finally {
      setPhotoBusy(false);
    }
  };
  const busy = photoBusy || edit.isPending;
  return (
    <>
      <div className={s.compsBlock}>
        <div className={s.compsTitle}>Photo</div>
        {it.ownPhotoAt ? (
          <>
            {photo && <img src={photo} alt={`${it.name} photo`} className={s.refPhotoImg} />}
            <div className={s.planCardActions}>
              <label className={s.planReplace}>
                <Upload size={13} strokeWidth={1.75} className={s.icon} />Replace
                <input type="file" accept="image/png,image/jpeg" className={s.hiddenFile} disabled={busy} onChange={(e) => void onPhotoFile(e)} />
              </label>
              <TakePhoto disabled={busy} onFile={(e) => void onPhotoFile(e)} />
              <button type="button" className={s.planRemove} disabled={busy} onClick={() => save({ ownPhoto: null }, 'Photo removed')}>Remove</button>
            </div>
          </>
        ) : (
          <label className={s.planStrip}>
            <span className={s.planStripIcon}><ImageUp size={20} strokeWidth={1.75} className={s.icon} /></span>
            <span className={s.planStripText}>
              <span className={s.planStripTitle}>{busy ? 'Saving the photo…' : 'Attach a photo'}</span>
              <span className={s.planStripSub}>JPG or PNG</span>
            </span>
            <span className={s.planStripPill}>Upload</span>
            <input type="file" accept="image/png,image/jpeg" className={s.hiddenFile} disabled={busy} onChange={(e) => void onPhotoFile(e)} />
          </label>
        )}
        {!it.ownPhotoAt && <TakePhoto disabled={busy} onFile={(e) => void onPhotoFile(e)} />}
      </div>
      <div className={s.compsBlock}>
        <div className={s.compsTitle}>Remarks</div>
        <textarea
          className={`${s.input} ${s.noteInput}`} rows={3} maxLength={1000} value={remarks} aria-label="Remarks"
          placeholder="Add a note about this piece" onChange={(e) => setRemarks(e.target.value)}
        />
        <button
          type="button" className={s.ghostBtn} disabled={edit.isPending || remarks.trim() === it.remarks}
          onClick={() => save({ remarks: remarks.trim() }, 'Remarks saved')}
        >Save remarks</button>
      </div>
      {it.type === 'sofa' && (
        <div className={s.compsBlock}>
          <div className={s.compsTitle}>Diagram size · this display only</div>
          <div className={s.inchRow}>
            <input type="number" min={1} max={1000} value={w} aria-label="Overall width (cm)" placeholder="Width" onChange={(e) => setW(e.target.value)} className={`${s.input} ${s.inchInput}`} />
            <span className={s.inchUnit}>×</span>
            <input type="number" min={1} max={1000} value={d} aria-label="Overall depth (cm)" placeholder="Depth" onChange={(e) => setD(e.target.value)} className={`${s.input} ${s.inchInput}`} />
            <span className={s.inchUnit}>cm</span>
          </div>
          {parts.length >= 2 && <PartsRow label="Width" parts={parts} onChange={(p) => onParts(p, setParts, setW)} />}
          {parts.length >= 2 && !blank && !typedParts && <div className={s.refPhotoNote}>The components don't add up to the width, so only the width is saved.</div>}
          {dParts.length >= 2 && <PartsRow label="Depth" parts={dParts} onChange={(p) => onParts(p, setDParts, setD)} />}
          {dParts.length >= 2 && !blank && !typedDParts && <div className={s.refPhotoNote}>The components don't add up to the depth, so only the depth is saved.</div>}
          {(it.dimsWidthCm == null || partsFor(it.lengthParts, it.dimsWidthCm) || partsFor(it.depthParts, it.dimsDepthCm)) && (
            // Untyped: the layout's parts. Typed: the components typed above.
            <ShowPartsChoice show={!!it.lengthShowParts} disabled={edit.isPending}
              onChange={(v) => save({ lengthShowParts: v }, 'Size display saved')} />
          )}
          <div className={s.refPhotoNote}>
            {problem || 'Blank = the size worked out from the layout.'}
          </div>
          <button
            type="button" className={s.ghostBtn} disabled={edit.isPending || !dimsOk}
            onClick={() => save(blank ? { dimsWidthCm: null, dimsDepthCm: null, lengthParts: null, depthParts: null } : { dimsWidthCm: wn, dimsDepthCm: dn, lengthParts: typedParts, depthParts: typedDParts }, 'Diagram size saved')}
          >Save size</button>
        </div>
      )}
    </>
  );
};

export const ShowroomDisplayTab = ({ state, toast }: { state: MarketingState; toast: (t: string) => void }) => {
  const opts = useMarketingOptions();
  const showrooms = state.showrooms;
  const [pickedId, setPickedId] = useState<string | null>(null);
  const showroom = showrooms.find((x) => x.id === pickedId) ?? showrooms[0] ?? null;
  const [catFilter, setCatFilter] = useState<CatFilter>('all');
  const [drawerId, setDrawerId] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  /** The showroom dialog: 'add', or the id of the showroom being edited. */
  const [srDialog, setSrDialog] = useState<'add' | string | null>(null);

  const byShowroom = useMemo(() => {
    const m = new Map<string, DisplayItem[]>();
    for (const d of state.displays) m.set(d.venueId, [...(m.get(d.venueId) ?? []), d]);
    return m;
  }, [state.displays]);
  const items = showroom ? byShowroom.get(showroom.id) ?? [] : [];
  const planMeta = showroom ? state.floorplans.find((f) => f.venueId === showroom.id) ?? null : null;
  const plan = useFloorplan(showroom?.id ?? null, planMeta?.updatedAt ?? null);
  const putPlan = usePutFloorplan();
  const delPlan = useDeleteFloorplan();
  const remove = useRemoveDisplay();

  const findItem = (id: string | null) => {
    if (!id) return null;
    const it = state.displays.find((d) => d.id === id);
    if (!it) return null;
    return { it, s: showrooms.find((x) => x.id === it.venueId) ?? { id: it.venueId, name: 'Showroom', area: '' } };
  };
  const drawer = findItem(drawerId);
  // YH 2026-11-06: a piece's own photo replaces the drawing at the top of the drawer.
  const drawerPhoto = useDisplayPhoto(drawer?.it.id ?? null, drawer?.it.ownPhotoAt ?? null).data;
  const confirm = findItem(confirmId);
  const editItem = findItem(editId);

  const onPlanFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f || !showroom) return;
    try {
      const p = await prepareFloorplan(f);
      await putPlan.mutateAsync({ venueId: showroom.id, ...p });
    } catch (err) {
      toast(`Floor plan not saved — ${(err as Error).message}`);
    }
  };

  const doRemove = async () => {
    if (!confirm) return;
    try {
      await remove.mutateAsync(confirm.it.id);
      setConfirmId(null);
      setDrawerId(null);
      toast(`${confirm.it.name} removed from ${confirm.s.name}`);
    } catch (err) {
      toast(`Not removed — ${(err as Error).message}`);
    }
  };

  const editing = srDialog && srDialog !== 'add' ? showrooms.find((x) => x.id === srDialog) ?? null : null;
  const showroomDialog = srDialog && (
    <ShowroomDialog
      showroom={editing ?? undefined}
      inUse={editing ? {
        pieces: byShowroom.get(editing.id)?.length ?? 0,
        open: state.requests.filter((r) => r.showroomId === editing.id).length,
      } : undefined}
      onClose={() => setSrDialog(null)}
      onSaved={(saved, added) => {
        setSrDialog(null);
        if (added) { setPickedId(saved.id); setCatFilter('all'); }
        toast(added ? `${saved.name} added` : `${saved.name} saved`);
      }}
      onRemoved={(name) => { setSrDialog(null); setPickedId(null); toast(`${name} removed from the list`); }}
    />
  );

  if (!showroom) {
    return (
      <>
        <div className={s.emptyCard}>
          <div className={s.emptyCardTitle}>No showrooms yet.</div>
          <div className={s.emptyCardBody}>Add the showrooms you keep a display record for.</div>
          <button type="button" className={`${s.addDisplayBtn} ${s.emptyCardAction}`} onClick={() => setSrDialog('add')}>
            <Plus size={16} strokeWidth={1.75} className={s.icon} />Add showroom
          </button>
        </div>
        {showroomDialog}
      </>
    );
  }

  const cnt = (t: DisplayType) => items.filter((x) => x.type === t).length;
  const catTabs: Array<{ id: CatFilter; label: string; count: number }> = [
    { id: 'all', label: 'All', count: items.length },
    ...TYPES.map((t) => ({ id: t.id, label: t.group, count: cnt(t.id) })),
  ];
  const groups = TYPES.filter((t) => catFilter === 'all' || catFilter === t.id)
    .map((t) => ({ t, list: items.filter((x) => x.type === t.id) }))
    .filter((g) => g.list.length > 0);

  return (
    <>
      <div className={s.displayLayout}>
        <aside className={s.rail}>
          <div className={s.railHead}>
            <span className={s.railTitle}>Showrooms</span>
            <span className={s.railMeta}>{showrooms.length} {showrooms.length === 1 ? 'branch' : 'branches'}</span>
          </div>
          {showrooms.map((x) => {
            const l = byShowroom.get(x.id) ?? [];
            const c = (t: DisplayType) => l.filter((d) => d.type === t).length;
            const active = x.id === showroom.id;
            const hasPlan = state.floorplans.some((f) => f.venueId === x.id);
            return (
              <button
                key={x.id}
                type="button"
                className={`${s.srCard} ${active ? s.srCardActive : ''}`}
                onClick={() => { setPickedId(x.id); setCatFilter('all'); }}
              >
                <span className={s.srTop}>
                  <span className={s.srIcon}><Store size={16} strokeWidth={1.75} className={s.icon} /></span>
                  <span className={s.srNameBlock}>
                    <span className={s.srName}>{x.name}</span>
                    {x.area && <span className={s.srArea}>{x.area}</span>}
                  </span>
                  <span className={s.srCount}>{l.length}</span>
                </span>
                <span className={s.srStats}>
                  {([['sofa', 'Sofa'], ['mattress', 'Mattress'], ['bedframe', 'Bed frame']] as const).map(([t, label]) => (
                    <span key={t} className={s.srStat}>
                      <span className={s.srStatN}>{c(t)}</span>
                      <span className={s.srStatLabel}>{label}</span>
                    </span>
                  ))}
                </span>
                <span className={`${s.srPlan} ${hasPlan ? s.srPlanOk : ''}`}>
                  <span className={s.srPlanDot} />
                  {hasPlan ? 'Floor plan uploaded' : 'No floor plan yet'}
                </span>
              </button>
            );
          })}
          <button type="button" className={s.srAdd} onClick={() => setSrDialog('add')}>
            <Plus size={16} strokeWidth={1.75} className={s.icon} />Add showroom
          </button>
        </aside>

        <section className={s.displayMain}>
          <div className={s.srHeader}>
            <div className={s.srHeaderText}>
              {showroom.area && <span className={s.eyebrowBurnt}>{showroom.area}</span>}
              <h2 className={s.srTitle}>{showroom.name}</h2>
              <span className={s.srSummary}>
                {items.length ? `${items.length} piece${items.length === 1 ? '' : 's'} on display` : 'No pieces on display'}
              </span>
            </div>
            <div className={s.srHeaderActions}>
              <button type="button" className={`${s.ghostBtn} ${s.srEditBtn}`} onClick={() => setSrDialog(showroom.id)}>
                <Pencil size={15} strokeWidth={1.75} className={s.icon} />Edit showroom
              </button>
              <button type="button" className={s.addDisplayBtn} onClick={() => setAddOpen(true)}>
                <Plus size={16} strokeWidth={1.75} className={s.icon} />Add on display
              </button>
            </div>
          </div>

          {!planMeta ? (
            <label className={s.planStrip}>
              <span className={s.planStripIcon}><ImageUp size={20} strokeWidth={1.75} className={s.icon} /></span>
              <span className={s.planStripText}>
                <span className={s.planStripTitle}>Floor plan</span>
                <span className={s.planStripSub}>
                  {putPlan.isPending ? 'Uploading…' : 'Upload the layout from the design team · PNG or JPG'}
                </span>
              </span>
              <span className={s.planStripPill}>Upload</span>
              <input type="file" accept="image/*" className={s.hiddenFile} onChange={(e) => void onPlanFile(e)} />
            </label>
          ) : (
            <div className={s.planCard}>
              <div className={s.planCardHead}>
                <span className={s.planCardTitle}>Floor plan</span>
                <div className={s.planCardActions}>
                  <label className={s.planReplace}>
                    <Upload size={13} strokeWidth={1.75} className={s.icon} />Replace
                    <input type="file" accept="image/*" className={s.hiddenFile} onChange={(e) => void onPlanFile(e)} />
                  </label>
                  <button
                    type="button"
                    className={s.planRemove}
                    disabled={delPlan.isPending}
                    onClick={() => delPlan.mutate(showroom.id, { onError: (err) => toast(`Not removed — ${err.message}`) })}
                  >
                    Remove
                  </button>
                </div>
              </div>
              <div role="img" aria-label="Floor plan" className={s.planImage} style={bg(plan.data ?? null)} />
            </div>
          )}

          <div className={s.catChips}>
            {catTabs.map((t) => (
              <button
                key={t.id}
                type="button"
                className={`${s.chipToggle} ${catFilter === t.id ? s.chipToggleOn : ''}`}
                onClick={() => setCatFilter(t.id)}
              >
                {t.label}<span className={s.chipCount}>{t.count}</span>
              </button>
            ))}
          </div>

          {groups.length === 0 && (
            <div className={s.emptyCard}>
              <div className={s.emptyCardTitle}>Nothing on display here yet.</div>
              <div className={s.emptyCardBody}>Use Add on display to record what is on the floor.</div>
            </div>
          )}

          {groups.map(({ t, list }) => (
            <section key={t.id} className={s.group}>
              <header className={s.groupHead}>
                <span className={s.groupLabel}>{t.group}</span>
                <span className={s.groupCount}>{list.length} {list.length === 1 ? 'piece' : 'pieces'}</span>
              </header>
              <div className={s.displayGrid}>
                {list.map((it) => {
                  const photo = photoOf(it, opts);
                  // A sofa from the launch board shows its photo beside the layout (owner 2026-10-10).
                  const shot = it.type === 'sofa' ? photoSourceOf({ kind: 'display', item: it }) : null;
                  return (
                    <div
                      key={it.id}
                      className={s.displayCard}
                      role="button"
                      tabIndex={0}
                      onClick={() => setDrawerId(it.id)}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setDrawerId(it.id); } }}
                    >
                      <div className={s.displayPic} style={bg(photo && photoAt(640, photo))}>
                        {it.type === 'sofa' && !shot && (
                          <SofaLayoutPreview layout={it.layout} pieces={it.accessories} pieceOptions={opts.sofaAccessoryById} modules={it.modules} depth={seatDepth(it.seat)} art={opts.moduleArt} pad={18} />
                        )}
                        {shot && (
                          <>
                            <div className={s.picHalf}>
                              <SofaLayoutPreview layout={it.layout} pieces={it.accessories} pieceOptions={opts.sofaAccessoryById} modules={it.modules} depth={seatDepth(it.seat)} art={opts.moduleArt} pad={10} />
                            </div>
                            <RequestPhotoTile requestId={shot.requestId} version={shot.version} className={`${s.picHalf} ${s.picHalfPhoto}`} />
                          </>
                        )}
                        {it.type !== 'sofa' && !photo && <span className={s.initialArt}>{initialOf(it.name)}</span>}
                        {it.isNew && <span className={s.newPill}>New</span>}
                        {it.type === 'sofa' && <span className={s.shapePill}>{shapeName(it.modules)}</span>}
                      </div>
                      <div className={s.displayBody}>
                        <div className={s.displayNameRow}>
                          <span className={s.displayName}>{it.name}</span>
                          <span className={s.displayCode}>{it.code || '—'}</span>
                        </div>
                        <div className={s.tagRow}>
                          {tagsOf(it).map((tag) => <span key={tag} className={s.tag}>{tag}</span>)}
                        </div>
                        <div className={s.spacer} />
                        <div className={s.displayFoot}>
                          <span className={s.viewDetails}>View details</span>
                          <button
                            type="button"
                            className={s.binBtn}
                            title="Remove from display"
                            aria-label={`Remove ${it.name} from display`}
                            onClick={(e) => { e.stopPropagation(); setConfirmId(it.id); }}
                          >
                            <Trash2 size={15} strokeWidth={1.75} className={s.icon} />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </section>
      </div>

      {drawer && (
        <>
          <div className={s.drawerScrim} onClick={() => setDrawerId(null)} />
          <aside className={s.drawer} aria-label={`${drawer.it.name} details`}>
            <div className={s.drawerHead}>
              <div className={s.drawerEyebrow}>{typeOf(drawer.it.type).label} · {drawer.s.name}</div>
              <button type="button" className={s.closeBtn} aria-label="Close" onClick={() => setDrawerId(null)}>
                <X size={18} strokeWidth={1.75} className={s.icon} />
              </button>
            </div>
            <div className={s.drawerBody}>
              <div className={s.drawerPic} style={drawerPhoto ? undefined : bg(photoOf(drawer.it, opts))}>
                {drawerPhoto ? <img src={drawerPhoto} alt={`${drawer.it.name} photo`} className={s.drawerPicImg} /> : (<>
                {drawer.it.type === 'sofa' && (
                  <SofaLayoutPreview layout={drawer.it.layout} pieces={drawer.it.accessories} pieceOptions={opts.sofaAccessoryById} modules={drawer.it.modules} depth={seatDepth(drawer.it.seat)} art={opts.moduleArt} dims showParts={!!drawer.it.lengthShowParts}
                    dimsLabel={drawer.it.dimsWidthCm != null && drawer.it.dimsDepthCm != null ? { w: lengthText(drawer.it.dimsWidthCm, drawer.it.lengthParts, drawer.it.lengthShowParts), h: lengthText(drawer.it.dimsDepthCm, drawer.it.depthParts, drawer.it.lengthShowParts) } : undefined} />
                )}
                {drawer.it.type !== 'sofa' && !photoOf(drawer.it, opts) && <span className={s.drawerInitial}>{initialOf(drawer.it.name)}</span>}
                </>)}
              </div>
              <div>
                <div className={s.drawerName}>{drawer.it.name}</div>
                <div className={s.drawerCode}>{drawer.it.code || '—'}</div>
              </div>
              <div className={s.kvTable}>
                {detailRows(drawer.it).map((row) => (
                  <div key={row.k} className={s.kvRow}><span className={s.kvKey}>{row.k}</span><span className={s.kvVal}>{row.v}</span></div>
                ))}
              </div>
              <DisplayExtras key={`${drawer.it.id}|${drawer.it.remarks}|${drawer.it.dimsWidthCm}|${drawer.it.dimsDepthCm}|${drawer.it.lengthParts?.join('+')}|${drawer.it.depthParts?.join('+')}|${drawer.it.lengthShowParts}`} it={drawer.it} toast={toast} />
              {drawer.it.type === 'sofa' && drawer.it.sourceRequestId && drawer.it.photoAt && (
                <RequestPhoto requestId={drawer.it.sourceRequestId} version={drawer.it.photoAt} />
              )}
              {drawer.it.type === 'sofa' && (
                <div className={s.compsBlock}>
                  <div className={s.compsTitle}>Compartments · left to right</div>
                  {drawer.it.modules.map((m, i) => {
                    const info = moduleInfo(m, opts.moduleLabel(m));
                    return (
                      <div key={`${m}-${i}`} className={s.compRow}>
                        <span className={s.compN}>{i + 1}</span>
                        <span className={s.compId}>{m}</span>
                        <span className={s.compLabel}>{info.label}</span>
                        <span className={s.compDim}>{info.dim}</span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
            <div className={s.drawerFoot}>
              <button type="button" className={`${s.ghostBtn} ${s.srEditBtn}`} onClick={() => setEditId(drawer.it.id)}>
                <Pencil size={15} strokeWidth={1.75} className={s.icon} />Edit
              </button>
              <button type="button" className={s.removeOutline} onClick={() => setConfirmId(drawer.it.id)}>
                <Trash2 size={15} strokeWidth={1.75} className={s.icon} />Remove from display
              </button>
            </div>
          </aside>
        </>
      )}

      {confirm && (
        <div className={s.dialogScrim}>
          <div className={s.dialog} role="alertdialog" aria-label="Remove from display?">
            <div className={s.dialogTitle}>Remove from display?</div>
            <div className={s.dialogText}>
              {`${confirm.it.name} (${specOf(confirm.it)}) will be taken off ${confirm.s.name}'s display list.`}
            </div>
            <div className={s.dialogActions}>
              <button type="button" className={s.ghostBtn} onClick={() => setConfirmId(null)}>Keep</button>
              <button type="button" className={s.dangerBtn} disabled={remove.isPending} onClick={() => void doRemove()}>Remove</button>
            </div>
          </div>
        </div>
      )}

      {addOpen && (
        <AddDisplayModal
          showroom={showroom}
          opts={opts}
          displays={state.displays}
          requests={state.requests}
          showrooms={showrooms}
          onClose={() => setAddOpen(false)}
          onAdded={(name) => { setAddOpen(false); toast(`${name} added to ${showroom.name}`); }}
        />
      )}

      {editItem && (
        <AddDisplayModal
          key={editItem.it.id}
          showroom={editItem.s}
          opts={opts}
          displays={state.displays}
          requests={state.requests}
          showrooms={showrooms}
          editing={editItem.it}
          onClose={() => setEditId(null)}
          onAdded={(name) => { setEditId(null); toast(`${name} saved`); }}
        />
      )}

      {showroomDialog}
    </>
  );
};
