// Screens 34 to 36b on the practice server: what a tap saves, what stays as it was, and Undo.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => { vi.stubEnv('VITE_API_URL', 'http://localhost/api'); });
const sent = vi.hoisted(() => [] as { method: string; path: string; body: any }[]);
vi.mock('../../../lib/supabase', () => ({ supabase: {} }));
vi.mock('../../../lib/apiClient', async (original) => {
  const { handleSimulationRequest } = await import('../../../simulation/api');
  const authedFetchRaw = (path: string, init: RequestInit = {}) => {
    if (init.method) sent.push({ method: init.method, path, body: init.body ? JSON.parse(String(init.body)) : undefined });
    return handleSimulationRequest(`http://localhost/api/scm${path}`, init);
  };
  return {
    ...(await original<object>()), authedFetchRaw,
    authedFetch: async (path: string, init?: RequestInit) => {
      const r = await authedFetchRaw(path, init);
      if (!r.ok) throw new Error(`${r.status}: ${await r.text()}`);
      return r.json();
    },
  };
});

import { handleSimulationRequest, resetSimulation } from '../../../simulation/api';
import * as fixtures from '../../../simulation/fixtures';
import { resetProductPromos } from '../../../simulation/product-promos';
import { Delivery } from './Delivery';
import { Pwp } from './Pwp';
import { Vouchers } from './Vouchers';

