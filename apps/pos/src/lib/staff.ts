import { useQuery } from '@tanstack/react-query';
import { useAuth } from './auth';
import { authedFetch, IS_HOUZS, houzsApiRoot, HOUZS_COMPANY_ID } from './apiClient';
import { fetchPairedPos, isPosDeviceRequiredError } from './pos-device';

export interface StaffRecord {
  id: string;
  staffCode: string;
  name: string;
  role: string;
  initials: string;
  color: string;
  showroomId: string | null;
}

export function useStaff() {
  const { user } = useAuth();
  return useQuery<StaffRecord | null>({
    queryKey: ['staff', user?.id],
    enabled: !!user?.id,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      // Houzs GET /staff → { staff:[...] } (camelCase). Resolve the current
      // user's own row client-side (no per-id endpoint in the map).
      const { staff } = await authedFetch<{
        staff: Array<{
          id: string; staffCode: string; name: string; role: string;
          initials: string; color: string; showroomId: string | null;
        }>;
      }>('/staff');
      const row = (staff ?? []).find((s) => s.id === user!.id);
      if (!row) return null;
      return {
        id: row.id,
        staffCode: row.staffCode,
        name: row.name,
        role: row.role,
        initials: row.initials,
        color: row.color,
        showroomId: row.showroomId ?? null,
      };
    },
  });
}

/** The POS-role half of "may edit Products, the combos and the Quick Picks everyone
 *  sees" (mirror of the 2990 API's WRITE_ROLES). Screens ask useMaintainAccess
 *  (lib/houzs-perms.ts), never this: on Houzs a Title it does not know reads 'sales',
 *  the owner's included. */
export const isGlobalCurator = (role: string | undefined): boolean =>
  role === 'sales_director' || role === 'admin' || role === 'super_admin';

/** POS roles allowed to view EVERY salesperson's orders + sales KPIs on the
 *  My-orders board (and switch the salesperson filter): super_admin,
 *  sales_director, and outlet_manager (2026-06-15). Plain `admin` is excluded
 *  (Loo 2026-06-09). Must mirror the API's ALL_SALES_VIEWER_ROLES /
 *  canViewAllSales (apps/api/src/lib/roles.ts). */
export const canViewAllSales = (role: string | undefined): boolean =>
  role === 'super_admin' || role === 'sales_director' || role === 'outlet_manager';

/** POS roles that log in by PASSCODE (the 6-digit PIN) and can self-service
 *  change it. Mirrors the API's PIN_LOGIN_ROLES / isPinLoginRole
 *  (apps/api/src/lib/roles.ts). 2026-06-15: widened from {sales} to the three
 *  POS frontline roles. */
export const isPasscodeLoginRole = (role: string | undefined): boolean =>
  role === 'sales' || role === 'sales_executive' || role === 'outlet_manager';

/** TEMPORARY (Loo 2026-06-10) — sales-side POS roles that see the emergency
 *  "Create Sales Order" link in the Catalog sidebar, which opens the Backend
 *  raw SO form (/mfg-sales-orders/new) in a new tab while the new POS order
 *  flow stabilises. The Backend's POS-only block has a matching carve-out
 *  (apps/backend/src/lib/auth.tsx posOnlyAllowedPath). Remove both together
 *  once everyone creates orders from POS again. */
export const isPosSalesRole = (role: string | undefined): boolean =>
  role === 'sales' || role === 'sales_executive' || role === 'outlet_manager';

export interface StaffOption { id: string; name: string; }

const API_URL = import.meta.env.VITE_API_URL as string | undefined;

/** Active salespeople (role='sales' with a PIN) for the My-orders salesperson
 *  filter. Reuses the existing GET /pos/sales-staff (service-role, narrow
 *  columns). Only fetched for view-all viewers (useSalesStaff). */
