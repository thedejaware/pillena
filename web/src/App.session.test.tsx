// @vitest-environment jsdom
// Own file: the Supabase module mock below must not reach the other App tests.
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { App } from './App';

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    auth: {
      getSession: async () => {
        // Let React render once while the session check is still running.
        await new Promise((r) => setTimeout(r, 20));
        return { data: { session: { access_token: 'dev' } } };
      },
      signOut: vi.fn(async () => ({ error: null })),
    },
  }),
}));

afterEach(cleanup);

it('never shows the landing page while a saved session loads', async () => {
  window.location.hash = '';
  let landingSeen = false;
  const observer = new MutationObserver(() => {
    if (document.body.textContent?.includes("Medicine reminders that don't give up.")) landingSeen = true;
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url === '/api/public-config') return new Response(JSON.stringify({ devMode: false, supabaseUrl: 'https://x.supabase.co', supabaseAnonKey: 'anon', botUsername: 'b' }));
      return new Response(JSON.stringify([]));
    }),
  );
  render(<App />);
  expect(await screen.findByRole('navigation', { name: 'Main' })).toBeInTheDocument();
  observer.disconnect();
  expect(landingSeen).toBe(false);
});
