import { describe, expect, it, vi } from 'vitest';
import { readInactiveSellers } from './inactive-sellers';

vi.mock('./apiClient', () => ({ authedFetch: vi.fn() }));

const staff = [
  { id: 's-kris', name: 'Kris', active: true },
  { id: 's-scarlett', name: 'Scarlett', active: false },
  { id: 's-old', name: 'Old Seller', active: false },
];
const order = (doc: string, salesperson: string | null, over: object = {}) =>
  ({ doc_no: doc, salesperson_id: salesperson, status: 'CONFIRMED', on_hold: false, so_date: '2026-12-01', ...over });
const reader = (people: object[], orders: object[]) => vi.fn(async (path: string) =>
  (path === '/staff' ? { staff: people } : { salesOrders: orders, total: orders.length })) as never;

describe('readInactiveSellers', () => {
  it('names a switched-off salesperson who has an order in the period, once', async () => {
    const read = reader(staff, [order('A', 's-scarlett'), order('B', 's-scarlett'), order('C', 's-kris'), order('D', null)]);
    expect(await readInactiveSellers(read, '2026-11-16', '2026-12-15')).toEqual([{ id: 's-scarlett', name: 'Scarlett', inactive: true }]);
    expect(read).toHaveBeenCalledWith(expect.stringMatching(/^\/mfg-sales-orders\?.*from=2026-11-16&to=2026-12-15/));
  });
  it('leaves out one whose orders were all cancelled or put on hold, as the board does', async () => {
    const read = reader(staff, [order('A', 's-scarlett', { status: 'CANCELLED' }), order('B', 's-old', { on_hold: true })]);
    expect(await readInactiveSellers(read, '2026-11-16', '2026-12-15')).toEqual([]);
  });
  it('reads no orders when nobody is switched off', async () => {
    const read = reader([staff[0]!], []);
    expect(await readInactiveSellers(read, '2026-11-16', '2026-12-15')).toEqual([]);
    expect(read).toHaveBeenCalledTimes(1);
  });
  it('reads an open end of the range as no limit', async () => {
    const read = reader(staff, [order('A', 's-scarlett')]);
    await readInactiveSellers(read, null, null);
    expect(read).toHaveBeenCalledWith(expect.stringMatching(/from=2000-01-01&to=2099-12-31/));
  });
});
