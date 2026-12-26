import { describe, expect, it } from 'vitest';
import { pillPlace } from './RoomPill';

// The room of a 390px phone: 600 × 480 cm on 366px.
const view = { w: 600, h: 480, scale: 0.61, zoom: 1 };
const sofa = { x: 158.5, y: 135, w: 283, h: 210 };

describe('where the pill stands', () => {
  it('is over the sofa, clear of its length, when what is picked is at its top', () => {
    const at = pillPlace(sofa, sofa, [], view, 176);
    expect(at.top + 52).toBeLessThan((sofa.y - 30) * view.scale);
    expect(at.left + 88).toBeCloseTo(300 * view.scale);
    expect(pillPlace({ x: 263.5, y: 135, w: 178, h: 95 }, sofa, [], view, 224).top).toBe(at.top);
    // The narrowest phone too.
    expect(pillPlace(sofa, sofa, [], { ...view, scale: 0.56 }, 176).top).toBeCloseTo(105 * 0.56 - 56);
  });

  it('is under a module further down, and under a piece on its own', () => {
    const chaise = { x: 158.5, y: 230, w: 105, h: 115 };
    expect(pillPlace(chaise, sofa, [], view, 224).top).toBeCloseTo(345 * view.scale + 8);
    expect(pillPlace(sofa, null, [], view, 176).top).toBeCloseTo(345 * view.scale + 8);
  });

  it('leaves every module in reach, on the narrowest phone too', () => {
    // Two seats, a corner, two seats: 2.65m by 2.65m in the middle of the room.
    const deep = { x: 167.5, y: 107.5, w: 265, h: 265 };
    const modules = [
      { x: 167.5, y: 107.5, w: 95, h: 95 }, { x: 262.5, y: 107.5, w: 75, h: 95 }, { x: 337.5, y: 107.5, w: 95, h: 95 },
      { x: 337.5, y: 202.5, w: 95, h: 75 }, { x: 337.5, y: 277.5, w: 95, h: 95 },
    ];
    for (const scale of [0.56, 0.61]) {
      for (const picked of modules) {
        const { left, top } = pillPlace(picked, deep, modules.filter((m) => m !== picked), { ...view, scale }, 224);
        expect(modules.filter((m) => left < (m.x + m.w) * scale && m.x * scale < left + 224
          && top < (m.y + m.h) * scale && m.y * scale < top + 52)).toEqual([]);
      }
    }
  });

  it('never leaves the room', () => {
    const low = pillPlace({ x: 500, y: 385, w: 95, h: 95 }, null, [], view, 148);
    expect(low.top).toBeCloseTo(385 * view.scale - 60);
    expect(low.left).toBeCloseTo(600 * view.scale - 4 - 148);
    const tall = pillPlace({ x: 0, y: 0, w: 95, h: 480 }, { x: 0, y: 0, w: 600, h: 480 }, [], view, 176);
    expect(tall).toEqual({ left: 4, top: 4 });
  });
});
