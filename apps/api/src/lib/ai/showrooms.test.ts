import { centerCellsWithin, edgeContacts, type Cell } from '@2990s/shared';
import { cellsFromComboModules } from '@2990s/shared/pos/sofa-combo-cells';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app, db, instead, seen, start } from '../../../test/connector';
import { ANALYSIS_TOOLS } from './analysis';

vi.mock('@supabase/supabase-js', async () => (await import('../../../test/connector')).supabase);

const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [KL, PENANG, IPOH] = [uuid(1), uuid(2), uuid(3)];
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...Array<number>(12).fill(7)]);
const PHOTO = btoa(String.fromCharCode(...JPEG));
const cell = (id: string, moduleId: string, x: number, y = 0, rot = 0) => ({ id, moduleId, x, y, rot });
/** A sofa turned by hand: its chaise stands at a right angle, as no list of compartments says. */
const BY_HAND = [cell('a', '2A(LHF)', 100, 100), cell('b', 'L(RHF)', 258, 100, 90)];
const display = (over: object) => ({
  venue_id: KL, model_id: null, code: '', photo_url: null, is_new: false, fabric: '', colour: '', leg: '', seat: '', modules: [], layout: null, accessories: null, size: '', height: '', divan: '', gap: '', qty: 1,
  length_cm: null, width_cm: null, sofa_category: '', sofa_function: '', source_request_id: null, remarks: '', dims_width_cm: null, dims_depth_cm: null, length_parts: null, depth_parts: null, length_show_parts: false,
  own_photo_b64: null, own_photo_content_type: null, own_photo_file_name: null, own_photo_updated_at: null, created_at: '2026-12-01T00:00:00Z', created_by_name: 'Mei', removed_at: null, ...over,
});
const request = (over: object) => ({
  type: 'sofa', status: 'pending', supplier_code: 'SL-22', model: 'MIRA', fabric: '', colour: '', leg: '', seat: '28"', size: '', height: '', divan: '', gap: '', modules: ['1A(LHF)', '2A(RHF)'], layout: null, accessories: null,
  length_cm: 300, width_cm: 95, length_parts: null, depth_parts: null, length_show_parts: false, sofa_category: 'Seater', sofa_function: 'Fixed', photo_match: 'exact', photo_note: '', photo_updated_at: '2026-12-02T00:00:00Z',
  photo_content_type: 'image/jpeg', photo_b64: PHOTO, photo_file_name: 'mira.jpg', combo_rows: [{ modules: ['1A(LHF)', '2A(RHF)'], price: null }], venue_id: PENANG, action: 'add', replace_display_id: null,
  requested_by_name: 'Mei', requested_by_role: 'Marketing', created_at: '2026-12-02T00:00:00Z', updated_at: '2026-12-02T00:00:00Z', ...over,
});
const option = (n: number, kind: string, name: string, parent: string | null = null) => ({ id: uuid(n), kind, parent_id: parent, name, seq: n, archived_at: null });

type Row = Record<string, any>;
const rows = (table: string): Row[] => db.tables[table] as Row[];
const floor = (): Row[] => rows('marketing_displays').filter((d) => !d.removed_at);
const board = (): Row[] => rows('marketing_launch_requests').filter((r) => ['pending', 'completed'].includes(r.status));
const piece = (id: string): Row => rows('marketing_displays').find((d) => d.id === id)!;

