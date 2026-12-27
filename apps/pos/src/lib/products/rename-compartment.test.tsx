import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const authedFetch = vi.hoisted(() => vi.fn(async () => ({ ok: true, applied: true })));
vi.mock('../apiClient', () => ({ authedFetch, authedFetchRaw: vi.fn(), API_URL: '', IS_HOUZS: true }));
afterEach(cleanup);

it('has Houzs rename the compartment, not only say what a rename would do', async () => {
  const { useRenameSofaCompartment } = await import('./mfg-products-queries');
  const { result } = renderHook(() => useRenameSofaCompartment(), { wrapper: ({ children }) => <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider> });
  await result.current.mutateAsync({ from: 'CNSL', to: 'Console' });
  expect(authedFetch).toHaveBeenCalledWith('/maintenance-config/sofa-compartments/rename', { method: 'POST', body: JSON.stringify({ from: 'CNSL', to: 'Console', apply: true }) });
});
