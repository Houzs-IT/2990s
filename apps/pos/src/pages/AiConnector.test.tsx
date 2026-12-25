import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';

const who = vi.hoisted(() => ({ user: { id: 'boss' } as { id: string } | null, signOut: vi.fn() }));
vi.mock('../lib/apiClient', () => ({
  IS_HOUZS: true, bearerToken: async () => 'token',
  authedFetch: async () => ({ staff: [{ userId: 3, name: 'Tan', staffCode: 'S-3' }, { userId: 4, name: 'Left', active: false }, { userId: null, name: 'No login' }, { userId: 2, name: 'Mei', staffCode: 'S-2' }] }),
}));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ ...who, loading: false }) }));
vi.mock('../components/Topbar', () => ({ Topbar: () => null }));
vi.mock('../lib/queries', () => ({ useShowroomSalesStaff: () => ({ data: [], error: null, refetch: vi.fn() }) }));
vi.stubEnv('VITE_API_URL', 'https://api.test');

const { AiConnector } = await import('./AiConnector');
const { AiConnect } = await import('./AiConnect');
const { AuthGate } = await import('../components/AuthGate');

const app = { id: 'a1', userId: 2, app: 'Claude', createdAt: '2026-12-01T00:00:00Z', lastUsedAt: null };
const boss = { name: 'Owner', manager: true, level: 'change', paused: false, address: 'https://api.test/mcp', apps: [] };
/** What the server says, by path. Changed by what is sent to it, as the real one is. */
let server: Record<string, any>;
let sent: Array<[string, string, unknown]>;
let refuse: string | null;
beforeEach(() => {
  who.user = { id: 'boss' }; who.signOut.mockReset();
  sent = []; refuse = null;
  server = {
    '/me': boss,
    '/people': { paused: false, defaultLevel: 'off', updatedByName: null, apps: [app], people: [{ userId: 2, name: 'Mei', title: 'Sales Marketing', level: 'read', setByName: 'Owner', manager: false }, { userId: 9, name: 'Moved away', title: null, level: 'read', setByName: 'Owner', manager: false }] },
    '/tools': { tools: [
      { name: 'get_story', title: 'Read a product story', area: 'Products and stories', kind: 'read', removes: false, about: 'One story.', who: 'Everyone allowed', on: true, yours: true },
      { name: 'commission_rules', title: 'Read the commission rules', area: 'Commission', kind: 'read', removes: false, about: 'The rates.', who: 'Those who can open Commission', on: true, yours: false },
      { name: 'set_series', title: 'Put products in a series', area: 'Products and stories', kind: 'change', removes: false, about: 'Moves products.', who: 'Marketing', on: false, yours: true },
    ] },
    '/activity?': { more: false, calls: [
      { id: 'c1', at: '2026-12-25T06:00:00Z', name: 'Mei', app: 'Claude', kind: 'change', title: 'Put products in a series', what: 'Put ELKE in Beyond', status: 'done', note: null, planned: true },
      { id: 'c2', at: '2026-12-25T05:00:00Z', name: 'Mei', app: 'Claude', kind: 'change', title: 'Edit a voucher campaign', what: 'campaign: Home', status: 'refused', note: 'This account cannot open that part.', planned: false },
    ] },
    '/activity/c1/lines': { lines: [{ what: 'ELKE', from: '', to: 'Beyond' }] },
    '/consent?request=ok': { name: 'Mei', app: 'Claude', returnsTo: 'claude.ai', level: 'read', paused: false, proof: null },
  };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const path = url.replace('https://api.test/ai-connector', '');
    if (init?.method === 'GET') return path in server ? Response.json(server[path]) : Response.json({ reason: 'This request has ended.' }, { status: 404 });
    const body = JSON.parse(String(init!.body)) as Record<string, unknown>;
    sent.push([init!.method!, path, body]);
    // Long enough for the screen to have moved on, as it has with a real server.
    await new Promise((r) => setTimeout(r, 30));
    if (refuse) return Response.json({ reason: refuse }, { status: 403 });
    if (path.startsWith('/people/')) server['/people'].people.find((p: { userId: number }) => path === `/people/${p.userId}`)!.level = body.level;
    if (path === '/settings') Object.assign(server['/people'], body);
    if (path.endsWith('/disconnect')) server['/me'] = { ...server['/me'], apps: [] };
    if (path === '/consent' && server['/consent?request=ok'].proof === 'pin' && body.pin !== '246810') return Response.json({ reason: 'That is not your PIN.' }, { status: 403 });
    return Response.json(path === '/consent' ? { redirect: 'https://claude.ai/back?code=1' } : { ok: true });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const open = (path: string, qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })) => ({ qc, ...render(
  <QueryClientProvider client={qc}>
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/ai-connector/:tab?" element={<AiConnector />} />
        <Route path="/ai-connect" element={<AuthGate><AiConnect /></AuthGate>} />
        <Route path="*" element={<Elsewhere />} />
      </Routes>
    </MemoryRouter>
  </QueryClientProvider>,
) });
const Elsewhere = () => { const at = useLocation(); return <p>{`${at.pathname} from ${(at.state as { from?: string } | null)?.from ?? 'nowhere'}`}</p>; };
const levelOf = (name: string) => screen.getByLabelText<HTMLSelectElement>(`What an app may do for ${name}`);

