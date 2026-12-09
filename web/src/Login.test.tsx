// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Login } from './Login';

afterEach(cleanup);

const cfg = { devMode: false, supabaseUrl: 'https://x.supabase.co', supabaseAnonKey: 'anon', botUsername: 'b' };

function fakeSupabase(over: { otp?: unknown; verify?: unknown } = {}) {
  return {
    auth: {
      signInWithOtp: vi.fn(async () => over.otp ?? { error: null }),
      verifyOtp: vi.fn(async () => over.verify ?? { data: { session: { access_token: 'jwt-123' } }, error: null }),
    },
  };
}

describe('Login', () => {
  it('dev mode: one button gives the token "dev"', async () => {
    const onToken = vi.fn();
    render(<Login config={{ ...cfg, devMode: true }} onToken={onToken} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Sign in (dev mode)' }));
    expect(onToken).toHaveBeenCalledWith('dev');
  });

  it('sends a code, then verifies it and returns the access token', async () => {
    const sb = fakeSupabase();
    const onToken = vi.fn();
    const user = userEvent.setup();
    render(<Login config={cfg} onToken={onToken} supabase={sb as never} />);
    await user.type(screen.getByLabelText('Email'), 'me@example.com');
    await user.click(screen.getByRole('button', { name: 'Send code' }));
    expect(sb.auth.signInWithOtp).toHaveBeenCalledWith({ email: 'me@example.com', options: { shouldCreateUser: false } });
    await user.type(await screen.findByLabelText('Code from the email'), '123456');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(sb.auth.verifyOtp).toHaveBeenCalledWith({ email: 'me@example.com', token: '123456', type: 'email' });
    await waitFor(() => expect(onToken).toHaveBeenCalledWith('jwt-123'));
  });

  it('accepts the 8-digit code Supabase sends, even pasted with spaces', async () => {
    const sb = fakeSupabase();
    const onToken = vi.fn();
    const user = userEvent.setup();
    render(<Login config={cfg} onToken={onToken} supabase={sb as never} />);
    await user.type(screen.getByLabelText('Email'), 'me@example.com');
    await user.click(screen.getByRole('button', { name: 'Send code' }));
    await user.type(await screen.findByLabelText('Code from the email'), '2573 8109');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(sb.auth.verifyOtp).toHaveBeenCalledWith({ email: 'me@example.com', token: '25738109', type: 'email' });
    await waitFor(() => expect(onToken).toHaveBeenCalledWith('jwt-123'));
  });

  it('shows an error when the code is wrong', async () => {
    const sb = fakeSupabase({ verify: { data: { session: null }, error: { message: 'Token has expired' } } });
    const onToken = vi.fn();
    const user = userEvent.setup();
    render(<Login config={cfg} onToken={onToken} supabase={sb as never} />);
    await user.type(screen.getByLabelText('Email'), 'me@example.com');
    await user.click(screen.getByRole('button', { name: 'Send code' }));
    await user.type(await screen.findByLabelText('Code from the email'), '000000');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('That code did not work');
    expect(onToken).not.toHaveBeenCalled();
  });

  it('shows an error when the email cannot get a code', async () => {
    const sb = fakeSupabase({ otp: { error: { message: 'Signups not allowed' } } });
    const user = userEvent.setup();
    render(<Login config={cfg} onToken={vi.fn()} supabase={sb as never} />);
    await user.type(screen.getByLabelText('Email'), 'x@example.com');
    await user.click(screen.getByRole('button', { name: 'Send code' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not send a code');
  });

  it('the logo links back to the landing page', () => {
    render(<Login config={cfg} onToken={vi.fn()} supabase={fakeSupabase() as never} />);
    expect(screen.getByRole('link', { name: 'Pillena' })).toHaveAttribute('href', '#/');
  });
  it('with an email from the sign-up page, sends the code at once and asks for it', async () => {
    const sb = fakeSupabase();
    render(<Login config={cfg} onToken={vi.fn()} supabase={sb as never} initialEmail="me@example.com" />);
    expect(await screen.findByLabelText('Code from the email')).toBeInTheDocument();
    expect(sb.auth.signInWithOtp).toHaveBeenCalledTimes(1);
    expect(sb.auth.signInWithOtp).toHaveBeenCalledWith({ email: 'me@example.com', options: { shouldCreateUser: false } });
    expect(screen.getByLabelText('Email')).toHaveValue('me@example.com');
  });
});
