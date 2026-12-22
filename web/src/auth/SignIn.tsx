/** Sign in (#/login): email + password, or Google. Dev mode has two buttons. */
import type { SupabaseClient } from '@supabase/supabase-js';
import { useState } from 'react';
import { Logo } from '../Logo';

interface Props {
  devMode: boolean;
  supabase: Pick<SupabaseClient, 'auth'> | null;
  onToken(token: string): void;
  /** Shown above the form, e.g. after a confirm link opened on another device. */
  notice?: string;
}

const LOGO = (
  <h1 className="login-logo">
    <a href="#/">
      <Logo height={56} />
    </a>
  </h1>
);

export function SignIn({ devMode, supabase, onToken, notice }: Props) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (devMode || !supabase) {
    return (
      <main className="login stack">
        {LOGO}
        <button type="button" onClick={() => onToken('dev')}>
          Sign in (dev mode)
        </button>
        <button type="button" className="secondary" onClick={() => onToken('dev-b')}>
          Sign in as a new user (dev mode)
        </button>
      </main>
    );
  }

  async function submit() {
    setBusy(true);
    setError('');
    try {
      const { data, error: err } = await supabase!.auth.signInWithPassword({ email: email.trim(), password });
      const token = data?.session?.access_token;
      if (err) {
        if (err.code === 'email_not_confirmed' || /not confirmed/i.test(err.message)) {
          return setError('Please confirm your email first. Check your inbox.');
        }
        return setError('Wrong email or password.');
      }
      if (!token) return setError('Could not sign in. Please try again.');
      onToken(token);
    } catch {
      setError('Could not sign in. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  async function google() {
    setError('');
    const { error: err } = await supabase!.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: window.location.origin + '/' } });
    if (err) setError('Could not start Google sign-in. Please try again.');
  }

  return (
    <main className="login stack">
      {LOGO}
      <h2 className="auth-title">Sign in</h2>
      {notice && (
        <p role="status" className="auth-notice">
          {notice}
        </p>
      )}
      <button type="button" className="secondary" onClick={() => void google()}>
        Continue with Google
      </button>
      <p className="muted auth-or">or</p>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label>
          Email
          <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </label>
        <label>
          Password
          <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </label>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <button type="submit" disabled={busy}>
          Sign in
        </button>
      </form>
      <p>
        <a href="#/forgot">Forgot password?</a>
      </p>
      <p className="muted">
        New to Pillena? <a href="#/signup">Create an account</a>
      </p>
    </main>
  );
}
