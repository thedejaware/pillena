import { useCallback, useEffect, useState } from 'react';
import { messageOf, type Api } from './api';
import { LinkTelegram } from './LinkTelegram';
import type { Person } from './types';

interface Form {
  name: string;
  phone: string;
}
const EMPTY: Form = { name: '', phone: '' };

const CONSENT_TEXT: Record<Person['callConsent'], string> = {
  yes: 'Calls: agreed',
  asked: 'Calls: waiting for answer',
  no: 'Calls: said no',
  none: 'Calls: not asked',
};

function consentText(p: Person): string {
  if (p.callConsent === 'asked' && p.callConsentAt !== null) {
    return 'Calls: said yes, but the phone number is not confirmed. It must be the number of their Telegram account.';
  }
  return CONSENT_TEXT[p.callConsent];
}

function PersonForm({ initial, onSave, onCancel }: { initial: Form; onSave(f: Form): Promise<void>; onCancel(): void }) {
  const [f, setF] = useState(initial);
  const [error, setError] = useState('');
  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <form
      className="card stack"
      onSubmit={async (e) => {
        e.preventDefault();
        setError('');
        try {
          await onSave(f);
        } catch (err) {
          setError(messageOf(err));
        }
      }}
    >
      <label>
        Name
        <input value={f.name} onChange={set('name')} required />
      </label>
      <label>
        Phone
        <input type="tel" placeholder="+971501234567" value={f.phone} onChange={set('phone')} required />
      </label>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="row">
        <button type="submit">Save</button>
        <button type="button" className="secondary" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

export function People({ api }: { api: Api }) {
  const [people, setPeople] = useState<Person[] | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [askError, setAskError] = useState<{ id: string; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      setPeople(await api.get<Person[]>('/people'));
    } catch (e) {
      setError(messageOf(e));
    }
  }, [api]);
  useEffect(() => void load(), [load]);

  async function askAgain(id: string) {
    setAskError(null);
    try {
      await api.post(`/people/${id}/ask-consent`);
      await load();
    } catch (e) {
      setAskError({ id, text: messageOf(e) });
    }
  }

  async function save(id: string | 'new', f: Form) {
    const body = { name: f.name, phone: f.phone };
    if (id === 'new') await api.post('/people', body);
    else await api.patch(`/people/${id}`, body);
    setEditing(null);
    await load();
  }

  return (
    <section className="stack">
      <h1>People</h1>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {people?.map((p) =>
        editing === p.id ? (
          <PersonForm key={p.id} initial={{ name: p.name, phone: p.phone }} onSave={(f) => save(p.id, f)} onCancel={() => setEditing(null)} />
        ) : (
          <div className="card stack" key={p.id}>
            <div className="row">
              <strong className="grow">{p.name}</strong>
              <span className="muted">{p.telegramChatId !== null ? 'Telegram linked' : 'Not linked'}</span>
            </div>
            <div className="muted">
              {p.phone}
              {p.active ? '' : ' · paused'}
            </div>
            <div className="muted">{consentText(p)}</div>
            {p.telegramChatId === null && <div className="muted">Not on Telegram: Pillena can't ask, so it never calls.</div>}
            {p.telegramChatId !== null && p.callConsent !== 'yes' && (
              <div className="row wrap">
                <button type="button" className="secondary" onClick={() => void askAgain(p.id)}>
                  Ask again
                </button>
              </div>
            )}
            {askError?.id === p.id && (
              <p role="alert" className="error">
                {askError.text}
              </p>
            )}
            <div className="row wrap">
              <a className="button" href={`#/people/${p.id}`}>
                Medicines
              </a>
              <button type="button" className="secondary" onClick={() => setEditing(p.id)}>
                Edit
              </button>
              <button
                type="button"
                className="secondary"
                onClick={async () => {
                  await api.patch(`/people/${p.id}`, { active: !p.active });
                  await load();
                }}
              >
                {p.active ? 'Pause' : 'Resume'}
              </button>
            </div>
            <LinkTelegram api={api} path={`/people/${p.id}/link`} linked={p.telegramChatId !== null} />
          </div>
        ),
      )}
      {editing === 'new' ? (
        <PersonForm initial={EMPTY} onSave={(f) => save('new', f)} onCancel={() => setEditing(null)} />
      ) : (
        <button type="button" onClick={() => setEditing('new')}>
          Add person
        </button>
      )}
    </section>
  );
}
