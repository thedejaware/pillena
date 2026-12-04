// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ScheduleEditor } from './ScheduleEditor';
import { planSummary } from './plan';
import type { Ladder, Schedule } from './types';

afterEach(cleanup);

describe('planSummary', () => {
  it('describes the ladder with a call', () => {
    expect(planSummary({ telegramCount: 3, stepWaitMinutes: 20, callEnabled: true })).toBe('3 Telegram messages, 20 min apart, then a call at +60 min');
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
    expect(onSave).toHaveBeenCalledWith({ kind: 'fixed', times: ['09:00'] }, { telegramCount: 3, stepWaitMinutes: 10, callEnabled: true });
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
