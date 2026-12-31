// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ScheduleEditor } from './ScheduleEditor';
import { MISSED_REASON, missedText, planSummary } from './plan';
import type { DayRule, Ladder, Schedule } from './types';

afterEach(cleanup);

describe('planSummary', () => {
  it('describes the ladder with a call', () => {
    expect(planSummary({ telegramCount: 3, stepWaitMinutes: 20, callEnabled: true })).toBe('3 Telegram messages, 20 min apart, then a call at +60 min');
  });
  it('says nothing about calls when the family has no calls', () => {
    expect(planSummary({ telegramCount: 3, stepWaitMinutes: 20, callEnabled: true }, false)).toBe('3 Telegram messages, 20 min apart');
    expect(planSummary({ telegramCount: 3, stepWaitMinutes: 20, callEnabled: false }, false)).toBe('3 Telegram messages, 20 min apart');
  });
  it('a missed dose names the call only when there was one', () => {
    expect(missedText('no_answer', true)).toBe('no answer to the messages and the call');
    expect(missedText('no_answer', false)).toBe('no answer to the messages');
    expect(missedText('no_call_minutes', false)).toBe('no call minutes left this month');
  });
  it('has readable texts for the new missed reasons', () => {
    expect(MISSED_REASON.calls_off).toBe('no call: calls are not on for this family');
    expect(MISSED_REASON.no_call_consent).toBe('no call: the person has not agreed to calls yet');
  });
  it('describes the ladder without a call', () => {
    expect(planSummary({ telegramCount: 4, stepWaitMinutes: 15, callEnabled: false })).toBe('4 Telegram messages, 15 min apart, no call');
  });
});

