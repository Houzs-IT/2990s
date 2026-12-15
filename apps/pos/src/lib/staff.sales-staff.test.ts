import { afterEach, describe, expect, it, vi } from 'vitest';

// Mocks only: a made-up ERP host and staff.
const authedFetch = vi.fn();
vi.mock('./apiClient', () => ({
  IS_HOUZS: true,
  HOUZS_COMPANY_ID: '2',
  houzsApiRoot: () => 'https://erp.example.test/api',
  authedFetch: (...a: unknown[]) => authedFetch(...a),
}));
vi.mock('./auth', () => ({ useAuth: () => ({ user: null }) }));

import { fetchSalesStaffOptions } from './staff';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

afterEach(() => {
  authedFetch.mockReset();
  vi.unstubAllGlobals();
});

describe('My-orders salesperson filter list', () => {
  it('reads /api/pos/sales-staff as before when the ERP serves it', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ staff: [{ id: 's1', name: 'Seller One' }] })));
    expect(await fetchSalesStaffOptions()).toEqual([{ id: 's1', name: 'Seller One' }]);
    expect(authedFetch).not.toHaveBeenCalled();
  });

  it('on an unpaired device under #6549 falls back to the signed-in /staff/pickable list', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ error: 'device_token_required' }, 401)));
    authedFetch.mockResolvedValueOnce({ staff: [{ id: 's2', name: 'Seller Two' }, { id: 's3', name: 'Gone', active: false }] });
    expect(await fetchSalesStaffOptions()).toEqual([{ id: 's2', name: 'Seller Two' }]);
    expect(authedFetch).toHaveBeenCalledWith('/staff/pickable');
  });
});
