import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { NAV_ITEMS } from '../lib/nav-items';
import { SystemHealthMoved } from './SystemHealthMoved';

describe('System Health', () => {
  it('says where it went, with a link', () => {
    render(<SystemHealthMoved />);
    expect(screen.getByRole('link', { name: 'Open IT Support' })).toHaveAttribute('href', 'https://support.houzscentury.com/health?tab=2990');
  });

  it('is no longer in the search list', () => {
    expect(NAV_ITEMS.filter((item) => item.path === '/system-health')).toEqual([]);
  });
});