export async function fetchSalesStaffOptions(): Promise<StaffOption[]> {
  // Houzs: /pos/sales-staff is at /api/pos (outside the /api/scm seam) and is
  // company-scoped by X-Company-Id, returning { staff: [...] }. On 2990 it's
  // the flat VITE_API_URL base returning a bare array. (Mirrors the login
  // picker useShowroomSalesStaff — this My-Orders filter hook was left on the
  // 2990 base by the seam port; cutover audit 2026-07-21.)
  if (IS_HOUZS) {
    const root = houzsApiRoot();
    if (!root) throw new Error('VITE_HOUZS_API_URL is not set');
    let res: Response;
    try {
      res = await fetchPairedPos(`${root}/pos/sales-staff`, HOUZS_COMPANY_ID);
    } catch (e) {
      // Houzs ERP #6549 serves this list to paired tablets only. A viewer
      // on an unpaired device (a director on a laptop) falls back to the
      // signed-in, company-scoped salesperson list instead.
      if (!isPosDeviceRequiredError(e)) throw e;
      const { staff } = await authedFetch<{ staff: Array<{ id: string; name: string; active?: boolean }> }>('/staff/pickable');
      return (staff ?? []).filter((s) => s.active !== false).map((s) => ({ id: s.id, name: s.name }));
    }
    if (!res.ok) throw new Error(`GET /pos/sales-staff failed (${res.status})`);
    const body = (await res.json()) as { staff: Array<{ id: string; name: string }> };
    return (body.staff ?? []).map((r) => ({ id: r.id, name: r.name }));
  }
  if (!API_URL) throw new Error('VITE_API_URL is not set');
  const res = await fetch(`${API_URL}/pos/sales-staff`);
  if (!res.ok) throw new Error(`GET /pos/sales-staff failed (${res.status})`);
  const rows = (await res.json()) as Array<{ id: string; name: string }>;
  return rows.map((r) => ({ id: r.id, name: r.name }));
}

export function useSalesStaff(enabled = true) {
  return useQuery<StaffOption[]>({
    queryKey: ['pos', 'sales-staff'],
    enabled,
    staleTime: 5 * 60_000,
    queryFn: fetchSalesStaffOptions,
  });
}

/** Everyone active in this company. `onlySales` is the list for a Salesperson field: Houzs
 *  leaves out the office, the drivers and the lorries' own logins, as in its own order form
 *  (owner 2026-07-22), and always keeps the caller. */
export function useAllStaff({ onlySales = false }: { onlySales?: boolean } = {}) {
  return useQuery<StaffOption[]>({
    queryKey: ['staff', 'all', 'pickable', { onlySales }],
    staleTime: 5 * 60_000,
    queryFn: async () => {
      // Houzs GET /staff/pickable → { staff:[...] } — the company-SCOPED
      // salesperson list (Team grants + PMS, per staffCompanyScope). Bare
      // /staff is the cross-company DISPLAY roster (historical doc names
      // must never blank out) and MUST NOT drive the POS picker: a 2990-only
      // sales_executive would otherwise see the entire Houzs staff list
      // (Scarlett 2026-07-22 leak).
      const { staff } = await authedFetch<{
        staff: Array<{ id: string; name: string; active?: boolean }>;
      }>(`/staff/pickable${onlySales ? '?onlySales=1' : ''}`);
      return (staff ?? [])
        .filter((s) => s.active !== false)
        .map((s) => ({ id: s.id, name: s.name }))
        .sort((a, b) => a.name.localeCompare(b.name));
    },
  });
}

/** Has an admin granted this salesperson every salesperson's orders
 *  (staff.can_view_other_sales, migration 0234)? Asked of the 2990 API only:
 *  on the Houzs build authedFetch goes to Houzs, which has no such route, so
 *  no request is made and it answers false (the Houzs capability covers that
 *  build). Errors count as no. The server enforces the same rule on every
 *  order route. */
export function useOtherSalesGrant(): boolean {
  const { user } = useAuth();
  const q = useQuery<{ viewAllSales: boolean }>({
    queryKey: ['sales-view-access', user?.id],
    enabled: !!user?.id && !IS_HOUZS,
    staleTime: 5 * 60_000,
    retry: false,
    queryFn: () => authedFetch<{ viewAllSales: boolean }>('/mfg-sales-orders/view-access'),
  });
  return q.data?.viewAllSales === true;
}
