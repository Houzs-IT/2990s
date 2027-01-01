import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

vi.mock('../../lib/product-story-api', () => ({ mediaUrl: () => '', homePhotoUrl: (key: string) => `https://photos.test/${key}` }));

import { HomesScreen } from './HomesView';
import { LongPage } from './LongPage';
import { PhotoScreen } from './PhotoScreen';
import { SalesScreen } from './SalesScreen';
import { emptyContent, type HomeFacts, type StoryContent, type StoryHome, type StoryItem, type StoryView } from './story-model';

afterEach(cleanup);
const home = (no: number, facts?: HomeFacts, over: Partial<StoryHome> = {}): StoryHome =>
  ({ id: `h${no}`, no, photo: { key: `${no}.jpg`, kind: 'image', small: `${no}-small.jpg` }, area: '', lay: '', say: '', ok: true, okBy: null, okAt: null, ...(facts ? { facts } : {}), ...over });
const HOMES = [
  home(1, { layout: '2A + L', shape: 'L-shape', seatSize: '28', fabricCode: 'EM-05', colour: 'EM-05 Rosewood', homeType: 'Condo', town: 'Ipoh', deliveredMonth: '2026-11' }),
  home(2, { layout: '1A + 2A', shape: '3-seater', fabricCode: 'CG-02', colour: 'CG-02 Sand' }),
  home(3, { layout: 'L + 2A', shape: 'L-shape', fabricCode: 'EM-07', colour: 'EM-07 Forest' }),
];
const item = (name: string): StoryItem => ({ id: name, name, h: '', t: 'Words', f: '', two: false, b1: '', b2: '', m: null, p1: null });
const view = (homes: StoryHome[] = HOMES, over: Partial<StoryContent> = {}): StoryView =>
  ({ modelName: 'NORDA', category: 'Sofa', series: 2, seriesName: 'Beyond', price: 3990, priceFrom: false, spec: [], content: { ...emptyContent(), items: [item('About'), item('Featured')], homes, ...over } });
const at = () => screen.queryByText(/^\d+ \/ \d+$/)?.textContent;
const known = () => Object.fromEntries(screen.queryAllByRole('term').map((t) => [t.textContent, t.nextElementSibling!.textContent]));
const tap = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const noop = vi.fn();

