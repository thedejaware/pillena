// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ResetPassword } from './ResetPassword';

afterEach(cleanup);

function fakeSupabase() {
  return { auth: { updateUser: vi.fn(async () => ({ data: {}, error: null })) } };
}

describe('ResetPassword', () => {
  it('saves a new password that follows the rules', async () => {
    const sb = fakeSupabase();
    const onDone = vi.fn();
    const user = userEvent.setup();
    render(<ResetPassword supabase={sb as never} onDone={onDone} />);
    await user.type(screen.getByLabelText('New password'), 'Abcdef1!');
    await user.type(screen.getByLabelText('Confirm password'), 'Abcdef1!');
    await user.click(screen.getByRole('button', { name: 'Save new password' }));
    expect(sb.auth.updateUser).toHaveBeenCalledWith({ password: 'Abcdef1!' });
    await waitFor(() => expect(onDone).toHaveBeenCalled());
  });

  it('refuses a password that breaks a rule, before any call', async () => {
    const sb = fakeSupabase();
    const user = userEvent.setup();
    render(<ResetPassword supabase={sb as never} onDone={vi.fn()} />);
    await user.type(screen.getByLabelText('New password'), 'abcdefgh');
    await user.type(screen.getByLabelText('Confirm password'), 'abcdefgh');
    await user.click(screen.getByRole('button', { name: 'Save new password' }));
    expect(sb.auth.updateUser).not.toHaveBeenCalled();
    expect(screen.getByText('One capital letter').closest('li')).toHaveAttribute('data-met', 'false');
  });
});
