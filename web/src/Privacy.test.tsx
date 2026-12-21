// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { Privacy } from './Privacy';

afterEach(cleanup);

describe('Privacy', () => {
  it('has the six headings, the six services and the contact address', () => {
    render(<Privacy />);
    for (const h of ['What we store', 'Why', 'Who processes it', 'How long we keep it', 'How to delete it', 'Contact']) {
      expect(screen.getByRole('heading', { name: h })).toBeInTheDocument();
    }
    for (const s of ['Supabase', 'Railway', 'Telegram', 'Twilio', 'ElevenLabs', 'Resend']) {
      expect(screen.getByText(s)).toBeInTheDocument();
    }
    expect(screen.getAllByText('hello@pillena.com').length).toBeGreaterThan(0);
  });
});

describe('#/privacy in the app', () => {
  beforeEach(() => {
    window.location.hash = '#/privacy';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ devMode: true, supabaseUrl: '', supabaseAnonKey: '', botUsername: 'b' }))),
    );
  });
  it('shows without a login', async () => {
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'What we store' })).toBeInTheDocument();
  });
});