beforeEach(async () => {
  await start({
    marketing_showrooms: [[KL, 'KL', 'Petaling Jaya'], [PENANG, 'Penang', ''], [IPOH, 'Ipoh', '']].map(([id, name, area]) => ({ id, name, area, archived_at: null })),
    marketing_displays: [
      display({ id: uuid(11), type: 'sofa', model_id: 'demo-model-booqit', name: 'BOOQIT', code: 'SOFA BOOQIT', fabric: 'EZ', colour: 'Pearl', leg: '6"', seat: '24"', modules: ['2A(LHF)', 'L(RHF)'], layout: BY_HAND, accessories: [{ id: 'p', modelId: 'demo-model-back-cushion', cellId: 'a', slot: 0 }], remarks: 'By the door' }),
      display({ id: uuid(12), type: 'mattress', model_id: 'demo-model-akka', name: 'AKKA-FIRM', code: 'AKKA-FIRM MATT', size: 'Queen', height: '12' }),
      display({ id: uuid(13), type: 'accessory', model_id: 'demo-model-pillow', name: 'Contour pillow', code: 'CONTOUR-PILLOW', qty: 2 }),
    ],
    marketing_launch_requests: [request({ id: uuid(21) })],
    marketing_floorplans: [{ venue_id: KL, content_type: 'image/jpeg', image_b64: PHOTO, file_name: 'plan.jpg', updated_at: '2026-11-03T00:00:00Z' }],
    marketing_sofa_options: [option(31, 'category', 'Seater'), option(32, 'function', 'Fixed', uuid(31)), option(33, 'function', 'Push back', uuid(31)), option(34, 'category', 'Bare')],
    product_directory: [{ model_id: 'demo-model-back-cushion', name: 'Back cushion', category: 'FABRIC_ACCESSORY' }, { model_id: 'demo-model-arm', name: 'Arm rest', category: 'FABRIC_ACCESSORY' }],
  });
  const now = () => new Date().toISOString();
  Object.assign(db.defaults, {
    marketing_showrooms: () => ({ id: crypto.randomUUID(), archived_at: null }),
    marketing_displays: () => ({ id: crypto.randomUUID(), created_at: now(), removed_at: null }),
    marketing_launch_requests: () => ({ id: crypto.randomUUID(), created_at: now(), updated_at: now() }),
  });
  Object.assign(db.functions, {
    // Migration 0219's: the piece it replaces comes off, it goes on the floor, and the request leaves the board.
    marketing_arrive_launch_request: (a: Row) => {
      const r = board().find((x) => x.id === a.p_request_id);
      if (!r) throw new Error('request_not_found');
      if (r.status !== 'completed') throw new Error('request_not_completed');
      const old = r.replace_display_id ? piece(r.replace_display_id) : null;
      if (old) old.removed_at = now();
      const id = crypto.randomUUID();
      rows('marketing_displays').push(display({ id, venue_id: r.venue_id, type: r.type, name: r.model, code: r.supplier_code, is_new: true, size: r.size, source_request_id: r.id }));
      r.status = 'arrived';
      return { displayId: id, removedName: old?.name ?? null };
    },
    // Migration 0221's: a category with its whole list of functions, in one go.
    marketing_save_sofa_category: (a: Row) => {
      const all = rows('marketing_sofa_options');
      const id = a.p_category_id ?? crypto.randomUUID();
      if (!a.p_category_id) all.push({ ...option(all.length + 40, 'category', a.p_name), id });
      all.find((o) => o.id === id)!.name = a.p_name;
      for (const o of all) if (o.parent_id === id && !a.p_functions.some((f: Row) => f.id === o.id)) o.archived_at = now();
      for (const f of a.p_functions as Row[]) { if (f.id) all.find((o) => o.id === f.id)!.name = f.name; else all.push({ ...option(all.length + 40, 'function', f.name, id), id: crypto.randomUUID() }); }
      return id;
    },
  });
  const { TOOLS } = await import('../ai-tools');
  if (!TOOLS.includes(ANALYSIS_TOOLS[0]!)) TOOLS.push(...ANALYSIS_TOOLS);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('what is on display', () => {
  it('lists every piece as its card shows it, to Marketing and to nobody else', async () => {
    const mkt = await app('mkt');
    const r = await mkt.look('showroom_displays', { showroom: 'KL' });
    expect(r).toMatchObject({ total: 3, showrooms: [{ showroom: 'KL', area: 'Petaling Jaya', has_floor_plan: true }] });
    expect(r.showrooms[0].on_display[0]).toEqual({
      id: uuid(11), category: 'sofa', name: 'BOOQIT', code: 'SOFA BOOQIT', layout: '2+L', components: '2A(LHF) + L(RHF)', sofa_accessories: '1 × Back cushion', fabric: 'EZ', colour: 'Pearl', leg: '6"', seat: '24"',
      quantity: 1, remarks: 'By the door', since: '2026-12-01', added_by: 'Mei',
    });
    expect(await mkt.look('showroom_displays', { search: 'akka' })).toMatchObject({ total: 1, showrooms: [{ showroom: 'Ipoh', on_display: [] }, { on_display: [{ size: 'Queen', height: '12"' }] }, { on_display: [] }] });
    // Nothing in Houzs is asked for a look at our own record.
    expect(seen).toEqual([]);
    expect((await (await app('sales')).look('showroom_displays')).refused).toMatch(/It is for: Marketing/);
  });

  it('says what a form offers, as the Sales Order line does', async () => {
    const mkt = await app('mkt');
    const sofa = await mkt.look('marketing_choices', { category: 'sofa', fabric: 'EZ' });
    expect(sofa).toMatchObject({ fabrics: ['CG', 'EZ', 'BF', 'NAPPA-HL', 'NAPPA-FL'], leg_heights: ['6"'], sofa_categories: [{ category: 'Seater', functions: ['Fixed', 'Push back'] }, { category: 'Bare', functions: [] }] });
    expect(sofa.seat_sizes).toContain('Flat');
    expect(sofa.colours.slice(0, 2)).toEqual(['EZ001: Pearl', 'EZ002: Sand']);
    expect(sofa.compartments).toContain('1NA: No arms, W 75 × D 95 cm');
    expect(sofa.sofa_accessories).toContainEqual({ name: 'Sand back', code: 'DEMO-SB', goes: 'Behind a back cushion' });
    expect(await mkt.look('marketing_choices', { category: 'sofa', product: 'booqit' })).toMatchObject({ seat_sizes: ['24"', '28"'] });
    expect((await mkt.look('marketing_choices', { category: 'bedframe' })).divan_heights).toContain('10"');
  });
});

describe('a piece on display', () => {
  it('is added as the form saves it, laid out in the middle of the canvas', async () => {
    const mkt = await app('mkt');
    const ask = await mkt.propose('add_display', { showroom: 'penang', product: 'BOOQIT', layout: '1A(LHF)+1NA+2A(RHF)', seat_size: '28', fabric: 'EZ', colour: 'EZ002', sofa_accessories: [{ name: 'Back cushion', quantity: 2 }], remarks: 'Near the lift' });
    expect(ask.shown).toContain('Add BOOQIT on display at Penang. Product: empty → BOOQIT (SOFA BOOQIT). Layout: empty → 1A(LHF) + 1NA + 2A(RHF) (Custom-made), with 2 × Back cushion.');
    // It comes with one leg height only, so that is the one.
    expect(ask.shown).toContain('Leg height: empty → 6".');
    expect(ask.shown).not.toContain('Diagram size');
    expect(floor()).toHaveLength(3);
    expect(await ask.yes()).toMatch(/^Done\./);
    const saved = floor().at(-1)!;
    expect(saved).toMatchObject({ venue_id: PENANG, type: 'sofa', model_id: 'demo-model-booqit', photo_url: null, is_new: false, fabric: 'EZ', colour: 'Sand', leg: '6"', seat: '28"', modules: ['1A(LHF)', '1NA', '2A(RHF)'], remarks: 'Near the lift' });
    const drawn = centerCellsWithin(cellsFromComboModules([['1A(LHF)'], ['1NA'], ['2A(RHF)']], '28'), '28', 600, 480);
    expect(saved.layout.map((c: Cell) => [c.moduleId, c.x, c.y, c.rot])).toEqual(drawn.map((c) => [c.moduleId, c.x, c.y, c.rot]));
    expect(saved.accessories.map((p: Row) => p.cellId)).toEqual([saved.layout[0].id, saved.layout[1].id]);
  });

  it('takes a Quick Pick or combo by its name, and says what was left open', async () => {
    instead['GET /sofa-quick-picks'] = () => ({ picks: [{ id: 'q1', label: 'By the window', baseModel: 'NORDA', modules: [['2A(LHF)'], ['L(RHF)']], layout: { cells: [cell('a', '2A(LHF)', 40, 40), cell('b', 'L(RHF)', 198, 40)], accessories: [] }, depth: '24' }] });
    const mkt = await app('mkt');
    const ask = await mkt.propose('add_display', { showroom: 'Penang', product: 'NORDA', layout: 'by the window', seat_size: '26' });
    expect(ask.shown).toContain('Layout: empty → 2A(LHF) + L(RHF) (2+L).');
    expect(ask.shown).toContain('Not said, so left empty: colour.');
    await ask.yes();
    expect(floor().at(-1)).toMatchObject({ seat: '26"', fabric: 'CG', colour: '', modules: ['2A(LHF)', 'L(RHF)'] });
    const bed = await mkt.propose('add_display', { showroom: 'Penang', product: 'ARIA', size: 'king', fabric: 'BF', colour: 'BF-02', leg_height: 'no leg', divan_height: '10 inch', gap_inches: 4 });
    expect(bed.shown).toContain('Mattress gap: empty → 4".');
    await bed.yes();
    expect(floor().at(-1)).toMatchObject({ type: 'bedframe', size: 'King', leg: 'No leg', divan: '10"', gap: '4', photo_url: expect.stringMatching(/^http.*bedframe/) });
    // A photo Houzs keeps is stored by its whole address there, as the form stores it.
    instead['GET /pos-pools/mfg-catalog'] = () => ({ products: [{ id: 'p', code: 'TRAY', name: 'Tray', category: 'ACCESSORY', model_id: 'm', status: 'ACTIVE', pos_active: true, product_models: { id: 'm', name: 'Tray', model_code: 'TRAY', photo_url: 'product-models/m/photo', active: true, allowed_options: {} } }] });
    await (await mkt.propose('add_display', { showroom: 'Penang', product: 'Tray', quantity: 3 })).yes();
    expect(floor().at(-1)).toMatchObject({ type: 'accessory', qty: 3, photo_url: 'https://h.test/api/scm/product-models/m/photo' });
  });

  it('refuses what the form does not offer', async () => {
    const mkt = await app('mkt');
    const at = { showroom: 'KL', product: 'BOOQIT' };
    expect(await mkt.refused('add_display', at)).toMatch(/Say the layout of BOOQIT/);
    expect(await mkt.refused('add_display', { ...at, layout: '1A(LHF) + 1A(RHF)', seat_size: '30' })).toContain('No seat size matches "30". There are: 24", 28".');
    expect(await mkt.refused('add_display', { ...at, layout: '1A(LHF) + 9Z', seat_size: '28' })).toMatch(/No Quick Pick or combo of BOOQIT matches/);
    expect(await mkt.refused('add_display', { ...at, layout: '3S' })).toMatch(/Maintenance has no compartment 3S/);
    expect(await mkt.refused('add_display', { ...at, size: 'Queen' })).toBe('The form of a sofa has no size.');
    expect(await mkt.refused('add_display', { ...at, copy_of: 'BOOQIT' })).toMatch(/Say a product, or what it is a copy of/);
    expect(await mkt.refused('add_display', { showroom: 'Melaka', product: 'BOOQIT' })).toMatch(/No showroom matches "Melaka"\. There are: Ipoh, KL — Petaling Jaya, Penang/);
  });

  it('is changed in what was asked, and a sofa laid out by hand stays as it is', async () => {
    const mkt = await app('mkt');
    // The compartments it has, said again beside the change, are not a new layout.
    const ask = await mkt.propose('edit_display', { display_id: 'booqit', layout: '2A(LHF) + L(RHF)', fabric: 'CG', remarks: '' });
    expect(ask.shown).toBe('Change BOOQIT on display at KL — Petaling Jaya. Fabric: EZ → CG. Colour: Pearl → empty. Remarks: By the door → empty.');
    await ask.yes();
    expect(piece(uuid(11))).toMatchObject({ fabric: 'CG', colour: '', remarks: '', layout: BY_HAND, modules: ['2A(LHF)', 'L(RHF)'] });
    expect(await mkt.refused('edit_display', { display_id: uuid(11), fabric: 'CG' })).toMatch(/Nothing to change/);

    // At another seat size the compartments are drawn wider, and still touch.
    await (await mkt.propose('edit_display', { display_id: uuid(11), seat_size: '28' })).yes();
    const { layout, accessories } = piece(uuid(11));
    expect(layout.map((c: Cell) => [c.moduleId, c.rot])).toEqual([['2A(LHF)', 0], ['L(RHF)', 90]]);
    expect(edgeContacts(layout[0], layout[1], '28').length).toBeGreaterThan(0);
    expect(accessories).toHaveLength(1);

    const more = await mkt.propose('edit_display', { display_id: uuid(11), sofa_accessories: [], mirrored: true });
    expect(more.shown).toContain('Layout: 2A(LHF) + L(RHF) (2+L), with 1 × Back cushion → L(LHF) + 2A(RHF) (2+L).');
    await more.yes();
    expect(piece(uuid(11))).toMatchObject({ modules: ['L(LHF)', '2A(RHF)'], accessories: null });
  });

  it('knows a fabric by the names people use, and keeps the one the form does', async () => {
    const colour = (fabricId: string, colourId: string, label: string, cardName: string) => ({ fabricId, colourId, label, cardName, swatchHex: null, active: true, sortOrder: 1 });
    const cloth = (id: string) => ({ id, label: id, tier: 'standard', active: true, sortOrder: 1, sofaTier: null, bedframeTier: null });
    instead['GET /fabric-library'] = () => ({ fabrics: [cloth('EZ'), cloth('MZ-1'), cloth('MZ-2')] });
    instead['GET /fabric-colours'] = () => ({ colours: [colour('EZ', 'EZ001', 'Pearl', 'EASY-01 Pearl'), colour('MZ-1', 'MZ-11', 'Ash', 'MONZA-11 Ash'), colour('MZ-2', 'MZ-21', 'Rust', 'MONZA-21 Rust')] });
    instead['GET /fabric-tracking/lite'] = () => ({ fabrics: [{ fabric_code: 'EZ001', series: 'EASY' }, { fabric_code: 'MZ-11', series: 'MONZA' }, { fabric_code: 'MZ-21', series: 'MONZA' }] });
    instead['GET /pos-pools/mfg-catalog'] = () => ({ products: [] });
    const mkt = await app('mkt');
    const said = async (args: object) => (await mkt.propose('edit_display', { display_id: uuid(11), ...args })).shown;
    expect(await said({ fabric: 'monza', colour: 'monza-21 rust' })).toContain('Fabric: EZ → MZ-2. Colour: Pearl → Rust.');
    expect(await said({ colour: 'MZ-11', fabric: 'MONZA' })).toContain('Fabric: EZ → MZ-1. Colour: Pearl → Ash.');
    expect(await said({ fabric: '' })).toContain('Fabric: EZ → empty. Colour: Pearl → empty.');
    expect(await mkt.refused('edit_display', { display_id: uuid(11), fabric: 'MONZA' })).toBe('The form keeps MONZA as MZ-1, MZ-2. Say which one, or say the colour.');
    expect(await mkt.refused('edit_display', { display_id: uuid(11), fabric: 'easy' })).toMatch(/Nothing to change/);
    // A colour alone is one of the fabric it has.
    expect(await mkt.refused('edit_display', { display_id: uuid(11), colour: 'Rust' })).toMatch(/No colour of EASY matches "Rust"/);
  });

  it('keeps the size written on its diagram, whole or by its parts', async () => {
    const mkt = await app('mkt');
    const id = uuid(11);
    expect(await mkt.refused('edit_display', { display_id: id, diagram: { width_parts_cm: [100, 100, 100] } })).toMatch(/The width of this layout is in 2 parts, .* cm\. Give a size for each\./);
    expect(await mkt.refused('edit_display', { display_id: id, diagram: { width_cm: 300, width_parts_cm: [150, 160] } })).toContain('come to 310 cm, not 300');
    const ask = await mkt.propose('edit_display', { display_id: id, diagram: { width_parts_cm: [150, 160], show_parts: true } });
    expect(ask.shown).toMatch(/Diagram size: As worked out from the layout → 150 \+ 160 = 310 × \d+ cm, shown as x \+ y\./);
    await ask.yes();
    expect(piece(id)).toMatchObject({ dims_width_cm: 310, length_parts: [150, 160], depth_parts: null, length_show_parts: true });
    expect(piece(id).dims_depth_cm).toBeGreaterThan(0);
    // A new whole that the parts do not make drops them.
    await (await mkt.propose('edit_display', { display_id: id, diagram: { width_cm: 320 } })).yes();
    expect(piece(id)).toMatchObject({ dims_width_cm: 320, length_parts: null });
    await (await mkt.propose('edit_display', { display_id: id, diagram: { from_layout: true, show_parts: false } })).yes();
    expect(piece(id)).toMatchObject({ dims_width_cm: null, dims_depth_cm: null, length_show_parts: false });
  });

  it('becomes another product only with what that one comes in', async () => {
    const mkt = await app('mkt');
    expect(await mkt.refused('edit_display', { display_id: uuid(11), product: 'NORDA' })).toBe('NORDA does not come in fabric EZ, seat size 24". Say these too: fabric (CG); seat size (26", 30", 36").');
    const ask = await mkt.propose('edit_display', { display_id: uuid(11), product: 'NORDA', fabric: 'CG', colour: 'CG-001', seat_size: '30' });
    await ask.yes();
    expect(piece(uuid(11))).toMatchObject({ model_id: 'demo-model-norda', name: 'NORDA', code: 'SOFA NORDA', fabric: 'CG', colour: 'Pearl', seat: '30"' });
    expect(await mkt.refused('edit_display', { display_id: 'pillow', seat_size: '28' })).toBe('The form of an accessory has no seat size.');
    await (await mkt.propose('edit_display', { display_id: 'Contour pillow', quantity: 5 })).yes();
    expect(piece(uuid(13)).qty).toBe(5);
  });

  it('carries a photo, which can be looked at and taken off', async () => {
    const mkt = await app('mkt');
    const ask = await mkt.propose('edit_display', { display_id: 'AKKA-FIRM', photo_file: await mkt.file('image/jpeg', 'akka.jpg', JPEG) });
    expect(ask.shown).toContain('Photo: empty → New photo: akka.jpg.');
    await ask.yes();
    expect(piece(uuid(12))).toMatchObject({ own_photo_content_type: 'image/jpeg', own_photo_file_name: 'akka.jpg' });
    expect(await mkt.look('showroom_picture', { display: 'AKKA-FIRM' })).toMatchObject({ piece: 'AKKA-FIRM at KL — Petaling Jaya', photos: ['Taken of this piece'] });
    expect(await mkt.pictures('showroom_picture', { display: 'AKKA-FIRM' })).toEqual([{ data: PHOTO, mimeType: 'image/jpeg' }]);
    await (await mkt.propose('remove_from_marketing', { what: 'photo of a piece', which: 'AKKA-FIRM' })).yes();
    expect(piece(uuid(12)).own_photo_b64).toBeNull();
    expect((await mkt.look('showroom_picture', { display: 'AKKA-FIRM' })).refused).toMatch(/has no photo of its own\. see_photo shows/);
    expect(await mkt.refused('edit_display', { display_id: 'AKKA-FIRM', photo_file: await mkt.file('application/pdf', 'a.pdf') })).toMatch(/Only a photo can go here/);
  });

  it('is copied without its place, and moved with all it has', async () => {
    const mkt = await app('mkt');
    // A new product's copy keeps its name, the NEW mark and the request its photo is read through.
    await (await mkt.propose('add_display', { showroom: 'Ipoh', copy_of: 'MIRA', fabric: 'EZ', colour: 'EZ001' })).yes();
    expect(floor().at(-1)).toMatchObject({ venue_id: IPOH, model_id: null, name: 'MIRA', code: 'SL-22', is_new: true, source_request_id: uuid(21), length_cm: 300, sofa_category: 'Seater', fabric: 'EZ', remarks: '' });
    expect(await mkt.look('showroom_picture', { display: 'MIRA' })).toMatchObject({ photos: ['From its launch request. Exact: the same sofa'] });

    Object.assign(piece(uuid(11)), { own_photo_b64: PHOTO, own_photo_content_type: 'image/jpeg', own_photo_file_name: 'b.jpg', own_photo_updated_at: '2026-12-03T00:00:00Z', dims_width_cm: 310, dims_depth_cm: 160 });
    Object.assign(rows('marketing_launch_requests')[0]!, { venue_id: KL, action: 'replace', replace_display_id: uuid(11) });
    const move = await mkt.propose('move_display', { display: 'BOOQIT', to: 'Penang' });
    expect(move.shown).toMatch(/On display at KL — Petaling Jaya → On display at Penang\. MIRA was to take its place, so say which piece it replaces instead\./);
    await move.yes();
    expect(piece(uuid(11)).removed_at).toBeTruthy();
    expect(floor().at(-1)).toMatchObject({ venue_id: PENANG, name: 'BOOQIT', layout: BY_HAND, remarks: 'By the door', own_photo_b64: PHOTO, dims_width_cm: 310, dims_depth_cm: 160 });
    expect(await mkt.refused('move_display', { display: 'BOOQIT', to: 'Penang' })).toBe('BOOQIT is at Penang already.');
  });
});

describe('showrooms', () => {
  it('are added with a floor plan, renamed, and removed only when empty', async () => {
    const mkt = await app('mkt');
    await (await mkt.propose('save_showroom', { name: 'Melaka', area: 'Ayer Keroh', floor_plan_file: await mkt.file('image/jpeg', 'melaka.jpg', JPEG) })).yes();
    const added = rows('marketing_showrooms').at(-1)!;
    expect(added).toMatchObject({ name: 'Melaka', area: 'Ayer Keroh' });
    expect(rows('marketing_floorplans').at(-1)).toMatchObject({ venue_id: added.id, file_name: 'melaka.jpg' });
    expect(await mkt.look('showroom_picture', { floor_plan_of: 'Melaka' })).toMatchObject({ floor_plan_of: 'Melaka — Ayer Keroh' });
    expect(await mkt.refused('save_showroom', { name: 'melaka' })).toBe('There is already a showroom called melaka.');

    await (await mkt.propose('save_showroom', { showroom: 'Melaka', area: '' })).yes();
    expect(rows('marketing_showrooms').at(-1)).toMatchObject({ name: 'Melaka', area: '' });
    const plan = await mkt.propose('remove_from_marketing', { what: 'floor plan', which: 'KL' });
    expect(plan.shown).toContain('Floor plan: plan.jpg, of 2026-11-03 → empty');
    await plan.yes();
    expect(rows('marketing_floorplans').some((f) => f.venue_id === KL)).toBe(false);
    expect((await mkt.look('showroom_picture', { floor_plan_of: 'KL' })).refused).toMatch(/no floor plan yet/);

    expect(await mkt.refused('remove_from_marketing', { what: 'showroom', which: 'KL' })).toBe('To remove KL, first clear its 3 pieces on display.');
    expect(await mkt.refused('remove_from_marketing', { what: 'showroom', which: 'Penang' })).toBe('To remove Penang, first clear its 1 open launch request.');
    await (await mkt.propose('remove_from_marketing', { what: 'showroom', which: 'Ipoh' })).yes();
    expect(rows('marketing_showrooms').find((x) => x.id === IPOH)!.archived_at).toBeTruthy();
  });
});

describe('the launch board', () => {
  const NEW = { category: 'sofa', supplier_code: 'ZX-1', sofa_size: { length_cm: 280, width_cm: 95 }, sofa_category: 'Seater', sofa_function: 'push back' } as const;

  it('says what each request still needs', async () => {
    const mkt = await app('mkt');
    const r = await mkt.look('launch_requests', { request: 'mira' });
    expect(r.requests[0]).toMatchObject({ id: uuid(21), model: 'MIRA', stage: 'Pending Info', showroom: 'Penang', still_to_fill: ['Fabric series', 'Colour', 'Leg height', 'Price list'], length_x_width_cm: '300 × 95 cm', photo_is: 'Exact', price_list: [{ combo: '1A(LHF) + 2A(RHF)' }] });
    expect(r.brief_for_procurement).toBeUndefined();
  });

  it('takes a new product for several showrooms: one request for each, and all it needs to be saved', async () => {
    const mkt = await app('mkt');
    const to = { showrooms: [{ showroom: 'KL' }, { showroom: 'Penang' }], action: 'Add' };
    expect(await mkt.refused('add_launch_request', { category: 'sofa', ...to })).toBe('Still needed to save it: Supplier code, Sofa size, Category, Function, Photo.');
    const photo_file = await mkt.file('image/jpeg', 'zx.jpg', JPEG);
    expect(await mkt.refused('add_launch_request', { ...NEW, ...to, photo_file })).toBe('Still needed to save it: Exact / Non-exact.');
    expect(await mkt.refused('add_launch_request', { ...NEW, ...to, photo_file, photo_is: 'Exact', photo_note: 'Slimmer arms' })).toMatch(/goes with photo_is "Non-exact"/);
    const ask = await mkt.propose('add_launch_request', { ...NEW, ...to, photo_file, photo_is: 'Non-exact', photo_note: 'Slimmer arms', layout: '1A(LHF) + CNR + 2A(RHF)', seat_size: '28', model_name: 'ZEN' });
    expect(ask.shown).toContain('Request a new sofa: ZEN.');
    expect(ask.shown).toContain('Photo: empty → zx.jpg, Non-exact: Slimmer arms.');
    expect(ask.shown).toContain('Price list: empty → 1A(LHF) + CNR + 2A(RHF): no price yet.');
    expect(ask.shown).toContain('Goes to: empty → KL — Petaling Jaya, added; Penang, added.');
    expect(ask.shown).toContain('One request is filed for each showroom, so that each can arrive on its own. Still to fill in before it can be completed: Fabric series, Colour, Leg height, Price list.');
    await ask.yes();
    const [one, two] = board().slice(-2);
    expect([one!.venue_id, two!.venue_id]).toEqual([KL, PENANG]);
    for (const r of [one!, two!]) {
      expect(r).toMatchObject({ status: 'pending', supplier_code: 'ZX-1', model: 'ZEN', length_cm: 280, sofa_function: 'Push back', photo_match: 'non_exact', photo_note: 'Slimmer arms', modules: ['1A(LHF)', 'CNR', '2A(RHF)'], action: 'add', requested_by_name: 'Mei', requested_by_role: 'Marketing' });
      expect(r.photo_b64).toBeTruthy();
      expect(r.combo_rows).toMatchObject([{ modules: ['1A(LHF)', 'CNR', '2A(RHF)'], price: null }]);
      expect(r.combo_rows[0].layout).toEqual(r.layout);
    }
    expect(await mkt.refused('add_launch_request', { ...NEW, showrooms: [{ showroom: 'KL' }, { showroom: 'kl' }], action: 'Add' })).toMatch(/in the list twice/);
  });

  it('is filled in, completed, sent to Procurement and put on display in place of a piece', async () => {
    const mkt = await app('mkt');
    expect(await mkt.refused('edit_launch_request', { request: 'MIRA', complete: true })).toContain('Still needed: Fabric series, Colour, Leg height, Price list.');
    expect(await mkt.refused('arrive_launch_request', { request: 'MIRA' })).toContain('Only a request in Completed Info can arrive. MIRA still needs: Fabric series');
    const ask = await mkt.propose('edit_launch_request', {
      request: 'MIRA', fabric: 'EZ', colour: 'EZ001', leg_height: '6', combo_prices: [{ price_rm: 3990 }, { layout: '1A(LHF) + 1NA + 1A(RHF)', price_rm: 2990 }], showroom: 'KL', action: 'Replace', complete: true,
    });
    expect(ask.shown).toContain('Price list: 1A(LHF) + 2A(RHF): no price yet → 1A(LHF) + 2A(RHF): RM 3,990; 1A(LHF) + 1NA + 1A(RHF): RM 2,990.');
    // The one sofa there is the one it replaces.
    expect(ask.shown).toContain('Goes to: Penang, added → KL — Petaling Jaya, in place of BOOQIT (2+L · 24" seat · EZ Pearl · 6" legs).');
    expect(ask.shown).toContain('Stage: Pending Info → Completed Info.');
    expect((await mkt.propose('edit_launch_request', { request: 'MIRA', layout: '1A(LHF) + 1A(RHF)' })).shown).toContain('The price list has no line for this layout.');
    await ask.yes();
    expect(board()[0]).toMatchObject({ status: 'completed', venue_id: KL, action: 'replace', replace_display_id: uuid(11), photo_b64: PHOTO, combo_rows: [{ price: 3990 }, { price: 2990, modules: ['1A(LHF)', '1NA', '1A(RHF)'] }] });
    const { brief_for_procurement: brief } = await mkt.look('launch_requests', { request: 'MIRA' });
    expect(brief).toContain('Supplier code : SL-22');
    expect(brief).toContain('Action        : Replace BOOQIT');
    // A completed one stays complete: it cannot lose what it needs by the way.
    expect(await mkt.refused('edit_launch_request', { request: 'MIRA', model_name: '' })).toContain('Still needed: Model name.');

    const arrive = await mkt.propose('arrive_launch_request', { request: 'MIRA' });
    expect(arrive.shown).toMatch(/MIRA: On its way → On display at KL .*BOOQIT, .*: On display → Taken off display\./);
    await arrive.yes();
    expect(piece(uuid(11)).removed_at).toBeTruthy();
    expect(floor().at(-1)).toMatchObject({ name: 'MIRA', is_new: true });
    expect(board()).toEqual([]);
  });

  it('asks which piece is replaced when there are several, and leaves it open when there is none', async () => {
    const mkt = await app('mkt');
    rows('marketing_displays').push(display({ id: uuid(14), type: 'mattress', name: 'OTHER', size: 'King' }));
    const mattress = { category: 'mattress', supplier_code: 'MT-1', action: 'Replace' };
    expect(await mkt.refused('add_launch_request', { ...mattress, showrooms: [{ showroom: 'KL' }] })).toMatch(/Say which mattress it takes the place of at KL — Petaling Jaya: AKKA-FIRM at KL .*; OTHER at KL/);
    const ask = await mkt.propose('add_launch_request', { ...mattress, showrooms: [{ showroom: 'KL', replaces: 'OTHER' }, { showroom: 'Penang' }] });
    expect(ask.shown).toContain('KL — Petaling Jaya, in place of OTHER (King); Penang, in place of a mattress still to choose.');
    await ask.yes();
    expect(board().slice(-2).map((r) => r.replace_display_id)).toEqual([uuid(14), null]);
    expect(await mkt.refused('add_launch_request', { ...mattress, action: 'Add', showrooms: [{ showroom: 'KL', replaces: 'OTHER' }] })).toMatch(/With Add nothing is taken away/);
    expect(await mkt.refused('add_launch_request', { ...mattress, showrooms: [{ showroom: 'KL', replaces: 'OTHER' }], seat_size: '28' })).toBe('The form of a mattress has no seat size.');
  });

  it('is copied from another with its photo, all but where it goes', async () => {
    const mkt = await app('mkt');
    const ask = await mkt.propose('add_launch_request', { copy_of: 'MIRA', showrooms: [{ showroom: 'KL' }], action: 'Add', model_name: 'MIRA II' });
    expect(ask.shown).toContain('Photo: empty → mira.jpg, Exact.');
    await ask.yes();
    expect(board().at(-1)).toMatchObject({ venue_id: KL, model: 'MIRA II', supplier_code: 'SL-22', photo_b64: PHOTO, photo_match: 'exact', sofa_function: 'Fixed', length_cm: 300 });
    const gone = await mkt.propose('remove_from_marketing', { what: 'launch request', which: 'MIRA', showroom: 'Penang' });
    expect(gone.shown).toContain('Nothing changes on the showroom display.');
    await gone.yes();
    expect(board().map((r) => r.model)).toEqual(['MIRA II']);
    // Several of one name: it says which there are, and never guesses.
    await (await mkt.propose('add_launch_request', { copy_of: 'MIRA II', showrooms: [{ showroom: 'Penang' }], action: 'Add' })).yes();
    expect(await mkt.refused('edit_launch_request', { request: 'MIRA II', supplier_code: 'X' })).toMatch(/More than one launch request matches "MIRA II": MIRA II for Penang.*, MIRA II for KL/);
    await (await mkt.propose('edit_launch_request', { request: 'MIRA II', at_showroom: 'Penang', supplier_code: 'SL-23' })).yes();
    expect(board().find((r) => r.venue_id === PENANG)!.supplier_code).toBe('SL-23');
  });

  it('keeps the sofa categories and what is under each', async () => {
    const mkt = await app('mkt');
    expect(await mkt.refused('edit_launch_request', { request: 'MIRA', sofa_category: 'Bare', sofa_function: 'Fixed' })).toMatch(/no functions under Bare yet\. Add them with save_sofa_category/);
    const ask = await mkt.propose('save_sofa_category', { category: 'Seater', name: 'Seaters', add_functions: ['Sofa bed'], rename_functions: [{ from: 'Fixed', to: 'Static' }], remove_functions: ['Push back'] });
    expect(ask.shown).toBe('Change the sofa category Seater. Name: Seater → Seaters. Functions: Fixed, Push back → Static, Sofa bed. Requests already saved keep what they say.');
    expect(await ask.yes()).toMatch(/^Done\./);
    const live = rows('marketing_sofa_options').filter((o) => !o.archived_at);
    expect(live.map((o) => o.name)).toEqual(['Seaters', 'Static', 'Bare', 'Sofa bed']);
    expect(await mkt.refused('save_sofa_category', { name: 'bare' })).toBe('There is already a category called bare.');
    expect(await mkt.refused('save_sofa_category', { category: 'Bare', add_functions: ['A', 'a'] })).toBe('a is on the list twice.');
    await (await mkt.propose('save_sofa_category', { name: 'Recliner', add_functions: ['Electric'] })).yes();
    const out = await mkt.propose('remove_from_marketing', { what: 'sofa category', which: 'Seaters' });
    expect(out.shown).toContain('Seaters: Static, Sofa bed → Off the New product form.');
    await out.yes();
    expect(rows('marketing_sofa_options').filter((o) => !o.archived_at).map((o) => o.name)).toEqual(['Bare', 'Recliner', 'Electric']);
  });
});

describe('sales analysis', () => {
  const today = new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10);
  const line = (docNo: string, over: object = {}) => ({ docNo, soDate: '2026-11-10', venue: 'KL', category: 'SOFA', model: 'BOOQIT', modules: ['1A(LHF)', '2A(RHF)'], sizeCode: null, sizeLabel: null, qty: 1, totalSen: 400_000, customerId: 'c1', customerName: 'Mr Tan', city: 'Shah Alam', race: 'Chinese', age: 30, gender: 'Male', state: 'Selangor', ...over });
  const LINES = [
    line('SO-1'), line('SO-2', { soDate: '2026-12-01', modules: ['1A(LHF)', '1A(RHF)'], totalSen: 300_000, customerId: 'c2', customerName: 'Ms Aina', race: 'Malay', age: 41, gender: 'Female', state: 'Penang', city: 'George Town', venue: 'Penang' }),
    line('SO-2', { soDate: '2026-12-01', category: 'MATTRESS', model: 'AKKA-FIRM', modules: [], sizeCode: 'Q', totalSen: 200_000, customerId: 'c2', customerName: 'Ms Aina', race: 'Malay', age: 41, gender: 'Female', state: 'Penang', city: 'George Town', venue: 'Penang' }),
    line('SO-3', { soDate: '2026-12-05' }),
  ];

  it('gives the figures of each view, for the period, the showroom and the customers asked for', async () => {
    instead['GET /sales-analysis/lines'] = () => ({ lines: LINES });
    const mkt = await app('mkt');
    const all = await mkt.look('sales_analysis', { view: 'Overview' });
    expect(all).toMatchObject({ today, showroom: 'All showrooms', figures: { Customers: '2 (no earlier data)', 'Total revenue': 'RM 13,000 (no earlier data)' } });
    expect(all.period).toMatch(/^10 Nov 2026 – /);
    expect(all.figures['Gross margin']).toBeUndefined();
    expect(all.best_products[0]).toEqual({ rank: 1, product: 'BOOQIT', category: 'Sofa', units: 3, revenue: 'RM 11,000', share_of_revenue: '85%' });
    expect(all.who_bought['Race, by orders']).toContainEqual({ race: 'Chinese', count: 2, share: '67%', points_since_the_period_before: '—' });

    const some = await mkt.look('sales_analysis', { view: 'Overview', from: '2026-12-01', to: '2026-12-31', showroom: 'Penang', age: '35-44', by: 'State' });
    expect(some).toMatchObject({ period: '1 Dec 2026 – 31 Dec 2026', showroom: 'Penang', who: 'Customers aged 35–44 · 1 Dec 2026 – 31 Dec 2026' });
    expect(some.orders_of_each_category_by_state).toContainEqual({ category: 'Sofa', Selangor: '0%', Penang: '100%' });

    const one = await mkt.look('sales_analysis', { view: 'By product', product: 'booqit' });
    expect(one.one_product).toMatchObject({ product: 'BOOQIT', best_seller: 'Best seller: 3-Seater · 67% of units', best_selling_combos: [{ is: '3-Seater', compartments: '1A(LHF) + 2A(RHF)', units: 2, share: '67%' }, { is: '2-Seater', units: 1 }], units_by_showroom: { KL: 2, Penang: 1 } });
    expect(one.one_product.monthly_units.slice(0, 2)).toEqual(['Nov 2026: 1', 'Dec 2026: 2']);
    expect((await mkt.look('sales_analysis', { view: 'By product', category: 'Bedframe' })).note).toBe('No bed frame was sold in this period.');

    const who = await mkt.look('sales_analysis', { view: 'Customers', by: 'Gender', sort: 'Spent most' });
    expect(who).toMatchObject({ customers: 2, all: { customers: 2, revenue: 'RM 13,000', average_order: 'RM 4,333' } });
    expect(who.spend_by_gender).toEqual([{ gender: 'Male', customers: 1, revenue: 'RM 8,000', average_order: 'RM 4,000' }, { gender: 'Female', customers: 1, revenue: 'RM 5,000', average_order: 'RM 5,000' }]);
    expect(who.list[0]).toEqual({ name: 'Mr Tan', returning: 'Yes', race: 'Chinese', age: '25–34', gender: 'Male', place: 'Shah Alam, Selangor', orders: 2, spent: 'RM 8,000', last_order: '5 Dec 2026' });
  });

  it('shows the margin only where Houzs sends it, and counts test orders only when asked', async () => {
    const urls: string[] = [];
    instead['GET /sales-analysis/lines'] = (_body, url) => { urls.push(url.search); return { lines: LINES.map((l, i) => ({ ...l, marginSen: i === 2 ? null : l.totalSen * 0.4 })) }; };
    const boss = await app('boss');
    const r = await boss.look('sales_analysis', { view: 'Overview', include_test_orders: true });
    expect(r.figures['Gross margin']).toMatch(/^40\.0% /);
    expect(r.margin_note).toBe('Gross margin leaves out RM 2,000 of sales that have no cost recorded yet.');
    expect((await boss.look('sales_analysis', { view: 'By product' })).one_product.figures['Gross margin']).toBe('40.0%');
    expect(urls).toEqual(['?includeTest=true', '']);
  });

  it('says what does not go together, and that Houzs stopped sending', async () => {
    instead['GET /sales-analysis/lines'] = () => ({ lines: LINES });
    const mkt = await app('mkt');
    const refused = async (args: object) => (await mkt.look('sales_analysis', args)).refused as string;
    expect(await refused({ view: 'By product', race: 'Malay' })).toMatch(/not narrowed by customer/);
    expect(await refused({ view: 'Customers', product: 'BOOQIT' })).toMatch(/goes with the view By product/);
    expect(await refused({ view: 'Overview', period: 'This month', from: '2026-12-01' })).toMatch(/Not both/);
    expect(await refused({ view: 'Overview', showroom: 'Ipoh' })).toMatch(/No showroom with orders matches "Ipoh"\. There are: KL, Penang/);
    instead['GET /sales-analysis/lines'] = () => Response.json({ error: 'not_found' }, { status: 404 });
    expect(await refused({ view: 'Overview' })).toMatch(/no longer sends the sales figures/);
    instead['GET /sales-analysis/lines'] = () => Response.json({ error: 'forbidden' }, { status: 403 });
    expect(await refused({ view: 'Overview' })).toMatch(/may not do that in Houzs/);
  });
});
