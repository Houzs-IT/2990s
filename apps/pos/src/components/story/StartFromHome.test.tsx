import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import type { SofaToday } from '@2990s/shared/pos/start-from-home';
import type { HomeFacts, StoryHome } from './story-model';

const mocks = vi.hoisted(() => ({ today: null as unknown, failed: false }));
vi.mock('../../lib/supabase', () => ({ supabase: null }));
vi.mock('../../lib/start-from-home', async (real) => ({ ...(await real<object>()), useSofaToday: () => ({ today: mocks.today, failed: mocks.failed }) }));
vi.mock('../../lib/fabric-series-queries', () => ({ useFabricSeriesNames: () => ({ data: [], isLoading: false }) }));
vi.mock('../../lib/product-story-api', () => ({ mediaUrl: () => '', homePhotoUrl: () => '' }));

import { StartedFromHome } from '../StartedFromHome';
import { StartFromHome } from './StartFromHome';

const home = (facts?: HomeFacts) => ({ id: 'h', no: 1, photo: null, area: '', lay: '', say: '', ok: true, okBy: null, okAt: null, ...(facts ? { facts } : {}) }) as StoryHome;
const facts: HomeFacts = { parts: ['2S'], seatSize: '30', fabricCode: 'CG-002', colour: 'CG-002 Sand', town: 'Ipoh' };
const sofa = (sizes: string[]): SofaToday => ({
  name: 'NORDA', combos: [],
  fabrics: [{ id: 'CG', label: 'CG', tier: '', defaultSurcharge: 0, active: true, sortOrder: 0, sofaTier: null, bedframeTier: null }],
  colours: [{ fabricId: 'CG', colourId: 'CG-002', label: 'Sand', swatchHex: null, active: true, sortOrder: 0 }],
  model: {
    compartments: [{ code: '2S', normalizedCode: '2S', label: '2S', priceSen: 1, imageKey: undefined, group: '2-seater' }], sizes, fabricIds: ['CG-002'], accessories: [], accessoriesNeeded: [], legHeights: [], specials: [],
    sellingRows: [{ code: 'NORDA-2S', sellPriceSen: 0, seatHeightPrices: [{ height: '30', tier: 'PRICE_2', sellingPriceSen: 279000 }] }], modelId: 'm1', modelName: 'NORDA', modelCode: 'NORDA',
  },
} as unknown as SofaToday);
beforeEach(() => { mocks.today = sofa(['30']); mocks.failed = false; });
afterEach(cleanup);

const Here = () => { const l = useLocation(); return <p>At {l.pathname}{decodeURIComponent(l.search)}</p>; };
const show = (h: StoryHome, sku: string | undefined = 'sku-1') => render(
  <MemoryRouter><Routes><Route path="/" element={<StartFromHome h={h} sku={sku} name="NORDA" series={2} />} /><Route path="*" element={<Here />} /></Routes></MemoryRouter>,
);
const button = () => screen.queryByRole('button', { name: 'Start from this layout' });

it('goes to Choose layout with the sofa, and nothing else that is known of the home', () => {
  show(home(facts));
  fireEvent.click(button()!);
  expect(screen.getByText('At /configure/sku-1?from=2S&seat=30&fabric=CG-002&colour=CG-002+Sand')).toBeInTheDocument();
});

it('says what is not sold now instead of the button', () => {
  mocks.today = sofa(['26']);
  show(home(facts));
  expect([button(), screen.getByRole('status').textContent]).toEqual([null, 'Not sold now30″ is not sold for NORDA now. Use Choose layout to pick another size.']);
  cleanup();
  mocks.today = null;
  render(<MemoryRouter><StartFromHome h={home(facts)} sku={undefined} name="NORDA" series={2} /></MemoryRouter>);
  expect(screen.getByRole('status')).toHaveTextContent('Not sold nowNORDA is not on the POS now.');
});

it('waits for today’s prices, and is not there when they cannot be read or the compartments are not known', () => {
  mocks.today = null;
  show(home(facts));
  expect(button()).toBeDisabled();
  cleanup();
  mocks.failed = true;
  expect(show(home(facts)).container).toBeEmptyDOMElement();
  cleanup();
  Object.assign(mocks, { today: sofa(['30']), failed: false });
  for (const h of [home(), home({ ...facts, parts: undefined }), home({ ...facts, seatSize: '24/30' })]) { expect(show(h).container).toBeEmptyDOMElement(); cleanup(); }
});

it('hands the sofa to Choose layout once, and says where it began', () => {
  const onLand = vi.fn();
  const from = { parts: ['2S'], seatSize: '30', fabricCode: 'CG-002', colour: 'CG-002 Sand' };
  const open = (f = from) => <StartedFromHome from={f} sku="sku-1" onLand={onLand} />;
  mocks.today = null;
  const { rerender } = render(open());
  expect(onLand).not.toHaveBeenCalled();
  mocks.today = sofa(['30']);
  rerender(open());
  mocks.today = sofa(['30']);
  rerender(open());
  expect(onLand).toHaveBeenCalledOnce();
  expect(onLand).toHaveBeenCalledWith({ start: expect.objectContaining({ ok: true, depth: '30' }), fabric: expect.objectContaining({ colourId: 'CG-002' }), said: 'From a customer’s home: 2S, 30″, CG-002 Sand.' });
  cleanup();
  render(open({ ...from, fabricCode: 'EZ005', colour: 'EZ005 Clay' }));
  expect(onLand.mock.lastCall![0]).toMatchObject({ fabric: null, said: 'From a customer’s home: 2S, 30″. EZ005 Clay is not sold for NORDA now. Choose a fabric.' });
  cleanup();
  mocks.today = sofa(['26']);
  render(open());
  expect(onLand.mock.lastCall![0]).toMatchObject({ start: { ok: false }, fabric: null, said: 'Not sold now. 30″ is not sold for NORDA now. Use Choose layout to pick another size.' });
  cleanup();
  // The prices cannot be read: that is not the same as not sold.
  Object.assign(mocks, { today: null, failed: true });
  render(open());
  expect(onLand.mock.lastCall![0]).toMatchObject({ start: null, said: expect.stringMatching(/^2S, 30″, CG-002 Sand could not be put on the canvas, because today’s prices could not be read\./) });
});
