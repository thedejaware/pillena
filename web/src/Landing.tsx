/**
 * The page logged-out visitors see at pillena.com (option B, docs/superpowers/specs/2026-12-07-landing-page-design.md).
 * The chat demo copies the real bot texts in src/domain/messages.ts. Example names only: no real names, no drug names.
 */
import { Logo } from './Logo';

export function Landing() {
  return (
    <main className="landing">
      <header className="landing-top">
        <Logo height={30} />
        <a href="#/login">Log in</a>
      </header>

      <h1>Medicine reminders that don't give up.</h1>
      <p className="landing-lead">Telegram messages first, a phone call if needed, and an alert to you if a dose is missed.</p>

      <div className="tg-demo" role="group" aria-label="Example: reminders on Telegram">
        <p className="tg-who">Sena's phone · 09:00</p>
        <p className="tg-bubble">
          Hi Sena, it's Pillena. Did you take your <b>blue pill</b>?<span className="tg-time">09:00</span>
        </p>
        <div className="tg-buttons" role="group" aria-label="Buttons on the message">
          <span>Taken ✅</span>
          <span>Later ⏰</span>
        </div>
        <p className="tg-bubble">
          Reminder: did you have a chance to take your <b>blue pill</b>? If not, Pillena will call you soon.
          <span className="tg-time">09:40</span>
        </p>
        <p className="tg-call">📞 Pillena is calling… 10:00</p>
        <p className="tg-who">Your phone · 10:20</p>
        <p className="tg-bubble tg-alert">
          <span>⚠️ Sena has not confirmed blue pill (due 09:00). Reason: no answer to the messages and the call.</span>
          <span className="tg-time">10:20</span>
        </p>
      </div>

      {/* aria-disabled, not disabled: keyboard users can still reach it and hear "Coming soon". Phase 1 makes it a link. */}
      <button type="button" className="landing-signup" aria-disabled="true" aria-describedby="signup-note">
        Sign up
      </button>
      <p id="signup-note" className="landing-note">
        Free for Telegram reminders. Coming soon.
      </p>

      <section className="landing-who">
        <h2>For anyone who looks after someone's medicine</h2>
        <p>A parent, a partner, or yourself. Add their medicines and times once. Pillena does the asking every day, in their own timezone.</p>
      </section>

      <footer className="landing-foot">Pillena reminds. It is not medical advice.</footer>
    </main>
  );
}
