// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Api } from './api';
import { Settings } from './Settings';

afterEach(cleanup);

const base = { phone: '+971500000001', timezone: 'Asia/Dubai', active: true, callConsentAt: null, callConsentAskedAt: null };
const ayla = { ...base, id: 'p1', name: 'Ayla', telegramChatId: 1, callConsent: 'yes' };
const demo = { ...base, id: 'p2', name: 'Demo', telegramChatId: 2, callConsent: 'asked' };

function me(plan: { id: string; name: string; callsEnabled: boolean }, callMinutesPerMonth: number) {
  return { email: 'a@example.com', account: { id: 'a1', timezone: 'Asia/Dubai', callMinutesPerMonth, maxPeople: 5, plan } };
}
const FREE = me({ id: 'free', name: 'Free', callsEnabled: false }, 0);
const CALLS = me({ id: 'calls_5', name: 'Calls 5', callsEnabled: true }, 30);

function fakeApi(account: unknown, people: unknown[], post = vi.fn(async () => ({}))): Api {
  return {
    me: vi.fn(async () => account),
    get: vi.fn(async (path: string) => (path === '/people' ? people : { callMinutesUsed: 0, callMinutesLimit: 30 })),
    post,
    peek: vi.fn(),
    forget: vi.fn(),
  } as unknown as Api;
}

describe('Settings: privacy and Delete my account', () => {
  const del = (fn = vi.fn(async () => ({ ok: true }))) => fn;

  it('has a Privacy policy link to #/privacy', async () => {
    render(<Settings api={fakeApi(FREE, [ayla])} />);
    expect(await screen.findByRole('link', { name: 'Privacy policy' })).toHaveAttribute('href', '#/privacy');
  });

  it('opens the confirm box with Delete, keeps the button disabled until it holds exactly DELETE, then deletes and signs out', async () => {
    const delFn = del();
    const onSignOut = vi.fn();
    const api = { ...fakeApi(FREE, [ayla]), del: delFn } as unknown as Api;
    const user = userEvent.setup();
    render(<Settings api={api} onSignOut={onSignOut} />);
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    const button = screen.getByRole('button', { name: 'Delete my account' });
    expect(button).toBeDisabled();
    const box = screen.getByLabelText('Type DELETE to confirm');
    await user.type(box, 'delete');
    expect(button).toBeDisabled();
    await user.clear(box);
    await user.type(box, 'DELETE');
    expect(button).toBeEnabled();
    await user.click(button);
    expect(delFn).toHaveBeenCalledWith('/account', { confirm: 'DELETE' });
    await vi.waitFor(() => expect(onSignOut).toHaveBeenCalled());
  });

  it("shows the server's text when the delete fails, and stays signed in", async () => {
    const delFn = vi.fn(async () => {
      throw new Error('Something broke.');
    });
    const onSignOut = vi.fn();
    const api = { ...fakeApi(FREE, [ayla]), del: delFn } as unknown as Api;
    const user = userEvent.setup();
    render(<Settings api={api} onSignOut={onSignOut} />);
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    await user.type(screen.getByLabelText('Type DELETE to confirm'), 'DELETE');
    await user.click(screen.getByRole('button', { name: 'Delete my account' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Something broke.');
    expect(onSignOut).not.toHaveBeenCalled();
  });

  it('the super admin account has no Delete section', async () => {
    render(<Settings api={fakeApi({ ...FREE, isSuperAdmin: true }, [ayla])} />);
    expect(await screen.findByText('Free (Telegram only)')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
  });
});

describe('Settings', () => {
  it('shows the signed-in email and the plan name, with Telegram only when calls are off, and no upgrade button', async () => {
    render(<Settings api={fakeApi(FREE, [ayla])} />);
    expect(await screen.findByText('Free (Telegram only)')).toBeInTheDocument();
    expect(screen.getByText('a@example.com')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /upgrade/i })).toBeNull();
  });

  it('shows only the plan name when calls are on', async () => {
    render(<Settings api={fakeApi(CALLS, [ayla])} />);
    expect(await screen.findByText('Calls 5')).toBeInTheDocument();
  });

  it('with no call minutes, the Call me now section shows only the calls-off text', async () => {
    render(<Settings api={fakeApi(FREE, [ayla])} />);
    expect(await screen.findByText('Calls are not on for this family yet. Reminders and alerts work on Telegram.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Call me now' })).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('with nobody agreed, says so and disables the button', async () => {
    render(<Settings api={fakeApi(CALLS, [demo])} />);
    expect(await screen.findByText('Nobody has agreed to calls yet.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Call me now' })).toBeDisabled();
  });

  it('lists only people who agreed and sends { personId }', async () => {
    const post = vi.fn(async () => ({}));
    render(<Settings api={fakeApi(CALLS, [ayla, demo], post)} />);
    const select = await screen.findByRole('combobox');
    expect(select).toHaveTextContent('Ayla');
    expect(select).not.toHaveTextContent('Demo');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Call me now' }));
    expect(post).toHaveBeenCalledWith('/test/call', { personId: 'p1' });
  });

  it("shows the server's text when the test call is refused", async () => {
    const post = vi.fn(async () => {
      throw new Error('Only 3 test calls a day.');
    });
    render(<Settings api={fakeApi(CALLS, [ayla], post)} />);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Call me now' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Only 3 test calls a day.');
  });
});
