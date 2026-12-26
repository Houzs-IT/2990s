// ----------------------------------------------------------------------------
// What an order is filled in from, for the AI Connector: the choices of the order form,
// venues, postcodes and which warehouse delivers where (the POS's Sales Order Maintenance).
// ----------------------------------------------------------------------------

import { GENDER_OPTIONS, RACE_OPTIONS } from '@2990s/shared';
import { isCorePaymentMethodRow } from '@2990s/shared/payment-methods';
import { z } from 'zod';
import { EVERYONE, MAINTAIN, Refusal, anyone, change, changed, filled, inTens, mustChange, myr, name, onOff, opensMaintain, pick, read, same, sent, words, type Call, type Kit, type Tool } from './kit';

/* ── reading them ─────────────────────────────────────────────────────────── */

export const LISTS = {
  'Customer types': 'customer_type', 'Building types': 'building_type', Relationships: 'relationship', 'Payment methods': 'payment_method', Banks: 'payment_merchant',
  'Bank transfer types': 'online_type', 'Installment plans': 'installment_plan', 'Venue names': 'venue',
} as const;
type ListName = keyof typeof LISTS;
const LIST_NAMES = Object.keys(LISTS) as [ListName, ...ListName[]];
export interface FormOption { id: string; category: string; value: string; label: string; sortOrder: number; active: boolean }
const optionsOf = async (k: Kit, offToo = false): Promise<Partial<Record<string, FormOption[]>>> =>
  (await k.houzs<{ options?: Partial<Record<string, FormOption[]>> }>(`/so-dropdown-options${offToo ? '?includeInactive=1' : ''}`)).options ?? {};
/** The choices of one list that are switched on. */
export const choices = async (k: Kit, category: (typeof LISTS)[ListName]): Promise<FormOption[]> => ((await optionsOf(k))[category] ?? []).filter((o) => o.active);
/** One of a list's choices, as an order stores it. */
export async function choiceOf(k: Kit, category: (typeof LISTS)[ListName], asked: string, what: string): Promise<string> {
  return pick(await choices(k, category), asked, (o) => [o.label, o.value], what).value;
}

export interface Venue { id: string; name: string; address: string | null; active: boolean }
export const venues = async (k: Kit, offToo = false): Promise<Venue[]> => (await k.houzs<{ venues?: Venue[] }>(`/venues${offToo ? '?active=false' : ''}`)).venues ?? [];
export interface Seller { id: string; name: string; staffCode?: string | null; active?: boolean }
export const sellers = async (k: Kit): Promise<Seller[]> => ((await k.houzs<{ staff?: Seller[] }>('/staff/pickable?onlySales=1')).staff ?? []).filter((s) => s.active !== false);
export interface OrderAddon { id: string; label: string; description: string | null; kind: 'qty' | 'floors_items' | 'flat'; price: number; perFloorItem: number | null; unit: string | null; enabled: boolean; showAtHandover?: boolean; sortOrder: number }
export const orderAddons = async (k: Kit): Promise<OrderAddon[]> => (await k.houzs<{ addons?: OrderAddon[] }>('/addons')).addons ?? [];
export interface DeliveryFees { baseFee: number; crossCategoryFee: number; mattressBedframeLeadDays: number; sofaLeadDays: number }
export const deliveryFees = (k: Kit): Promise<DeliveryFees> => k.houzs<DeliveryFees>('/delivery-fees');

