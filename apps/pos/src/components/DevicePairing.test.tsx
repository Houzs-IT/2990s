import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

// Mocks only: a made-up ERP host and device keys.
vi.mock('../lib/apiClient', () => ({ HOUZS_COMPANY_ID: '2', houzsApiRoot: () => 'https://erp.example.test/api' }));

import { DevicePairing } from './DevicePairing';
import { readStoredDevice, storeDevice } from '../lib/pos-device';

const OLD = 'a'.repeat(64);
const NEW = 'b'.repeat(64);
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('DevicePairing', () => {
  it("shows the ERP's reason when a code is refused", async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ error: 'code_unknown', reason: 'This code is not valid any more.' }, 404)));
    render(<DevicePairing reason="device_token_required" onPaired={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Pairing code'), { target: { value: 'H7K29QPD' } });
    fireEvent.click(screen.getByRole('button', { name: 'Pair tablet' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This code is not valid any more.');
  });

  it('prefills a code from a ?pair= link', () => {
    render(<DevicePairing reason={null} initialCode="h7k29qpd" onPaired={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByLabelText('Pairing code')).toHaveValue('H7K2-9QPD');
  });

  it('offers reconnect only to a tablet that was paired and got displaced', () => {
    render(<DevicePairing reason="device_not_registered" onPaired={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Ask to reconnect' })).not.toBeInTheDocument();
    cleanup();
    storeDevice('https://erp.example.test/api', OLD, 'T-02');
    render(<DevicePairing reason="device_not_registered" onPaired={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Ask to reconnect' })).toBeInTheDocument();
  });

  it('reconnect: asks, waits for POS Admin, then claims the new key', async () => {
    storeDevice('https://erp.example.test/api', OLD, 'T-02');
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json({ status: 'waiting', terminal: 'T-02' }))
      .mockResolvedValueOnce(json({ status: 'approved', token: NEW, bundle: { terminal: { code: 'T-02' }, company: { id: 2 } } }));
    vi.stubGlobal('fetch', fetchMock);
    const onPaired = vi.fn();
    render(<DevicePairing reason="device_not_registered" onPaired={onPaired} />);
    fireEvent.click(screen.getByRole('button', { name: 'Ask to reconnect' }));
    expect(await screen.findByRole('status')).toHaveTextContent(/waiting for approval of terminal T-02/i);
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    await vi.waitFor(() => expect(onPaired).toHaveBeenCalledWith('T-02'));
    expect(readStoredDevice()?.token).toBe(NEW);
  });
});
