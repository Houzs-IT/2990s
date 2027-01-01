import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';

const report = vi.hoisted(() => vi.fn());
vi.mock('../lib/screen-errors', () => ({ screenErrors: { report } }));
import { ErrorBoundary, ErrorBoundaryRoot } from './ErrorBoundary';

const failure = new TypeError('broken');
const Broken = () => { throw failure; };

describe('a screen that failed in the office app', () => {
  it('is reported by both error screens', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const router = createMemoryRouter([{ path: '/', element: <Broken />, errorElement: <ErrorBoundaryRoot /> }]);
    render(<RouterProvider router={router} />);
    expect(await screen.findByRole('heading', { name: 'Something went wrong' })).toBeInTheDocument();
    expect(report).toHaveBeenCalledWith(failure);

    report.mockClear();
    render(
      <RouterProvider
        router={createMemoryRouter([{ path: '/', element: <ErrorBoundary><Broken /></ErrorBoundary> }])}
      />,
    );
    expect(report).toHaveBeenCalledWith(failure);
  });
});
