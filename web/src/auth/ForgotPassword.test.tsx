// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { ForgotPassword } from './ForgotPassword';

afterEach(cleanup);

it('asks Supabase for a reset email that returns to ?auth=reset, then says "Check your email"', async () => {
  const sb = { auth: { resetPasswordForEmail: vi.fn(async () => ({ data: {}, error: null })) } };
  render(<ForgotPassword supabase={sb as never} />);
  const user = userEvent.setup();
  await user.type(screen.getByLabelText('Email'), 'a@example.com');
  await user.click(screen.getByRole('button', { name: 'Send reset link' }));
  expect(sb.auth.resetPasswordForEmail).toHaveBeenCalledWith('a@example.com', { redirectTo: window.location.origin + '/?auth=reset' });
  expect(await screen.findByText(/Check your email/)).toBeInTheDocument();
});
