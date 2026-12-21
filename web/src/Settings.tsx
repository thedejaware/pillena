import { useEffect, useState } from 'react';
import { messageOf, type Api, type Me } from './api';
import type { Person } from './types';

export function Settings({ api, onSignOut }: { api: Api; onSignOut?: () => void }) {
  const [usage, setUsage] = useState<{ callMinutesUsed: number; callMinutesLimit: number } | null>(null);
  const [account, setAccount] = useState<Me['account'] | null>(null);
  const [people, setPeople] = useState<Person[] | null>(null);
  const [personId, setPersonId] = useState('');
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [deleteError, setDeleteError] = useState('');

  useEffect(() => {
    api.get<{ callMinutesUsed: number; callMinutesLimit: number }>('/usage').then(setUsage, (e) => setError(messageOf(e)));
    api.me().then(
      (m) => {
        setAccount(m?.account ?? null);
        setIsSuperAdmin(m?.isSuperAdmin === true);
      },
      (e) => setError(messageOf(e)),
    );
    api.get<Person[]>('/people').then(
      (p) => setPeople(Array.isArray(p) ? p : []),
      (e) => setError(messageOf(e)),
    );
  }, [api]);

  async function run(fn: () => Promise<string>) {
    setMsg('');
    setError('');
    try {
      setMsg(await fn());
    } catch (e) {
      setError(messageOf(e));
    }
  }

  async function deleteAccount() {
    setDeleteError('');
    try {
      await api.del('/account', { confirm: 'DELETE' });
      onSignOut?.();
    } catch (e) {
      setDeleteError(messageOf(e));
    }
  }

  const agreed = (people ?? []).filter((p) => p.callConsent === 'yes');
  const chosen = agreed.some((p) => p.id === personId) ? personId : (agreed[0]?.id ?? '');

  return (
    <section className="stack">
      <h1>Settings</h1>
      {account && (
        <div className="card stack">
          <h3>Plan</h3>
          <p>{`Plan: ${account.plan.name}${account.plan.callsEnabled ? '' : ' (Telegram only)'}`}</p>
        </div>
      )}
      <div className="card stack">
        <h3>Call minutes this month</h3>
        <p className="big">{usage ? `${usage.callMinutesUsed} of ${usage.callMinutesLimit}` : '…'}</p>
      </div>
      <div className="card stack">
        <h3>Tests</h3>
        <button
          type="button"
          onClick={() =>
            run(async () => {
              const r = await api.post<{ sent: number }>('/test/telegram');
              return r.sent === 0 ? 'Nothing sent. Link an alert contact first.' : `Sent to ${r.sent} contact${r.sent === 1 ? '' : 's'}.`;
            })
          }
        >
          Send me a Telegram test
        </button>
        {account && account.callMinutesPerMonth === 0 && <p className="hint">Calls are not on for this family yet. Reminders and alerts work on Telegram.</p>}
        {account && account.callMinutesPerMonth !== 0 && people && (
          <>
            {agreed.length > 0 ? (
              <label>
                Person to call
                <select value={chosen} onChange={(e) => setPersonId(e.target.value)}>
                  {agreed.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <p className="hint">Nobody has agreed to calls yet.</p>
            )}
            <button
              type="button"
              disabled={!chosen}
              onClick={() =>
                run(async () => {
                  await api.post('/test/call', { personId: chosen });
                  return 'Calling now.';
                })
              }
            >
              Call me now
            </button>
            <p className="hint">A test call uses call minutes.</p>
          </>
        )}
        {msg && <p role="status">{msg}</p>}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
      </div>
      {onSignOut && (
        <div className="card stack">
          <h3>Account</h3>
          <button type="button" className="secondary" onClick={onSignOut}>
            Sign out
          </button>
        </div>
      )}
      <div className="card stack">
        <h3>Privacy</h3>
        <p>
          <a href="#/privacy">Privacy</a>
        </p>
      </div>
      {account && !isSuperAdmin && (
        <div className="card stack">
          <h3>Delete my account</h3>
          <p className="hint">This deletes your account and all its data. It cannot be undone.</p>
          <label>
            Type DELETE to confirm
            <input value={confirmText} onChange={(e) => setConfirmText(e.target.value)} autoComplete="off" />
          </label>
          <button type="button" className="danger" disabled={confirmText !== 'DELETE'} onClick={() => void deleteAccount()}>
            Delete my account
          </button>
          {deleteError && (
            <p role="alert" className="error">
              {deleteError}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
