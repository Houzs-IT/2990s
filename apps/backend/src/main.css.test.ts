// jsdom lays nothing out, so this reads the rule itself: the new-version bar is a child of
// #root beside the app, and in a row it became a column over the screen.

import { describe, expect, it } from 'vitest';
// @ts-expect-error the app is typed without node; vitest runs this in it
import { readFileSync } from 'node:fs';

describe('#root', () => {
  it('stacks the bar above the app', () => {
    const rule = /#root\s*\{([^}]*)\}/.exec(readFileSync('src/main.css', 'utf8'))?.[1] ?? '';
    expect(rule).toContain('flex-direction: column');
  });
});
