/** Shown after Create an account (#/check-email): the confirm email is on its way. */
import { Logo } from '../Logo';

export function CheckEmail({ email }: { email?: string }) {
  return (
    <main className="login stack signup">
      <h1 className="login-logo">
        <a href="#/">
          <Logo height={56} />
        </a>
      </h1>
      <h2>Check your email</h2>
      <p>{email ? `We sent a link to ${email}.` : 'We sent you a link.'} Open it to confirm your account.</p>
      <p className="muted">
        Done already? <a href="#/login">Sign in</a>
      </p>
    </main>
  );
}
