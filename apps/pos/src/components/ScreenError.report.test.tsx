import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';

const report = vi.hoisted(() => vi.fn());
vi.mock('../lib/screen-errors', () => ({ screenErrors: { report } }));
vi.mock('../lib/app-update', () => ({
  refreshNow: vi.fn(), useCartNotSaved: () => false, hasUnsaved: () => false, useNewerVersion: () => false, useMissingFiles: () => 0,
}));
import { RouteScreenError } from './ScreenError';

describe('a screen that failed', () => {
  it('is reported, and still shows its own screen', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const failure = new TypeError('broken');
    const Broken = () => { throw failure; };
    const router = createMemoryRouter([{ path: '/', element: <Broken />, errorElement: <RouteScreenError /> }]);
    render(<RouterProvider router={router} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('This screen could not open.');
    expect(report).toHaveBeenCalledWith(failure);
  });
});
