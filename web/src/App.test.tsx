// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';

afterEach(cleanup);
beforeEach(() => {
  window.location.hash = '';
});

function mockFetch(config: object) {
  const f = vi.fn(async (url: string, init?: RequestInit) => {
    const auth = (init?.headers as Record<string, string> | undefined)?.Authorization;
    if (url === '/api/public-config') return new Response(JSON.stringify(config));
    if (auth !== 'Bearer dev') return new Response(JSON.stringify({ error: 'Please sign in.' }), { status: 401 });
    return new Response(JSON.stringify([]));
  });
  vi.stubGlobal('fetch', f);
  return f;
}

describe('login in dev mode', () => {
  beforeEach(() => {
    window.location.hash = '#/login';
  });
  it('shows a dev sign-in button, then the Overview screen using token "dev"', async () => {
    const f = mockFetch({ devMode: true, supabaseUrl: '', supabaseAnonKey: '', botUsername: 'b' });
    render(<App />);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Sign in (dev mode)' }));
    expect(await screen.findByText('No doses on this day.')).toBeInTheDocument();
    const call = f.mock.calls.find(([u]) => String(u).startsWith('/api/doses'))!;
    expect((call[1]?.headers as Record<string, string>).Authorization).toBe('Bearer dev');
  });
  it('has a tab bar with four pages, Overview marked as current', async () => {
    mockFetch({ devMode: true, supabaseUrl: '', supabaseAnonKey: '', botUsername: 'b' });
    render(<App />);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Sign in (dev mode)' }));
    expect(await screen.findByRole('img', { name: 'Pillena' })).toBeInTheDocument();
    const nav = await screen.findByRole('navigation', { name: 'Main' });
    const links = within(nav).getAllByRole('link');
    expect(links.map((l) => l.textContent)).toEqual(['Overview', 'People', 'Alerts', 'Settings']);
    expect(within(nav).getByRole('link', { name: 'Overview' })).toHaveAttribute('href', '#/overview');
    expect(within(nav).getByRole('link', { name: 'Overview' })).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByRole('button', { name: 'Sign out' })).not.toBeInTheDocument();
  });
  it('the old #/today address still opens Overview', async () => {
    window.location.hash = '#/today';
    mockFetch({ devMode: true, supabaseUrl: '', supabaseAnonKey: '', botUsername: 'b' });
    render(<App />);
    const user = userEvent.setup();
    await user.click((await screen.findAllByRole('link', { name: 'Log in' }))[0]!);
    await user.click(await screen.findByRole('button', { name: 'Sign in (dev mode)' }));
    expect(await screen.findByRole('heading', { name: 'Overview' })).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(within(nav).getByRole('link', { name: 'Overview' })).toHaveAttribute('aria-current', 'page');
  });
  it('signs out from Settings back to the landing page', async () => {
    mockFetch({ devMode: true, supabaseUrl: '', supabaseAnonKey: '', botUsername: 'b' });
    render(<App />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Sign in (dev mode)' }));
    await user.click(await screen.findByRole('link', { name: 'Settings' }));
    await user.click(await screen.findByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('heading', { name: "Medicine reminders that don't give up." })).toBeInTheDocument();
    expect(window.location.hash).toBe('#/');
  });
  it('on an iPhone, the Home Screen bar shows only after sign-in', async () => {
    const ua = vi
      .spyOn(window.navigator, 'userAgent', 'get')
      .mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1');
    mockFetch({ devMode: true, supabaseUrl: '', supabaseAnonKey: '', botUsername: 'b' });
    render(<App />);
    const signIn = await screen.findByRole('button', { name: 'Sign in (dev mode)' });
    expect(screen.queryByText('Add Pillena to your Home Screen')).toBeNull();
    await userEvent.setup().click(signIn);
    expect(await screen.findByText('Add Pillena to your Home Screen')).toBeInTheDocument();
    ua.mockRestore();
  });
  it('after sign out, the next login in this tab does not see the earlier data', async () => {
    const sara = { id: 'p1', name: 'Sara', phone: '+971500000001', active: true, telegramChatId: null, callConsent: 'none', callConsentAt: null };
    let answered = true;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url === '/api/public-config') return new Response(JSON.stringify({ devMode: true, supabaseUrl: '', supabaseAnonKey: '', botUsername: 'b' }));
        if (!answered) return new Promise<Response>(() => {});
        return new Response(JSON.stringify(url === '/api/people' ? [sara] : []));
      }),
    );
    render(<App />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Sign in (dev mode)' }));
    await user.click(await screen.findByRole('link', { name: 'People' }));
    expect(await screen.findByText('Sara')).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'Settings' }));
    await user.click(await screen.findByRole('button', { name: 'Sign out' }));
    answered = false; // the next login gets no answers, so only remembered data could show
    await user.click((await screen.findAllByRole('link', { name: 'Log in' }))[0]!);
    await user.click(await screen.findByRole('button', { name: 'Sign in (dev mode)' }));
    await user.click(await screen.findByRole('link', { name: 'People' }));
    expect(await screen.findByRole('heading', { name: 'People' })).toBeInTheDocument();
    expect(screen.queryByText('Sara')).toBeNull();
  });
  it('after logging in from #/login the address becomes #/overview', async () => {
    mockFetch({ devMode: true, supabaseUrl: '', supabaseAnonKey: '', botUsername: 'b' });
    render(<App />);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Sign in (dev mode)' }));
    expect(await screen.findByRole('heading', { name: 'Overview' })).toBeInTheDocument();
    expect(window.location.hash).toBe('#/overview');
  });
  it('shows email and password sign-in when not in dev mode', async () => {
    mockFetch({ devMode: false, supabaseUrl: 'https://x.supabase.co', supabaseAnonKey: 'anon', botUsername: 'b' });
    render(<App />);
    expect(await screen.findByLabelText('Email')).toBeInTheDocument();
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Pillena' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sign in (dev mode)' })).not.toBeInTheDocument();
  });
  it('shows a loading bar and blocks buttons while a request runs', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const f = vi.fn(async (url: string) => {
      if (url === '/api/public-config') return new Response(JSON.stringify({ devMode: true, supabaseUrl: '', supabaseAnonKey: '', botUsername: 'b' }));
      await gate;
      return new Response(JSON.stringify([]));
    });
    vi.stubGlobal('fetch', f);
    render(<App />);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Sign in (dev mode)' }));
    expect(await screen.findByRole('progressbar', { name: 'Working' })).toBeInTheDocument();
    expect(screen.getByRole('main')).toHaveAttribute('aria-busy', 'true');
    release();
    expect(await screen.findByText('No doses on this day.')).toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    expect(screen.getByRole('main')).toHaveAttribute('aria-busy', 'false');
  });
});

