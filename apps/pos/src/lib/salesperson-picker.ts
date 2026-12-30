/** One choice in the My-orders salesperson picker. */
export interface SalespersonOption { id: string; name: string; /** Their account is switched off. */ inactive?: boolean }

/**
 * Which salespeople the My-orders picker offers, or null for no picker.
 *
 * View-all callers pick from every salesperson; "all" = everyone's board. After them come
 * the `inactive` ones with orders in the period (lib/inactive-sellers.ts).
 * Anyone else picks from the people who report to them in Houzs (manager_id
 * tree, `reports` on /pos/sales-stats, ticket 2990-0073); "all" = their own
 * board. Houzs refuses a pick outside that list, so this only hides.
 */
export function salespersonPicker(
  canSeeAll: boolean,
  salesStaff: readonly SalespersonOption[],
  reports: readonly SalespersonOption[] | undefined,
  inactive: readonly SalespersonOption[] = [],
): { allLabel: string; options: readonly SalespersonOption[] } | null {
  if (canSeeAll) {
    const listed = new Set(salesStaff.map((s) => s.id));
    return { allLabel: 'All salespeople', options: [...salesStaff, ...inactive.filter((s) => !listed.has(s.id))] };
  }
  if (reports && reports.length > 0) return { allLabel: 'My orders', options: reports };
  return null;
}