describe('ScheduleEditor', () => {
  it('shows the default plan in one line', () => {
    render(<ScheduleEditor onSave={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByText('3 Telegram messages, 20 min apart, then a call at +60 min')).toBeInTheDocument();
  });

  it('a family with calls sees the call option', () => {
    render(<ScheduleEditor callsOn onSave={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByRole('checkbox', { name: 'Phone call at the end' })).toBeChecked();
    expect(screen.getByText('At least 3 messages before any call.')).toBeInTheDocument();
  });

  it('a family without calls sees nothing about calls', () => {
    const { container } = render(<ScheduleEditor callsOn={false} onSave={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.getByText('At least 3 messages.')).toBeInTheDocument();
    expect(container).not.toHaveTextContent(/call/i);
  });

  it('switches between fixed times and interval', async () => {
    const user = userEvent.setup();
    render(<ScheduleEditor onSave={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByLabelText('Time 1')).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'Every N hours' }));
    expect(screen.queryByLabelText('Time 1')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Every (hours)')).toBeInTheDocument();
    expect(screen.getByLabelText('Start')).toBeInTheDocument();
    expect(screen.getByLabelText('End')).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'Fixed times' }));
    expect(screen.getByLabelText('Time 1')).toBeInTheDocument();
  });

  it('adds and removes fixed times', async () => {
    const user = userEvent.setup();
    render(<ScheduleEditor onSave={vi.fn()} onCancel={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Add time' }));
    expect(screen.getByLabelText('Time 2')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Remove time 2' }));
    expect(screen.queryByLabelText('Time 2')).not.toBeInTheDocument();
  });

  it('never goes below 3 Telegram messages', async () => {
    const user = userEvent.setup();
    render(<ScheduleEditor onSave={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Fewer messages' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'More messages' }));
    expect(screen.getByText('4 Telegram messages, 20 min apart, then a call at +80 min')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Fewer messages' }));
    expect(screen.getByRole('button', { name: 'Fewer messages' })).toBeDisabled();
    expect(screen.getByText(/^3 Telegram messages/)).toBeInTheDocument();
  });

  it('updates the plan when wait or call changes', async () => {
    const user = userEvent.setup();
    render(<ScheduleEditor onSave={vi.fn()} onCancel={vi.fn()} />);
    await user.click(screen.getByRole('checkbox', { name: 'Phone call at the end' }));
    expect(screen.getByText('3 Telegram messages, 20 min apart, no call')).toBeInTheDocument();
  });

  it('saves a fixed schedule with the ladder', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn(async () => {});
    render(<ScheduleEditor onSave={onSave} onCancel={vi.fn()} />);
    await user.clear(screen.getByLabelText('Time 1'));
    await user.type(screen.getByLabelText('Time 1'), '08:30');
    await user.click(screen.getByRole('button', { name: 'Save schedule' }));
    expect(onSave).toHaveBeenCalledWith(
      { kind: 'fixed', times: ['08:30'] },
      { telegramCount: 3, stepWaitMinutes: 20, callEnabled: true },
      { kind: 'daily' },
    );
  });

  it('saves an interval schedule', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn(async (_s: Schedule, _l: Ladder) => {});
    render(<ScheduleEditor onSave={onSave} onCancel={vi.fn()} />);
    await user.click(screen.getByRole('radio', { name: 'Every N hours' }));
    await user.click(screen.getByRole('button', { name: 'Save schedule' }));
    expect(onSave.mock.calls[0]![0]).toMatchObject({ kind: 'interval', everyHours: 4 });
  });

  it('shows server errors as sentences', async () => {
    const user = userEvent.setup();
    const err = Object.assign(new Error('Add at least one time.'), { errors: ['Add at least one time.'] });
    render(<ScheduleEditor onSave={async () => { throw err; }} onCancel={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Save schedule' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Add at least one time.'));
  });

  it('lets you clear the wait and type 10 (no leading 0)', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn(async () => {});
    render(<ScheduleEditor onSave={onSave} onCancel={vi.fn()} />);
    const wait = screen.getByLabelText('Wait between steps (minutes)') as HTMLInputElement;
    await user.clear(wait);
    expect(wait.value).toBe('');
    await user.type(wait, '10');
    expect(wait.value).toBe('10');
    expect(screen.getByText('3 Telegram messages, 10 min apart, then a call at +30 min')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save schedule' }));
    expect(onSave).toHaveBeenCalledWith({ kind: 'fixed', times: ['09:00'] }, { telegramCount: 3, stepWaitMinutes: 10, callEnabled: true }, { kind: 'daily' });
  });

  it('an empty wait gives a clear message and does not save', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn(async () => {});
    render(<ScheduleEditor onSave={onSave} onCancel={vi.fn()} />);
    await user.clear(screen.getByLabelText('Wait between steps (minutes)'));
    await user.click(screen.getByRole('button', { name: 'Save schedule' }));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('Enter the wait between steps in minutes.');
  });

  it('lets you clear "Every (hours)" and type 6', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn(async (_s: Schedule, _l: Ladder) => {});
    render(<ScheduleEditor onSave={onSave} onCancel={vi.fn()} />);
    await user.click(screen.getByRole('radio', { name: 'Every N hours' }));
    const every = screen.getByLabelText('Every (hours)') as HTMLInputElement;
    await user.clear(every);
    expect(every.value).toBe('');
    await user.type(every, '6');
    expect(every.value).toBe('6');
    await user.click(screen.getByRole('button', { name: 'Save schedule' }));
    expect(onSave.mock.calls[0]![0]).toMatchObject({ kind: 'interval', everyHours: 6 });
  });

  it('saves "every day" by default', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn(async (_s: Schedule, _l: Ladder, _d: DayRule) => {});
    render(<ScheduleEditor onSave={onSave} onCancel={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Save schedule' }));
    expect(onSave.mock.calls[0]![2]).toEqual({ kind: 'daily' });
  });

  it('saves a 21 on / 7 off cycle with its start date', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn(async (_s: Schedule, _l: Ladder, _d: DayRule) => {});
    render(<ScheduleEditor onSave={onSave} onCancel={vi.fn()} />);
    await user.click(screen.getByRole('radio', { name: 'Days on, days off' }));
    const on = screen.getByLabelText('Days on');
    await user.clear(on);
    await user.type(on, '21');
    const off = screen.getByLabelText('Days off');
    await user.clear(off);
    await user.type(off, '7');
    fireEvent.change(screen.getByLabelText('Starting on'), { target: { value: '2026-11-28' } });
    expect(screen.getByText(/^Next: |^Starts /)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save schedule' }));
    expect(onSave.mock.calls[0]![2]).toEqual({ kind: 'cycle', onDays: 21, offDays: 7, startDate: '2026-11-28' });
  });

  it('saves every 3 days', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn(async (_s: Schedule, _l: Ladder, _d: DayRule) => {});
    render(<ScheduleEditor onSave={onSave} onCancel={vi.fn()} />);
    await user.click(screen.getByRole('radio', { name: 'Every N days' }));
    const every = screen.getByLabelText('Every (days)');
    await user.clear(every);
    await user.type(every, '3');
    fireEvent.change(screen.getByLabelText('Starting on'), { target: { value: '2026-12-05' } });
    await user.click(screen.getByRole('button', { name: 'Save schedule' }));
    expect(onSave.mock.calls[0]![2]).toEqual({ kind: 'every_n_days', everyDays: 3, startDate: '2026-12-05' });
  });

  it('an empty number of days gives a clear message', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn(async (_s: Schedule, _l: Ladder, _d: DayRule) => {});
    render(<ScheduleEditor onSave={onSave} onCancel={vi.fn()} />);
    await user.click(screen.getByRole('radio', { name: 'Every N days' }));
    await user.clear(screen.getByLabelText('Every (days)'));
    await user.click(screen.getByRole('button', { name: 'Save schedule' }));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('Enter the number of days.');
  });

  it('typing 0 days does not crash the form', async () => {
    const user = userEvent.setup();
    render(<ScheduleEditor onSave={vi.fn()} onCancel={vi.fn()} />);
    await user.click(screen.getByRole('radio', { name: 'Every N days' }));
    const every = screen.getByLabelText('Every (days)');
    await user.clear(every);
    await user.type(every, '0');
    expect(screen.getByRole('button', { name: 'Save schedule' })).toBeInTheDocument();
  });

  it('saves days of the week (Mon, Wed, Fri)', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn(async (_s: Schedule, _l: Ladder, _d: DayRule) => {});
    render(<ScheduleEditor onSave={onSave} onCancel={vi.fn()} />);
    await user.click(screen.getByRole('radio', { name: 'Days of the week' }));
    await user.click(screen.getByRole('button', { name: 'Fri' }));
    await user.click(screen.getByRole('button', { name: 'Mon' }));
    await user.click(screen.getByRole('button', { name: 'Wed' }));
    expect(screen.getByRole('button', { name: 'Wed' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Tue' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByLabelText('Starting on')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save schedule' }));
    expect(onSave.mock.calls[0]![2]).toEqual({ kind: 'weekdays', weekDays: [1, 3, 5] });
  });

  it('days of the week with none chosen gives a clear message', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn(async (_s: Schedule, _l: Ladder, _d: DayRule) => {});
    render(<ScheduleEditor onSave={onSave} onCancel={vi.fn()} />);
    await user.click(screen.getByRole('radio', { name: 'Days of the week' }));
    await user.click(screen.getByRole('button', { name: 'Save schedule' }));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('Choose at least one day of the week.');
  });

  it('loads an existing days-of-the-week rule; tapping a chosen day removes it', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn(async (_s: Schedule, _l: Ladder, _d: DayRule) => {});
    render(
      <ScheduleEditor
        initial={{
          schedule: { kind: 'fixed', times: ['09:00'] },
          ladder: { telegramCount: 3, stepWaitMinutes: 20, callEnabled: true },
          days: { kind: 'weekdays', weekDays: [1, 3, 5] },
        }}
        onSave={onSave}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByRole('radio', { name: 'Days of the week' })).toBeChecked();
    expect(screen.getByRole('button', { name: 'Mon' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: 'Wed' }));
    await user.click(screen.getByRole('button', { name: 'Save schedule' }));
    expect(onSave.mock.calls[0]![2]).toEqual({ kind: 'weekdays', weekDays: [1, 5] });
  });

  it('loads an existing cycle rule', () => {
    render(
      <ScheduleEditor
        initial={{
          schedule: { kind: 'fixed', times: ['09:00'] },
          ladder: { telegramCount: 3, stepWaitMinutes: 20, callEnabled: true },
          days: { kind: 'cycle', onDays: 21, offDays: 7, startDate: '2026-11-28' },
        }}
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByRole('radio', { name: 'Days on, days off' })).toBeChecked();
    expect((screen.getByLabelText('Days on') as HTMLInputElement).value).toBe('21');
    expect((screen.getByLabelText('Starting on') as HTMLInputElement).value).toBe('2026-11-28');
  });

  it('loads an existing schedule', () => {
    render(
      <ScheduleEditor
        initial={{ schedule: { kind: 'fixed', times: ['07:00', '19:00'] }, ladder: { telegramCount: 5, stepWaitMinutes: 10, callEnabled: false } }}
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByLabelText('Time 2')).toHaveValue('19:00');
    expect(screen.getByText('5 Telegram messages, 10 min apart, no call')).toBeInTheDocument();
  });
});
