import { useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { RowsInSight, rowProps, type RowPlace } from './RowsInSight';

const ROW = 42;
const BOX = 400;
interface Item { id: string; name: string }
const items = (n: number): Item[] => Array.from({ length: n }, (_, i) => ({ id: `r${i}`, name: `Row ${i}` }));
const widest = (rows: readonly Item[]): Item => ({ id: 'widest', name: rows.reduce((a, r) => (r.name.length > a.length ? r.name : a), '') });

const saved = vi.fn();
const Row = ({ row, ...place }: RowPlace & { row: Item }) => {
  const [text, setText] = useState('');
  const { visibility, ...tr } = rowProps(row.id, place);
  return (
    <tr {...tr} style={{ visibility }}>
      <td>{row.name}</td>
      <td><input aria-label={`Price of ${row.name}`} value={text} onChange={(e) => setText(e.target.value)} onBlur={() => saved(row.id, text)} /></td>
    </tr>
  );
};
const Table = ({ rows }: { rows: Item[] }) => {
  const box = useRef<HTMLDivElement>(null);
  return (
    <div ref={box} data-testid="box">
      <table><tbody>
        <RowsInSight rows={rows} idOf={(r) => r.id} height={() => ROW} scroller={box} columns={2} widest={widest} draw={(row, place) => <Row key={row.id} row={row} {...place} />} />
      </tbody></table>
    </div>
  );
};

/** jsdom lays nothing out: the box is 400 high and a row 42. */
beforeEach(() => {
  saved.mockReset();
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) { return this.dataset.testid === 'box' ? BOX : ROW; });
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(800);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const box = () => screen.getByTestId('box');
/** The rows in the page, by number. */
const drawn = () => within(box()).getAllByRole('row').flatMap((tr) => (tr.dataset.index === undefined ? [] : [Number(tr.dataset.index)]));
const scrollTo = (row: number) => act(async () => { box().scrollTop = row * ROW; fireEvent.scroll(box()); });

describe('a long table', () => {
  it('has only the rows in sight in the page, and the height of all of them', async () => {
    render(<Table rows={items(650)} />);
    expect(drawn()[0]).toBe(0);
    expect(drawn().length).toBeLessThan(40);
    await scrollTo(300);
    expect(drawn()).toContain(300);
    expect(drawn()).toContain(309);
    expect(drawn()).not.toContain(0);
    const gaps = [...box().querySelectorAll<HTMLElement>('tr[aria-hidden]')].map((tr) => parseFloat(tr.style.height) || 0);
    expect(gaps.reduce((a, b) => a + b, 0) + drawn().length * ROW).toBeCloseTo(650 * ROW, -2);
  });

  it('keeps the row being typed in, until it is left', async () => {
    render(<Table rows={items(650)} />);
    const price = screen.getByLabelText('Price of Row 3');
    act(() => price.focus());
    fireEvent.change(price, { target: { value: '1990' } });
    await scrollTo(400);
    expect(drawn()).toEqual([3, ...drawn().slice(1)]);
    expect(screen.getByLabelText('Price of Row 3')).toHaveValue('1990');
    expect(saved).not.toHaveBeenCalled();
    act(() => price.blur());
    expect(saved).toHaveBeenCalledExactlyOnceWith('r3', '1990');
    expect(drawn()).not.toContain(3);
  });

  it('holds the columns’ widths with a row nobody sees or hears', () => {
    render(<Table rows={[...items(100), { id: 'long', name: 'The longest name of all' }]} />);
    const row = screen.getByText('The longest name of all').closest('tr')!;
    expect(row).toHaveAttribute('aria-hidden', 'true');
    expect(row).toHaveStyle({ visibility: 'collapse' });
  });
});

it('simply draws a short table', () => {
  render(<Table rows={items(60)} />);
  expect(within(box()).getAllByRole('row')).toHaveLength(60);
  expect(box().querySelector('[aria-hidden]')).toBeNull();
});
