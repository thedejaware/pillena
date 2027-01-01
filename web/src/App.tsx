import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alerts } from './Alerts';
import { createApi, messageOf } from './api';
import { currentToken } from './auth';
import { Landing } from './Landing';
import { CheckEmail } from './auth/CheckEmail';
import { CreateAccount } from './auth/CreateAccount';
import { ForgotPassword } from './auth/ForgotPassword';
import { ResetPassword } from './auth/ResetPassword';
import { SignIn } from './auth/SignIn';
import { Logo } from './Logo';
import { People } from './People';
import { PersonDetail } from './PersonDetail';
import { Privacy } from './Privacy';
import { Settings } from './Settings';
import { Today } from './Today';
import type { PublicConfig } from './types';

/** How long a returning visitor waits for the saved-login check before the landing page shows. */
export const SESSION_WAIT_MS = 4000;

/** The sign-in, create-account, check-email and forgot-password pages. */
const AUTH_PAGES = ['#/login', '#/signup', '#/check-email', '#/forgot'];

/** An app page someone can open by link, e.g. #/alerts. Not the landing page or an auth page. */
function isAppPage(hash: string): boolean {
  return hash.startsWith('#/') && hash !== '#/' && hash !== '#/reset' && hash !== '#/privacy' && !AUTH_PAGES.includes(hash);
}

