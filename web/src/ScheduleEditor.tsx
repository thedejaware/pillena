import { useState } from 'react';
import { nextLine, WEEKDAY_NAMES } from './days';
import { DEFAULT_LADDER, MAX_TELEGRAM, MIN_TELEGRAM, planSummary } from './plan';
import { todayLocal } from './Today';
import type { DayRule, Ladder, Schedule } from './types';

interface Props {
  initial?: { schedule: Schedule; ladder: Ladder; days?: DayRule };
  onSave(schedule: Schedule, ladder: Ladder, days: DayRule): Promise<void>;
  onCancel(): void;
  /**
   * False when the family's plan has no calls (the server then saves the call as off) or the person is on WhatsApp:
   * the form says nothing about calls.
   */
  callsOn?: boolean;
  /** Where the person gets the messages. */
  channel?: string;
}

export function ScheduleEditor({ initial, onSave, onCancel, callsOn = true, channel = 'Telegram' }: Props) {
  const s = initial?.schedule;
  const [kind, setKind] = useState<'fixed' | 'interval'>(s?.kind ?? 'fixed');
  const [times, setTimes] = useState<string[]>(s?.kind === 'fixed' ? s.times : ['09:00']);
  // Number boxes keep the typed text, so clearing a box does not turn it into 0 ("010" bug).
  const [everyText, setEveryText] = useState(String(s?.kind === 'interval' ? s.everyHours : 4));
  const [windowStart, setWindowStart] = useState(s?.kind === 'interval' ? s.windowStart : '08:00');
  const [windowEnd, setWindowEnd] = useState(s?.kind === 'interval' ? s.windowEnd : '20:00');
  const [ladder, setLadder] = useState<Ladder>(initial?.ladder ?? DEFAULT_LADDER);
  const [waitText, setWaitText] = useState(String((initial?.ladder ?? DEFAULT_LADDER).stepWaitMinutes));
  const waitMinutes = waitText.trim() === '' ? NaN : Number(waitText);
  const d = initial?.days;
  const [dayKind, setDayKind] = useState<DayRule['kind']>(d?.kind ?? 'daily');
  const [everyDaysText, setEveryDaysText] = useState(String(d?.kind === 'every_n_days' ? d.everyDays : 2));
  const [onText, setOnText] = useState(String(d?.kind === 'cycle' ? d.onDays : 21));
  const [offText, setOffText] = useState(String(d?.kind === 'cycle' ? d.offDays : 7));
  const [startDate, setStartDate] = useState(d && (d.kind === 'every_n_days' || d.kind === 'cycle') ? d.startDate : todayLocal());
  const [weekDays, setWeekDays] = useState<number[]>(d?.kind === 'weekdays' ? d.weekDays : []);
  const toggleWeekDay = (n: number) => setWeekDays((w) => (w.includes(n) ? w.filter((x) => x !== n) : [...w, n].sort((a, b) => a - b)));
  const num = (t: string) => (t.trim() === '' ? NaN : Number(t));
  const days: DayRule | null =
    dayKind === 'daily'
      ? { kind: 'daily' }
      : dayKind === 'weekdays'
        ? weekDays.length > 0 ? { kind: 'weekdays', weekDays } : null
      : dayKind === 'every_n_days'
        ? Number.isFinite(num(everyDaysText)) && startDate ? { kind: 'every_n_days', everyDays: num(everyDaysText), startDate } : null
        : Number.isFinite(num(onText)) && Number.isFinite(num(offText)) && startDate
          ? { kind: 'cycle', onDays: num(onText), offDays: num(offText), startDate }
          : null;
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const setCount = (n: number) => setLadder((l) => ({ ...l, telegramCount: Math.min(MAX_TELEGRAM, Math.max(MIN_TELEGRAM, n)) }));

  async function save() {
    const everyHours = everyText.trim() === '' ? NaN : Number(everyText);
    const missing: string[] = [];
    if (!Number.isFinite(waitMinutes)) missing.push('Enter the wait between steps in minutes.');
    if (kind === 'interval' && !Number.isFinite(everyHours)) missing.push('Enter how many hours between doses.');
    if (dayKind === 'weekdays') {
      if (!days) missing.push('Choose at least one day of the week.');
    } else if (dayKind !== 'daily' && !startDate) missing.push('Choose a start date.');
    else if (!days) missing.push('Enter the number of days.');
    if (missing.length > 0 || !days) return setErrors(missing);
    setBusy(true);
    setErrors([]);
    const schedule: Schedule = kind === 'fixed' ? { kind, times } : { kind, everyHours, windowStart, windowEnd };
    try {
      await onSave(schedule, { ...ladder, stepWaitMinutes: waitMinutes }, days);
    } catch (e) {
      const err = e as Error & { errors?: string[] };
      setErrors(err.errors?.length ? err.errors : [err.message]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="card stack"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <fieldset className="stack">
        <legend>Days</legend>
        <div className="row wrap">
          <label className="choice">
            <input type="radio" name="dayKind" checked={dayKind === 'daily'} onChange={() => setDayKind('daily')} />
            Every day
          </label>
          <label className="choice">
            <input type="radio" name="dayKind" checked={dayKind === 'every_n_days'} onChange={() => setDayKind('every_n_days')} />
            Every N days
          </label>
          <label className="choice">
            <input type="radio" name="dayKind" checked={dayKind === 'cycle'} onChange={() => setDayKind('cycle')} />
            Days on, days off
          </label>
          <label className="choice">
            <input type="radio" name="dayKind" checked={dayKind === 'weekdays'} onChange={() => setDayKind('weekdays')} />
            Days of the week
          </label>
        </div>
        {dayKind === 'weekdays' && (
          <>
            <div className="weekdays" role="group" aria-label="Days of the week">
              {[1, 2, 3, 4, 5, 6, 7].map((n) => (
                <button key={n} type="button" className="weekday" aria-pressed={weekDays.includes(n)} onClick={() => toggleWeekDay(n)}>
                  {WEEKDAY_NAMES[n]}
                </button>
              ))}
            </div>
            <p className="hint">Every week, on the days you tap.</p>
            {days && <p className="plan">{nextLine(days, todayLocal())}</p>}
          </>
        )}
        {dayKind === 'every_n_days' && (
          <label>
            Every (days)
            <input type="number" min={2} max={30} value={everyDaysText} onChange={(e) => setEveryDaysText(e.target.value)} />
          </label>
        )}
        {dayKind === 'cycle' && (
          <div className="row">
            <label className="grow">
              Days on
              <input type="number" min={1} max={365} value={onText} onChange={(e) => setOnText(e.target.value)} />
            </label>
            <label className="grow">
              Days off
              <input type="number" min={1} max={365} value={offText} onChange={(e) => setOffText(e.target.value)} />
            </label>
          </div>
        )}
        {(dayKind === 'every_n_days' || dayKind === 'cycle') && (
          <>
            <label>
              Starting on
              <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
            </label>
            <p className="hint">The first day she takes it (the first day of a block).</p>
            {days && <p className="plan">{nextLine(days, todayLocal())}</p>}
          </>
        )}
      </fieldset>

      <fieldset className="stack">
        <legend>When</legend>
        <div className="row">
          <label className="choice">
            <input type="radio" name="kind" checked={kind === 'fixed'} onChange={() => setKind('fixed')} />
            Fixed times
          </label>
          <label className="choice">
            <input type="radio" name="kind" checked={kind === 'interval'} onChange={() => setKind('interval')} />
            Every N hours
          </label>
        </div>
        {kind === 'fixed' ? (
          <div className="stack">
            {times.map((t, i) => (
              <div className="row" key={i}>
                <label className="grow">
                  <span className="sr-only">Time {i + 1}</span>
                  <input
                    type="time"
                    aria-label={`Time ${i + 1}`}
                    value={t}
                    onChange={(e) => setTimes(times.map((x, j) => (j === i ? e.target.value : x)))}
                  />
                </label>
                {times.length > 1 && (
                  <button type="button" className="secondary" aria-label={`Remove time ${i + 1}`} onClick={() => setTimes(times.filter((_, j) => j !== i))}>
                    Remove
                  </button>
                )}
              </div>
            ))}
            <button type="button" className="secondary" onClick={() => setTimes([...times, '12:00'])}>
              Add time
            </button>
          </div>
        ) : (
          <div className="stack">
            <label>
              Every (hours)
              <input type="number" min={1} max={24} value={everyText} onChange={(e) => setEveryText(e.target.value)} />
            </label>
            <div className="row">
              <label className="grow">
                Start
                <input type="time" value={windowStart} onChange={(e) => setWindowStart(e.target.value)} />
              </label>
              <label className="grow">
                End
                <input type="time" value={windowEnd} onChange={(e) => setWindowEnd(e.target.value)} />
              </label>
            </div>
          </div>
        )}
      </fieldset>

      <fieldset className="stack">
        <legend>If she does not answer</legend>
        <div className="row">
          <span className="grow">{`${channel} messages`}</span>
          <button type="button" className="secondary square" aria-label="Fewer messages" disabled={ladder.telegramCount <= MIN_TELEGRAM} onClick={() => setCount(ladder.telegramCount - 1)}>
            −
          </button>
          <strong className="count">{ladder.telegramCount}</strong>
          <button type="button" className="secondary square" aria-label="More messages" disabled={ladder.telegramCount >= MAX_TELEGRAM} onClick={() => setCount(ladder.telegramCount + 1)}>
            +
          </button>
        </div>
        <p className="hint">{`At least ${MIN_TELEGRAM} messages${callsOn ? ' before any call' : ''}.`}</p>
        <label>
          Wait between steps (minutes)
          <input
            type="number"
            min={5}
            max={180}
            value={waitText}
            onChange={(e) => setWaitText(e.target.value)}
          />
        </label>
        {callsOn && (
          <label className="choice">
            <input type="checkbox" checked={ladder.callEnabled} onChange={(e) => setLadder({ ...ladder, callEnabled: e.target.checked })} />
            Phone call at the end
          </label>
        )}
        {Number.isFinite(waitMinutes) && <p className="plan">{planSummary({ ...ladder, stepWaitMinutes: waitMinutes }, callsOn, channel)}</p>}
      </fieldset>

      {errors.length > 0 && (
        <div role="alert" className="error">
          {errors.map((e) => (
            <p key={e}>{e}</p>
          ))}
        </div>
      )}
      <div className="row">
        <button type="submit" disabled={busy}>
          Save schedule
        </button>
        <button type="button" className="secondary" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