export interface Locality { id: string; postcode: string; city: string; state: string; stateCode: string; country: string; warehouseId: string | null }
export const localities = async (k: Kit): Promise<Locality[]> => (await k.houzs<{ localities?: Locality[] }>('/localities')).localities ?? [];
/** A postcode, city and state that belong together, filled in from the ones given. The POS only offers such sets. */
export async function placeOf(k: Kit, was: { postcode: string; city: string; state: string }, to: { postcode?: string; city?: string; state?: string }): Promise<{ postcode: string; city: string; state: string }> {
  if (to.postcode === undefined && to.city === undefined && to.state === undefined) return was;
  const all = await localities(k);
  const fits = all.filter((l) => (to.postcode === undefined || l.postcode === to.postcode) && (to.city === undefined || same(l.city, to.city)) && (to.state === undefined || same(l.state, to.state)));
  if (!fits.length) {
    const near = to.postcode ? all.filter((l) => l.postcode === to.postcode) : [];
    throw new Refusal(near.length ? `Postcode ${to.postcode} is ${[...new Set(near.map((l) => `${l.city}, ${l.state}`))].join(' or ')}.` : `${[to.postcode, to.city, to.state].filter(Boolean).join(', ')} is not in the list of postcodes. Check it with the customer.`);
  }
  const one = (values: string[], what: string, keep: string): string => {
    const set = [...new Set(values)];
    if (set.length === 1) return set[0]!;
    if (set.includes(keep)) return keep;
    throw new Refusal(`That fits more than one ${what}: ${set.slice(0, 12).join(', ')}. Say which.`);
  };
  const state = one(fits.map((l) => l.state), 'state', was.state);
  const city = one(fits.filter((l) => l.state === state).map((l) => l.city), 'city', was.city);
  return { state, city, postcode: to.postcode ?? one(fits.filter((l) => l.state === state && l.city === city).map((l) => l.postcode), 'postcode', was.postcode) };
}
interface Warehouse { id: string; code: string; name: string; is_active?: boolean }
interface StateWarehouse { state: string; warehouseId: string | null; notes: string | null; warehouse: { name: string } | null }
const warehouses = async (k: Kit): Promise<Warehouse[]> => (await k.houzs<{ warehouses?: Warehouse[] }>('/inventory/warehouses')).warehouses ?? [];
const stateWarehouses = async (k: Kit): Promise<StateWarehouse[]> => (await k.houzs<{ mappings?: StateWarehouse[] }>('/state-warehouse-mappings')).mappings ?? [];

/* ── the tools ────────────────────────────────────────────────────────────── */

const listArg = z.enum(LIST_NAMES);
const pickOption = async (k: Kit, list: ListName, asked: string): Promise<{ option: FormOption; all: FormOption[] }> => {
  const all = (await optionsOf(k, true))[LISTS[list]] ?? [];
  return { all, option: pick(all, asked, (o) => [o.label, o.value], `choice in ${list}`) };
};
/** The postcodes are one table for both companies in Houzs, with their warehouse for a city. */
const SHARED = 'Houzs uses the same list of postcodes, so it changes there too.';
const placesArg = { city: words(100).optional(), state: words(100).optional() };

