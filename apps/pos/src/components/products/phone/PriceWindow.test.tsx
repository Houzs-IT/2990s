import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { ChipsRow } from './ChipsRow';
import { PriceWindow } from './PriceWindow';

afterEach(cleanup);

const COMBO = { '24': 449_000, '28': 469_000 }, PWP = { '24': 199_000, '28': 219_000 };
type Seat = keyof typeof COMBO;
/** A combo's window: two prices, and a price of each at every seat size. */
function Combo({ save }: { save: (values: Record<string, number | null>, seats: Seat[]) => Promise<void> }) {
  const [on, setOn] = useState<Seat[]>(['24']);
  return (
    <PriceWindow
      title="Combo"
      fields={[{ id: 'price', label: 'Combo price', saved: on.map((s) => COMBO[s]), whenBlank: 'No price yet' }, { id: 'pwp', label: 'With PWP', saved: on.map((s) => PWP[s]), whenBlank: 'No PWP price yet', clear: 'No PWP price' }]}
      onSave={(values) => save(values, on)}
      onClose={() => {}}
    >
      <ChipsRow label="Seat size" options={[{ value: '24', label: '24″' }, { value: '28', label: '28″' }]} on={on} onChange={setOn} />
    </PriceWindow>
  );
}
const open = () => {
  const save = vi.fn(async () => {});
  render(<Combo save={save} />);
  return save;
};
const tap = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

describe('the price window', () => {
  it('leaves the price on the other tab alone unless it was typed', async () => {
    const save = open();
    tap('28″');
    expect(screen.getByText('Now RM 4,490 to 4,690')).toBeInTheDocument();
    tap('Add RM 100');
    tap('Save 2 prices');
    await waitFor(() => expect(save).toHaveBeenCalledWith({ price: 459_000 }, ['24', '28']));
  });

  it('saves both when both were typed', async () => {
    const save = open();
    tap('Add RM 100');
    fireEvent.click(screen.getByRole('tab', { name: /^With PWP/ }));
    tap('No PWP price');
    tap('Save 2 prices');
    await waitFor(() => expect(save).toHaveBeenCalledWith({ price: 459_000, pwp: null }, ['24']));
  });

  it('gives a second seat size the price in sight without typing it again', async () => {
    const save = open();
    tap('28″');
    tap('Save RM 4,490');
    await waitFor(() => expect(save).toHaveBeenCalledWith({ price: 449_000 }, ['24', '28']));
  });

  it('shows the price of the place that is ticked, and has nothing to save there', () => {
    open();
    tap('28″');
    tap('24″');
    expect(screen.getByRole('textbox', { name: 'Combo price' })).toHaveValue('4,690');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });
});
