/**
 * The page logged-out visitors see at pillena.com.
 * The demo card keeps the look of Mehmet's design image (green card, its own colours), 2026-12-07.
 * Version 2: Mehmet's own design, in our logo, colours and fonts (docs/superpowers/specs/2026-12-07-landing-page-design.md).
 * The demo copies the real bot texts in src/domain/messages.ts. Sign-up buttons open #/signup (Create an account).
 */
import { useState, type ReactNode } from 'react';
import { Icon } from './Icon';
import { Logo } from './Logo';

/** A sign-up button: opens the Create an account page. */
function SignUp({ children }: { children: ReactNode }) {
  return (
    <a href="#/signup" className="lp-btn lp-primary">
      {children}
    </a>
  );
}

/** Scrolls to a section without changing the address (the address is the app's page router). */
function scrollTo(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

type DemoState = 'open' | 'taken' | 'later';

function Demo() {
  const [state, setState] = useState<DemoState>('open');
  return (
    <section className="lp-demo" aria-label="Example: one missed dose">
      <div className="lp-demo-head">
        <span>
          <Icon name="messages" /> Live escalation preview
        </span>
        {state !== 'open' && (
          <button type="button" className="lp-link-btn" onClick={() => setState('open')}>
            <Icon name="refresh" size={16} /> Reset
          </button>
        )}
      </div>

      <div className="lp-who">
        <span>Sena's phone</span>
        <span className="lp-time">09:00</span>
      </div>
      <article className="lp-msg">
        <div className="lp-msg-row">
          <p>
            Hi Sena, it's Pillena. Did you take your <strong>vitamin D</strong>?
          </p>
          <span className="lp-time">09:00</span>
        </div>
        {state === 'taken' ? (
          <p className="lp-reply lp-reply-ok" role="status">
            ✅ Taken at 09:02: vitamin D.
          </p>
        ) : (
          <div className="lp-msg-buttons">
            <button type="button" className="lp-taken" onClick={() => setState('taken')}>
              <Icon name="check" size={18} /> Taken
            </button>
            <button type="button" className="lp-later" onClick={() => setState('later')}>
              <Icon name="clock" size={18} /> Later
            </button>
          </div>
        )}
        {state === 'later' && (
          <p className="lp-reply" role="status">
            OK. I'll remind you again in 20 minutes.
          </p>
        )}
      </article>

      {state !== 'taken' && (
        <>
          <article className="lp-msg lp-msg-row">
            <p>
              Reminder: did you take your <strong>vitamin D</strong>? If not, Pillena will call you soon.
            </p>
            <span className="lp-time">09:40</span>
          </article>
          <p className="lp-call">
            <Icon name="phone" size={18} /> Pillena is calling… <span className="lp-time">10:00</span>
          </p>
          <div className="lp-who">
            <span>Your phone (Caregiver alert)</span>
            <span className="lp-time">10:20</span>
          </div>
          <article className="lp-msg lp-msg-alert">
            <Icon name="alert" />
            <p>
              Sena has not confirmed <strong>vitamin D</strong> (due 09:00). Reason: no answer to the messages and the call.
            </p>
            <span className="lp-time">10:20</span>
          </article>
        </>
      )}
    </section>
  );
}

const STEPS = [
  {
    icon: 'chat' as const,
    tone: 'tint',
    when: 'At the set time',
    title: 'Gentle Telegram check-in',
    text: 'A friendly message arrives in Telegram with one-tap Taken or Later buttons. If they tap Taken, we stop right there.',
  },
  {
    icon: 'phone' as const,
    tone: 'pick',
    when: '+60 min, no answer',
    title: 'A real phone call',
    text: "If messages go unanswered, Pillena places an actual voice call, so a muted phone or a busy morning doesn't mean a missed dose.",
  },
  {
    icon: 'bell' as const,
    tone: 'bad',
    when: '+80 min',
    title: 'Alert sent to you',
    text: 'Still no confirmation? Pillena tells you at once which dose was missed, so you can check in yourself.',
  },
];

const SCHEDULE = [
  { icon: 'user' as const, who: 'Mom · Morning meds', when: '08:30 CET · Madrid', status: 'Taken', tone: 'ok' },
  { icon: 'heart' as const, who: 'Partner · Magnesium', when: '21:00 GMT · London', status: 'Scheduled', tone: 'plain' },
  { icon: 'user' as const, who: 'You · Vitamin D', when: '09:00 EST · New York', status: 'Follow-up', tone: 'sand' },
];

export function Landing() {
  return (
    <div className="lp">
      <header className="lp-header">
        <div className="lp-wrap lp-header-row">
          <Logo height={30} />
          <nav className="lp-nav" aria-label="Sections">
            <button type="button" className="lp-link-btn" onClick={() => scrollTo('how-it-works')}>
              How it works
            </button>
            <button type="button" className="lp-link-btn" onClick={() => scrollTo('caregivers')}>
              For carers
            </button>
          </nav>
          <div className="lp-header-actions">
            <a href="#/login" className="lp-btn lp-secondary">
              Log in
            </a>
            <SignUp>Sign up</SignUp>
          </div>
        </div>
      </header>

      <main>
        <section className="lp-wrap lp-hero">
          <div className="lp-hero-text">
            <p className="lp-badge">
              <Icon name="shield" size={16} /> Telegram, voice call &amp; carer alerts
            </p>
            <h1>Medicine reminders that don't give up.</h1>
            <p className="lp-lead">Telegram messages first, a phone call if needed, and an alert to you if a dose is missed.</p>
            <div className="lp-actions">
              <SignUp>
                <Icon name="bell" /> Start free reminders
              </SignUp>
              <button type="button" className="lp-btn lp-secondary" onClick={() => scrollTo('how-it-works')}>
                See how it works <Icon name="arrowDown" />
              </button>
            </div>
            <p className="lp-note">Free to start. Reminders come on Telegram.</p>
            <ul className="lp-features">
              <li>
                <Icon name="clock" /> Your own timezone
              </li>
              <li>
                <Icon name="chat" /> Works in Telegram
              </li>
              <li>
                <Icon name="phone" /> Calls on any phone
              </li>
            </ul>
          </div>
          <Demo />
        </section>

        <section id="how-it-works" className="lp-band">
          <div className="lp-wrap">
            <div className="lp-section-head">
              <h2>Persistent when it matters, quiet when it's done.</h2>
              <p>Most reminder apps send one notification that disappears under a pile of texts. Pillena follows through until the dose is confirmed.</p>
            </div>
            <div className="lp-steps">
              {STEPS.map((s) => (
                <article key={s.title} className="lp-card">
                  <div className="lp-card-head">
                    <span className={`lp-icon-box lp-tone-${s.tone}`}>
                      <Icon name={s.icon} size={22} />
                    </span>
                    <span className="lp-time">{s.when}</span>
                  </div>
                  <h3>{s.title}</h3>
                  <p>{s.text}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section id="caregivers" className="lp-wrap lp-split">
          <div className="lp-split-text">
            <h2>For anyone who looks after someone's medicine</h2>
            <p>A parent, a partner, or yourself. Add their medicines and times once. Pillena does the asking every day, in their own timezone.</p>
            <SignUp>
              Set up a reminder <Icon name="arrowRight" />
            </SignUp>
          </div>
          <div className="lp-card lp-schedule">
            <div className="lp-schedule-head">
              <span>Daily care schedule</span>
              <span className="lp-muted">Local time</span>
            </div>
            <ul>
              {SCHEDULE.map((r) => (
                <li key={r.who}>
                  <span className="lp-avatar">
                    <Icon name={r.icon} />
                  </span>
                  <span className="lp-schedule-who">
                    <strong>{r.who}</strong>
                    <span className="lp-time">{r.when}</span>
                  </span>
                  <span className={`lp-chip lp-chip-${r.tone}`}>{r.status}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="lp-wrap">
          <div className="lp-closing">
            <div>
              <h2>Never wonder if they remembered today's dose.</h2>
              <p>Free to start. Reminders come on Telegram.</p>
            </div>
            <SignUp>Sign up free</SignUp>
          </div>
        </section>
      </main>

      <footer className="lp-footer">
        <div className="lp-wrap lp-footer-row">
          <p>
            <Logo height={22} /> <span>Pillena reminds. It is not medical advice.</span>
          </p>
          <a href="#/privacy">Privacy</a>
          <a href="#/login">Log in</a>
        </div>
      </footer>
    </div>
  );
}