function useHash(): string {
  const [hash, setHash] = useState(window.location.hash || '#/overview');
  useEffect(() => {
    const on = () => setHash(window.location.hash || '#/overview');
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return hash;
}

/** Tabler outline icons (MIT), inlined so there is no icon package. */
const ICONS = {
  today: (
    <>
      <path d="M4 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" />
      <path d="M16 3v4M8 3v4M4 11h16M8 15h2v2H8z" />
    </>
  ),
  people: (
    <>
      <path d="M5 7a4 4 0 1 0 8 0a4 4 0 1 0-8 0" />
      <path d="M3 21v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2M16 3.13a4 4 0 0 1 0 7.75M21 21v-2a4 4 0 0 0-3-3.85" />
    </>
  ),
  alerts: (
    <>
      <path d="M10 5a2 2 0 1 1 4 0a7 7 0 0 1 4 6v3a4 4 0 0 0 2 3H4a4 4 0 0 0 2-3v-3a7 7 0 0 1 4-6" />
      <path d="M9 17v1a3 3 0 0 0 6 0v-1" />
    </>
  ),
  settings: (
    <>
      <path d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 0 0 2.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 0 0 1.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 0 0-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 0 0-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 0 0-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 0 0-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 0 0 1.066-2.573c-.94-1.543.826-3.31 2.37-2.37c1 .608 2.296.07 2.572-1.065z" />
      <path d="M9 12a3 3 0 1 0 6 0a3 3 0 1 0-6 0" />
    </>
  ),
};

const NAV = [
  ['#/overview', 'Overview', ICONS.today],
  ['#/people', 'People', ICONS.people],
  ['#/alerts', 'Alerts', ICONS.alerts],
  ['#/settings', 'Settings', ICONS.settings],
] as const;

export function App() {
  const [config, setConfig] = useState<PublicConfig | null>(null);
  const [loadError, setLoadError] = useState('');
  const [token, setTokenState] = useState<string | null>(null);
  const tokenRef = useRef<string | null>(null);
  const supabase = useRef<SupabaseClient | null>(null);
  const [running, setRunning] = useState(0);
  const hash = useHash();
  // The email just used on Create an account, shown on the check-email page.
  const [signedUpEmail, setSignedUpEmail] = useState<string | undefined>(undefined);
  // What to say after an email link that could not log in here. Gone after the next login.
  const [linkNotice, setLinkNotice] = useState('');

  // The page to open after logging in: a page link opened while logged out, else Overview.
  const afterLogin = useRef(isAppPage(window.location.hash) ? window.location.hash : '#/overview');

  const setToken = useCallback((t: string | null) => {
    tokenRef.current = t;
    setTokenState(t);
    if (t) setLinkNotice('');
    // Logged in from an auth page: open the page they came for, so the address and the tab bar match.
    if (t && AUTH_PAGES.includes(window.location.hash)) {
      window.location.hash = afterLogin.current;
      afterLogin.current = '#/overview';
    }
  }, []);

  const endSession = useCallback(() => {
    void supabase.current?.auth.signOut().catch(() => {});
    setToken(null);
  }, [setToken]);

  /** Sign out button: back to the landing page. */
  const signOut = useCallback(() => {
    endSession();
    window.location.hash = '#/';
  }, [endSession]);

  /** Login expired (401): straight to the login form, and back to this page after logging in. */
  const loginExpired = useCallback(() => {
    if (isAppPage(window.location.hash)) afterLogin.current = window.location.hash;
    endSession();
    window.location.hash = '#/login';
  }, [endSession]);

  const api = useMemo(() => createApi({ getToken: () => currentToken(supabase.current, tokenRef.current), onUnauthorized: loginExpired, onBusyChange: setRunning }), [loginExpired]);

  // Logged out (sign out, expired login, deleted account): the next login in this tab must not see this family's data.
  useEffect(() => {
    if (!token) api.forget();
  }, [api, token]);

  useEffect(() => {
    api
      .get<PublicConfig>('/public-config')
      .then(async (c) => {
        // Show nothing until we know about a saved session, so a logged-in user never sees the landing page flash.
        if (!c.devMode && c.supabaseUrl) {
          try {
            // PKCE: email links and Google come back as ?code=… (a query), not a #access_token hash that breaks hash routes.
            // Read the address first: the client takes ?code=… out of it.
            const query = new URLSearchParams(window.location.search);
            const reset = query.get('auth') === 'reset';
            const confirmed = query.get('auth') === 'confirmed';
            const linkFailed = query.has('error') || window.location.hash.startsWith('#error=');
            supabase.current = createClient(c.supabaseUrl, c.supabaseAnonKey, { auth: { flowType: 'pkce' } });
            supabase.current.auth.onAuthStateChange((event) => {
              if (event === 'PASSWORD_RECOVERY') window.location.hash = '#/reset';
            });
            const check = supabase.current.auth
              .getSession()
              .then(({ data }) => {
                if (data.session) setToken(data.session.access_token);
                // No session: the link was opened on another device than the one that asked for it (PKCE), or it is old.
                if (reset && !data.session) {
                  setLinkNotice('This link does not work in this browser. Ask for a new link here, and open it on this device.');
                  window.location.hash = '#/forgot';
                } else if (reset) {
                  window.location.hash = '#/reset';
                } else if (confirmed && !data.session) {
                  setLinkNotice(linkFailed ? 'This link has expired or was already used. Try to sign in.' : 'Your email is confirmed. Sign in to continue.');
                  window.location.hash = '#/login';
                }
                // The session is read: take ?code=… and ?auth=… out of the address.
                if (window.location.search) window.history.replaceState(null, '', window.location.pathname + window.location.hash);
              })
              .catch(() => {
                // no saved session: show the landing page
              });
            // A slow network must not leave "Loading…" for long. A session that comes later still opens the app.
            await Promise.race([check, new Promise((r) => setTimeout(r, SESSION_WAIT_MS))]);
          } catch {
            // no Supabase client: show the landing page
          }
        }
        setConfig(c);
      })
      .catch((e) => setLoadError(messageOf(e)));
  }, [api, setToken]);

  // For now only the super admin account can link WhatsApp; the server refuses the others (linkChannel in admin.ts).
  const [whatsappForMe, setWhatsappForMe] = useState(false);
  const whatsappOn = config?.whatsapp === true;
  useEffect(() => {
    setWhatsappForMe(false);
    if (!token || !whatsappOn) return;
    let current = true;
    api.me().then(
      (m) => current && setWhatsappForMe(m?.isSuperAdmin === true),
      () => {}, // without an answer the pages show only Telegram
    );
    return () => {
      current = false;
    };
  }, [api, token, whatsappOn]);

  if (loadError) return <p role="alert" className="error pad">{loadError}</p>;
  if (!config) return <p className="pad muted">Loading…</p>;
  // The privacy page names WhatsApp for everyone: data goes there as soon as it is on.
  if (hash === '#/privacy') return <Privacy whatsapp={whatsappOn} />;
  const client = supabase.current;
  if (client && hash === '#/reset') {
    return <ResetPassword supabase={client} onDone={() => (window.location.hash = token ? '#/overview' : '#/login')} />;
  }
  if (!token) {
    if (client && hash === '#/signup') {
      return (
        <CreateAccount
          supabase={client}
          onSignedUp={(email) => {
            setSignedUpEmail(email);
            window.location.hash = '#/check-email';
          }}
        />
      );
    }
    if (client && hash === '#/check-email') return <CheckEmail email={signedUpEmail} />;
    if (client && hash === '#/forgot') return <ForgotPassword supabase={client} notice={linkNotice} />;
    if (!AUTH_PAGES.includes(hash)) return <Landing />;
    return <SignIn devMode={config.devMode} supabase={client} onToken={setToken} notice={linkNotice} />;
  }

  const personMatch = /^#\/people\/(.+)$/.exec(hash);
  let screen;
  if (personMatch) screen = <PersonDetail api={api} personId={personMatch[1]!} />;
  else if (hash === '#/people') screen = <People api={api} whatsapp={whatsappForMe} />;
  else if (hash === '#/alerts') screen = <Alerts api={api} whatsapp={whatsappForMe} />;
  else if (hash === '#/settings') screen = <Settings api={api} onSignOut={signOut} whatsapp={whatsappForMe} />;
  else screen = <Today api={api} />;
  // Unknown addresses (and the old #/today) open Overview, so mark it as current for them too.
  const known = ['#/people', '#/alerts', '#/settings'];
  const current = personMatch ? '#/people' : known.includes(hash) ? hash : '#/overview';

  return (
    <div className="app">
      {running > 0 && <div className="busy-bar" role="progressbar" aria-label="Working" />}
      <header className="topbar">
        <Logo height={30} className="wordmark" />
      </header>
      <main aria-busy={running > 0}>{screen}</main>
      <nav className="tabbar" aria-label="Main">
        {NAV.map(([href, label, icon]) => (
          <a key={href} href={href} aria-current={current === href ? 'page' : undefined}>
            <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              {icon}
            </svg>
            {label}
          </a>
        ))}
      </nav>
    </div>
  );
}
