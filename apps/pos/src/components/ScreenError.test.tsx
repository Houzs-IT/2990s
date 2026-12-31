import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

const refreshNow = vi.hoisted(() => vi.fn());
vi.mock('../lib/app-update', () => ({
  refreshNow, hasUnsaved: () => false, useNewerVersion: () => true, useMissingFiles: () => 0,
}));
import { ScreenError } from './ScreenError';

describe('a screen that failed', () => {
  it('keeps the bar and a button of its own', () => {
    render(<ScreenError />);
    expect(screen.getByRole('status')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('alert').querySelector('button')!);
    expect(refreshNow).toHaveBeenCalled();
  });
});
