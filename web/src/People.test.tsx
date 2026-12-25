// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, type Api } from './api';
import { People } from './People';

afterEach(cleanup);

const base = { phone: '+971500000001', timezone: 'Asia/Dubai', active: true, callConsentAt: null, callConsentAskedAt: null };
const people = [
  { ...base, id: 'p1', name: 'Ayla', telegramChatId: 1, callConsent: 'yes' },
  { ...base, id: 'p2', name: 'Demo', telegramChatId: 2, callConsent: 'asked' },
  { ...base, id: 'p3', name: 'Sena', telegramChatId: 3, callConsent: 'no' },
  { ...base, id: 'p4', name: 'Mira', telegramChatId: 4, callConsent: 'none' },
  { ...base, id: 'p5', name: 'Noor', telegramChatId: null, callConsent: 'none' },
];

function fakeApi(post = vi.fn(async () => ({}))): Api {
  return { get: vi.fn(async () => people), post, patch: vi.fn(), del: vi.fn(), peek: vi.fn(), forget: vi.fn() } as unknown as Api;
}
const card = async (name: string) => (await screen.findByText(name)).closest('.card') as HTMLElement;

describe('People: remembered list', () => {
  it('shows the last loaded people at once, then the fresh list', async () => {
    let release!: (list: unknown[]) => void;
    const api = { ...fakeApi(), peek: vi.fn(() => people), get: vi.fn(() => new Promise((r) => (release = r))) } as unknown as Api;
    render(<People api={api} />);
    expect(screen.getByText('Ayla')).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith('/people');
    release([{ ...people[0], name: 'Lina' }]);
    expect(await screen.findByText('Lina')).toBeInTheDocument();
    expect(screen.queryByText('Ayla')).toBeNull();
  });
});

describe('People: remove', () => {
  it('asks first; Cancel keeps the person; the second button deletes and reloads', async () => {
    const api = fakeApi();
    vi.mocked(api.del).mockResolvedValue({});
    render(<People api={api} />);
    const user = userEvent.setup();
    const sena = within(await card('Sena'));
    await user.click(sena.getByRole('button', { name: 'Remove' }));
    expect(sena.getByText(/It cannot be undone/)).toBeInTheDocument();
    await user.click(sena.getByRole('button', { name: 'Cancel' }));
    expect(sena.queryByText(/It cannot be undone/)).toBeNull();
    expect(api.del).not.toHaveBeenCalled();

    await user.click(sena.getByRole('button', { name: 'Remove' }));
    vi.mocked(api.get).mockResolvedValue(people.filter((p) => p.id !== 'p3'));
    await user.click(sena.getByRole('button', { name: 'Remove Sena' }));
    expect(api.del).toHaveBeenCalledWith('/people/p3');
    await waitFor(() => expect(screen.queryByText('Sena')).toBeNull());
    expect(screen.getByText('Ayla')).toBeInTheDocument();
  });

  it('shows the error when the server cannot remove', async () => {
    const api = fakeApi();
    vi.mocked(api.del).mockRejectedValue(new ApiError(500, 'Something went wrong on the server.'));
    render(<People api={api} />);
    const user = userEvent.setup();
    const sena = within(await card('Sena'));
    await user.click(sena.getByRole('button', { name: 'Remove' }));
    await user.click(sena.getByRole('button', { name: 'Remove Sena' }));
    expect(await sena.findByRole('alert')).toHaveTextContent('Something went wrong on the server.');
  });
});

describe('People: call consent', () => {
  it('shows the consent state of each person', async () => {
    render(<People api={fakeApi()} />);
    expect(within(await card('Ayla')).getByText('Calls: agreed')).toBeInTheDocument();
    expect(within(await card('Demo')).getByText('Calls: waiting for answer')).toBeInTheDocument();
    expect(within(await card('Sena')).getByText('Calls: said no')).toBeInTheDocument();
    expect(within(await card('Mira')).getByText('Calls: not asked')).toBeInTheDocument();
  });

  it('said Yes but the phone number is not confirmed yet: says what is missing', async () => {
    const api = { ...fakeApi(), get: vi.fn(async () => [{ ...people[1], callConsentAt: '2026-12-24T08:00:00Z' }]) } as unknown as Api;
    render(<People api={api} />);
    expect(within(await card('Demo')).getByText(/said yes, but the phone number is not confirmed/)).toBeInTheDocument();
  });

  it('says a person without Telegram is never called', async () => {
    render(<People api={fakeApi()} />);
    const noor = await card('Noor');
    expect(within(noor).getByText("Not on Telegram: Pillena can't ask, so it never calls.")).toBeInTheDocument();
    expect(within(noor).queryByRole('button', { name: 'Ask again' })).toBeNull();
    expect(within(await card('Mira')).queryByText(/Not on Telegram/)).toBeNull();
  });

  it('hides Ask again for people who agreed', async () => {
    render(<People api={fakeApi()} />);
    expect(within(await card('Ayla')).queryByRole('button', { name: 'Ask again' })).toBeNull();
    expect(within(await card('Sena')).getByRole('button', { name: 'Ask again' })).toBeInTheDocument();
  });

  it('Ask again posts to ask-consent', async () => {
    const post = vi.fn(async () => ({}));
    render(<People api={fakeApi(post)} />);
    await userEvent.setup().click(within(await card('Sena')).getByRole('button', { name: 'Ask again' }));
    expect(post).toHaveBeenCalledWith('/people/p3/ask-consent');
    expect(await within(await card('Sena')).findByRole('status')).toHaveTextContent('Sent. You can ask again in 1 minute.');
  });

  it("shows the server's text when asking is refused", async () => {
    const post = vi.fn(async () => {
      throw new ApiError(400, 'This person said no. You can ask again tomorrow.');
    });
    render(<People api={fakeApi(post)} />);
    await userEvent.setup().click(within(await card('Sena')).getByRole('button', { name: 'Ask again' }));
    expect(await within(await card('Sena')).findByRole('alert')).toHaveTextContent('You can ask again tomorrow.');
  });
});