const show = (page: React.ReactNode, at = '/') => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <RouterProvider router={createMemoryRouter([{ path: '*', element: page }], { initialEntries: [at] })} />
  </QueryClientProvider>,
);
const ask = async (path: string, method = 'GET', body?: unknown) =>
  (await handleSimulationRequest(`http://localhost/api/scm${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body) })).json();
const tap = async (name: string | RegExp, inside: { getByRole: typeof screen.getByRole } = screen) => { await act(async () => { fireEvent.click(inside.getByRole('button', { name })); }); };
const said = (words: string) => screen.findByText(words, { selector: '[role="status"] *' });
const writes = () => sent.map(({ method, path, body }) => [method, path, body]);

beforeEach(() => {
  localStorage.clear();
  resetSimulation();
  resetProductPromos();
  sent.length = 0;
  // Campaign Promos has a fetch of its own (lib/products/campaign-promo-queries.ts).
  vi.stubGlobal('fetch', handleSimulationRequest);
});
afterEach(() => { cleanup(); resetProductPromos(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('PWP rules', () => {
  it('saves only the switch, and puts it back with Undo', async () => {
    show(<Pwp readonly={false} />);
    const on = await screen.findByRole('switch', { name: 'PWP 1' });
    await act(async () => { fireEvent.click(on); });
    await said('PWP 1 off');
    expect(on).toHaveAttribute('aria-checked', 'false');
    await tap('Undo');
    await said('Put back as it was');
    await waitFor(() => expect(on).toHaveAttribute('aria-checked', 'true'));
    expect(writes()).toEqual([['PATCH', '/pwp-rules/demo-pwp-rule', { active: false }], ['PATCH', '/pwp-rules/demo-pwp-rule', { active: true }]]);
  });

  it('changes the quantity and sends the rest of the rule back as it was', async () => {
    await ask('/pwp-rules/demo-pwp-rule', 'PATCH', { triggerSizeCodes: ['K'], eligibleRewardModelIds: [] });
    show(<Pwp readonly={false} />);
    await tap(await screen.findByRole('button', { name: /^Change PWP 1/ }).then((b) => b.getAttribute('aria-label')!));
    const dialog = screen.getByRole('dialog', { name: 'PWP 1' });
    expect(within(dialog).getByText('King only')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Get: Every bedframe' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Save' })).toBeDisabled();
    await tap('More, Quantity');
    await tap('Save');
    await said('Saved');
    expect(writes()).toEqual([['PATCH', '/pwp-rules/demo-pwp-rule', {
      type: 'pwp', qtyPerTrigger: 2, triggerCategory: 'MATTRESS', triggerEligibleModelIds: ['demo-model-akka'], triggerComboIds: [], triggerSizeCodes: ['K'], triggerCompartments: [],
      rewardCategory: 'BEDFRAME', eligibleRewardModelIds: [], rewardComboIds: [], rewardSizeCodes: [], rewardCompartments: [],
    }]]);
  });

  it('adds a rule once both sides are chosen, every mattress as nothing chosen', async () => {
    show(<Pwp readonly={false} />);
    await screen.findByText('PWP 1');
    await tap('New PWP or promo rule');
    fireEvent.click(screen.getByRole('tab', { name: 'Promo' }));
    await tap('Buy: Choose');
    await tap('All');
    await tap('Done');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await tap('Get: Choose');
    fireEvent.click(screen.getByRole('tab', { name: 'Sofa' }));
    await tap(/BOOQIT 1A\(LHF\) \+ 1NA \+ 1A\(RHF\)/);
    await tap('Done');
    await tap('Save');
    await said('Promo 1 saved. It is on for new orders.');
    expect(sent.at(-1)!.body).toMatchObject({ type: 'promo', active: true, triggerCategory: 'MATTRESS', triggerEligibleModelIds: [], rewardCategory: 'SOFA', rewardComboIds: ['demo-combo-straight'] });
    expect(await screen.findByRole('switch', { name: 'Promo 1' })).toHaveAttribute('aria-checked', 'true');
  });

  it('asks before it removes one', async () => {
    show(<Pwp readonly={false} />);
    await tap((await screen.findByRole('button', { name: /^Change PWP 1/ })).getAttribute('aria-label')!);
    await tap('Remove');
    expect(writes()).toEqual([]);
    await tap('Remove PWP 1');
    await said('PWP 1 removed');
    expect(await screen.findByText('No PWP or Promo rules yet.')).toBeInTheDocument();
  });
});

describe('Free gifts', () => {
  const akka = async () => { show(<Pwp readonly={false} />, '/?show=gifts'); await tap(await screen.findByRole('button', { name: /AKKA-FIRM/ }).then((b) => b.textContent!)); };

  it('says what one mattress gets, and keeps each size its own protector', async () => {
    const [k, q, pillow] = fixtures.modelGifts[0]!.gifts;
    await akka();
    // No protector is made for the 200 × 200, so it is said apart.
    expect(screen.getByText(/2 pillows, 1 protector$/)).toBeInTheDocument();
    expect(screen.getByText(/2 pillows$/)).toBeInTheDocument();
    const king = screen.getByRole('region', { name: 'King' });
    expect(within(king).getByText('Sleep essentials')).toBeInTheDocument();
    await tap('More, King waterproof mattress protector', within(king));
    await tap('Save');
    await said('Saved');
    expect(writes()).toEqual([['PUT', '/model-free-gifts', { modelId: 'demo-model-akka', gifts: [{ ...k, qty: 2 }, q, pillow] }]]);
    await tap('Undo');
    await said('Put back as it was');
    expect(sent.at(-1)!.body.gifts).toEqual([k, q, pillow]);
  });

  it('gives another gift for one size', async () => {
    await akka();
    await tap('Add a gift', within(screen.getByRole('region', { name: 'Queen' })));
    await tap('Throw blanket');
    await tap('Save');
    await said('Saved');
    expect(sent.at(-1)!.body.gifts.at(-1)).toEqual({ giftProductId: 'mfg-demo-throw', qty: 1, campaignName: null, condition: { scope: 'variant', sizeCodes: ['Q'] } });
  });

  it('gives a product without one its first gift', async () => {
    show(<Pwp readonly={false} />, '/?show=gifts');
    await screen.findByText('AKKA-FIRM');
    await tap('New free gift');
    fireEvent.click(screen.getByRole('tab', { name: 'Bedframe' }));
    await tap('ARIA');
    await tap('Add a gift', within(screen.getByRole('region', { name: 'Every size' })));
    await tap('Contour pillow');
    await tap('Save');
    await said('Saved');
    expect(sent.at(-1)!.body).toEqual({ modelId: 'demo-model-aria', gifts: [{ giftProductId: 'mfg-demo-pillow', qty: 1, campaignName: null }] });
    expect(await screen.findByRole('button', { name: /ARIA/ })).toHaveTextContent('1 pillow');
  });
});

describe('Free items', () => {
  it('keeps what an item is narrowed to, and starts a new campaign switched off', async () => {
    const eligible = [{ modelId: 'demo-model-booqit', scope: 'compartment', compartments: ['CNR'] }];
    await ask('/free-item-campaigns/demo-free-pillow', 'PATCH', { eligible });
    show(<Pwp readonly={false} />, '/?show=items');
    expect(await screen.findByText('BOOQIT · Only with CNR')).toBeInTheDocument();
    await tap(/^Change Demo complimentary sleep accessory: /);
    await tap('Items: BOOQIT');
    fireEvent.click(screen.getByRole('tab', { name: 'Others' }));
    await tap('Contour pillow');
    await tap('Done');
    await tap('Save');
    await said('Saved');
    expect(sent.at(-1)!.body).toEqual({ name: 'Demo complimentary sleep accessory', active: true, maxFreeQty: 2, eligible: [...eligible, { modelId: 'demo-model-pillow', scope: 'model' }] });

    await tap('New free items');
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Lucky Draw' } });
    await tap('Items: Choose');
    await tap('Throw blanket');
    await tap('Done');
    await tap('Save');
    expect(await screen.findByRole('switch', { name: 'Lucky Draw' })).toHaveAttribute('aria-checked', 'false');
  });
});

describe('Delivery fee', () => {
  it('saves a fee in whole RM, and the old one again with Undo', async () => {
    show(<Delivery readonly={false} />);
    await tap(await screen.findByRole('button', { name: /^Base fee/ }).then((b) => b.textContent!));
    fireEvent.change(screen.getByRole('textbox', { name: 'Base fee' }), { target: { value: '275.50' } });
    await tap('Save');
    await said('Saved');
    await tap('Undo');
    await said('Put back as it was');
    expect(writes()).toEqual([['PATCH', '/delivery-fees', { baseFee: 275 }], ['PATCH', '/delivery-fees', { baseFee: 250 }]]);
  });

  it('sends back what a special fee is narrowed to, and its name', async () => {
    const target = [{ modelId: 'demo-model-booqit', scope: 'compartment', compartments: ['CNR'] }];
    const { id } = await ask('/delivery-fees/special', 'PUT', { target, standaloneFee: 500, crossCatFollowupFee: 250, label: 'Sofa with CNR' });
    show(<Delivery readonly={false} />);
    const row = await screen.findByRole('button', { name: /Sofa with CNR/ });
    expect(row).toHaveTextContent('BOOQIT · Only with CNR');
    await act(async () => { fireEvent.click(row); });
    await tap('More, Standalone');
    await tap('Save');
    await said('Saved');
    expect(sent.at(-1)).toEqual({ method: 'PUT', path: '/delivery-fees/special', body: { id, target, standaloneFee: 550, crossCatFollowupFee: 250, label: 'Sofa with CNR' } });
  });

  it('saves a lead time once, after the last tap', async () => {
    show(<Delivery readonly={false} />);
    const more = await screen.findByRole('button', { name: 'More: days, Sofa' });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    for (let i = 0; i < 3; i += 1) { fireEvent.click(more); act(() => { vi.advanceTimersByTime(400); }); }
    expect(screen.getByText('33 days')).toBeInTheDocument();
    expect(writes()).toEqual([]);
    act(() => { vi.advanceTimersByTime(200); });
    vi.useRealTimers();
    await said('Sofa: 33 days');
    expect(writes()).toEqual([['PATCH', '/delivery-fees', { sofaLeadDays: 33 }]]);
  });

  it('saves the old number again when it is tapped back while the first save is on its way', async () => {
    show(<Delivery readonly={false} />);
    const more = await screen.findByRole('button', { name: 'More: days, Sofa' });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    fireEvent.click(more);
    act(() => { vi.advanceTimersByTime(600); });
    fireEvent.click(screen.getByRole('button', { name: 'Fewer: days, Sofa' }));
    await act(async () => {}); // the first save is done
    act(() => { vi.advanceTimersByTime(600); });
    vi.useRealTimers();
    await said('Sofa: 30 days');
    expect(writes()).toEqual([['PATCH', '/delivery-fees', { sofaLeadDays: 31 }], ['PATCH', '/delivery-fees', { sofaLeadDays: 30 }]]);
  });

  it('does not lose a lead time when the page is left at once', async () => {
    const page = show(<Delivery readonly={false} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Fewer: days, Mattress + bedframe' }));
    page.unmount();
    await waitFor(() => expect(writes()).toEqual([['PATCH', '/delivery-fees', { mattressBedframeLeadDays: 13 }]]));
  });
});

describe('Campaign Promos', () => {
  const use = async () => {
    await ask('/pos-cart', 'PUT', { lines: [{ key: 'mattress', qty: 1, config: { productId: 'mfg-demo-akka-k', kind: 'size', total: 2990 } }], sourceQuoteId: null });
    const { redemptionId } = await ask('/campaign-promos/demo-home-100/claim', 'POST', { appliedCenti: 10000 });
    await ask(`/campaign-promos/redemptions/${redemptionId}/confirm`, 'POST', { soDocNo: 'DEMO-SO-0000', customerName: 'Demo C.' });
  };
  const vouchers = async () => (await ask('/campaign-promos')).campaigns;

  it('gives a voucher back after asking', async () => {
    await use();
    show(<Vouchers readonly={false} />);
    await tap(/^Change DEMO HOME RM100: RM 100, 99 left/, { getByRole: (await screen.findByText('99 left')) && screen.getByRole });
    await tap(/Redemptions/);
    await tap('Release the voucher of DEMO-SO-0000', { getByRole: (await screen.findByText('DEMO-SO-0000')) && screen.getByRole });
    expect(await vouchers()).toMatchObject([{ stockUsed: 1 }]);
    await tap('Put 1 back');
    expect(await screen.findByText(/^Put back · Demo C\./)).toBeInTheDocument();
    expect(await vouchers()).toMatchObject([{ stockUsed: 0 }]);
  });

  it('does not let the quantity go below what is used, and saves only what was changed', async () => {
    await use();
    show(<Vouchers readonly={false} />);
    await tap(/^Change DEMO HOME RM100/, { getByRole: (await screen.findByText('99 left')) && screen.getByRole });
    const quantity = screen.getByLabelText('Quantity', { selector: 'input' });
    fireEvent.focus(quantity);
    fireEvent.change(quantity, { target: { value: '0' } });
    fireEvent.blur(quantity);
    expect(quantity).toHaveValue('1');
    expect(screen.getByRole('button', { name: 'Less, Quantity' })).toBeDisabled();
    expect(screen.getByText('1 per order')).toBeInTheDocument();
    const before = (await vouchers())[0];
    await tap('Save');
    await said('Saved');
    expect((await vouchers())[0]).toEqual({ ...before, stockTotal: 1, remaining: 0, updatedAt: expect.any(String) });
    expect(await screen.findByText('All used')).toBeInTheDocument();
  });

  it('starts a new voucher switched off', async () => {
    show(<Vouchers readonly={false} />);
    await screen.findByText('100 left');
    await tap('New voucher');
    await tap('Add RM 10');
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'RM 10 Home Voucher' } });
    await tap('Save');
    expect(await screen.findByRole('switch', { name: 'RM 10 Home Voucher' })).toHaveAttribute('aria-checked', 'false');
    expect((await vouchers()).at(-1)).toMatchObject({ valueCenti: 1000, stockTotal: 0, maxPerOrder: 1, active: false });
  });
});

describe('someone who may only look', () => {
  it('has the lists, and nothing to change them with', async () => {
    show(<Pwp readonly />);
    expect(await screen.findByRole('switch', { name: 'PWP 1' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'New PWP or promo rule' })).not.toBeInTheDocument();
    cleanup();
    show(<Delivery readonly />);
    expect(await screen.findByText('30 days')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /days/ })).not.toBeInTheDocument();
    cleanup();
    await ask('/campaign-promos/demo-home-100', 'PATCH', { stockTotal: 50 });
    show(<Vouchers readonly />);
    await tap(/^Change DEMO/, { getByRole: (await screen.findByText('50 left')) && screen.getByRole });
    expect(await screen.findByText('Not redeemed yet.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
  });
});
