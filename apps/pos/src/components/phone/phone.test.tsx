import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter } from 'react-router';
import { CalendarCard } from './CalendarCard';
import { MessageProvider, useMessage } from './Message';
import { PhoneHeader } from './PhoneHeader';
import { Segment } from './Segment';
import { Stepper } from './Stepper';
import { Window } from './Window';

afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('Window', () => {
  const open = () => {
    const onClose = vi.fn();
    render(<Window title="Modules" onClose={onClose}><input type="file" aria-label="Photo" /><p>Inside</p></Window>);
    return { onClose, dialog: screen.getByRole('dialog', { name: 'Modules' }) };
  };
  /** A press and its click at a point; the window itself is 0 x 0 in jsdom. */
  const tap = (element: Element, x: number, y: number) => {
    fireEvent.pointerDown(element, { clientX: x, clientY: y });
    fireEvent.click(element, { clientX: x, clientY: y });
  };

  it('closes by the X, Escape and a tap on the dim', () => {
    const { onClose, dialog } = open();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    const escape = createEvent('cancel', dialog, { cancelable: true });
    fireEvent(dialog, escape);
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(escape.defaultPrevented).toBe(true); // the page decides, not the browser
    tap(dialog, 20, 20);
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it('stays open for a tap inside, a drag that ends on the dim, and a file picker that is dismissed', () => {
    const { onClose, dialog } = open();
    tap(screen.getByText('Inside'), 0, 0);
    fireEvent.pointerDown(screen.getByText('Inside'), { clientX: 0, clientY: 0 });
    fireEvent.click(dialog, { clientX: 20, clientY: 20 });
    fireEvent(screen.getByLabelText('Photo'), createEvent('cancel', screen.getByLabelText('Photo'), { bubbles: true }));
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('Segment', () => {
  it('moves with the arrow keys, over the one that cannot be chosen', () => {
    const onChange = vi.fn();
    render(<Segment label="Price" value="1" onChange={onChange} options={[{ value: '1', label: 'P1' }, { value: '2', label: 'P2', disabled: true }, { value: '3', label: 'P3' }]} />);
    const tabs = screen.getByRole('tablist', { name: 'Price' });
    fireEvent.keyDown(tabs, { key: 'ArrowRight' });
    expect(onChange).toHaveBeenLastCalledWith('3');
    expect(screen.getByRole('tab', { name: 'P3' })).toHaveFocus();
    fireEvent.keyDown(tabs, { key: 'ArrowLeft' }); // round to the end
    expect(onChange).toHaveBeenLastCalledWith('3');
  });
});

describe('Stepper', () => {
  it('stops at the lowest and the highest', () => {
    const onChange = vi.fn();
    const { rerender } = render(<Stepper label="pillows" value={0} max={2} onChange={onChange} />);
    expect(screen.getByRole('button', { name: 'Fewer: pillows' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'More: pillows' }));
    expect(onChange).toHaveBeenCalledWith(1);
    rerender(<Stepper label="pillows" value={2} max={2} onChange={onChange} />);
    expect(screen.getByRole('button', { name: 'More: pillows' })).toBeDisabled();
  });
});

describe('Message', () => {
  const Page = ({ undo }: { undo?: () => void }) => {
    const say = useMessage();
    return <button type="button" onClick={() => say('Saved RM 1,590', undo)}>Save</button>;
  };

  it('goes away after six seconds', () => {
    vi.useFakeTimers();
    render(<MessageProvider><Page /></MessageProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('status')).toHaveTextContent('Saved RM 1,590');
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(6000); });
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('puts things back once', () => {
    const undo = vi.fn();
    render(<MessageProvider><Page undo={undo} /></MessageProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(undo).toHaveBeenCalledOnce();
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });
});

describe('CalendarCard', () => {
  it('offers only the days between the first and the last, and shows the marked one', () => {
    const onPick = vi.fn();
    const onClose = vi.fn();
    render(
      <CalendarCard
        label="Choose processing date" value="2027-01-04" min="2027-01-03" max="2027-01-16"
        marked={{ date: '2027-01-16', label: 'Delivery 16 Jan 2027' }} onPick={onPick} onClose={onClose}
      />,
    );
    expect(screen.getByText('January 2027')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '2 Jan 2027' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '17 Jan 2027' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Previous month' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Next month' })).toBeDisabled();
    expect(screen.getByText('Delivery 16 Jan 2027')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '16 Jan 2027' }));
    expect(onPick).toHaveBeenCalledWith('2027-01-16');
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Choose processing date' }), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('goes on to the month the last day is in, and no further', () => {
    render(<CalendarCard label="Day" value="" min="2026-12-28" max="2027-01-02" onPick={() => {}} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Next month' }));
    expect(screen.getByText('January 2027')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next month' })).toBeDisabled();
  });
});

it('PhoneHeader goes back by an address or by what it is told to do', () => {
  const back = vi.fn();
  render(<MemoryRouter><PhoneHeader title="SKU Master" back="/products" backLabel="Back to Products" /><PhoneHeader title="Booqit" back={back} /></MemoryRouter>);
  expect(screen.getByRole('link', { name: 'Back to Products' })).toHaveAttribute('href', '/products');
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(back).toHaveBeenCalledOnce();
});
