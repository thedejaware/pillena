// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Api } from './api';
import { Today } from './Today';

afterEach(cleanup);

const base = { personId: 'p1', personName: 'Sara', medicineNickname: 'morning pill', dueAt: '', stepIndex: 0, totalSteps: 4, missedReason: null, confirmedVia: null, confirmedAt: null, confirmedLocal: null, late: false };
const doses = [
  { ...base, id: 'd1', localDue: '09:00', status: 'taken', stepIndex: 2, confirmedVia: 'telegram', confirmedAt: 'x', confirmedLocal: '09:04', late: true },
  { ...base, id: 'd2', localDue: '13:00', status: 'pending', stepIndex: 1 },
  { ...base, id: 'd3', localDue: '21:00', status: 'missed', stepIndex: 4, missedReason: 'no_call_minutes' },
];

/** Nothing loaded before in this tab. */
const noMemory = { peek: () => undefined, forget: () => undefined };

function fakeApi(events: unknown[] = []): Api {
  return {
    get: vi.fn(async (path: string) => (path.includes('/events') ? events : doses)),
    post: vi.fn(),
    patch: vi.fn(),
    del: vi.fn(),
    postBlob: vi.fn(),
    ...noMemory,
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
    expect(screen.getByTestId('status-d3')).toHaveClass('chip', 'missed');
  });
  it('shows step, confirmation and missed reason', async () => {
    render(<Today api={fakeApi()} />);
    expect(await screen.findByText(/confirmed by Telegram at 09:04 \(late\)/)).toBeInTheDocument();
    expect(screen.getByText('step 2 of 4')).toBeInTheDocument();
    expect(screen.getByText(/no call minutes left/i)).toBeInTheDocument();
  });
  it('a missed dose without a phone call does not talk about a call', async () => {
    const missed = { ...base, status: 'missed', missedReason: 'no_answer', stepIndex: 3 };
    const list = [
      { ...missed, id: 'm1', localDue: '09:00', called: false },
      { ...missed, id: 'm2', localDue: '10:00', called: true },
    ];
    render(<Today api={{ get: vi.fn(async () => list), ...noMemory } as unknown as Api} />);
    expect(await screen.findByText('Missed: no answer to the messages.')).toBeInTheDocument();
    expect(screen.getByText('Missed: no answer to the messages and the call.')).toBeInTheDocument();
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
  it('groups the times of one medicine into one card per person and medicine', async () => {
    const list = [
      { ...base, id: 'a1', localDue: '09:00', status: 'pending' },
      { ...base, id: 'b1', localDue: '10:00', status: 'pending', medicineNickname: 'vitamin' },
      { ...base, id: 'a2', localDue: '12:00', status: 'pending' },
      { ...base, id: 'c1', localDue: '12:00', status: 'pending', personId: 'p2', personName: 'Ali' },
      { ...base, id: 'a3', localDue: '18:00', status: 'pending' },
    ];
    const api = { get: vi.fn(async () => list), ...noMemory } as unknown as Api;
    render(<Today api={api} />);
    const cards = await screen.findAllByRole('article');
    expect(cards.map((c) => c.getAttribute('aria-label'))).toEqual(['Sara · morning pill', 'Sara · vitamin', 'Ali · morning pill']);
    expect(within(cards[0]!).getAllByRole('button').map((b) => b.textContent)).toEqual(['09:00Pending', '12:00Pending', '18:00Pending']);
    expect(within(cards[1]!).getAllByRole('button')).toHaveLength(1);
  });
  it('shows a later day (planned) as Pending, in a row that does not open', async () => {
    const list = [{ ...base, id: 'planned:s1:2026-12-07T05:00:00.000Z', localDue: '09:00', status: 'planned' }];
    const api = { get: vi.fn(async () => list), ...noMemory } as unknown as Api;
    render(<Today api={api} />);
    const chip = await screen.findByTestId('status-planned:s1:2026-12-07T05:00:00.000Z');
    expect(chip).toHaveTextContent('Pending');
    expect(chip).toHaveClass('chip', 'pending');
    expect(screen.getByText('09:00')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /09:00/ })).not.toBeInTheDocument();
  });
  it('Day | Month: Month shows the calendar; tapping a day goes back to Day for that date', async () => {
    const days = Array.from({ length: 31 }, (_, i) => ({ date: `2026-12-${String(i + 1).padStart(2, '0')}`, doses: [] }));
    const get = vi.fn(async (path: string) => (path.startsWith('/calendar') ? { days } : doses));
    const api = { get, ...noMemory } as unknown as Api;
    const user = userEvent.setup();
    render(<Today api={api} initialDate="2026-12-05" />);
    expect(screen.getByRole('heading', { name: 'Overview' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Day' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: 'Month' }));
    expect(screen.getByRole('button', { name: 'Month' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByLabelText('Date')).not.toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Mon 7 December' }));
    expect(get).toHaveBeenCalledWith('/calendar?month=2026-12');
    expect(screen.getByRole('button', { name: 'Day' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText('Date')).toHaveValue('2026-12-07');
    await waitFor(() => expect(get).toHaveBeenCalledWith('/doses?date=2026-12-07'));
  });
  describe('people row', () => {
    const people = [
      { id: 'p1', name: 'Sara' },
      { id: 'p2', name: 'Ali' },
    ];
    const list = [
      { ...base, id: 'a1', localDue: '09:00', status: 'pending' },
      { ...base, id: 'b1', localDue: '10:00', status: 'pending', personId: 'p2', personName: 'Ali' },
    ];
    const days = Array.from({ length: 31 }, (_, i) => ({ date: `2026-12-${String(i + 1).padStart(2, '0')}`, doses: [] as unknown[] }));
    days[6]!.doses = [
      { medicineId: 'm1', personId: 'p1', personName: 'Sara', medicineNickname: 'morning pill', status: 'planned' },
      { medicineId: 'm2', personId: 'p2', personName: 'Ali', medicineNickname: 'morning pill', status: 'planned' },
    ];
    const apiWith = (who: unknown[]) =>
      ({ get: vi.fn(async (path: string) => (path === '/people' ? who : path.startsWith('/calendar') ? { days } : list)), ...noMemory }) as unknown as Api;
    const cards = () => screen.getAllByRole('article').map((c) => c.getAttribute('aria-label'));

    const row = () => within(screen.getByRole('group', { name: 'People' }));

    it('is only in Month: starts on All, filters the calendar, and Day always shows everyone', async () => {
      const user = userEvent.setup();
      render(<Today api={apiWith(people)} initialDate="2026-12-05" />);
      await screen.findByText('09:00');
      expect(screen.queryByRole('group', { name: 'People' })).toBeNull();

      await user.click(screen.getByRole('button', { name: 'Month' }));
      expect(row().getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
      await user.click(row().getByRole('button', { name: 'Ali' }));
      await user.click(await screen.findByRole('button', { name: 'Mon 7 December: Ali · morning pill' }));

      expect(screen.queryByRole('group', { name: 'People' })).toBeNull();
      await waitFor(() => expect(cards()).toEqual(['Sara · morning pill', 'Ali · morning pill']));

      await user.click(screen.getByRole('button', { name: 'Month' }));
      expect(row().getByRole('button', { name: 'Ali' })).toHaveAttribute('aria-pressed', 'true');
    });

    it('is hidden when there is only one person', async () => {
      render(<Today api={apiWith(people.slice(0, 1))} />);
      await screen.findByText('09:00');
      await userEvent.setup().click(screen.getByRole('button', { name: 'Month' }));
      expect(screen.queryByRole('group', { name: 'People' })).toBeNull();
    });
  });
  it('an account with no people shows one next step to add the first person', async () => {
    const api = { get: vi.fn(async (path: string) => (path === '/people' ? [] : [])), ...noMemory } as unknown as Api;
    render(<Today api={api} />);
    const link = await screen.findByRole('link', { name: 'Add the first person you care for' });
    expect(link).toHaveAttribute('href', '#/people');
  });
  it('shows no next step when the account has people', async () => {
    const api = { get: vi.fn(async (path: string) => (path === '/people' ? [{ id: 'p1' }] : [])), ...noMemory } as unknown as Api;
    render(<Today api={api} />);
    await screen.findByText('No doses on this day.');
    expect(screen.queryByRole('link', { name: 'Add the first person you care for' })).toBeNull();
  });
  it('shows an empty state', async () => {
    const api = { get: vi.fn(async () => []), ...noMemory } as unknown as Api;
    render(<Today api={api} />);
    expect(await screen.findByText('No doses on this day.')).toBeInTheDocument();
  });
});
