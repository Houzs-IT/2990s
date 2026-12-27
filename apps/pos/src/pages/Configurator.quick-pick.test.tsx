import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { BUNDLES } from '@2990s/shared';
import type { SofaAccessoryOption } from '../lib/sofa-accessories';

// The view needs no backend; prevent API clients from initializing real sessions.
vi.mock('../lib/supabase', () => ({ supabase: {} }));
import { SofaQuickPick } from './Configurator';

afterEach(cleanup);

describe('Quick Pick card actions', () => {
  it('keeps saved layout selection, edit, mirror and remove as independent native buttons', () => {
    const item = { id: 'test-pick', source: 'personal' as const, label: 'Test layout', modules: [['1A(LHF)'], ['2A(RHF)']], depth: '24' };
    const select = vi.fn();
    const edit = vi.fn();
    const remove = vi.fn();
    const mirror = vi.fn();
    const { container } = render(
      <SofaQuickPick
        isLoading={false} rows={[]} picked={null} onPick={vi.fn()}
        quickFlip="R" onFlipChange={vi.fn()} depth="24" maxDepth="28"
        personalQuickPicks={[item]} pickedQuickPickId={item.id}
        onQuickPickSelect={select} onQuickPickEdit={edit}
        onQuickPickDelete={remove} onToggleQpMirror={mirror}
        priceForLayout={() => 2990}
      />,
    );
    expect(container.querySelector('button button')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Select Test layout' }));
    expect(select).toHaveBeenCalledExactlyOnceWith(item);
    fireEvent.click(screen.getByRole('button', { name: /Edit in Customize/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Mirror left to right' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    const ask = within(screen.getByRole('group', { name: 'Remove Quick Pick' }));
    fireEvent.click(ask.getByRole('button', { name: 'Keep' }));
    expect(remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    fireEvent.click(within(screen.getByRole('group', { name: 'Remove Quick Pick' })).getByRole('button', { name: 'Remove' }));
    expect(edit).toHaveBeenCalledExactlyOnceWith(item);
    expect(remove).toHaveBeenCalledExactlyOnceWith(item);
    expect(mirror).toHaveBeenCalledOnce();
    expect(select).toHaveBeenCalledTimes(1);
  });

  it('changes chaise orientation without selecting the preset again', () => {
    const bundle = BUNDLES.find((row) => row.id === '2+L')!;
    const select = vi.fn();
    const flip = vi.fn();
    const { container } = render(
      <SofaQuickPick
        isLoading={false} rows={[{ bundle, price: 2990, active: true }]}
        picked={bundle.id} onPick={select} quickFlip="R" onFlipChange={flip}
        depth="24" maxDepth="28"
      />,
    );
    expect(container.querySelector('button button')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'L' }));
    expect(flip).toHaveBeenCalledExactlyOnceWith('L');
    expect(select).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Select ' + bundle.label }));
    expect(select).toHaveBeenCalledExactlyOnceWith(bundle.id);
  });

  it('shows saved accessories on the card and hero and passes the full layout into live pricing', () => {
    const layout = {
      cells: [{ id: 'saved-sofa', moduleId: '2NA', x: 0, y: 0, rot: 0 as const }],
      accessories: [{ id: 'saved-cushion', modelId: 'cushion', cellId: 'saved-sofa', slot: 0 }],
    };
    const item = { id: 'with-pieces', source: 'global' as const, label: 'With cushion', modules: [['2NA']], layout, depth: '24' };
    const price = vi.fn(() => 1125.75);
    const accessoryOptions = new Map<string, SofaAccessoryOption>([
      ['cushion', { modelId: 'cushion', productId: 'bc', code: 'BC06', name: 'Back cushion', role: 'back', priceSen: 25000, armWidthCm: 0 }],
    ]);
    const { container } = render(
      <SofaQuickPick isLoading={false} rows={[]} picked={null} onPick={vi.fn()}
        quickFlip="R" onFlipChange={vi.fn()} depth="24" maxDepth="24"
        globalQuickPicks={[item]} pickedQuickPickId={item.id} priceForLayout={price}
        accessoryOptions={accessoryOptions} />,
    );
    expect(price).toHaveBeenCalledWith(item.modules, layout, '24');
    expect(screen.getByText('RM1,125.75')).toBeInTheDocument();
    expect(container.querySelectorAll('[data-accessory-id="saved-cushion"]')).toHaveLength(2);
    // The sofa itself is symmetric, but an accessory on one side can be mirrored.
    expect(screen.getByRole('button', { name: 'Mirror left to right' })).toBeInTheDocument();
  });
});

// Owner 2026-12-25: 「明明我 save quick pick 的话是 save 给全部人的」. The bin on the card
// read as a lock, and the picks saved as his own alone had no way to everyone.
describe('Quick Picks everyone sees, and one person’s own', () => {
  const pick = (id: string, source: 'global' | 'personal') => ({ id, source, label: id, modules: [['7FT']], depth: 'DEFAULT' });
  const shared = pick('Shared', 'global');
  const own = pick('Own', 'personal');
  const share = vi.fn();
  const remove = vi.fn();
  const show = (picked: { id: string }, canCurate: boolean) => {
    cleanup();
    share.mockReset();
    remove.mockReset();
    render(
      <SofaQuickPick isLoading={false} rows={[]} picked={null} onPick={vi.fn()} quickFlip="R" onFlipChange={vi.fn()}
        depth="DEFAULT" maxDepth="DEFAULT" globalQuickPicks={[shared]} personalQuickPicks={[own]} pickedQuickPickId={picked.id}
        canCurate={canCurate} onQuickPickShare={share} onQuickPickDelete={remove} />,
    );
    return screen.getAllByRole('button').map((b) => b.textContent!.trim()).filter((t) => /^(Edit|Share with|Remove)/.test(t));
  };

  it('offers a salesperson nothing on a shared pick but to use it, and only Remove on their own', () => {
    expect(show(shared, false)).toEqual(['Edit in Customize →']);
    expect(show(own, false)).toEqual(['Edit in Customize →', 'Remove']);
    expect(screen.getByText(/only you see these/)).toBeInTheDocument();
  });

  it('lets whoever may edit Products share their own, and remove a shared one for everyone', () => {
    expect(show(own, true)).toEqual(['Edit in Customize →', 'Share with everyone', 'Remove']);
    fireEvent.click(screen.getByRole('button', { name: 'Share with everyone' }));
    expect(share).toHaveBeenCalledExactlyOnceWith(own);

    expect(show(shared, true)).toEqual(['Edit in Customize →', 'Remove']);
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(screen.getByRole('group', { name: 'Remove Quick Pick' })).toHaveTextContent('Remove it for everyone?');
    expect(remove).not.toHaveBeenCalled();
  });

  it('says so when Houzs refuses, and leaves the card as it was', async () => {
    show(own, true);
    share.mockRejectedValue(new Error('403 Forbidden'));
    fireEvent.click(screen.getByRole('button', { name: 'Share with everyone' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not share it. 403 Forbidden');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Share with everyone' })).toBeEnabled());
  });
});