describe('who sees what', () => {
  it('tells someone who is not allowed, and shows them nothing else', async () => {
    server['/me'] = { ...boss, manager: false, level: 'off' };
    open('/ai-connector');
    expect(await screen.findByText(/not allowed to use the AI Connector yet/)).toBeInTheDocument();
    expect(screen.queryByRole('navigation')).toBeNull();
  });
  it('gives someone allowed to look things up no settings, even at that address', async () => {
    server['/me'] = { ...boss, manager: false, level: 'read' };
    open('/ai-connector/people');
    expect(await screen.findByText('As you, it can look things up. It cannot change anything.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'People' })).toBeNull();
    fireEvent.click(screen.getByRole('link', { name: 'Tools' }));
    fireEvent.click(await screen.findByText('Products and stories'));
    expect(screen.getByText('Read a product story')).toBeInTheDocument();
    expect(screen.queryByRole('switch')).toBeNull();
    // Commission is not theirs: the part says so, and lists nothing beside its name.
    expect(screen.getByText('Not open to your account')).toBeInTheDocument();
  });
  it('never shows the next person on a tablet what the last one saw', async () => {
    const { qc, unmount } = open('/ai-connector');
    await screen.findByText('Connect Claude');
    unmount();
    who.user = { id: 'tan' };
    server['/me'] = { ...boss, manager: false, level: 'off' };
    open('/ai-connector', qc);
    expect(screen.queryByText('Connect Claude')).toBeNull();
    expect(await screen.findByText(/not allowed/)).toBeInTheDocument();
  });
});

describe('People', () => {
  it('lists the staff who are here now, and whoever was set and has gone, those first', async () => {
    open('/ai-connector/people');
    await screen.findByText('Tan');
    const list = screen.getAllByRole('listitem').map((x) => within(x).getAllByText(/./)[0]!.textContent);
    expect(list).toEqual(['Mei', 'Moved away', 'Tan']);
    expect(levelOf('Mei')).toHaveDisplayValue('Read only');
    expect(levelOf('Tan')).toHaveDisplayValue('Default (Off)');
    expect(screen.getByText("set by Owner · not on 2990's staff list now")).toBeInTheDocument();
  });
  it('sets one person, and everyone else', async () => {
    open('/ai-connector/people');
    await screen.findByText('Tan');
    fireEvent.change(levelOf('Mei'), { target: { value: 'change' } });
    await waitFor(() => expect(sent).toEqual([['PUT', '/people/2', { name: 'Mei', level: 'change' }]]));
    expect(await screen.findByText('Mei: Can change')).toBeInTheDocument();
    fireEvent.change(levelOf('Mei'), { target: { value: 'default' } });
    await waitFor(() => expect(sent.at(-1)).toEqual(['PUT', '/people/2', { name: 'Mei', level: null }]));
    fireEvent.click(screen.getByLabelText(/^Read only/));
    await waitFor(() => expect(sent.at(-1)).toEqual(['PUT', '/settings', { defaultLevel: 'read' }]));
    await waitFor(() => expect(levelOf('Tan')).toHaveDisplayValue('Default (Read only)'));
    fireEvent.click(screen.getByRole('switch', { name: 'AI Connector' }));
    await waitFor(() => expect(sent.at(-1)).toEqual(['PUT', '/settings', { paused: true }]));
    expect(await screen.findByText('The AI Connector is paused')).toBeInTheDocument();
  });
  it('goes back to how it was when the change is refused, and says why', async () => {
    open('/ai-connector/people');
    await screen.findByText('Tan');
    refuse = 'Only the Owner and Super Admin can change this.';
    fireEvent.change(levelOf('Mei'), { target: { value: 'change' } });
    expect(await screen.findByText(refuse)).toBeInTheDocument();
    await waitFor(() => expect(levelOf('Mei')).toHaveDisplayValue('Read only'));
  });
});

describe('Tools', () => {
  const part = async (name: string) => (await screen.findByText(name)).closest('details')!.parentElement!;
  it('switches one tool, or half of a part of the POS at once', async () => {
    server['/tools'].tools.push({ ...server['/tools'].tools[2], name: 'write_story', title: 'Write a product story', on: true });
    open('/ai-connector/tools');
    const stories = within(await part('Products and stories'));
    // One of its two changes is off, so its switch says so, and pressing it switches both on.
    fireEvent.click(stories.getByRole('switch', { name: 'Products and stories: Change, some are on' }));
    await waitFor(() => expect(sent).toEqual([['PUT', '/tools', { area: 'Products and stories', kind: 'change', on: true }]]));
    fireEvent.click(stories.getByRole('switch', { name: 'Products and stories: Look up' }));
    await waitFor(() => expect(sent.at(-1)).toEqual(['PUT', '/tools', { area: 'Products and stories', kind: 'read', on: false }]));
    fireEvent.click(await screen.findByText('Products and stories'));
    fireEvent.click(stories.getByRole('switch', { name: 'Put products in a series' }));
    await waitFor(() => expect(sent.at(-1)![1]).toBe('/tools/set_series'));
    // A part that only looks things up has no switch for changes.
    expect(within(await part('Commission')).queryByRole('switch', { name: /Change/ })).toBeNull();
  });
});

describe('Connect', () => {
  it('cuts your own app off, and says so after its row has gone', async () => {
    server['/me'] = { ...boss, apps: [app] };
    open('/ai-connector');
    fireEvent.click(await screen.findByRole('button', { name: 'Disconnect Claude' }));
    expect(await screen.findByText('Claude is disconnected')).toBeInTheDocument();
    expect(sent).toEqual([['POST', '/apps/a1/disconnect', {}]]);
    expect(await screen.findByText('None yet.')).toBeInTheDocument();
  });
});

describe('Activity', () => {
  it('names a change once it was understood, and before that what was asked and why not', async () => {
    open('/ai-connector/activity');
    const [made, refused] = await screen.findAllByRole('listitem');
    expect(within(made!).getByText('Put ELKE in Beyond')).toBeInTheDocument();
    // Read only when it is opened.
    expect(fetch).not.toHaveBeenCalledWith(expect.stringContaining('/lines'), expect.anything());
    const more = made!.querySelector('details')!;
    more.open = true;
    fireEvent(more, new Event('toggle'));
    await waitFor(() => expect(made).toHaveTextContent('Before and afterELKEEmptyBeyond'));
    expect(refused!.querySelector('details')).toBeNull();
    expect(within(refused!).getByText('Edit a voucher campaign')).toBeInTheDocument();
    expect(refused).toHaveTextContent('Mei · Claude · campaign: Home');
    expect(refused).toHaveTextContent('This account cannot open that part.');
  });
});

describe('"Allow?"', () => {
  it('says who is asking, as whom, and sends the person back to the app', async () => {
    const go = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign: go });
    open('/ai-connect?request=ok');
    expect(await screen.findByText("Allow Claude to use 2990's as you?")).toBeInTheDocument();
    expect(screen.getByText('It cannot change anything (Read only).')).toBeInTheDocument();
    expect(screen.getByText('claude.ai')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Allow' }));
    await waitFor(() => expect(go).toHaveBeenCalledWith('https://claude.ai/back?code=1'));
    expect(sent).toEqual([['POST', '/consent', { request: 'ok', allow: true }]]);
  });
  it('asks for the PIN where that is how they signed in, and again after a wrong one', async () => {
    const go = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign: go });
    server['/consent?request=ok'].proof = 'pin';
    open('/ai-connect?request=ok');
    const pin = await screen.findByLabelText<HTMLInputElement>('Enter your PIN to allow it');
    const allow = screen.getByRole('button', { name: 'Allow' });
    fireEvent.change(pin, { target: { value: '12a34' } });
    expect(pin.value).toBe('1234');
    expect(allow).toBeDisabled();
    fireEvent.change(pin, { target: { value: '111111' } });
    fireEvent.click(allow);
    expect(await screen.findByText('That is not your PIN.')).toBeInTheDocument();
    expect(pin.value).toBe('');
    expect(go).not.toHaveBeenCalled();
    fireEvent.change(pin, { target: { value: '246810' } });
    fireEvent.click(allow);
    await waitFor(() => expect(go).toHaveBeenCalled());
    expect(sent.at(-1)).toEqual(['POST', '/consent', { request: 'ok', allow: true, pin: '246810' }]);
  });
  it('has someone who signed in a while ago sign in again, and then lets them allow it', async () => {
    server['/consent?request=ok'].proof = 'signIn';
    const { qc, unmount } = open('/ai-connect?request=ok');
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in again' }));
    expect(who.signOut).toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull();
    // Back from the sign-in, as the same person: asked afresh, not from memory.
    unmount();
    server['/consent?request=ok'].proof = null;
    open('/ai-connect?request=ok', qc);
    expect(await screen.findByRole('button', { name: 'Allow' })).toBeEnabled();
  });
  it('offers the sign-in when the last one ran out while the page was open', async () => {
    open('/ai-connect?request=ok');
    fireEvent.click(await screen.findByRole('button', { name: 'Allow' }));
    server['/consent?request=ok'].proof = 'signIn';
    refuse = 'Please sign in again first, so we know it is you.';
    expect(await screen.findByRole('button', { name: 'Sign in again' })).toBeEnabled();
    expect(screen.getByText('To allow it, sign in again first, so we know it is you.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });
  it('offers no Allow to someone who may not, warns about a program on this computer, and says when it is over', async () => {
    server['/consent?request=ok'].level = 'off';
    server['/consent?request=code'] = { name: 'Mei', app: 'Claude Code', returnsTo: 'localhost', level: 'read', paused: false, proof: null };
    open('/ai-connect?request=ok');
    expect(await screen.findByText('Claude cannot connect yet')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull();
    cleanup();
    open('/ai-connect?request=code');
    expect(await screen.findByText(/only if you have just started this yourself.*a program on this computer/)).toBeInTheDocument();
    cleanup();
    open('/ai-connect?request=gone');
    expect(await screen.findByText('This request has ended.')).toBeInTheDocument();
  });
  it('is not answered from inside another page', async () => {
    vi.stubGlobal('top', {});
    open('/ai-connect?request=ok');
    expect(await screen.findByText('Please open this page in a window of its own.')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });
  it('comes back here after signing in by email', async () => {
    who.user = null;
    window.history.pushState({}, '', '/ai-connect?request=ok');
    open('/ai-connect?request=ok');
    fireEvent.click(await screen.findByRole('link', { name: 'Email sign-in' }));
    expect(await screen.findByText('/login from /ai-connect?request=ok')).toBeInTheDocument();
  });
});
