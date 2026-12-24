// @ts-expect-error tests run in Node, while this project's types are the browser's
import { globSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

/* A screen opens only once its stylesheet has loaded whole, and an @import is part of
   it: one from another site that cannot be reached left the POS on "Unable to preload
   CSS" until someone reopened it. Web fonts are a <link> in index.html, which holds
   nothing up. Read from disk: vitest hands a test empty stylesheets. */
it('no stylesheet depends on another site', () => {
  const sheets = globSync(['src/**/*.css', '../../packages/design-system/src/**/*.css']) as string[];
  const remote = sheets.filter((path) => /@import[^;]*\/\//.test(readFileSync(path, 'utf8') as string));

  expect(sheets.length).toBeGreaterThan(40);
  expect(remote).toEqual([]);
});
