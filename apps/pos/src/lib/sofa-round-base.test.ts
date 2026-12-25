// @ts-expect-error tests run in Node, while this project's types are the browser's
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { describe, expect, it } from 'vitest';
import { cellsBbox, findModule, type Cell } from '@2990s/shared';
import { buildSeamlessRun, isDrawnAsGroup, renderSeamlessGroup } from './sofa-seamless';
import { accessoryRects, type PlacedAccessory, type SofaAccessoryOption } from './sofa-accessories';

/* 8212's CURVE (owner 2026-12-25): a base with round corners, drawn from its photo. */
const m = findModule('CURVE')!;
const curve: Cell = { id: 'a', moduleId: 'CURVE', x: 0, y: 0, rot: 0 };
const withSix: Cell[] = [curve, { id: 'b', moduleId: '6FT', x: m.w, y: 0, rot: 90 }];
const drawn = (cells: Cell[]) => renderToStaticMarkup(renderSeamlessGroup(cells, 'DEFAULT', cellsBbox(cells, 'DEFAULT')!, () => '', () => undefined) as ReactElement);

describe('a base with round corners', () => {
  it('is drawn round on its own and beside a square one', () => {
    expect(isDrawnAsGroup([curve])).toBe(true);
    expect(isDrawnAsGroup([{ ...curve, moduleId: '7FT' }])).toBe(false); // a lone 7FT is a run of one
    expect(buildSeamlessRun([curve], 'DEFAULT', 0)).toBeNull();
    expect(buildSeamlessRun([curve, { ...curve, id: 'b', moduleId: '6FT', x: m.w }], 'DEFAULT', 0)).toBeNull();
    for (const cells of [[curve], withSix]) {
      const svg = drawn(cells);
      expect(svg.match(new RegExp(` A ${m.corner} ${m.corner} `, 'g'))).toHaveLength(4);
      expect(svg.match(new RegExp(`<rect[^>]* rx="${m.corner}"`, 'g'))).toHaveLength(1);
    }
  });

  it('keeps its back cushions off the round corners, whichever way it is turned', () => {
    const options = new Map<string, SofaAccessoryOption>([['bc', { modelId: 'bc', productId: 'sku', code: 'BC07-MF', name: 'Back cushion', role: 'back', armWidthCm: 0, priceSen: 29_000 }]]);
    const placed = (n: number): PlacedAccessory[] => Array.from({ length: n }, (_, slot) => ({ id: `p${slot}`, modelId: 'bc', cellId: 'a', slot }));
    for (const n of [2, 3]) {
      const flat = accessoryRects(placed(n), [curve], options, 'DEFAULT').map((p) => p.rect);
      expect(flat).toHaveLength(n);
      expect(Math.min(...flat.map((r) => r.x))).toBeGreaterThanOrEqual(m.corner!);
      expect(Math.max(...flat.map((r) => r.x + r.w))).toBeLessThanOrEqual(m.w - m.corner!);
      const turned = accessoryRects(placed(n), [{ ...curve, rot: 90 }], options, 'DEFAULT').map((p) => p.rect);
      expect(Math.min(...turned.map((r) => r.y))).toBeGreaterThanOrEqual(m.corner!);
    }
  });

  it('has a picture of the same proportions, so a new size is not left with the old one', () => {
    const svg = readFileSync('public/sofa-modules/CURVE.svg', 'utf8') as string;
    const [, w, h, rx] = svg.match(/<rect x="0" y="0" width="([\d.]+)" height="([\d.]+)" rx="([\d.]+)"/)!.map(Number);
    expect(w! / h!).toBeCloseTo(m.w / m.d, 1);
    expect(rx! / h!).toBeCloseTo(m.corner! / m.d, 1);
    expect(svg).toContain(`${m.w}cm`);
  });
});
