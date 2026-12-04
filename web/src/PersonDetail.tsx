import { useCallback, useEffect, useState } from 'react';
import { messageOf, type Api } from './api';
import { planSummary, scheduleSummary } from './plan';
import { ScheduleEditor } from './ScheduleEditor';
import type { Ladder, Medicine, Person, Schedule, ScheduleRow } from './types';

function VoicePlayer({ api, medicineId }: { api: Api; medicineId: string }) {
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function play() {
    setBusy(true);
    setError('');
    try {
      const blob = await api.postBlob(`/medicines/${medicineId}/voice-preview`);
      setUrl(URL.createObjectURL(blob));
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="stack">
      <button type="button" className="secondary" disabled={busy} onClick={() => void play()}>
        {busy ? 'Making voice note…' : 'Play voice note'}
      </button>
      {url && <audio controls autoPlay src={url} />}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </div>
  );
}

function MedicineCard({ api, med, reload }: { api: Api; med: Medicine; reload(): Promise<void> }) {
  const [schedules, setSchedules] = useState<ScheduleRow[]>([]);
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [error, setError] = useState('');
  const [nickname, setNickname] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setSchedules(await api.get<ScheduleRow[]>(`/medicines/${med.id}/schedules`));
    } catch (e) {
      setError(messageOf(e));
    }
  }, [api, med.id]);
  useEffect(() => void load(), [load]);

  async function saveSchedule(id: string | 'new', schedule: Schedule, ladder: Ladder) {
    if (id === 'new') await api.post(`/medicines/${med.id}/schedules`, { schedule, ladder });
    else await api.patch(`/schedules/${id}`, { schedule, ladder });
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
        </div>
      )}
      {nickname !== null && <p className="hint">The voice note is made again after a rename.</p>}
      <VoicePlayer api={api} medicineId={med.id} />
      <h3>Schedules</h3>
      {schedules.map((s) =>
        editing === s.id ? (
          <ScheduleEditor key={s.id} initial={s} onSave={(sc, l) => saveSchedule(s.id, sc, l)} onCancel={() => setEditing(null)} />
        ) : (
          <div className="subcard stack" key={s.id}>
            <div>{scheduleSummary(s.schedule)}</div>
            <div className="muted">{planSummary(s.ladder)}</div>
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
        <ScheduleEditor onSave={(sc, l) => saveSchedule('new', sc, l)} onCancel={() => setEditing(null)} />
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
  const [person, setPerson] = useState<Person | null>(null);
  const [meds, setMeds] = useState<Medicine[]>([]);
  const [adding, setAdding] = useState(false);
  const [nickname, setNickname] = useState('');
  const [error, setError] = useState('');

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

  return (
    <section className="stack">
      <a href="#/people">← People</a>
      <h1>{person ? `${person.name}: medicines` : 'Medicines'}</h1>
      {meds.map((m) => (
        <MedicineCard key={m.id} api={api} med={m} reload={load} />
      ))}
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
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </section>
  );
}
