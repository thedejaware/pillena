/**
 * The sign-up page (#/signup): a waiting list for now (2026-12-10).
 * The server saves the email and tells Mehmet on Telegram. For Mehmet's own email it answers
 * "login", and we pass the email on to the login form, which sends him a code.
 */
import { useState } from 'react';
import { messageOf, type Api } from './api';
import { Logo } from './Logo';

interface Props {
  api: Api;
  onLogin(email: string): void;
}

export function SignUp({ api, onLogin }: Props) {
  const [email, setEmail] = useState('');
  // Hidden bot trap: people never see or fill it.
  const [website, setWebsite] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [listed, setListed] = useState('');

  async function submit() {
    setBusy(true);
    setError('');
    try {
      const r = await api.post<{ status: 'listed' | 'login' }>('/signups', { email: email.trim(), website });
      if (r.status === 'login') return onLogin(email.trim());
      setListed(email.trim());
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  const logo = (
    <h1 className="login-logo">
      <a href="#/">
        <Logo height={56} />
      </a>
    </h1>
  );

  if (listed) {
    return (
      <main className="login stack signup">
        {logo}
        <h2>You're on the list</h2>
        <p>Thanks! We'll be in touch at {listed}.</p>
        <p>
          <a href="#/">Back to the home page</a>
        </p>
      </main>
    );
  }

  return (
    <main className="login stack signup">
      {logo}
      <h1 className="signup-title">Start free Telegram reminders</h1>
      <p className="muted">Enter your email. We'll tell you when your account is ready.</p>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label>
          Email address
          <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required maxLength={254} />
        </label>
        <div className="signup-trap" aria-hidden="true">
          <label>
            Website
            <input name="website" tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
          </label>
        </div>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <button type="submit" disabled={busy}>
          Sign up
        </button>
        <p className="signup-privacy">We only use your email to tell you when Pillena is ready for you.</p>
      </form>
      <p className="muted">
        Already have an account? <a href="#/login">Log in</a>
      </p>
    </main>
  );
}