describe('the screen', () => {
  it('goes from one home to the next by its arrows and the small ones, and says what is known of each', () => {
    render(<HomesScreen view={view()} />);
    expect([at(), known()]).toEqual(['1 / 3', { Layout: '2A + L', 'Seat size': '28″', Colour: 'EM-05 Rosewood', Home: 'Condo, Ipoh', Delivered: 'November 2026' }]);
    expect(screen.queryByRole('button', { name: 'Previous photo' })).toBeNull();
    tap('Next photo');
    expect([at(), known()]).toEqual(['2 / 3', { Layout: '1A + 2A', Colour: 'CG-02 Sand' }]);
    tap(/^Photo 3, /);
    expect(at()).toBe('3 / 3');
    expect(screen.queryByRole('button', { name: 'Next photo' })).toBeNull();
    expect(screen.getByRole('button', { name: /^Photo 3, / })).toHaveAttribute('aria-pressed', 'true');
  });

  it('follows a finger', () => {
    render(<HomesScreen view={view()} />);
    const track = screen.getByRole('region', { name: 'Photos' });
    Object.defineProperty(track, 'clientWidth', { value: 700 });
    track.scrollLeft = 300;
    fireEvent.scroll(track);
    expect(at()).toBe('1 / 3');
    track.scrollLeft = 690;
    fireEvent.scroll(track);
    expect([at(), known().Layout]).toEqual(['2 / 3', '1A + 2A']);
  });

  it('chooses by shape, then by colour, and says so when the colour is another one', () => {
    render(<HomesScreen view={view()} />);
    const names = (group: string) => within(screen.getByRole('group', { name: group })).getAllByRole('button').map((b) => b.textContent);
    expect([names('Shape'), names('Colour')]).toEqual([['All 3', 'L-shape 2', '3-seater 1'], ['All', 'EM-05 Rosewood', 'CG-02 Sand', 'EM-07 Forest']]);
    tap(/^Photo 3, /);
    tap('L-shape 2');
    expect([at(), known().Layout]).toEqual(['1 / 2', '2A + L']);
    tap('CG-02 Sand');
    expect(at()).toBe('1 / 2');
    expect(screen.getByText('No L-shape in CG-02 Sand yet. This home has EM-05 Rosewood.')).toBeInTheDocument();
    tap('Next photo');
    expect(screen.getByText('No L-shape in CG-02 Sand yet. This home has EM-07 Forest.')).toBeInTheDocument();
    tap('All 3');
    expect([at() ?? 'one', known().Colour, screen.queryByText(/yet\./)]).toEqual(['one', 'CG-02 Sand', null]);
  });

  it('keeps a dozen colours out of the way until they are asked for', () => {
    render(<HomesScreen view={view(Array.from({ length: 9 }, (_, i) => home(i + 1, { shape: 'L-shape', colour: `EM-0${i + 1}` })))} />);
    const colours = () => within(screen.getByRole('group', { name: 'Colour' })).getAllByRole('button').length;
    // Every home has the same shape: there is nothing to choose.
    expect([screen.queryByRole('group', { name: 'Shape' }), colours()]).toEqual([null, 7]);
    tap('+4 more');
    expect(colours()).toBe(10);
  });

  it('goes on to the next home when the one on the screen is taken down, and stays when another is', () => {
    const { rerender } = render(<HomesScreen view={view()} />);
    tap('Next photo');
    rerender(<HomesScreen view={view(HOMES.slice(1))} />);
    expect([at(), known().Layout]).toEqual(['1 / 2', '1A + 2A']);
    rerender(<HomesScreen view={view(HOMES.slice(2))} />);
    expect([at(), known().Layout]).toEqual([undefined, 'L + 2A']);
  });

  it('shows the small photo until the large one is there, and never a broken one', () => {
    render(<HomesScreen view={view()} />);
    const photo = (file: string) => [...screen.getByRole('region', { name: 'Photos' }).querySelectorAll('img')].find((x) => x.src.endsWith(`/${file}`));
    expect([photo('1-small.jpg')!.style.opacity, photo('1.jpg')!.style.opacity]).toEqual(['', '0']);
    fireEvent.load(photo('1.jpg')!);
    expect(photo('1.jpg')!.style.opacity).toBe('1');
    // The large one cannot be had: the small one stays. Neither can: on to the next home.
    tap('Next photo');
    fireEvent.error(photo('2.jpg')!);
    expect([at(), photo('2.jpg'), !!photo('2-small.jpg')]).toEqual(['2 / 3', undefined, true]);
    fireEvent.error(photo('2-small.jpg')!);
    expect([at(), known().Layout]).toEqual(['2 / 2', 'L + 2A']);
  });

  it('asks again, out of sight, for one that failed, and has it back once it is there', () => {
    vi.useFakeTimers();
    const asked: Array<{ src: string; onload: () => void }> = [];
    vi.stubGlobal('Image', class { src = ''; onload = () => {}; constructor() { asked.push(this); } });
    render(<HomesScreen view={view([HOMES[0]!])} />);
    const photos = () => [...screen.getByRole('region', { name: 'Photos' }).querySelectorAll('img')];
    photos().forEach((x) => fireEvent.error(x));
    expect(screen.getByText(/could not be loaded/)).toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(20_000); });
    expect(asked.map((x) => x.src.split('/').at(-1)).sort()).toEqual(['1-small.jpg', '1.jpg']);
    // Nothing flickers while it is asked.
    expect(screen.getByText(/could not be loaded/)).toBeInTheDocument();
    act(() => { asked.find((x) => x.src.endsWith('/1-small.jpg'))!.onload(); });
    expect(known().Layout).toBe('2A + L');
    // With the network back it does not wait for its turn.
    asked.length = 0;
    fireEvent(window, new Event('online'));
    expect(asked.map((x) => x.src.split('/').at(-1))).toEqual(['1.jpg']);
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
});

