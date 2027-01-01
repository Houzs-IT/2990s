// What the practice version is told as Marketing View tells the live one, once that writes the stories
// (see product-stories.ts for how to turn it on): NORDA has a story and customers' homes, BOOQIT its
// homes alone, LINEA a story of its own price. The homes are drawn and everybody in them is made up.
//
//   localStorage['2990:simulation:taken-down'] = 'n1,n2'
//     those homes were taken down a moment ago: they leave an open screen within half a minute.

import type { HomeFacts, StoryHome, StoryItem } from '@2990s/shared/pos/story-model';
import { drawnHome, type Drawn } from './drawn-homes';

const SAND = '#c9b28d', STONE = '#8c9291', PEARL = '#d8cfbd', GREY = '#5e6565', CLAY = '#9a5d57', NAVY = '#31456a';
const LIGHT = { wall: '#e9dfd0', floor: '#c7a380', pillow: '#d9a05f' }, COOL = { wall: '#dfe3e1', floor: '#b98f6b', pillow: '#c98a5e' }, WARM = { wall: '#eee6da', floor: '#a98567', pillow: '#7d8f7a' };
const home = (id: string, drawn: Drawn, facts?: HomeFacts, over: Partial<StoryHome> = {}): StoryHome =>
  ({ id, no: Number(id.slice(1)), photo: { key: drawnHome(drawn), kind: 'image' }, area: facts?.town ?? '', lay: facts?.layout ?? '', say: '', ok: true, okBy: null, okAt: null, ...(facts ? { facts } : {}), ...over });
const item = (name: string, h: string, t: string, f = ''): StoryItem => ({ id: name.toLowerCase(), name, h, t, f, two: false, b1: '', b2: '', m: null, p1: null });

