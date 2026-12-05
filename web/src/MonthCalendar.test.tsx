// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Api } from './api';
import { dayDots, MED_COLOURS, MonthCalendar, shortCodes } from './MonthCalendar';

afterEach(cleanup);

const rev = { medicineId: 'm1', personName: 'Sena', medicineNickname: 'Revlimid' };
const vit = { medicineId: 'm2', personName: 'Sena', medicineNickname: 'D Vitamin' };

function month(days: Record<string, { medicineId: string; personName: string; medicineNickname: string; status: string }[]>) {
  const out = [];
  for (let d = 1; d <= 31; d++) {
    const date = `2026-12-${String(d).padStart(2, '0')}`;
    out.push({ date, doses: days[date] ?? [] });
  }
  return { days: out };
}

function fakeApi(data = month({})): Api {
  return { get: vi.fn(async () => data) } as unknown as Api;
}

describe('dayDots', () => {
  it('one dot per medicine: missed wins, then all taken, else the medicine colour', () => {
    expect(
      dayDots([
        { ...rev, status: 'taken' },
        { ...rev, status: 'missed' },
        { ...vit, status: 'taken' },
      ]),
    ).toEqual([
      { medicineId: 'm1', label: 'Sena · Revlimid', state: 'missed' },
      { medicineId: 'm2', label: 'Sena · D Vitamin', state: 'taken' },
    ]);
    expect(dayDots([{ ...rev, status: 'taken' }, { ...rev, status: 'pending' }])).toEqual([{ medicineId: 'm1', label: 'Sena · Revlimid', state: 'open' }]);
    expect(dayDots([{ ...vit, status: 'planned' }])).toEqual([{ medicineId: 'm2', label: 'Sena · D Vitamin', state: 'open' }]);
  });
});

describe('MED_COLOURS', () => {
  it('no medicine colour looks green, so it can never be mistaken for Taken', () => {
    for (const hex of MED_COLOURS) {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
      expect(g, hex).toBeLessThanOrEqual(Math.max(r, b));
    }
  });
});

describe('shortCodes', () => {
  it('two words: their first letters; one word: its first two letters', () => {
    expect(shortCodes(['D Vitamin', 'Ostrojen Krem', 'Revlimid', 'Cholesterol'])).toEqual(['DV', 'OK', 'Re', 'Ch']);
    expect(shortCodes(['  iron  pill '])).toEqual(['IP']);
    expect(shortCodes(['x'])).toEqual(['X']);
  });
  it('two medicines with the same code get three letters instead', () => {
    expect(shortCodes(['Revlimid', 'Rest', 'Iron'])).toEqual(['Rev', 'Res', 'Ir']);
  });
});

describe('MonthCalendar', () => {
  it('shows the month, Mon-first weekdays, one button per day with its medicines, and a colour key', async () => {
    const api = fakeApi(
      month({
        '2026-12-04': [{ ...rev, status: 'taken' }],
        '2026-12-07': [
          { ...rev, status: 'planned' },
          { ...vit, status: 'planned' },
        ],
      }),
    );
    render(<MonthCalendar api={api} month="2026-12" today="2026-12-05" onMonthChange={vi.fn()} onPickDay={vi.fn()} />);
    expect(await screen.findByRole('heading', { name: 'December 2026' })).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith('/calendar?month=2026-12');
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
    const grid = screen.getByRole('grid', { name: 'December 2026' });
    await waitFor(() => expect(within(grid).getByRole('button', { name: /^Mon 7 December: / })).toBeInTheDocument());
    expect(within(grid).getByRole('button', { name: 'Mon 7 December: Sena · Revlimid, Sena · D Vitamin' })).toBeInTheDocument();
    expect(within(grid).getByRole('button', { name: 'Fri 4 December: Sena · Revlimid taken' })).toBeInTheDocument();
    expect(within(grid).getByRole('button', { name: 'Tue 1 December' })).toBeInTheDocument();
    expect(within(grid).getAllByRole('button')).toHaveLength(31);
    expect(within(grid).getByRole('button', { name: /^Sat 5 December/ })).toHaveAttribute('aria-current', 'date');
    const day7 = within(grid).getByRole('button', { name: /^Mon 7 December/ });
    expect([...day7.querySelectorAll('.cal-tag')].map((t) => t.textContent)).toEqual(['Re', 'DV']);
    const day4 = within(grid).getByRole('button', { name: /^Fri 4 December/ });
    expect(day4.querySelector('.cal-tag')).toHaveClass('taken');
    const key = screen.getByRole('list', { name: 'Colour key' });
    expect(within(key).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['DVSena · D Vitamin', 'ReSena · Revlimid', 'Taken', 'Missed']);
    expect(within(key).getByText('Taken')).toHaveClass('cal-tag', 'taken');
    expect(within(key).getByText('Missed')).toHaveClass('cal-tag', 'missed');
  });

  it('tapping a name in the key shows only that medicine; tapping it again shows all', async () => {
    const user = userEvent.setup();
    const api = fakeApi(
      month({
        '2026-12-07': [
          { ...rev, status: 'planned' },
          { ...vit, status: 'planned' },
        ],
        '2026-12-08': [{ ...vit, status: 'planned' }],
      }),
    );
    render(<MonthCalendar api={api} month="2026-12" today="2026-12-05" onMonthChange={vi.fn()} onPickDay={vi.fn()} />);
    const only = await screen.findByRole('button', { name: 'Show only Sena · Revlimid' });
    await user.click(only);
    expect(only).toHaveAttribute('aria-pressed', 'true');
    const grid = screen.getByRole('grid', { name: 'December 2026' });
    expect(within(grid).getByRole('button', { name: 'Mon 7 December: Sena · Revlimid' })).toBeInTheDocument();
    expect(within(grid).getByRole('button', { name: 'Tue 8 December' })).toBeInTheDocument();
    await user.click(only);
    expect(only).toHaveAttribute('aria-pressed', 'false');
    expect(within(grid).getByRole('button', { name: 'Tue 8 December: Sena · D Vitamin' })).toBeInTheDocument();
  });

  it('1 December 2026 is a Tuesday: one empty cell before it', async () => {
    render(<MonthCalendar api={fakeApi()} month="2026-12" today="2026-12-05" onMonthChange={vi.fn()} onPickDay={vi.fn()} />);
    const grid = await screen.findByRole('grid', { name: 'December 2026' });
    const cells = within(grid).getAllByRole('gridcell');
    expect(cells[0]).toBeEmptyDOMElement();
    expect(within(cells[1]!).getByRole('button')).toHaveAccessibleName('Tue 1 December');
  });

  it('tapping a day opens it; the arrows change the month', async () => {
    const user = userEvent.setup();
    const onPickDay = vi.fn();
    const onMonthChange = vi.fn();
    render(<MonthCalendar api={fakeApi()} month="2026-12" today="2026-12-05" onMonthChange={onMonthChange} onPickDay={onPickDay} />);
    await user.click(await screen.findByRole('button', { name: 'Mon 7 December' }));
    expect(onPickDay).toHaveBeenCalledWith('2026-12-07');
    await user.click(screen.getByRole('button', { name: 'Previous month' }));
    expect(onMonthChange).toHaveBeenCalledWith('2026-11');
    await user.click(screen.getByRole('button', { name: 'Next month' }));
    expect(onMonthChange).toHaveBeenCalledWith('2027-01');
  });
});