export const LIST_TOOLS: Tool[] = [
  read({
    name: 'order_form_lists', title: 'See the order form\'s choices', area: 'Order form lists', who: EVERYONE, may: anyone,
    about: 'Everything an order is filled in from: customer types, building types, relationships, banks, installment plans, venues, order add-ons with their price, delivery fees and salespeople.',
    args: {},
    run: async (k) => {
      const keeps = opensMaintain(k.caller);
      const [options, places, addons, fees, staff] = await Promise.all([optionsOf(k, keeps), venues(k, keeps), orderAddons(k), deliveryFees(k), sellers(k)]);
      return filled({
        ...Object.fromEntries(LIST_NAMES.map((l) => [l.toLowerCase().replace(/ /g, '_'), (options[LISTS[l]] ?? []).map((o) => `${o.label}${o.active ? '' : ' (off)'}`)])),
        races: RACE_OPTIONS, genders: GENDER_OPTIONS,
        venues: places.map((v) => filled({ name: v.name, address: v.address, off: v.active ? '' : 'Off' })),
        order_add_ons: addons.filter((a) => a.enabled && a.showAtHandover).map((a) => filled({
          name: a.label, about: a.description, price: a.kind === 'floors_items' ? `${myr(a.perFloorItem)} for each item and each floor above the second` : a.kind === 'flat' ? `${myr(a.price)} once` : `${myr(a.price)} for each ${a.unit && !/^\d+$/.test(a.unit) ? a.unit : 'piece'}`,
        })),
        delivery: { fee: myr(fees.baseFee), second_order_of_another_category: myr(fees.crossCategoryFee), days_needed_for_a_sofa: fees.sofaLeadDays, days_needed_for_a_mattress_or_bedframe: fees.mattressBedframeLeadDays },
        salespeople: staff.map((s) => s.name),
      });
    },
  }),
  change({
    name: 'add_form_choice', title: 'Add a choice to an order form list', area: 'Order form lists', who: MAINTAIN, may: opensMaintain,
    about: 'Adds a choice to one of the order form\'s lists, such as a bank or a building type.',
    args: { list: listArg, name: name('What people see', 120), stored_as: words(120, 'What orders keep, if it differs from the name').optional() },
    plan: async (k, a) => {
      if (a.list === 'Payment methods') throw new Refusal('Payment methods are fixed: they are wired into orders, so none can be added. A bank or an installment plan can.');
      const all = (await optionsOf(k, true))[LISTS[a.list]] ?? [];
      const value = a.stored_as || a.name;
      const twin = all.find((o) => same(o.label, a.name) || same(o.value, value));
      if (twin) throw new Refusal(`${a.list} already has ${twin.label}${twin.active ? '' : '. It is switched off: switch it on with edit_form_choice'}.`);
      return {
        title: `Add ${a.name} to ${a.list}`, lines: changed([{ what: 'Name', from: '', to: a.name }, { what: 'Stored as', from: '', to: value === a.name ? '' : value }]),
        calls: [{ to: 'houzs', method: 'POST', path: '/so-dropdown-options', body: { category: LISTS[a.list], value, label: a.name, sortOrder: all.reduce((n, o) => Math.max(n, o.sortOrder), 0) + 1 } }],
      };
    },
  }),
  change({
    name: 'edit_form_choice', title: 'Edit a choice of an order form list', area: 'Order form lists', who: MAINTAIN, may: opensMaintain,
    about: 'Renames or moves a choice of one of the order form\'s lists, or switches it on or off.',
    hint: 'Orders already placed keep the words they were placed with.',
    args: {
      list: listArg, choice: name('The choice as it is now', 120), new_name: name('What people see', 120).optional(), stored_as: words(120, 'What new orders keep').optional(),
      position: z.number().int().min(0).max(999).optional().describe('Lower comes first'), on: z.boolean().optional(),
    },
    plan: async (k, a) => {
      const { option: o } = await pickOption(k, a.list, a.choice);
      if (o.category === 'payment_method' && ((a.stored_as && a.stored_as !== o.value) || (a.on === false && isCorePaymentMethodRow(o.category, o.value)))) {
        throw new Refusal('Payment methods are wired into orders: one can be renamed or moved, but not switched off or stored as something else.');
      }
      const patch = sent({ label: a.new_name, value: a.stored_as || undefined, sortOrder: a.position, active: a.on });
      return {
        title: `Edit ${o.label} in ${a.list}`,
        lines: mustChange([
          { what: 'Name', from: o.label, to: a.new_name ?? o.label }, { what: 'Stored as', from: o.value, to: a.stored_as || o.value },
          { what: 'Position', from: String(o.sortOrder), to: String(a.position ?? o.sortOrder) }, { what: 'Switched', from: onOff(o.active), to: onOff(a.on ?? o.active) },
        ]),
        calls: [{ to: 'houzs', method: 'PATCH', path: `/so-dropdown-options/${o.id}`, body: patch }],
      };
    },
  }),
  change({
    name: 'delete_form_choice', title: 'Delete a choice of an order form list', area: 'Order form lists', who: MAINTAIN, may: opensMaintain, removes: true,
    about: 'Takes a choice off one of the order form\'s lists for good. To hide it for now, switch it off with edit_form_choice.',
    args: { list: listArg, choice: name('The choice', 120) },
    plan: async (k, a) => {
      if (a.list === 'Payment methods') throw new Refusal('Payment methods are fixed: none can be deleted.');
      const { option: o } = await pickOption(k, a.list, a.choice);
      return { title: `Delete ${o.label} from ${a.list}`, lines: [{ what: a.list, from: o.label, to: '' }], note: 'Orders already placed with it stay as they are.', calls: [{ to: 'houzs', method: 'DELETE', path: `/so-dropdown-options/${o.id}` }] };
    },
  }),

  change({
    name: 'add_venue', title: 'Add a venue', area: 'Order form lists', who: MAINTAIN, may: opensMaintain,
    about: 'Adds a showroom or a roadshow venue that an order can be placed at.',
    args: { name: name('The venue'), address: words(500).optional() },
    plan: async (k, a) => {
      const twin = (await venues(k, true)).find((v) => same(v.name, a.name));
      if (twin?.active) throw new Refusal(`There is already a venue called ${twin.name}.`);
      return {
        title: `${twin ? 'Bring back' : 'Add'} the venue ${twin?.name ?? a.name}`, lines: changed([{ what: 'Venue', from: '', to: twin?.name ?? a.name }, { what: 'Address', from: twin?.address ?? '', to: a.address ?? twin?.address ?? '' }]),
        calls: [{ to: 'houzs', method: 'POST', path: '/venues', body: { name: a.name, address: a.address || null } }],
      };
    },
  }),
  change({
    name: 'edit_venue', title: 'Edit a venue', area: 'Order form lists', who: MAINTAIN, may: opensMaintain,
    about: 'Renames a venue, changes its address, or switches it on or off. Orders placed there stay as they are.',
    args: { venue: name('The venue as it is now'), new_name: name('The new name').optional(), address: words(500).optional(), on: z.boolean().optional().describe('false hides it from the order form') },
    plan: async (k, a) => {
      const all = await venues(k, true);
      const v = pick(all, a.venue, (x) => [x.name], 'venue');
      if (a.new_name && all.some((x) => x.id !== v.id && same(x.name, a.new_name!))) throw new Refusal(`There is already a venue called ${a.new_name}.`);
      const next = { name: a.new_name ?? v.name, address: a.address ?? v.address ?? '', active: a.on ?? v.active };
      return {
        title: `Edit the venue ${v.name}`, lines: mustChange([{ what: 'Name', from: v.name, to: next.name }, { what: 'Address', from: v.address ?? '', to: next.address }, { what: 'Switched', from: onOff(v.active), to: onOff(next.active) }]),
        calls: [{ to: 'houzs', method: 'PATCH', path: `/venues/${v.id}`, body: { ...next, address: next.address || null } }],
      };
    },
  }),

  read({
    name: 'find_postcodes', title: 'Look up postcodes', area: 'Order form lists', who: EVERYONE, may: anyone,
    about: 'The cities and postcodes an address can have, and the warehouse that delivers there.',
    hint: 'Give a postcode, a city or a state. With none it lists the states.',
    args: { postcode: words(10).optional(), ...placesArg },
    run: async (k, a) => {
      const [all, byState, houses] = await Promise.all([localities(k), stateWarehouses(k), opensMaintain(k.caller) ? warehouses(k) : []]);
      const state = (s: string) => byState.find((m) => same(m.state, s));
      if (!a.postcode && !a.city && !a.state) {
        return { states: [...new Set(all.map((l) => l.state))].sort().map((s) => filled({ state: s, country: all.find((l) => l.state === s)!.country, postcodes: all.filter((l) => l.state === s).length, warehouse: state(s)?.warehouse?.name, note: state(s)?.notes })) };
      }
      const found = all.filter((l) => (!a.postcode || l.postcode.startsWith(a.postcode)) && (!a.city || l.city.toLowerCase().includes(a.city.toLowerCase())) && (!a.state || same(l.state, a.state)));
      return {
        total: found.length, ...(found.length > 200 ? { note: 'Only the first 200 are here. Narrow it down.' } : {}),
        postcodes: found.slice(0, 200).map((l) => filled({ postcode: l.postcode, city: l.city, state: l.state, warehouse: l.warehouseId ? houses.find((h) => h.id === l.warehouseId)?.name : state(l.state)?.warehouse?.name })),
      };
    },
  }),
  change({
    name: 'add_postcode', title: 'Add a postcode', area: 'Order form lists', who: MAINTAIN, may: opensMaintain,
    about: 'Adds a postcode with its city and state, so that an address can be filled in with it.',
    args: { postcode: name('The postcode', 10), city: name('The city', 100), state: name('The state', 100), state_code: words(10, 'Only for a state that is not in the list yet, e.g. SGR').optional(), country: words(60, 'Malaysia if left out').optional() },
    plan: async (k, a) => {
      const all = await localities(k);
      const known = all.find((l) => same(l.state, a.state));
      const row = { postcode: a.postcode, city: all.find((l) => same(l.city, a.city) && same(l.state, a.state))?.city ?? a.city, state: known?.state ?? a.state, stateCode: known?.stateCode ?? (a.state_code ?? '').toUpperCase(), country: known?.country ?? (a.country || 'Malaysia') };
      if (all.some((l) => l.postcode === row.postcode && l.city === row.city && l.state === row.state)) throw new Refusal(`${row.postcode} ${row.city}, ${row.state} is in the list already.`);
      if (!row.stateCode) throw new Refusal(`${a.state} is not in the list yet. Say its short code too, in state_code.`);
      return { title: `Add the postcode ${row.postcode}`, lines: [{ what: 'Postcode', from: '', to: `${row.postcode} ${row.city}, ${row.state}${known ? '' : ` (${row.stateCode}), ${row.country}`}` }], note: SHARED, calls: [{ to: 'houzs', method: 'POST', path: '/localities', body: row }] };
    },
  }),
  change({
    name: 'delete_postcode', title: 'Delete a postcode', area: 'Order form lists', who: MAINTAIN, may: opensMaintain, removes: true,
    about: 'Takes a postcode off the list an address is chosen from.',
    args: { postcode: name('The postcode', 10), ...placesArg },
    plan: async (k, a) => {
      const found = (await localities(k)).filter((l) => l.postcode === a.postcode && (!a.city || same(l.city, a.city)) && (!a.state || same(l.state, a.state)));
      if (!found.length) throw new Refusal(`${a.postcode} is not in the list.`);
      if (found.length > 1) throw new Refusal(`${a.postcode} is in the list more than once: ${found.map((l) => `${l.city}, ${l.state}`).join('; ')}. Say which city.`);
      const l = found[0]!;
      return { title: `Delete the postcode ${l.postcode}`, lines: [{ what: 'Postcode', from: `${l.postcode} ${l.city}, ${l.state}`, to: '' }], note: SHARED, calls: [{ to: 'houzs', method: 'DELETE', path: `/localities/${l.id}` }] };
    },
  }),
  change({
    name: 'set_delivery_warehouse', title: 'Set which warehouse delivers to a place', area: 'Order form lists', who: MAINTAIN, may: opensMaintain,
    about: 'Chooses the warehouse that delivers to a state, or to one city of it.',
    args: { state: name('The state', 100), city: words(100, 'Only this city').optional(), warehouse: words(120, 'The warehouse, or "none"').optional(), note: words(500, 'A note on the state').optional() },
    plan: async (k, a) => {
      const [all, houses, byState] = await Promise.all([localities(k), warehouses(k), stateWarehouses(k)]);
      const state = pick([...new Set(all.map((l) => l.state))], a.state, (s) => [s], 'state');
      const none = !a.warehouse || /^none$/i.test(a.warehouse);
      const to = none ? null : pick(houses.filter((h) => h.is_active !== false), a.warehouse!, (h) => [h.name, h.code], 'warehouse');
      const nameOf = (id: string | null | undefined): string => (id ? houses.find((h) => h.id === id)?.name ?? 'another warehouse' : '');
      if (a.city) {
        if (!a.warehouse) throw new Refusal('Say which warehouse, or "none".');
        const city = pick([...new Set(all.filter((l) => l.state === state).map((l) => l.city))], a.city, (c) => [c], `city in ${state}`);
        const rows = all.filter((l) => l.state === state && l.city === city);
        const now = [...new Set(rows.map((l) => nameOf(l.warehouseId) || 'the state\'s'))].join(', ');
        const moving = rows.filter((l) => (l.warehouseId ?? null) !== (to?.id ?? null));
        return {
          title: `Set the warehouse for ${city}, ${state}`, lines: mustChange([{ what: `Warehouse for ${city} (${rows.length} postcodes)`, from: now, to: to?.name ?? 'the state\'s' }]),
          note: SHARED,
          run: (d) => inTens(d, moving, 'postcodes', (l) => d.send({ to: 'houzs', method: 'PATCH', path: `/localities/${l.id}`, body: { warehouseId: to?.id ?? '' } })),
        };
      }
      const now = byState.find((m) => m.state === state);
      const next = { warehouseId: a.warehouse ? to?.id ?? null : now?.warehouseId ?? null, notes: a.note ?? now?.notes ?? null };
      const call: Call = next.warehouseId || next.notes
        ? { to: 'houzs', method: 'PUT', path: `/state-warehouse-mappings/${encodeURIComponent(state)}`, body: { ...next, notes: next.notes || null } }
        : { to: 'houzs', method: 'DELETE', path: `/state-warehouse-mappings/${encodeURIComponent(state)}` };
      return { title: `Set the warehouse for ${state}`, lines: mustChange([{ what: 'Warehouse', from: nameOf(now?.warehouseId), to: nameOf(next.warehouseId) }, { what: 'Note', from: now?.notes ?? '', to: next.notes ?? '' }]), calls: [call] };
    },
  }),
  change({
    name: 'move_state', title: 'Move a state to another country', area: 'Order form lists', who: MAINTAIN, may: opensMaintain,
    about: 'Puts every postcode of a state under another country.',
    args: { state: name('The state', 100), to_country: name('The country', 60) },
    plan: async (k, a) => {
      const all = await localities(k);
      const state = pick([...new Set(all.map((l) => l.state))], a.state, (s) => [s], 'state');
      const rows = all.filter((l) => l.state === state);
      const moving = rows.filter((l) => l.country !== a.to_country);
      return {
        title: `Move ${state} to ${a.to_country}`, lines: mustChange([{ what: `Country of ${state} (${rows.length} postcodes)`, from: [...new Set(rows.map((l) => l.country))].join(', '), to: a.to_country }]),
        note: SHARED,
        run: (d) => inTens(d, moving, 'postcodes', (l) => d.send({ to: 'houzs', method: 'PATCH', path: `/localities/${l.id}`, body: { country: a.to_country } })),
      };
    },
  }),
];
