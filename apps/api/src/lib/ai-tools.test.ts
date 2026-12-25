import { describe, expect, it } from 'vitest';
import { AREAS, jsonSchema } from './ai/kit';
import { TOOLS } from './ai-tools';

/** What is wrong with each tool, so that a failure names it. */
const odd = (wrong: (t: (typeof TOOLS)[number]) => unknown): string[] => TOOLS.filter(wrong).map((t) => t.name);

describe('every tool', () => {
  it('has a name of its own, and an app can be told about it', () => {
    expect(new Set(TOOLS.map((t) => t.name)).size).toBe(TOOLS.length);
    expect(new Set(TOOLS.map((t) => t.title)).size).toBe(TOOLS.length);
    // Claude and ChatGPT both take letters, digits and underscores, and 64 at most.
    expect(odd((t) => !/^[a-z][a-z0-9_]{2,39}$/.test(t.name))).toEqual([]);
    for (const t of TOOLS) expect(() => jsonSchema(t.args), t.name).not.toThrow();
    // ChatGPT takes 128 tools, the three of ./ai-run.ts among them.
    expect(TOOLS.length).toBeLessThanOrEqual(125);
  });

  it('says what it does in a few plain words, and in which part of the POS', () => {
    expect(odd((t) => !t.title || t.title.length > 60 || /[.!]$/.test(t.title))).toEqual([]);
    expect(odd((t) => !/^[A-Z0-9].*[.?]$/s.test(t.about) || t.about.length > 330)).toEqual([]);
    expect(odd((t) => (t.hint ?? '').length > 620)).toEqual([]);
    expect(odd((t) => !AREAS.includes(t.area) || !t.who)).toEqual([]);
    // No part of the POS is left without one.
    expect(AREAS.filter((a) => !TOOLS.some((t) => t.area === a))).toEqual([]);
  });

  it('describes every argument an app has to choose words for', () => {
    const undescribed = TOOLS.flatMap((t) => {
      const { properties = {}, required = [] } = jsonSchema(t.args) as { properties?: Record<string, { description?: string; enum?: unknown; type?: string }>; required?: string[] };
      return required.filter((k) => !properties[k]!.description && !properties[k]!.enum && properties[k]!.type !== 'array').map((k) => `${t.name}.${k}`);
    });
    expect(undescribed).toEqual([]);
  });

  it('marks what takes something away', () => {
    expect(odd((t) => t.kind === 'change' && /^(delete|remove)_/.test(t.name) && !t.removes)).toEqual([]);
    expect(odd((t) => t.kind === 'read' && !!t.removes)).toEqual([]);
  });
});
