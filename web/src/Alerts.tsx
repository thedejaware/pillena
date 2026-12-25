import { useCallback, useEffect, useState } from 'react';
import { messageOf, type Api } from './api';
import { LinkTelegram } from './LinkTelegram';
import type { AlertContact } from './types';

export function Alerts({ api }: { api: Api }) {
  const [contacts, setContacts] = useState<AlertContact[]>(() => api.peek<AlertContact[]>('/alert-contacts') ?? []);
  const [name, setName] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      setContacts(await api.get<AlertContact[]>('/alert-contacts'));
    } catch (e) {
      setError(messageOf(e));
    }
  }, [api]);
  useEffect(() => void load(), [load]);

  return (
    <section className="stack">
      <h1>Alerts</h1>
      <p className="hint">These people get a Telegram message when a dose is missed.</p>
      {contacts.map((c) => (
        <div className="card stack" key={c.id}>
          <div className="row">
            <strong className="grow">{c.name}</strong>
            <span className="muted">{c.telegramChatId !== null ? 'Telegram linked' : 'Not linked'}</span>
          </div>
          <div className="row wrap">
            <button
              type="button"
              className="secondary"
              onClick={async () => {
                setError('');
                await api.del(`/alert-contacts/${c.id}`);
                await load();
              }}
            >
              Remove
            </button>
          </div>
          <LinkTelegram api={api} path={`/alert-contacts/${c.id}/link`} linked={c.telegramChatId !== null} />
        </div>
      ))}
      {/* Above the form: below it, the tab bar can hide the text on a phone. */}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <form
        className="card stack"
        onSubmit={async (e) => {
          e.preventDefault();
          setError('');
          try {
            await api.post('/alert-contacts', { name });
            setName('');
            await load();
          } catch (err) {
            setError(messageOf(err));
          }
        }}
      >
        <label>
          Name
          <input value={name} onChange={(e) => setName(e.target.value)} required />
        </label>
        <button type="submit">Add alert contact</button>
      </form>
    </section>
  );
}
