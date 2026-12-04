import { useState } from 'react';
import { DEFAULT_LADDER, MAX_TELEGRAM, MIN_TELEGRAM, planSummary } from './plan';
import type { Ladder, Schedule } from './types';

interface Props {
  initial?: { schedule: Schedule; ladder: Ladder };
  onSave(schedule: Schedule, ladder: Ladder): Promise<void>;
  onCancel(): void;
}

export function ScheduleEditor({ initial, onSave, onCancel }: Props) {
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
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const setCount = (n: number) => setLadder((l) => ({ ...l, telegramCount: Math.min(MAX_TELEGRAM, Math.max(MIN_TELEGRAM, n)) }));

  async function save() {
    const everyHours = everyText.trim() === '' ? NaN : Number(everyText);
    const missing: string[] = [];
    if (!Number.isFinite(waitMinutes)) missing.push('Enter the wait between steps in minutes.');
    if (kind === 'interval' && !Number.isFinite(everyHours)) missing.push('Enter how many hours between doses.');
    if (missing.length > 0) return setErrors(missing);
    setBusy(true);
    setErrors([]);
    const schedule: Schedule = kind === 'fixed' ? { kind, times } : { kind, everyHours, windowStart, windowEnd };
    try {
      await onSave(schedule, { ...ladder, stepWaitMinutes: waitMinutes });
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
          <span className="grow">Telegram messages</span>
          <button type="button" className="secondary square" aria-label="Fewer messages" disabled={ladder.telegramCount <= MIN_TELEGRAM} onClick={() => setCount(ladder.telegramCount - 1)}>
            −
          </button>
          <strong className="count">{ladder.telegramCount}</strong>
          <button type="button" className="secondary square" aria-label="More messages" disabled={ladder.telegramCount >= MAX_TELEGRAM} onClick={() => setCount(ladder.telegramCount + 1)}>
            +
          </button>
        </div>
        <p className="hint">At least {MIN_TELEGRAM} messages before any call.</p>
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
        <label className="choice">
          <input type="checkbox" checked={ladder.callEnabled} onChange={(e) => setLadder({ ...ladder, callEnabled: e.target.checked })} />
          Phone call at the end
        </label>
        {Number.isFinite(waitMinutes) && <p className="plan">{planSummary({ ...ladder, stepWaitMinutes: waitMinutes })}</p>}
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
