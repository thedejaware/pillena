import { useEffect, useState } from 'react';
import { messageOf, type Api, type Me } from './api';
import { Icon } from './Icon';
import type { Person } from './types';

export function Settings({ api, onSignOut, whatsapp }: { api: Api; onSignOut?: () => void; whatsapp?: boolean }) {
  const [usage, setUsage] = useState(() => api.peek<{ callMinutesUsed: number; callMinutesLimit: number }>('/usage') ?? null);
  const [account, setAccount] = useState<Me['account'] | null>(() => api.peek<Me>('/me')?.account ?? null);
  const [people, setPeople] = useState<Person[] | null>(() => {
    const p = api.peek<Person[]>('/people');
    return Array.isArray(p) ? p : null;
  });
  const [personId, setPersonId] = useState('');
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const [isSuperAdmin, setIsSuperAdmin] = useState(() => api.peek<Me>('/me')?.isSuperAdmin === true);
  const [email, setEmail] = useState(() => api.peek<Me>('/me')?.email ?? '');
  // The confirm box stays closed until Delete is pressed.
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [deleteError, setDeleteError] = useState('');

  useEffect(() => {
    api.get<{ callMinutesUsed: number; callMinutesLimit: number }>('/usage').then(setUsage, (e) => setError(messageOf(e)));
    api.me().then(
      (m) => {
        setEmail(m?.email ?? '');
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

  function closeDelete() {
    setDeleteOpen(false);
    setConfirmText('');
    setDeleteError('');
  }

  return (
    <section className="settings">
      <h1>Settings</h1>

      <div className="set-group">
        <h2>Account</h2>
        <div className="card set-row">
          <span className="set-avatar" aria-hidden="true">
            {email.charAt(0).toUpperCase()}
          </span>
          <div className="grow">
            <p className="set-title">{email || '…'}</p>
            <p className="hint">Signed in</p>
          </div>
          {onSignOut && (
            <button type="button" className="secondary set-small" onClick={onSignOut}>
              Sign out
            </button>
          )}
        </div>
      </div>

      <div className="set-group">
        <h2>Plan &amp; usage</h2>
        <div className="card stack">
          {account && (
            <div className="set-row set-line">
              <div className="grow">
                <p className="hint">Plan</p>
                <p className="set-title">{`${account.plan.name}${account.plan.callsEnabled ? '' : whatsapp ? ' (no calls)' : ' (Telegram only)'}`}</p>
              </div>
              <span className="chip taken set-chip">
                <Icon name="check" size={16} /> Active
              </span>
            </div>
          )}
          <div className="set-row set-line">
            <div className="grow">
              <p className="hint">Call minutes this month</p>
              <p className="set-number">{usage ? `${usage.callMinutesUsed} of ${usage.callMinutesLimit}` : '…'}</p>
            </div>
            <span className="set-icon">
              <Icon name="phone" size={24} />
            </span>
          </div>
          <button
            type="button"
            className="set-action"
            onClick={() =>
              run(async () => {
                const r = await api.post<{ sent: number }>('/test/telegram');
                return r.sent === 0 ? 'Nothing sent. Link an alert contact first.' : `Sent to ${r.sent} contact${r.sent === 1 ? '' : 's'}.`;
              })
            }
          >
            <Icon name="send" /> {whatsapp ? 'Send me a test message' : 'Send me a Telegram test'}
          </button>
          {account && account.callMinutesPerMonth === 0 && (
            <p className="hint">{`Calls are not on for this family yet. Reminders and alerts work on Telegram${whatsapp ? ' and WhatsApp' : ''}.`}</p>
          )}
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
                className="secondary set-action"
                disabled={!chosen}
                onClick={() =>
                  run(async () => {
                    await api.post('/test/call', { personId: chosen });
                    return 'Calling now.';
                  })
                }
              >
                <Icon name="phone" /> Call me now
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
      </div>

      <div className="set-group">
        <h2>Privacy</h2>
        <a className="card set-row set-link" href="#/privacy">
          <Icon name="shieldPlain" />
          <span className="grow set-title">Privacy policy</span>
          <Icon name="chevronRight" />
        </a>
      </div>

      {account && !isSuperAdmin && (
        <div className="set-group">
          <h2>Danger zone</h2>
          <div className="card stack">
            <div className="set-row">
              <div className="grow">
                <h3>Delete my account</h3>
                <p className="hint">Permanently remove your account and data.</p>
              </div>
              {!deleteOpen && (
                <button type="button" className="danger-soft set-small" onClick={() => setDeleteOpen(true)}>
                  Delete
                </button>
              )}
            </div>
            {deleteOpen && (
              <>
                <p>This deletes your account and all its data. It cannot be undone.</p>
                <label>
                  Type DELETE to confirm
                  <input value={confirmText} onChange={(e) => setConfirmText(e.target.value)} autoComplete="off" autoFocus />
                </label>
                <button type="button" className="danger" disabled={confirmText !== 'DELETE'} onClick={() => void deleteAccount()}>
                  Delete my account
                </button>
                <button type="button" className="secondary" onClick={closeDelete}>
                  Cancel
                </button>
                {deleteError && (
                  <p role="alert" className="error">
                    {deleteError}
                  </p>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
