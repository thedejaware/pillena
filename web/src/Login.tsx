import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Logo } from './Logo';
import type { PublicConfig } from './types';

interface Props {
  config: PublicConfig;
  onToken(token: string): void;
  supabase?: Pick<SupabaseClient, 'auth'>;
  /** From the sign-up page: Mehmet's email. The code is sent at once. */
  initialEmail?: string;
}

export function Login({ config, onToken, supabase, initialEmail }: Props) {
  const [email, setEmail] = useState(initialEmail ?? '');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const client = useMemo(() => supabase ?? (config.devMode ? null : createClient(config.supabaseUrl, config.supabaseAnonKey)), [supabase, config]);

  // Send the code once for an email that came from the sign-up page (StrictMode runs effects twice).
  const autoSent = useRef(false);
  useEffect(() => {
    if (!initialEmail || config.devMode || autoSent.current) return;
    autoSent.current = true;
    void sendCode();
  }, []);

  if (config.devMode) {
    return (
      <main className="login stack">
        <h1 className="login-logo">
          <a href="#/">
            <Logo height={56} />
          </a>
        </h1>
        <button type="button" onClick={() => onToken('dev')}>
          Sign in (dev mode)
        </button>
      </main>
    );
  }

  async function sendCode() {
    setBusy(true);
    setError('');
    const { error: err } = await client!.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
    setBusy(false);
    if (err) return setError('Could not send a code. Check the email address.');
    setSent(true);
  }

  async function verify() {
    setBusy(true);
    setError('');
    const { data, error: err } = await client!.auth.verifyOtp({ email, token: code, type: 'email' });
    setBusy(false);
    const token = data?.session?.access_token;
    if (err || !token) return setError('That code did not work. Try again or ask for a new code.');
    onToken(token);
  }

  return (
    <main className="login stack">
      <h1 className="login-logo">
          <a href="#/">
            <Logo height={56} />
          </a>
        </h1>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          void (sent ? verify() : sendCode());
        }}
      >
        <label>
          Email
          <input type="email" autoComplete="email" value={email} disabled={sent} onChange={(e) => setEmail(e.target.value)} required />
        </label>
        {sent && (
          <label>
            Code from the email
            <input
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 10))}
              required
            />
          </label>
        )}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <button type="submit" disabled={busy}>
          {sent ? 'Sign in' : 'Send code'}
        </button>
      </form>
    </main>
  );
}
