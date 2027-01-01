import { useCallback, useEffect, useState } from 'react';
import { messageOf, type Api, type Me } from './api';
import { ConfirmDelete } from './ConfirmDelete';
import { daysSummary } from './days';
import { linkedChannel } from './LinkPhone';
import { planSummary, scheduleSummary } from './plan';
import { ScheduleEditor } from './ScheduleEditor';
import type { DayRule, Ladder, Medicine, Person, Schedule, ScheduleRow } from './types';

interface CardProps {
  api: Api;
  med: Medicine;
  reload(): Promise<void>;
  onDelete(): Promise<void>;
  callsOn: boolean;
  /** "Telegram" or "WhatsApp". */
  channel: string;
}

function MedicineCard({ api, med, reload, onDelete, callsOn, channel }: CardProps) {
  const [schedules, setSchedules] = useState<ScheduleRow[]>(() => api.peek<ScheduleRow[]>(`/medicines/${med.id}/schedules`) ?? []);
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [error, setError] = useState('');
  const [nickname, setNickname] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    try {
      setSchedules(await api.get<ScheduleRow[]>(`/medicines/${med.id}/schedules`));
    } catch (e) {
      setError(messageOf(e));
    }
  }, [api, med.id]);
  useEffect(() => void load(), [load]);

  async function saveSchedule(id: string | 'new', schedule: Schedule, ladder: Ladder, days: DayRule) {
    if (id === 'new') await api.post(`/medicines/${med.id}/schedules`, { schedule, ladder, days });
    else await api.patch(`/schedules/${id}`, { schedule, ladder, days });
    setEditing(null);
    await load();
  }

  async function rename() {
    if (nickname === null) return;
    try {
      await api.patch(`/medicines/${med.id}`, { nickname });
      setNickname(null);
      await reload();
    } catch (e) {
      setError(messageOf(e));
    }
  }

  return (
    <div className="card stack">
      <div className="row">
        <strong className="grow">{med.nickname}</strong>
        {!med.active && <span className="muted">paused</span>}
      </div>
      {nickname !== null ? (
        <div className="row">
          <input aria-label="Nickname" className="grow" value={nickname} onChange={(e) => setNickname(e.target.value)} />
          <button type="button" onClick={() => void rename()}>
            Save
          </button>
        </div>
      ) : (
        <div className="row wrap">
          <button type="button" className="secondary" onClick={() => setNickname(med.nickname)}>
            Rename
          </button>
          <button
            type="button"
            className="secondary"
            onClick={async () => {
              await api.patch(`/medicines/${med.id}`, { active: !med.active });
              await reload();
            }}
          >
            {med.active ? 'Pause' : 'Resume'}
          </button>
          {!deleting && (
            <button type="button" className="danger-soft" onClick={() => setDeleting(true)}>
              Delete
            </button>
          )}
        </div>
      )}
      {deleting && (
        <ConfirmDelete button={`Delete ${med.nickname}`} onConfirm={onDelete} onCancel={() => setDeleting(false)}>
          <p>{`This deletes ${med.nickname} with its schedules and dose history. It cannot be undone.`}</p>
          {med.active && <p className="hint">To stop the reminders only for a while, use Pause.</p>}
        </ConfirmDelete>
      )}
      <h3>Schedules</h3>
      {schedules.map((s) =>
        editing === s.id ? (
          <ScheduleEditor key={s.id} initial={s} callsOn={callsOn} channel={channel} onSave={(sc, l, d) => saveSchedule(s.id, sc, l, d)} onCancel={() => setEditing(null)} />
        ) : (
          <div className="subcard stack" key={s.id}>
            <div>{s.days.kind === 'daily' ? scheduleSummary(s.schedule) : `${daysSummary(s.days)} · ${scheduleSummary(s.schedule)}`}</div>
            <div className="muted">{planSummary(s.ladder, callsOn, channel)}</div>
            <div className="row wrap">
              <button type="button" className="secondary" onClick={() => setEditing(s.id)}>
                Edit
              </button>
              <button
                type="button"
                className="secondary"
                onClick={async () => {
                  await api.patch(`/schedules/${s.id}`, { active: !s.active });
                  await load();
                }}
              >
                {s.active ? 'Pause' : 'Resume'}
              </button>
            </div>
          </div>
        ),
      )}
      {editing === 'new' ? (
        <ScheduleEditor callsOn={callsOn} channel={channel} onSave={(sc, l, d) => saveSchedule('new', sc, l, d)} onCancel={() => setEditing(null)} />
      ) : (
        <button type="button" className="secondary" onClick={() => setEditing('new')}>
          Add schedule
        </button>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </div>
  );
}

export function PersonDetail({ api, personId }: { api: Api; personId: string }) {
  const [person, setPerson] = useState<Person | null>(() => api.peek<Person[]>('/people')?.find((p) => p.id === personId) ?? null);
  const [meds, setMeds] = useState<Medicine[]>(() => api.peek<Medicine[]>(`/people/${personId}/medicines`) ?? []);
  const [adding, setAdding] = useState(false);
  const [nickname, setNickname] = useState('');
  const [error, setError] = useState('');
  const [callsOn, setCallsOn] = useState(() => (api.peek<Me>('/me')?.account?.callMinutesPerMonth ?? 0) > 0);
  useEffect(() => {
    api.me().then(
      (m) => setCallsOn((m?.account.callMinutesPerMonth ?? 0) > 0),
      () => undefined, // keep what is shown: the remembered answer, else off
    );
  }, [api]);

  const load = useCallback(async () => {
    try {
      const [people, m] = await Promise.all([api.get<Person[]>('/people'), api.get<Medicine[]>(`/people/${personId}/medicines`)]);
      setPerson(people.find((p) => p.id === personId) ?? null);
      setMeds(m);
    } catch (e) {
      setError(messageOf(e));
    }
  }, [api, personId]);
  useEffect(() => void load(), [load]);

  async function remove(id: string) {
    await api.del(`/medicines/${id}`);
    setMeds((list) => list.filter((m) => m.id !== id));
    await load();
  }

  async function add() {
    setError('');
    try {
      await api.post(`/people/${personId}/medicines`, { nickname });
      setNickname('');
      setAdding(false);
      await load();
    } catch (e) {
      setError(messageOf(e));
    }
  }

  const onWhatsApp = person !== null && linkedChannel(person) === 'whatsapp';
  return (
    <section className="stack">
      <a href="#/people">← People</a>
      <h1>{person ? `${person.name}: medicines` : 'Medicines'}</h1>
      {meds.map((m) => (
        <MedicineCard key={m.id} api={api} med={m} reload={load} onDelete={() => remove(m.id)} callsOn={callsOn && !onWhatsApp} channel={onWhatsApp ? 'WhatsApp' : 'Telegram'} />
      ))}
      {/* Above the form: below it, the tab bar can hide the text on a phone. */}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {adding ? (
        <form
          className="card stack"
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
        >
          <label>
            Nickname
            <input value={nickname} onChange={(e) => setNickname(e.target.value)} required />
          </label>
          <p className="hint">use a nickname, not the drug name</p>
          <div className="row">
            <button type="submit">Add medicine</button>
            <button type="button" className="secondary" onClick={() => setAdding(false)}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <button type="button" onClick={() => setAdding(true)}>
          Add medicine
        </button>
      )}
    </section>
  );
}
