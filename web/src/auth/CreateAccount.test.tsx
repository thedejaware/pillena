// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CreateAccount } from './CreateAccount';

afterEach(cleanup);

function fakeSupabase(signUp?: unknown) {
  return {
    auth: {
      signUp: vi.fn(async () => signUp ?? { data: { user: { identities: [{}] } }, error: null }),
      signInWithOAuth: vi.fn(async () => ({ data: {}, error: null })),
    },
  };
}

async function fill(user: ReturnType<typeof userEvent.setup>, password: string, again = password) {
  await user.type(screen.getByLabelText('Email'), 'a@example.com');
  await user.type(screen.getByLabelText('Password'), password);
  await user.type(screen.getByLabelText('Confirm password'), again);
}

describe('CreateAccount', () => {
  it('says the user agrees to the privacy page, with a link', () => {
    render(<CreateAccount supabase={fakeSupabase() as never} onSignedUp={vi.fn()} />);
    const line = screen.getByText((_, el) => el?.tagName === 'P' && el.textContent === 'By creating an account you agree to the privacy page.');
    expect(line).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'privacy page' })).toHaveAttribute('href', '#/privacy');
  });

  it('signs up with a redirect to ?auth=confirmed, then goes to the check-email screen', async () => {
    const sb = fakeSupabase();
    const onSignedUp = vi.fn();
    const user = userEvent.setup();
    render(<CreateAccount supabase={sb as never} onSignedUp={onSignedUp} />);
    await fill(user, 'Abcdef1!');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(sb.auth.signUp).toHaveBeenCalledWith({
      email: 'a@example.com',
      password: 'Abcdef1!',
      options: { emailRedirectTo: window.location.origin + '/?auth=confirmed' },
    });
    expect(onSignedUp).toHaveBeenCalledWith('a@example.com');
  });

  it('refuses a password that breaks a rule, before any call, and shows that rule as not met', async () => {
    const sb = fakeSupabase();
    const user = userEvent.setup();
    render(<CreateAccount supabase={sb as never} onSignedUp={vi.fn()} />);
    await fill(user, 'abcdefg1!');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(sb.auth.signUp).not.toHaveBeenCalled();
    expect(screen.getByText('One capital letter').closest('li')).toHaveAttribute('data-met', 'false');
    expect(screen.getByText('One number').closest('li')).toHaveAttribute('data-met', 'true');
  });

  it('refuses two passwords that differ', async () => {
    const sb = fakeSupabase();
    const user = userEvent.setup();
    render(<CreateAccount supabase={sb as never} onSignedUp={vi.fn()} />);
    await fill(user, 'Abcdef1!', 'Abcdef1?');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(sb.auth.signUp).not.toHaveBeenCalled();
    expect(await screen.findByRole('alert')).toHaveTextContent('The two passwords must match.');
  });

  it('Continue with Google starts the Google sign-in and returns to the site root', async () => {
    const sb = fakeSupabase();
    render(<CreateAccount supabase={sb as never} onSignedUp={vi.fn()} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Continue with Google' }));
    expect(sb.auth.signInWithOAuth).toHaveBeenCalledWith({ provider: 'google', options: { redirectTo: window.location.origin + '/' } });
  });

  it('says so when the email already has an account', async () => {
    const sb = fakeSupabase({ data: { user: null }, error: { message: 'User already registered' } });
    const onSignedUp = vi.fn();
    const user = userEvent.setup();
    render(<CreateAccount supabase={sb as never} onSignedUp={onSignedUp} />);
    await fill(user, 'Abcdef1!');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This email already has an account. Sign in instead.');
    expect(onSignedUp).not.toHaveBeenCalled();
  });
});
