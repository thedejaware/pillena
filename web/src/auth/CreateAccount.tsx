/** Create an account (#/signup): email + password, or Google. Supabase sends the confirm email. */
import type { SupabaseClient } from '@supabase/supabase-js';
import { useState } from 'react';
import { Logo } from '../Logo';
import { checkPassword, passwordOk } from './passwordRules';

/** The password rules, each marked met or not met. Shared with the reset page. */
export function PasswordRules({ password }: { password: string }) {
  return (
    <ul className="pw-rules" aria-label="Password rules">
      {checkPassword(password).map((r) => (
        <li key={r.id} data-met={r.met ? 'true' : 'false'}>
          {r.met ? '✓' : '✗'} <span>{r.label}</span>
        </li>
      ))}
    </ul>
  );
}

interface Props {
  supabase: Pick<SupabaseClient, 'auth'>;
  /** Called with the email once Supabase has sent the confirm email. */
  onSignedUp(email: string): void;
}

export function CreateAccount({ supabase, onSignedUp }: Props) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit() {
    setError('');
    if (!passwordOk(password)) return setError('Please follow all the password rules.');
    if (password !== again) return setError('The two passwords must match.');
    setBusy(true);
    try {
      const { data, error: err } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: { emailRedirectTo: window.location.origin + '/?auth=confirmed' },
      });
      // Supabase hides an existing email by returning a user with no identities.
      if ((err && /already/i.test(err.message)) || (!err && data.user && data.user.identities?.length === 0)) {
        return setError('This email already has an account. Sign in instead.');
      }
      if (err) return setError('Could not create the account. Please try again.');
      onSignedUp(email.trim());
    } catch {
      setError('Could not create the account. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  async function google() {
    setError('');
    const { error: err } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: window.location.origin + '/' } });
    if (err) setError('Could not start Google sign-in. Please try again.');
  }

  return (
    <main className="login stack signup">
      <h1 className="login-logo">
        <a href="#/">
          <Logo height={56} />
        </a>
      </h1>
      <h2>Create an account</h2>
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
          <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required maxLength={254} />
        </label>
        <label>
          Password
          <input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </label>
        <PasswordRules password={password} />
        <label>
          Confirm password
          <input type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} required />
        </label>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <p className="muted">
          By creating an account you agree to the <a href="#/privacy">privacy page</a>.
        </p>
        <button type="submit" disabled={busy}>
          Create account
        </button>
      </form>
      <p className="muted">
        Already have an account? <a href="#/login">Sign in</a>
      </p>
    </main>
  );
}
