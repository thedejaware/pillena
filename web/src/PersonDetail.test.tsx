// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, type Api } from './api';
import { PersonDetail } from './PersonDetail';

afterEach(cleanup);

const meds = [
  { id: 'm1', personId: 'p1', nickname: 'morning pill', active: true },
  { id: 'm2', personId: 'p1', nickname: 'heart pill', active: false },
];
const schedule = {
  id: 's1',
  schedule: { kind: 'fixed', times: ['09:00'] },
  ladder: { telegramCount: 3, stepWaitMinutes: 20, callEnabled: true },
  days: { kind: 'daily' },
  blockNoticeFor: null,
  active: true,
};

function fakeApi(callMinutesPerMonth = 0) {
  let list = meds;
  const get = vi.fn(async (path: string) => (path === '/people' ? [{ id: 'p1', name: 'Sara' }] : path.endsWith('/medicines') ? list : [schedule]));
  const del = vi.fn(async (path: string) => {
    list = list.filter((m) => path !== `/medicines/${m.id}`);
    return {};
  });
  const me = vi.fn(async () => ({ account: { callMinutesPerMonth } }));
  return { get, del, me, post: vi.fn(), patch: vi.fn(async () => ({})), peek: () => undefined, forget: vi.fn() } as unknown as Api;
}
const card = async (name: string) => within((await screen.findByText(name)).closest('.card') as HTMLElement);

describe('PersonDetail: delete a medicine', () => {
  it('asks first; Cancel keeps it; the second button deletes it', async () => {
    const api = fakeApi();
    render(<PersonDetail api={api} personId="p1" />);
    const user = userEvent.setup();
    const pill = await card('morning pill');
    await user.click(pill.getByRole('button', { name: 'Delete' }));
    expect(pill.getByText('This deletes morning pill with its schedules and dose history. It cannot be undone.')).toBeInTheDocument();
    expect(pill.getByText('To stop the reminders only for a while, use Pause.')).toBeInTheDocument();
    await user.click(pill.getByRole('button', { name: 'Cancel' }));
    expect(pill.queryByText(/It cannot be undone/)).toBeNull();
    expect(api.del).not.toHaveBeenCalled();

    await user.click(pill.getByRole('button', { name: 'Delete' }));
    await user.click(pill.getByRole('button', { name: 'Delete morning pill' }));
    expect(api.del).toHaveBeenCalledWith('/medicines/m1');
    await waitFor(() => expect(screen.queryByText('morning pill')).toBeNull());
    expect(screen.getByText('heart pill')).toBeInTheDocument();
  });

  it('a paused medicine gets no advice to pause it', async () => {
    render(<PersonDetail api={fakeApi()} personId="p1" />);
    const pill = await card('heart pill');
    await userEvent.setup().click(pill.getByRole('button', { name: 'Delete' }));
    expect(pill.getByText(/It cannot be undone/)).toBeInTheDocument();
    expect(pill.queryByText(/use Pause/)).toBeNull();
  });

  it('shows the error when the server cannot delete', async () => {
    const api = fakeApi();
    vi.mocked(api.del).mockRejectedValue(new ApiError(500, 'Something went wrong on the server.'));
    render(<PersonDetail api={api} personId="p1" />);
    const user = userEvent.setup();
    const pill = await card('morning pill');
    await user.click(pill.getByRole('button', { name: 'Delete' }));
    await user.click(pill.getByRole('button', { name: 'Delete morning pill' }));
    expect(await pill.findByRole('alert')).toHaveTextContent('Something went wrong on the server.');
    expect(pill.getByRole('button', { name: 'Delete morning pill' })).toBeEnabled();
  });
});

describe('PersonDetail: calls', () => {
  it('a family without calls reads nothing about calls, on the card and in the form', async () => {
    const { container } = render(<PersonDetail api={fakeApi(0)} personId="p1" />);
    const pill = await card('morning pill');
    expect(await pill.findByText('3 Telegram messages, 20 min apart')).toBeInTheDocument();
    await userEvent.setup().click(pill.getByRole('button', { name: 'Edit' }));
    expect(pill.queryByRole('checkbox')).toBeNull();
    expect(container).not.toHaveTextContent(/call/i);
  });

  it('a family with calls sees the call option', async () => {
    render(<PersonDetail api={fakeApi(15)} personId="p1" />);
    const pill = await card('morning pill');
    expect(await pill.findByText(/then a call at \+60 min/)).toBeInTheDocument();
    await userEvent.setup().click(pill.getByRole('button', { name: 'Edit' }));
    expect(pill.getByRole('checkbox', { name: 'Phone call at the end' })).toBeChecked();
  });
});
