// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SignIn } from './SignIn';

afterEach(cleanup);

function fakeSupabase(result?: unknown) {
  return {
    auth: {
      signInWithPassword: vi.fn(async () => result ?? { data: { session: { access_token: 'jwt-123' } }, error: null }),
      signInWithOAuth: vi.fn(async () => ({ data: {}, error: null })),
    },
  };
}

async function submit(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText('Email'), 'a@example.com');
  await user.type(screen.getByLabelText('Password'), 'Abcdef1!');
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
}

describe('SignIn', () => {
  it('signs in with email and password and returns the access token', async () => {
    const sb = fakeSupabase();
    const onToken = vi.fn();
    render(<SignIn devMode={false} supabase={sb as never} onToken={onToken} />);
    await submit(userEvent.setup());
    expect(sb.auth.signInWithPassword).toHaveBeenCalledWith({ email: 'a@example.com', password: 'Abcdef1!' });
    await waitFor(() => expect(onToken).toHaveBeenCalledWith('jwt-123'));
  });

  it('wrong password: "Wrong email or password."', async () => {
    const sb = fakeSupabase({ data: { session: null }, error: { message: 'Invalid login credentials', code: 'invalid_credentials' } });
    const onToken = vi.fn();
    render(<SignIn devMode={false} supabase={sb as never} onToken={onToken} />);
    await submit(userEvent.setup());
    expect(await screen.findByRole('alert')).toHaveTextContent('Wrong email or password.');
    expect(onToken).not.toHaveBeenCalled();
  });

  it('unconfirmed email: asks to check the inbox', async () => {
    const sb = fakeSupabase({ data: { session: null }, error: { message: 'Email not confirmed', code: 'email_not_confirmed' } });
    render(<SignIn devMode={false} supabase={sb as never} onToken={vi.fn()} />);
    await submit(userEvent.setup());
    expect(await screen.findByRole('alert')).toHaveTextContent('Please confirm your email first. Check your inbox.');
  });

  it('links to Forgot password and Create an account', () => {
    render(<SignIn devMode={false} supabase={fakeSupabase() as never} onToken={vi.fn()} />);
    expect(screen.getByRole('link', { name: 'Forgot password?' })).toHaveAttribute('href', '#/forgot');
    expect(screen.getByRole('link', { name: 'Create an account' })).toHaveAttribute('href', '#/signup');
  });

  it('Continue with Google starts the Google sign-in', async () => {
    const sb = fakeSupabase();
    render(<SignIn devMode={false} supabase={sb as never} onToken={vi.fn()} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Continue with Google' }));
    expect(sb.auth.signInWithOAuth).toHaveBeenCalledWith({ provider: 'google', options: { redirectTo: window.location.origin + '/' } });
  });

  it('dev mode: one button gives the token "dev"', async () => {
    const onToken = vi.fn();
    render(<SignIn devMode supabase={null} onToken={onToken} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Sign in (dev mode)' }));
    expect(onToken).toHaveBeenCalledWith('dev');
  });
});
