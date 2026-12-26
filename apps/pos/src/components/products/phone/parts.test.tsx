import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

vi.mock('../../../lib/apiClient', () => ({ authedFetch: vi.fn(), API_URL: 'x', IS_HOUZS: true }));
vi.mock('../../../lib/queries', () => ({ resolvePhotoUrl: (url: string) => url }));
import { ListHead } from './parts';

beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); });

/** The filter as a slow phone has it: the address says what was typed 200 ms later. */
function Page() {
  const [text, setText] = useState('');
  const [category, setCategory] = useState('all');
  const later = (f: () => void) => setTimeout(f, 200);
  return (
    <>
      <ListHead
        filter={{ text, category, setText: (t) => later(() => setText(t)), setCategory: (c) => later(() => { setText(''); setCategory(c); }) }}
        chips={[{ value: 'all', label: 'All', count: 3 }, { value: 'SOFA', label: 'Sofa', count: 1 }]}
      />
      <output>{text}</output>
    </>
  );
}
const field = () => screen.getByRole('searchbox') as HTMLInputElement;
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe('the search field of a list', () => {
  it('keeps every letter while the address is still behind', async () => {
    render(<Page />);
    field().focus();
    for (const letter of 'booqit') {
      fireEvent.change(field(), { target: { value: field().value + letter } });
      await wait(60);
    }
    expect(field()).toHaveValue('booqit');
    await wait(500);
    expect(field()).toHaveValue('booqit');
    expect(screen.getByRole('status')).toHaveTextContent('booqit');
  });

  it('is empty at once after a category or the ×', async () => {
    render(<Page />);
    field().focus();
    fireEvent.change(field(), { target: { value: 'aria' } });
    fireEvent.click(screen.getByRole('button', { name: /^Sofa/ }));
    expect(field()).toHaveValue('');
    await wait(500);
    expect(field()).toHaveValue('');
    expect(screen.getByRole('button', { name: /^Sofa/ })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.change(field(), { target: { value: 'aria' } });
    await wait(500);
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(field()).toHaveValue('');
  });
});
