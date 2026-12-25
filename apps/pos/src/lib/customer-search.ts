// ----------------------------------------------------------------------------
// customer-search — POS customer-name autocomplete (Loo 2026-06-06).
//
// Typing a customer name on the Handover Customer step (or the Create-SO
// customer form) searches earlier Sales Orders via
// GET /mfg-sales-orders/customer-search and offers one option per
// (name, phone) identity — migration 0144's customer key, so a shared phone
// with a different name is a different customer and two same-name customers
// are told apart by phone. Picking an option autofills contact + address
// (all fields stay editable).
//
// Debounce lives INSIDE the hook (300 ms) so consumers just pass the raw
// input text. Queries only fire for >= 2 characters while `enabled`.
// ----------------------------------------------------------------------------

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { authedFetch } from './apiClient';

export { matchCustomerIdentity, type CustomerSearchHit } from '@2990s/shared/pos/customer';
import type { CustomerSearchHit } from '@2990s/shared/pos/customer';

export const useCustomerNameSearch = (name: string, enabled: boolean) => {
  const trimmed = name.trim();
  const [debounced, setDebounced] = useState(trimmed);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(trimmed), 300);
    return () => clearTimeout(t);
  }, [trimmed]);

  return useQuery({
    queryKey: ['customer-search', debounced],
    enabled: enabled && debounced.length >= 2,
    staleTime: 30_000,
    queryFn: async (): Promise<CustomerSearchHit[]> => {
      const body = await authedFetch<{ customers: CustomerSearchHit[] }>(
        `/mfg-sales-orders/customer-search?name=${encodeURIComponent(debounced)}`,
      );
      return body.customers ?? [];
    },
  });
};
