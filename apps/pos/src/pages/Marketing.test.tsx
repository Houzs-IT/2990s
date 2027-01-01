import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';

vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../components/Topbar', () => ({ Topbar: () => null }));
vi.mock('../lib/staff', () => ({ useStaff: () => ({ data: { name: 'Mei', role: 'sales' } }) }));
vi.mock('../lib/houzs-perms', () => ({ useMarketingAccess: () => ({ isMarketing: true, canUseMarketing: true }) }));
vi.mock('../lib/marketing-api', () => ({ useMarketingState: () => ({ data: undefined, isLoading: true, error: null }) }));
vi.mock('../lib/sales-lines-queries', () => ({ useSalesLines: () => ({ data: undefined, isLoading: false, error: null }) }));

const { Marketing } = await import('./Marketing');

afterEach(cleanup);

// Stories are written in Marketing View (owner 2027-01-02).
it('has no Product story, and a bookmark of it opens Showroom display', () => {
  render(<MemoryRouter initialEntries={['/marketing?tab=story']}><Marketing /></MemoryRouter>);
  expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Showroom display', 'Product launching', 'Sales analysis']);
  expect(screen.getByRole('tab', { name: 'Showroom display' })).toHaveAttribute('aria-selected', 'true');
});
