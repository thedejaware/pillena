import { useEffect, useState } from 'react';
import { messageOf, type Api } from './api';

export function Settings({ api, onSignOut }: { api: Api; onSignOut?: () => void }) {
  const [usage, setUsage] = useState<{ callMinutesUsed: number; callMinutesLimit: number } | null>(null);
  const [phone, setPhone] = useState('');
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    api.get<{ callMinutesUsed: number; callMinutesLimit: number }>('/usage').then(setUsage, (e) => setError(messageOf(e)));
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

  return (
    <section className="stack">
      <h1>Settings</h1>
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
        <label>
          Your phone
          <input type="tel" placeholder="+971501234567" value={phone} onChange={(e) => setPhone(e.target.value)} />
        </label>
        <button
          type="button"
          disabled={!phone}
          onClick={() =>
            run(async () => {
              await api.post('/test/call', { toNumber: phone });
              return 'Calling now.';
            })
          }
        >
          Call me now
        </button>
        <p className="hint">A test call uses call minutes.</p>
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
    </section>
  );
}
