import { describe, expect, it } from 'vitest';
import { salespersonPicker } from './salesperson-picker';

const staff = [{ id: 's-1', name: 'ALL STAFF' }];
const reports = [{ id: 's-2', name: 'SCARLETT' }];

describe('salespersonPicker', () => {
  it('view-all callers pick from every salesperson', () => {
    expect(salespersonPicker(true, staff, reports)).toEqual({ allLabel: 'All salespeople', options: staff });
  });
  it('a manager picks from their reports; "all" means their own board', () => {
    expect(salespersonPicker(false, staff, reports)).toEqual({ allLabel: 'My orders', options: reports });
  });
  it('nobody reports to them, or an older API: no picker', () => {
    expect(salespersonPicker(false, staff, [])).toBeNull();
    expect(salespersonPicker(false, staff, undefined)).toBeNull();
  });
});
