/** Choose a new password (#/reset), reached from the reset email. */
import type { SupabaseClient } from '@supabase/supabase-js';
import { useState } from 'react';
import { Logo } from '../Logo';
import { PasswordRules } from './CreateAccount';
import { passwordOk } from './passwordRules';

interface Props {
  supabase: Pick<SupabaseClient, 'auth'>;
  onDone(): void;
}

export function ResetPassword({ supabase, onDone }: Props) {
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
      const { error: err } = await supabase.auth.updateUser({ password });
      if (err) return setError('Could not save the password. The link may have expired. Ask for a new one.');
      onDone();
    } catch {
      setError('Could not save the password. Please try again.');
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
      <h2>Choose a new password</h2>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label>
          New password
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
        <button type="submit" disabled={busy}>
          Save new password
        </button>
      </form>
    </main>
  );
}
