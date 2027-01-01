// "In real homes": photos of sofas in the homes of customers. Which there are, by shape and by colour;
// the nearest where there is none of both; and what is said beside a photo. Every screen, the link and
// the PDF ask here. Among equals the order is Marketing's, as Marketing View gives them, never ours.

import type { HomeFacts, StoryHome } from './story-model';

const said = (s: string | undefined): string => s?.trim() ?? '';
/** "EM-05 Rosewood": the code stands before a name that came without a number, or two fabrics with a Sand
 *  could not be told apart. A name that has a number is told as it came: the showroom's card says "HOME-01
 *  Cream" (owner 2026-12-03), and BROWNIE-01 is only what the supplier calls it. */
export function colourName(f: Pick<HomeFacts, 'fabricCode' | 'colour'>): string {
  const [code, name] = [said(f.fabricCode), said(f.colour)];
  return !code || /\d/.test(name) ? name : `${code} ${name}`.trim();
}
/** "Rosewood", without the number before it. */
export const colourWord = (name: string): string => name.replace(/^\S*\d\S*\s*/, '').trim();
export const colourOf = (h: StoryHome): string => colourName(h.facts ?? {});

/* Two photos are of one colour when its name is the same. Not when its code is: a series can be numbered
   anew, and BROWNIE-06 was Forest before it was Caramel. */
const colourId = (h: StoryHome): string => colourOf(h).toLowerCase();
const shapeId = (h: StoryHome): string => said(h.facts?.shape).toLowerCase();

/* ── what there is to choose ──────────────────────────────────────────────── */

export interface HomeChoice { id: string; name: string; count: number }
/** In the order the photos stand. None where every photo is of the same one: there is nothing to choose. */
function choices(homes: readonly StoryHome[], idOf: (h: StoryHome) => string, nameOf: (h: StoryHome) => string): HomeChoice[] {
  const by = new Map<string, HomeChoice>();
  for (const h of homes) {
    const id = idOf(h);
    const had = by.get(id);
    if (had) had.count += 1; else if (id) by.set(id, { id, name: nameOf(h), count: 1 });
  }
  const list = [...by.values()];
  return list.length === 1 && list[0]!.count === homes.length ? [] : list;
}
export const shapesOf = (homes: readonly StoryHome[]): HomeChoice[] => choices(homes, shapeId, (h) => said(h.facts?.shape));
export const coloursOf = (homes: readonly StoryHome[]): HomeChoice[] => choices(homes, colourId, colourOf);

/* ── what was chosen ──────────────────────────────────────────────────────── */

/** '' is All. */
export interface HomePick { shape: string; colour: string }
export const EVERY_HOME: HomePick = { shape: '', colour: '' };

/** "EM" of EM-05: the colours of one fabric series share it. */
const fabricOf = (h: StoryHome): string => said(h.facts?.fabricCode).replace(/[\s-]*\d+[a-z]?$/i, '').toLowerCase();
/** "rosewood" of EM-05 Rosewood. */
const wordOf = (h: StoryHome): string => colourWord(said(h.facts?.colour)).toLowerCase();

export interface HomesShown { homes: StoryHome[]; /** Said beside a photo that is not of what was asked for; '' beside one that is. */ note: (h: StoryHome) => string }
/** The photos of that shape and colour. Where there is none of both the shape is kept, and the nearest
 *  colour comes first (owner 2027-01-01): of the same fabric series, then of the same name, then as they
 *  stand. No fabric has a colour value to compare by. */
export function homesFor(homes: readonly StoryHome[], pick: HomePick): HomesShown {
  // One that was taken down meanwhile may have been the last of what was chosen.
  const ofShape = homes.filter((h) => shapeId(h) === pick.shape);
  const ofColour = homes.filter((h) => colourId(h) === pick.colour);
  const shaped = pick.shape && ofShape.length ? ofShape : [...homes];
  const asked = pick.colour ? ofColour[0] : undefined;
  const both = asked ? shaped.filter((h) => ofColour.includes(h)) : shaped;
  if (!asked || both.length) return { homes: both, note: () => '' };
  const isOf = (of: (h: StoryHome) => string, h: StoryHome): boolean => !!of(h) && of(h) === of(asked);
  const far = (h: StoryHome): number => (isOf(fabricOf, h) ? 0 : isOf(wordOf, h) ? 1 : 2);
  return {
    homes: shaped.sort((a, b) => far(a) - far(b)),
    note: (h) => `No ${said(shaped[0]?.facts?.shape)} in ${colourOf(asked)} yet.${colourOf(h) ? ` This home has ${colourOf(h)}.` : ''}`,
  };
}

/* ── what is said beside a photo ──────────────────────────────────────────── */

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** 28″, or 24″ / 28″. Nothing for a sofa made in one size. */
const seat = (size: string): string => size.split('/').flatMap((s) => /^\s*(\d+(?:\.\d+)?)/.exec(s)?.[1] ?? []).map((n) => `${n}″`).join(' / ');
const month = (at: string): string => { const [, y, m] = /^(\d{4})-(\d\d)$/.exec(at) ?? []; return MONTHS[Number(m) - 1] ? `${MONTHS[Number(m) - 1]} ${y}` : ''; };

/** What is known of it, in this order. What is not known is not there. */
export function homeRows(h: StoryHome): Array<[string, string]> {
  const f = h.facts ?? {};
  const rows: Array<[string, string]> = [
    ['Layout', said(f.layout) || h.lay.trim()],
    ['Seat size', seat(said(f.seatSize))],
    ['Colour', colourOf(h)],
    ['Home', [said(f.homeType).replace(/^other$/i, ''), said(f.town) || h.area.trim()].filter(Boolean).join(', ')],
    ['Delivered', month(said(f.deliveredMonth))],
  ];
  return rows.filter(([, v]) => v);
}
/** The same in one line. */
export const homeCaption = (h: StoryHome): string => homeRows(h).map(([, v]) => v).join(', ');

/** A home as a link or a PDF may tell of it, since both are passed on: the sofa, and whether it is a condo
 *  or a house. Never which town or when, by which someone could be found (owner 2027-01-01). Only what is
 *  named here leaves, so nothing added later does by itself. */
export function forCustomers({ id, no, photo, lay, say, ok, facts }: StoryHome): StoryHome {
  const { layout, shape, seatSize, fabricCode, colour, homeType } = facts ?? {};
  return { id, no, photo, lay, say, ok, area: '', okBy: null, okAt: null, ...(facts ? { facts: { layout, shape, seatSize, fabricCode, colour, homeType } } : {}) };
}
