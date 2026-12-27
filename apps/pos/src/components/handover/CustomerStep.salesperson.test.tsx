/* Whose name an order goes under. Houzs books it under the signed-in person unless they hold
 * `scm.so.attribute_other`, and says nothing when it ignores a pick, so the list may open for
 * exactly those people. It used to go by the POS role: the owner, whose Title reads as
 * 'sales', was locked to their own name (owner 2026-12-25: "can open for me"), while every
 * Sales Executive was offered colleagues Houzs then ignored.
 *
 * Only the network is faked here, so what is tested is what Houzs's answers do to the field. */
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';

const net = vi.hoisted(() => ({ role: 'sales', asked: [] as string[] }));
const STAFF = [{ id: 'me', name: 'Loo' }, { id: 'ethan', name: 'Ethan' }, { id: 'zack', name: 'Zack' }];

vi.mock('../../lib/apiClient', () => ({
  IS_HOUZS: true, HOUZS_COMPANY_ID: '2', houzsApiRoot: () => 'https://erp.example.test/api',
  authedFetch: async (path: string) => {
    net.asked.push(path);
    return { staff: path === '/staff' ? STAFF.map((s) => ({ ...s, role: net.role })) : STAFF };
  },
}));
vi.mock('../../lib/auth', () => ({ useAuth: () => ({ user: { id: 'me' } }) }));
vi.mock('../../lib/houzsSession', () => ({ getHouzsToken: () => 'tok' }));
vi.mock('../../lib/so-maintenance/venues-queries', () => ({ useVenues: () => ({ data: [] }), useActiveVenue: () => ({ data: null }) }));
vi.mock('../../lib/so-maintenance/so-dropdown-options-queries', () => ({ useSoDropdownValues: (_k: string, fallback: unknown) => fallback }));
vi.mock('../../lib/customer-search', () => ({ useCustomerNameSearch: () => ({ data: [] }), matchCustomerIdentity: () => null }));
vi.mock('../CustomerNameSearch', () => ({ CustomerNameSearch: () => null }));
vi.mock('../CountryPhoneInput', () => ({ CountryPhoneInput: () => null }));

import { CustomerStep } from './CustomerStep';

type Form = Parameters<typeof CustomerStep>[0]['form'];

const Harness = () => {
  const [form, setForm] = useState({ salespersonId: 'me', customerType: 'NEW', name: '', phone: '', venueId: '', venueName: '' } as Form);
  return (
    <>
      <CustomerStep form={form} update={(k, v) => setForm((f) => ({ ...f, [k]: v }))} />
      <output data-testid="booked-under">{form.salespersonId}</output>
    </>
  );
};

/** The step as Houzs sees this person: their POS role, and the keys on /auth/me. */
const open = (role: string, permissions: string[] | null) => {
  net.role = role;
  vi.stubGlobal('fetch', vi.fn(async () => {
    if (!permissions) throw new Error('offline');
    return new Response(JSON.stringify({ user: { permissions } }), { status: 200 });
  }));
  render(<QueryClientProvider client={new QueryClient()}><Harness /></QueryClientProvider>);
  return screen.getByLabelText('Salesperson') as HTMLSelectElement;
};
const names = (field: HTMLSelectElement) => Array.from(field.options, (o) => o.text);

beforeEach(() => { net.asked.length = 0; });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('CustomerStep — Salesperson', () => {
  it('lets the owner book for a colleague, though the POS reads their role as "sales"', async () => {
    const field = open('sales', ['*']);
    await waitFor(() => expect(field).toBeEnabled());
    expect(names(field)).toEqual(['Ethan', 'Loo', 'Zack']);
    expect(field).toHaveDisplayValue('Loo'); // theirs, until they pick someone
    fireEvent.change(field, { target: { value: 'ethan' } });
    expect(screen.getByTestId('booked-under')).toHaveTextContent('ethan');
  });

  it('opens for anyone given that one permission in Houzs', async () => {
    const field = open('sales_executive', ['sales.write', 'scm.so.attribute_other']);
    await waitFor(() => expect(field).toBeEnabled());
    expect(names(field)).toEqual(['Ethan', 'Loo', 'Zack']);
  });

  it('keeps a Sales Executive on their own name: Houzs would ignore anyone else', async () => {
    const field = open('sales_executive', ['sales.write', 'sales.manage']);
    await waitFor(() => expect(names(field)).toEqual(['Loo']));
    expect(field).toBeDisabled();
  });

  it('keeps everyone on their own name while Houzs cannot be asked', async () => {
    const field = open('super_admin', null);
    await waitFor(() => expect(names(field)).toEqual(['Loo']));
    expect(field).toBeDisabled();
  });

  it('asks for salespeople only: the full list has the office, the drivers and the lorries', async () => {
    const field = open('sales', ['*']);
    await waitFor(() => expect(field).toBeEnabled());
    expect(net.asked.filter((p) => p.startsWith('/staff/pickable'))).toEqual(['/staff/pickable?onlySales=1']);
  });
});
