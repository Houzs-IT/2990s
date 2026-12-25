// What is on the floor at each showroom, and the new products on their way: Marketing › Showroom display and
// Product launching, for the AI Connector.

import { z } from 'zod';
import { MARKETING, Refusal, change, changed, filled, opensMarketing, pick, read, sent, type Tool } from './kit';

interface Display {
  id: string; venueId: string; type: string; name: string; code: string; isNew: boolean; fabric: string; colour: string; leg: string; seat: string; modules: string[];
  size: string; height: string; divan: string; gap: string; qty: number; lengthCm: number | null; widthCm: number | null; sofaCategory: string; sofaFunction: string;
  remarks: string; createdAt: string; createdByName: string | null;
}
interface Launch extends Omit<Display, 'name' | 'code' | 'isNew' | 'qty' | 'remarks' | 'createdByName'> {
  status: string; supplierCode: string; model: string; action: string; replaceId: string | null; by: string; photoAt: string | null;
}
interface Showroom { id: string; name: string; area: string }
interface Floor { showrooms: Showroom[]; displays: Display[]; requests: Launch[] }

const built = (d: Display | Launch): Record<string, unknown> => ({
  components: d.modules.join(' + '), fabric: d.fabric, colour: d.colour, leg: d.leg, seat: d.seat, size: d.size, height: d.height, divan: d.divan, gap: d.gap,
  length_x_width_cm: d.lengthCm && d.widthCm ? `${d.lengthCm} x ${d.widthCm}` : '', sofa_category: d.sofaCategory, sofa_function: d.sofaFunction,
});
const showroomArg = z.string().trim().min(1).max(80).optional().describe('Only this showroom. Leave out for all');
/** The showroom asked for, or none asked. */
const at = (f: Floor, asked: string | undefined): Showroom | null => (asked ? pick(f.showrooms, asked, (s) => [s.name, s.id], 'showroom') : null);

export const SHOWROOM_TOOLS: Tool[] = [
  read({
    name: 'showroom_displays', title: 'See what is on display', area: 'Showrooms and launches', who: MARKETING, may: opensMarketing,
    about: 'Every piece on the floor at each showroom: layout, fabric, colour, size, quantity and remarks.',
    args: {
      showroom: showroomArg,
      category: z.enum(['sofa', 'mattress', 'bedframe', 'accessory']).optional(),
      search: z.string().trim().max(100).optional().describe('Part of a name, code, fabric or colour'),
    },
    run: async (k, a) => {
      const f = await k.get<Floor>('/marketing/state');
      const only = at(f, a.showroom);
      const q = a.search?.toLowerCase();
      const found = f.displays.filter((d) => (!only || d.venueId === only.id) && (!a.category || d.type === a.category)
        && (!q || `${d.name} ${d.code} ${d.fabric} ${d.colour}`.toLowerCase().includes(q)));
      return {
        total: found.length,
        showrooms: (only ? [only] : f.showrooms).map((s) => ({
          showroom: s.name, area: s.area,
          on_display: found.filter((d) => d.venueId === s.id).map((d) => filled({
            id: d.id, category: d.type, name: d.name, code: d.code, ...built(d), quantity: d.qty, new_product: d.isNew || '', remarks: d.remarks, since: d.createdAt.slice(0, 10), added_by: d.createdByName,
          })),
        })),
      };
    },
  }),
  read({
    name: 'launch_requests', title: 'See the launch board', area: 'Showrooms and launches', who: MARKETING, may: opensMarketing,
    about: 'New products on their way to a showroom, and whether each one\'s information is complete.',
    args: { showroom: showroomArg, stage: z.enum(['Pending Info', 'Completed Info']).optional() },
    run: async (k, a) => {
      const f = await k.get<Floor>('/marketing/state');
      const only = at(f, a.showroom);
      const stage = (r: Launch) => (r.status === 'completed' ? 'Completed Info' : 'Pending Info');
      const found = f.requests.filter((r) => (!only || r.venueId === only.id) && (!a.stage || stage(r) === a.stage));
      return {
        total: found.length,
        requests: found.map((r) => filled({
          model: r.model, supplier_code: r.supplierCode, category: r.type, stage: stage(r), showroom: f.showrooms.find((s) => s.id === r.venueId)?.name,
          takes_the_place_of: r.action === 'replace' ? f.displays.find((d) => d.id === r.replaceId)?.name ?? 'Not chosen yet' : '',
          ...built(r), has_photo: !!r.photoAt, asked_by: r.by, asked_on: r.createdAt.slice(0, 10),
        })),
      };
    },
  }),
  change({
    name: 'edit_display', title: 'Change a display\'s remarks or quantity', area: 'Showrooms and launches', who: MARKETING, may: opensMarketing,
    about: 'Updates the remarks or the quantity of one piece on a showroom floor.',
    args: {
      display_id: z.string().uuid().describe('The id showroom_displays gives'),
      remarks: z.string().trim().max(1000).optional(), quantity: z.number().int().min(1).max(999).optional(),
    },
    plan: async (k, a) => {
      const f = await k.get<Floor>('/marketing/state');
      const d = f.displays.find((x) => x.id === a.display_id);
      if (!d) throw new Refusal('This piece is no longer on display.');
      const lines = changed([{ what: 'Remarks', from: d.remarks, to: a.remarks ?? d.remarks }, { what: 'Quantity', from: String(d.qty), to: String(a.quantity ?? d.qty) }]);
      if (!lines.length) throw new Refusal('Nothing to change: it already says this.');
      return {
        title: `Change ${d.name} on display at ${f.showrooms.find((s) => s.id === d.venueId)?.name ?? 'a showroom'}`, lines,
        calls: [{ method: 'PATCH', path: `/marketing/displays/${d.id}`, body: sent({ remarks: a.remarks, qty: a.quantity }) }],
      };
    },
  }),
];
