// "Add items": choose several names from the category's list, or type one. "Edit
// list" changes that list for every product of the category.

import { useState, type CSSProperties } from 'react';
import { Icon, ICON } from './parts';
import { SANS, categoryPlural, same, type StoryItem, type SuggestionGroup } from './story-model';
import { field, heading, label, quiet, said, text } from './editor-parts';

const box: CSSProperties = { background: '#FFF9EB', borderRadius: 12, padding: '12px 14px 14px' };
const wrap: CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 6 };

export const AddItems = ({ category, items, groups, picks, onPicks, onAdd, onCancel, onSaveList }: {
  category: string; items: StoryItem[]; groups: SuggestionGroup[]; picks: string[]; onPicks: (p: string[]) => void;
  onAdd: (names: string[]) => void; onCancel: (() => void) | null; onSaveList: (g: SuggestionGroup[]) => Promise<void>;
}) => {
  const [own, setOwn] = useState('');
  const [msg, setMsg] = useState('');
  const [draft, setDraft] = useState<SuggestionGroup[] | null>(null);
  const [back, setBack] = useState<{ list: SuggestionGroup[]; say: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const has = (q: string) => items.some((x) => same(x.name, q));
  const picked = (q: string) => picks.some((x) => same(x, q));
  const taken = (q: string) => (has(q) || picked(q) ? `${q} is already in the list.` : '');
  const typed = own.trim();
  const count = picks.length + (typed && !taken(typed) ? 1 : 0);
  const choose = () => {
    if (!typed) return setMsg('Type a name first.');
    if (taken(typed)) return setMsg(taken(typed));
    onPicks([...picks, typed]); setOwn(''); setMsg('');
  };
  const add = () => {
    if (typed && taken(typed)) return setMsg(taken(typed));
    if (!count) return setMsg('Choose at least one item.');
    onAdd(typed ? [...picks, typed] : picks);
  };

  const put = (next: SuggestionGroup[], undo?: string) => {
    setBack(undo && draft ? { list: draft, say: `${undo} removed` } : null);
    setDraft(next); setMsg('');
  };
  const group = (i: number, g: SuggestionGroup) => (draft ?? []).map((x, a) => (a === i ? g : x));
  const saveList = async () => {
    if (!draft) return;
    let cut = 0;
    const seen: string[] = [];
    const clean = draft.map(([n, l]): SuggestionGroup => [n.trim() || 'Other', l.map((x) => x.trim()).filter((x) => {
      if (!x) return false;
      if (seen.some((y) => same(x, y))) { cut += 1; return false; }
      seen.push(x); return true;
    })]).filter(([, l]) => l.length);
    setSaving(true);
    try {
      await onSaveList(clean);
      setDraft(null); setBack(null); setMsg(cut ? 'Saved. Repeated names were removed.' : '');
    } catch (e) { setMsg(e instanceof Error ? e.message : 'The list was not saved. Please try again.'); } finally { setSaving(false); }
  };

  const chip = (q: string) => {
    const there = has(q);
    const on = !there && picked(q);
    return (
      <button key={q} type="button" disabled={there} aria-pressed={on} onClick={() => { setMsg(''); onPicks(on ? picks.filter((x) => !same(x, q)) : [...picks, q]); }}
        style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: 44, padding: '0 12px 0 9px', border: `1.5px solid ${on ? '#A6471E' : there ? 'transparent' : '#CFC4AE'}`, borderRadius: 999, background: on ? '#FBEFE3' : there ? 'transparent' : '#FFFFFF', color: on ? '#8F3A16' : there ? '#6F665C' : '#221F20', font: `500 14px ${SANS}`, cursor: there ? 'default' : 'pointer' }}>
        <Icon d={there || on ? ICON.tick : ICON.plus} size={15} w={2} />{q}
      </button>
    );
  };
  const mine = picks.filter((q) => !groups.some(([, l]) => l.some((x) => same(x, q))));

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16 }}>
        <div>
          <h2 style={{ ...heading, textWrap: 'balance' }}>{draft ? 'Edit list' : 'Add items'}</h2>
          <p style={said}>{draft ? `Tap a name to change it. This list is shared by all ${categoryPlural(category)}.` : 'Choose as many as you need, then fill them in one by one.'}</p>
        </div>
        <div style={{ flex: 'none', display: 'flex', gap: 8 }}>
          {!draft && <button type="button" onClick={() => { setDraft(groups); setBack(null); setMsg(''); }} style={quiet}>Edit list</button>}
          {draft && draft.length < 6 && <button type="button" onClick={() => put([['', ['']], ...draft])} style={quiet}>Add group</button>}
          {(draft || onCancel) && <button type="button" onClick={() => { if (draft) { setDraft(null); setBack(null); setMsg(''); } else onCancel?.(); }} style={quiet}>Cancel</button>}
        </div>
      </div>

      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', scrollbarWidth: 'thin', display: 'flex', flexDirection: 'column', gap: 18 }}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
          {draft ? draft.map(([name, list], i) => (
            <div key={i} style={box}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
                <input type="text" value={name} maxLength={100} onChange={(e) => put(group(i, [e.target.value, list]))} aria-label="Group name" placeholder="Group name" style={{ ...field, flex: 1, minWidth: 0, minHeight: 44, padding: '0 12px', font: `600 14px ${SANS}` }} />
                <button type="button" onClick={() => put(draft.filter((_, a) => a !== i), name || 'Group')} style={{ ...text, padding: '0 4px', whiteSpace: 'nowrap' }}>Remove group</button>
              </div>
              <div style={wrap}>
                {list.map((q, a) => (
                  <div key={a} style={{ display: 'inline-flex', alignItems: 'center', minHeight: 44, border: '1.5px solid #CFC4AE', borderRadius: 999, background: '#FFFFFF' }}>
                    <input type="text" value={q} maxLength={100} onChange={(e) => put(group(i, [name, list.map((x, b) => (b === a ? e.target.value : x))]))} aria-label="Item name" placeholder="New name" style={{ width: `${Math.max(6.5, q.length * 0.95)}ch`, maxWidth: 220, boxSizing: 'content-box', minHeight: 40, padding: '0 0 0 14px', border: 0, borderRadius: '999px 0 0 999px', background: 'transparent', color: '#221F20', font: `500 14px ${SANS}` }} />
                    <button type="button" onClick={() => put(group(i, [name, list.filter((_, b) => b !== a)]), q || 'Empty name')} aria-label={`Remove ${q || 'empty name'}`} style={{ width: 38, height: 42, padding: 0, border: 0, borderRadius: 999, background: 'transparent', color: '#A6471E', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}><Icon d={ICON.cross} size={16} /></button>
                  </div>
                ))}
                <button type="button" onClick={() => put(group(i, [name, [...list, '']]))} style={{ minHeight: 44, padding: '0 14px', border: '1.5px dashed #A6471E', borderRadius: 999, background: 'transparent', color: '#A6471E', font: `600 14px ${SANS}`, cursor: 'pointer', whiteSpace: 'nowrap' }}>Add name</button>
              </div>
            </div>
          )) : groups.filter(([, l]) => l.length).map(([name, list]) => (
            <div key={name} style={box}>
              <div style={{ ...label, marginBottom: 8, overflowWrap: 'anywhere' }}>{name}</div>
              <div style={wrap}>{list.map(chip)}</div>
            </div>
          ))}
        </div>
        {!draft && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <label htmlFor="story-own" style={label}>Not in the list? Type your own</label>
            <div style={{ display: 'flex', gap: 8 }}>
              <input id="story-own" type="text" value={own} maxLength={100} onChange={(e) => { setOwn(e.target.value); setMsg(''); }} onKeyDown={(e) => { if (e.key === 'Enter') choose(); }} placeholder="For example, USB port" aria-describedby="story-own-msg" style={{ ...field, width: 300, flex: 'none' }} />
              <button type="button" onClick={choose} style={quiet}>Choose</button>
              <div style={{ ...wrap, flex: 1, minWidth: 0, paddingLeft: 8 }}>{mine.map(chip)}</div>
            </div>
          </div>
        )}
      </div>

      <div style={{ borderTop: '1px solid #E4DCCB', paddingTop: 14, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 20 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, minHeight: 46 }}>
          <div id="story-own-msg" role="status" style={{ fontSize: 14, color: msg ? '#8A5300' : '#5C5455' }}>
            {msg || (draft ? back?.say ?? 'Items already in a product stay as they are.' : count ? `${count} chosen` : 'Nothing chosen yet')}
          </div>
          {draft && back && <button type="button" onClick={() => { setDraft(back.list); setBack(null); }} style={quiet}>Undo</button>}
        </div>
        <button type="button" disabled={saving} onClick={() => (draft ? void saveList() : add())} style={{ minHeight: 52, minWidth: 190, padding: '0 28px', border: 0, borderRadius: 999, background: draft || count ? '#221F20' : '#E9E4DA', color: draft || count ? '#FFF9EB' : '#5C5455', font: `600 15px ${SANS}`, cursor: 'pointer', whiteSpace: 'nowrap' }}>
          {draft ? (saving ? 'Saving' : 'Save list') : count === 1 ? 'Add 1 item' : count ? `Add ${count} items` : 'Add items'}
        </button>
      </div>
    </div>
  );
};
