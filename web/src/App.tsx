import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alerts } from './Alerts';
import { createApi, messageOf } from './api';
import { currentToken } from './auth';
import { Login } from './Login';
import { People } from './People';
import { PersonDetail } from './PersonDetail';
import { Settings } from './Settings';
import { Today } from './Today';
import type { PublicConfig } from './types';

function useHash(): string {
  const [hash, setHash] = useState(window.location.hash || '#/today');
  useEffect(() => {
    const on = () => setHash(window.location.hash || '#/today');
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return hash;
}

const NAV = [
  ['#/today', 'Today'],
  ['#/people', 'People'],
  ['#/alerts', 'Alerts'],
  ['#/settings', 'Settings'],
] as const;

export function App() {
  const [config, setConfig] = useState<PublicConfig | null>(null);
  const [loadError, setLoadError] = useState('');
  const [token, setTokenState] = useState<string | null>(null);
  const tokenRef = useRef<string | null>(null);
  const supabase = useRef<SupabaseClient | null>(null);
  const [running, setRunning] = useState(0);
  const hash = useHash();

  const setToken = useCallback((t: string | null) => {
    tokenRef.current = t;
    setTokenState(t);
  }, []);

  const signOut = useCallback(() => {
    void supabase.current?.auth.signOut().catch(() => {});
    setToken(null);
  }, [setToken]);

  const api = useMemo(() => createApi({ getToken: () => currentToken(supabase.current, tokenRef.current), onUnauthorized: signOut, onBusyChange: setRunning }), [signOut]);

  useEffect(() => {
    api
      .get<PublicConfig>('/public-config')
      .then(async (c) => {
        setConfig(c);
        if (!c.devMode && c.supabaseUrl) {
          try {
            supabase.current = createClient(c.supabaseUrl, c.supabaseAnonKey);
            const { data } = await supabase.current.auth.getSession();
            if (data.session) setToken(data.session.access_token);
          } catch {
            // no saved session: show the login form
          }
        }
      })
      .catch((e) => setLoadError(messageOf(e)));
  }, [api, setToken]);

  if (loadError) return <p role="alert" className="error pad">{loadError}</p>;
  if (!config) return <p className="pad muted">Loading…</p>;
  if (!token) return <Login config={config} onToken={setToken} supabase={supabase.current ?? undefined} />;

  const personMatch = /^#\/people\/(.+)$/.exec(hash);
  let screen;
  if (personMatch) screen = <PersonDetail api={api} personId={personMatch[1]!} />;
  else if (hash === '#/people') screen = <People api={api} />;
  else if (hash === '#/alerts') screen = <Alerts api={api} />;
  else if (hash === '#/settings') screen = <Settings api={api} />;
  else screen = <Today api={api} />;
  const current = personMatch ? '#/people' : hash;

  return (
    <div className="app">
      {running > 0 && <div className="busy-bar" role="progressbar" aria-label="Working" />}
      <header>
        <nav aria-label="Main">
          {NAV.map(([href, label]) => (
            <a key={href} href={href} aria-current={current === href ? 'page' : undefined}>
              {label}
            </a>
          ))}
        </nav>
        <button type="button" className="link" onClick={signOut}>
          Sign out
        </button>
      </header>
      <main aria-busy={running > 0}>{screen}</main>
    </div>
  );
}