describe('landing page', () => {
  const cfg = { devMode: false, supabaseUrl: 'https://x.supabase.co', supabaseAnonKey: 'anon', botUsername: 'b' };
  it('shows the landing page to a logged-out visitor', async () => {
    mockFetch(cfg);
    render(<App />);
    expect(await screen.findByRole('heading', { name: "Medicine reminders that don't give up." })).toBeInTheDocument();
    expect(screen.queryByLabelText('Email')).toBeNull();
  });
  it('Log in on the landing page opens the email form', async () => {
    mockFetch(cfg);
    render(<App />);
    await userEvent.setup().click((await screen.findAllByRole('link', { name: 'Log in' }))[0]!);
    expect(await screen.findByLabelText('Email')).toBeInTheDocument();
  });
  it('a page link opened while logged out opens that page after login', async () => {
    window.location.hash = '#/alerts';
    mockFetch({ devMode: true, supabaseUrl: '', supabaseAnonKey: '', botUsername: 'b' });
    render(<App />);
    const user = userEvent.setup();
    await user.click((await screen.findAllByRole('link', { name: 'Log in' }))[0]!);
    await user.click(await screen.findByRole('button', { name: 'Sign in (dev mode)' }));
    expect(await screen.findByRole('heading', { name: 'Alerts' })).toBeInTheDocument();
    expect(window.location.hash).toBe('#/alerts');
  });
  it('Sign up on the landing page opens #/signup, which is the Create an account page', async () => {
    mockFetch(cfg);
    render(<App />);
    await userEvent.setup().click((await screen.findAllByRole('link', { name: 'Sign up' }))[0]!);
    expect(window.location.hash).toBe('#/signup');
    expect(await screen.findByRole('heading', { name: 'Create an account' })).toBeInTheDocument();
    expect(screen.getByLabelText('Confirm password')).toBeInTheDocument();
  });
  it('after the first sign-in the user lands on the app, with no waiting screen', async () => {
    window.location.hash = '#/login';
    mockFetch({ devMode: true, supabaseUrl: '', supabaseAnonKey: '', botUsername: 'b' });
    render(<App />);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Sign in (dev mode)' }));
    expect(await screen.findByRole('heading', { name: 'Overview' })).toBeInTheDocument();
    expect(window.location.hash).toBe('#/overview');
  });
});
