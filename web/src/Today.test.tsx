// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Api } from './api';
import { Today } from './Today';

afterEach(cleanup);

const base = { personName: 'Sara', medicineNickname: 'morning pill', dueAt: '', stepIndex: 0, totalSteps: 4, missedReason: null, confirmedVia: null, confirmedAt: null, confirmedLocal: null, late: false };
const doses = [
  { ...base, id: 'd1', localDue: '09:00', status: 'taken', stepIndex: 2, confirmedVia: 'telegram', confirmedAt: 'x', confirmedLocal: '09:04', late: true },
  { ...base, id: 'd2', localDue: '13:00', status: 'pending', stepIndex: 1 },
  { ...base, id: 'd3', localDue: '21:00', status: 'missed', stepIndex: 4, missedReason: 'no_call_minutes' },
];

function fakeApi(events: unknown[] = []): Api {
  return {
    get: vi.fn(async (path: string) => (path.includes('/events') ? events : doses)),
    post: vi.fn(),
    patch: vi.fn(),
    del: vi.fn(),
    postBlob: vi.fn(),
  } as unknown as Api;
}

describe('Today', () => {
  it('shows each dose with plain-text status', async () => {
    render(<Today api={fakeApi()} />);
    expect(await screen.findByText('09:00')).toBeInTheDocument();
    expect(screen.getByTestId('status-d1')).toHaveTextContent('Taken');
    expect(screen.getByTestId('status-d1')).toHaveAttribute('data-status', 'taken');
    expect(screen.getByTestId('status-d2')).toHaveTextContent('Pending');
    expect(screen.getByTestId('status-d3')).toHaveTextContent('Missed');
  });
  it('shows step, confirmation and missed reason', async () => {
    render(<Today api={fakeApi()} />);
    expect(await screen.findByText(/confirmed by Telegram at 09:04 \(late\)/)).toBeInTheDocument();
    expect(screen.getByText('step 2 of 4')).toBeInTheDocument();
    expect(screen.getByText(/no call minutes left/i)).toBeInTheDocument();
  });
  it('asks the server for the chosen date', async () => {
    const api = fakeApi();
    render(<Today api={api} />);
    await screen.findByText('09:00');
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-12-01' } });
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/doses?date=2026-12-01'));
  });
  it('opens the events of a dose', async () => {
    const api = fakeApi([{ id: 1, type: 'tg_sent', payload: {}, createdAt: '2026-12-04T05:00:00.000Z' }]);
    render(<Today api={api} />);
    await userEvent.setup().click(await screen.findByRole('button', { name: /13:00/ }));
    expect(await screen.findByText('Telegram message sent')).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith('/doses/d2/events');
  });
  it('shows an empty state', async () => {
    const api = { get: vi.fn(async () => []) } as unknown as Api;
    render(<Today api={api} />);
    expect(await screen.findByText('No doses on this day.')).toBeInTheDocument();
  });
});