const NORDA = [
  home('n1', { ...LIGHT, chaise: true, sofa: SAND }, { parts: ['2A(LHF)', 'L(RHF)'], layout: '2A + L', shape: 'L-shape', seatSize: '30', fabricCode: 'CG-002', colour: 'CG-002 Sand', leg: '6', homeType: 'Condo', town: 'Petaling Jaya', deliveredMonth: '2026-11' }),
  home('n2', { ...COOL, tall: true, chaise: true, flip: true, sofa: STONE }, { parts: ['L(LHF)', '2A(RHF)'], layout: 'L + 2A', shape: 'L-shape', seatSize: '30', fabricCode: 'CG-003', colour: 'CG-003 Stone', homeType: 'Landed', town: 'Shah Alam', deliveredMonth: '2026-12' }),
  // Priced as a set at this size, and not one by one.
  home('n3', { ...WARM, sofa: PEARL }, { parts: ['1A(LHF)', '2A(RHF)'], layout: '1A + 2A', shape: '3-seater', seatSize: '26', fabricCode: 'CG-001', colour: 'CG-001 Pearl', homeType: 'Condo', town: 'Cheras', deliveredMonth: '2026-12' }, { say: 'We all fit on it, the cat too.' }),
  // No price at this size any more.
  home('n4', { ...LIGHT, tall: true, chaise: true, sofa: GREY }, { parts: ['2A(LHF)', 'L(RHF)'], layout: '2A + L', shape: 'L-shape', seatSize: '36', fabricCode: 'CG-004', colour: 'CG-004 Grey', homeType: 'Apartment', town: 'Klang', deliveredMonth: '2026-12' }),
  home('n5', { ...COOL, sofa: SAND }, { parts: ['2S'], layout: '2S', shape: '2-seater', seatSize: '36', fabricCode: 'CG-002', colour: 'CG-002 Sand', homeType: 'Landed', town: 'Subang Jaya', deliveredMonth: '2026-12' }),
  // Its fabric is not one of NORDA's any more.
  home('n6', { ...WARM, tall: true, chaise: true, sofa: CLAY }, { parts: ['2A(LHF)', 'L(RHF)'], layout: '2A + L', shape: 'L-shape', seatSize: '30', fabricCode: 'EZ005', colour: 'EZ005 Clay', homeType: 'Condo', town: 'George Town', deliveredMonth: '2026-11' }),
  // Two seat sizes in one sofa, and nobody knows its compartments.
  home('n7', { ...LIGHT, sofa: NAVY }, { layout: '1A + 2A', shape: '3-seater', seatSize: '26/30', fabricCode: 'EZ009', colour: 'EZ009 Navy', homeType: 'Other', town: 'Ipoh', deliveredMonth: '2027-01' }),
  // One from before any of this was sent along.
  home('n8', { ...COOL, tall: true, sofa: STONE }, undefined, { area: 'Kajang', lay: '3 seater' }),
];
const BOOQIT = [
  home('b1', { ...COOL, tall: true, chaise: true, sofa: NAVY }, { parts: ['1B(LHF)', 'CNR', '2A(RHF)'], layout: '1B + CNR + 2A', shape: 'Corner', seatSize: '28', fabricCode: 'EZ009', colour: 'EZ009 Navy', homeType: 'Condo', town: 'Bangi', deliveredMonth: '2026-12' }),
  home('b2', { ...LIGHT, sofa: SAND }, { parts: ['1A(LHF)', '1NA', '1A(RHF)'], layout: '1A + 1NA + 1A', shape: '3-seater', seatSize: '24', fabricCode: 'CG-002', colour: 'CG-002 Sand', homeType: 'Landed', town: 'Muar', deliveredMonth: '2026-12' }),
  home('b3', { ...WARM, tall: true, sofa: CLAY }, { parts: ['2A(LHF)', '1A(RHF)'], layout: '2A + 1A', shape: '3-seater', seatSize: '28', fabricCode: 'LFL-01', colour: 'LFL-01 Clay', homeType: 'Apartment', town: 'Sentul', deliveredMonth: '2027-01' }),
  // Half leather has no price in the practice version.
  home('b4', { ...COOL, sofa: PEARL }, { parts: ['2A(LHF)', '2A(RHF)'], layout: '2A + 2A', shape: '4-seater', seatSize: '28', fabricCode: 'LHL-01', colour: 'LHL-01 Pearl', homeType: 'Condo', town: 'Nilai', deliveredMonth: '2027-01' }),
];
const LINEA = [
  home('l1', { ...WARM, tall: true, chaise: true, sofa: '#4f6a55' }, { parts: ['7FT'], layout: '7FT', shape: '3-seater', seatSize: '28', fabricCode: 'CG-003', colour: 'CG-003 Stone', homeType: 'Landed', town: 'Kulai', deliveredMonth: '2026-12' }),
  home('l2', { ...LIGHT, chaise: true, sofa: NAVY }, { parts: ['7FT', '6FT'], layout: '7FT + 6FT', shape: 'L-shape', seatSize: '24', fabricCode: 'CG-004', colour: 'CG-004 Grey', homeType: 'Condo', town: 'Kepong', deliveredMonth: '2026-12' }),
];

const down = (): string[] => { try { return (localStorage.getItem('2990:simulation:taken-down') ?? '').split(','); } catch { return []; } };
const story = (modelId: string, modelName: string, items: StoryItem[], homes: StoryHome[]) => {
  const gone = down();
  return {
    id: `portal-${modelId}`, modelId, modelName, category: 'Sofa', updatedAt: `2027-01-01T00:00:00.000Z ${gone.join()}`, updatedByName: 'Marketing View',
    content: { draft: false, price: null, photos: [], hero: items.length ? homes[0]!.photo : null, items, sections: null, homesOn: true, homes: homes.filter((h) => !gone.includes(h.id)) },
  };
};
export const toldStories = () => [
  story('demo-model-norda', 'NORDA', [item('About', 'Made for the room you have', 'Seats, corners and a chaise that go together the way your living room asks for.', 'Every part stands by itself, so a NORDA can start small and grow with the home.'), item('Featured', 'Three seat sizes', 'Choose how deep you like to sit.')], NORDA),
  story('demo-model-booqit', 'BOOQIT', [], BOOQIT),
  story('demo-model-linea', 'LINEA', [item('About', 'One long line', 'A single base, with cushions where you want them.')], LINEA),
];
export const TOLD_SERIES: Record<string, number> = { 'demo-model-norda': 2, 'demo-model-linea': 3 };
