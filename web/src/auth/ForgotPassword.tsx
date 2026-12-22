/** Forgot password (#/forgot): Supabase emails a reset link that returns to /?auth=reset. */
import type { SupabaseClient } from '@supabase/supabase-js';
import { useState } from 'react';
import { Logo } from '../Logo';

export function ForgotPassword({ supabase, notice }: { supabase: Pick<SupabaseClient, 'auth'>; notice?: string }) {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    setError('');
    try {
      const { error: err } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: window.location.origin + '/?auth=reset' });
      if (err) return setError('Could not send the email. Please try again.');
      setSent(true);
    } catch {
      setError('Could not send the email. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="login stack signup">
      <h1 className="login-logo">
        <a href="#/">
          <Logo height={56} />
        </a>
      </h1>
      <h2>Forgot password</h2>
      {notice && !sent && (
        <p role="status" className="auth-notice">
          {notice}
        </p>
      )}
      {sent ? (
        <p>Check your email. If {email.trim()} has an account, we sent a link to choose a new password.</p>
      ) : (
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
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <button type="submit" disabled={busy}>
            Send reset link
          </button>
        </form>
      )}
      <p className="muted">
        <a href="#/login">Back to sign in</a>
      </p>
    </main>
  );
}
