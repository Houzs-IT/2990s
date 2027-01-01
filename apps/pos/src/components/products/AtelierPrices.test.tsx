import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

const mocks = vi.hoisted(() => ({ save: vi.fn(), prices: {} as Record<string, number>, seriesOf: {} as Record<string, number> }));
vi.mock('../../lib/last-answer', () => ({ isLastAnswer: () => false }));
vi.mock('../../lib/product-story-api', () => ({
  useStories: () => ({ data: { seriesOf: mocks.seriesOf, prices: mocks.prices }, dataUpdatedAt: 1 }),
  useSaveAtelierPrice: () => ({ mutateAsync: mocks.save, isPending: false }),
}));
vi.mock('../../lib/products/product-models-queries', () => ({ useProductModels: () => ({ data: ['ONE', 'TWO', 'THREE'].map((name) => ({ id: name, name })) }) }));

import { AtelierPrices } from './AtelierPrices';

beforeEach(() => { mocks.save.mockReset().mockResolvedValue({ ok: true }); mocks.seriesOf = { ONE: 3, TWO: 3, THREE: 2 }; mocks.prices = { ONE: 6990 }; });
afterEach(cleanup);
const field = (name: string) => screen.getByLabelText<HTMLInputElement>(name);
const save = (name: string) => fireEvent.submit(field(name).closest('form')!);

it('lists the designs in Atelier, each with its own price or none', () => {
  render(<AtelierPrices />);
  expect([field('ONE').value, field('TWO').value, screen.queryByLabelText('THREE')]).toEqual(['6990', '', null]);
  expect(screen.getAllByRole('button', { name: 'Save' }).every((b) => (b as HTMLButtonElement).disabled)).toBe(true);
});

it('saves a price, never one below where Atelier starts, and takes it off when blank', async () => {
  render(<AtelierPrices />);
  fireEvent.change(field('TWO'), { target: { value: '4,000' } });
  save('TWO');
  expect(await screen.findByRole('alert')).toHaveTextContent('The price starts from RM 4,990.');
  expect(mocks.save).not.toHaveBeenCalled();
  fireEvent.change(field('TWO'), { target: { value: '7990' } });
  save('TWO');
  await waitFor(() => expect(mocks.save).toHaveBeenCalledWith({ modelId: 'TWO', modelName: 'TWO', price: 7990 }));
  expect(await screen.findByRole('status')).toHaveTextContent('Saved');
  fireEvent.change(field('ONE'), { target: { value: '' } });
  save('ONE');
  await waitFor(() => expect(mocks.save).toHaveBeenLastCalledWith({ modelId: 'ONE', modelName: 'ONE', price: null }));
});

it('says where a series is chosen while no product is in Atelier', () => {
  mocks.seriesOf = {};
  render(<AtelierPrices />);
  expect(screen.getByText(/chosen in Marketing View/)).toBeInTheDocument();
});