describe('where it is', () => {
  const photoView = (v: StoryView, over = {}) => render(<PhotoScreen view={v} onBack={noop} onFull={noop} {...over} />);
  const tabs = () => within(screen.getByRole('navigation', { name: 'Items' })).queryAllByRole('button').map((b) => `${b.textContent}${b.getAttribute('aria-pressed') === 'true' ? '*' : ''}`);

  it('is the last in the photo view’s row, and back again', () => {
    photoView(view());
    expect(tabs()).toEqual(['About*', 'Featured', 'In real homes']);
    tap('In real homes');
    expect([tabs(), at()]).toEqual([['About', 'Featured', 'In real homes*'], '1 / 3']);
    tap('Featured');
    expect([tabs(), at()]).toEqual([['About', 'Featured*', 'In real homes'], undefined]);
  });

  it('stays on the item that is open when one above it goes', () => {
    const { rerender } = photoView(view());
    tap('Featured');
    rerender(<PhotoScreen view={view(HOMES, { items: [item('Featured')] })} onBack={noop} onFull={noop} />);
    expect(tabs()).toEqual(['Featured*', 'In real homes']);
    rerender(<PhotoScreen view={view(HOMES, { items: [item('Care')] })} onBack={noop} onFull={noop} />);
    expect(tabs()).toEqual(['Care*', 'In real homes']);
  });

  it('is not there without a photo to show, also when the last one goes', () => {
    photoView(view(HOMES, { homesOn: false }));
    expect(tabs()).toEqual(['About*', 'Featured']);
    cleanup();
    const { rerender } = photoView(view(), { atHomes: true });
    expect(tabs().at(-1)).toBe('In real homes*');
    rerender(<PhotoScreen view={view([])} atHomes onBack={noop} onFull={noop} />);
    expect(tabs()).toEqual(['About*', 'Featured']);
  });

  it('is all there is of a product that nothing is written of', () => {
    photoView(view(HOMES, { items: [] }));
    expect([tabs(), at()]).toEqual([['In real homes*'], '1 / 3']);
  });

  it('opens from the sales view too, where it says nothing without photos', () => {
    const open = vi.fn();
    const sales = (v: StoryView) => render(<SalesScreen view={v} onBack={noop} onPhoto={noop} onHomes={open} onFull={noop} />);
    sales(view());
    tap('In real homes');
    expect(open).toHaveBeenCalledOnce();
    cleanup();
    sales(view([]));
    expect(screen.queryByRole('button', { name: 'In real homes' })).toBeNull();
  });
});

describe('the long page', () => {
  it('has one at a time on a phone, and six side by side elsewhere until all are asked for', () => {
    const eight = view(Array.from({ length: 8 }, (_, i) => home(i + 1, { layout: `L${i + 1}` })));
    render(<LongPage view={eight} phone />);
    expect([at(), screen.queryAllByRole('figure').length]).toEqual(['1 / 8', 0]);
    cleanup();
    render(<LongPage view={eight} />);
    expect([at(), screen.getAllByRole('figure').length]).toEqual([undefined, 6]);
    tap('Show all 8');
    expect(screen.getAllByRole('figure')).toHaveLength(8);
    expect(screen.queryByRole('button', { name: /Show all/ })).toBeNull();
  });

  it('starts with the homes when nothing is written, and the specifications come after', () => {
    render(<LongPage view={{ ...view(HOMES, { items: [] }), spec: [{ name: 'Frame', text: 'Steel' }] }} phone />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('NORDA');
    expect(screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'))).toEqual(['In real homes', 'Photos', 'Specifications']);
    expect(screen.queryByText('This story is being prepared.')).toBeNull();
  });
});
