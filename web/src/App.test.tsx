// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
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
  it('shows a dev sign-in button, then the Today screen using token "dev"', async () => {
    const f = mockFetch({ devMode: true, supabaseUrl: '', supabaseAnonKey: '', botUsername: 'b' });
    render(<App />);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Sign in (dev mode)' }));
    expect(await screen.findByText('No doses on this day.')).toBeInTheDocument();
    const call = f.mock.calls.find(([u]) => String(u).startsWith('/api/doses'))!;
    expect((call[1]?.headers as Record<string, string>).Authorization).toBe('Bearer dev');
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
  });
  it('signs out back to the login screen', async () => {
    mockFetch({ devMode: true, supabaseUrl: '', supabaseAnonKey: '', botUsername: 'b' });
    render(<App />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Sign in (dev mode)' }));
    await user.click(await screen.findByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('button', { name: 'Sign in (dev mode)' })).toBeInTheDocument();
  });
  it('shows email and code login when not in dev mode', async () => {
    mockFetch({ devMode: false, supabaseUrl: 'https://x.supabase.co', supabaseAnonKey: 'anon', botUsername: 'b' });
    render(<App />);
    expect(await screen.findByLabelText('Email')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send code' })).toBeInTheDocument();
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
