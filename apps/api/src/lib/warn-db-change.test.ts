import { describe, it, expect } from 'vitest';
import { warnings } from '../../../../scripts/warn-db-change.mjs';

describe('the release warning about the database', () => {
  it('says nothing for an ordinary release', () => {
    expect(warnings({ outcome: 'success', added: [] })).toEqual([]);
  });

  it('warns when the update step failed, and names a new file', () => {
    expect(warnings({ outcome: 'failure', added: [] })[0]).toMatch(/FAILED.*NOT been applied/);
    const both = warnings({ outcome: 'failure', added: ['0241_x.sql'] });
    expect(both).toHaveLength(2);
    expect(both[1]).toContain('0241_x.sql');
    // The step also passes without running anything when its secret is unset.
    expect(warnings({ outcome: 'success', added: ['0241_x.sql'] })).toHaveLength(1);
  });

  it('says so when the new files could not be listed', () => {
    expect(warnings({ outcome: 'success', added: null })[0]).toMatch(/Could not tell/);
  });
});
