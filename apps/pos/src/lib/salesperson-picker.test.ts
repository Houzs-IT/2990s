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
  it('lists inactive people with orders after the active ones, for view-all callers only', () => {
    const gone = [{ id: 's-9', name: 'Scarlett', inactive: true }];
    expect(salespersonPicker(true, staff, reports, gone)?.options).toEqual([...staff, ...gone]);
    expect(salespersonPicker(false, staff, reports, gone)?.options).toEqual(reports);
  });
  it('lists nobody twice', () => {
    expect(salespersonPicker(true, staff, reports, staff)?.options).toEqual(staff);
  });
});
