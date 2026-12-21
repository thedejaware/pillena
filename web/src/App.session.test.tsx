// @vitest-environment jsdom
// Own file: the Supabase module mock below must not reach the other App tests.
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { App, SESSION_WAIT_MS } from './App';

/** How the fake Supabase answers getSession in each test. */
const session = vi.hoisted(() => ({
  token: 'dev' as string | null,
  /** null = never answers (a stalled network). */
  delayMs: 20 as number | null,
  /** The options App passed to createClient. */
  options: undefined as unknown,
}));

vi.mock('@supabase/supabase-js', () => ({
  createClient: (_url: string, _key: string, options?: unknown) => ({
    auth: {
      __options: (session.options = options),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      getSession: () =>
        session.delayMs === null
          ? new Promise(() => {})
          : new Promise((r) =>
              setTimeout(() => r({ data: { session: session.token ? { access_token: session.token } : null } }), session.delayMs!),
            ),
      signOut: vi.fn(async () => ({ error: null })),
    },
  }),
}));

const config = { devMode: false, supabaseUrl: 'https://x.supabase.co', supabaseAnonKey: 'anon', botUsername: 'b' };

beforeEach(() => {
  window.history.replaceState(null, '', '/');
  window.location.hash = '';
  session.token = 'dev';
  session.delayMs = 20;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/public-config') return new Response(JSON.stringify(config));
      const auth = (init?.headers as Record<string, string> | undefined)?.Authorization;
      if (auth !== 'Bearer dev') return new Response(JSON.stringify({ error: 'Please sign in.' }), { status: 401 });
      return new Response(JSON.stringify([]));
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('never shows the landing page while a saved session loads', async () => {
  let landingSeen = false;
  const observer = new MutationObserver(() => {
    if (document.body.textContent?.includes("Medicine reminders that don't give up.")) landingSeen = true;
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  render(<App />);
  expect(await screen.findByRole('navigation', { name: 'Main' })).toBeInTheDocument();
  observer.disconnect();
  expect(landingSeen).toBe(false);
});

it('shows the landing page after a few seconds when the session check hangs', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  session.delayMs = null;
  render(<App />);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(SESSION_WAIT_MS + 100);
  });
  expect(await screen.findByRole('heading', { name: "Medicine reminders that don't give up." })).toBeInTheDocument();
});

it('a 401 (expired or banned login) signs the page out and shows Sign in, not the landing page', async () => {
  session.token = 'expired';
  render(<App />);
  expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
  expect(window.location.hash).toBe('#/login');
});

it('creates the Supabase client with the PKCE flow, so links come back as ?code= and not a #hash', async () => {
  render(<App />);
  await screen.findByRole('navigation', { name: 'Main' });
  expect(session.options).toMatchObject({ auth: { flowType: 'pkce' } });
});

it('loading with ?auth=reset opens the reset page and removes the query from the address', async () => {
  window.history.replaceState(null, '', '/?auth=reset&code=abc');
  render(<App />);
  expect(await screen.findByRole('heading', { name: 'Choose a new password' })).toBeInTheDocument();
  expect(window.location.search).toBe('');
  expect(window.location.hash).toBe('#/reset');
});

it('loading with ?auth=confirmed lands in the app and removes the query', async () => {
  window.history.replaceState(null, '', '/?auth=confirmed&code=abc');
  render(<App />);
  expect(await screen.findByRole('navigation', { name: 'Main' })).toBeInTheDocument();
  expect(window.location.search).toBe('');
});
