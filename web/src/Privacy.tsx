/** The privacy page (#/privacy). Public: no login needed. Short, plain sentences. */
import { Logo } from './Logo';

export const PRIVACY_EMAIL = 'hello@pillena.com';

/** `whatsapp`: the server has WhatsApp on. Off: the page says nothing about it, because no data goes there. */
export function Privacy({ whatsapp }: { whatsapp?: boolean }) {
  return (
    <main className="login stack">
      <h1 className="login-logo">
        <a href="#/">
          <Logo height={40} />
        </a>
      </h1>
      <h2>Privacy</h2>

      <h3>What we store</h3>
      <ul>
        <li>The email of each carer who signs in.</li>
        <li>If you sign in with Google, we get your name, email and profile picture from Google.</li>
        <li>The names, Telegram chats and phone numbers of the people you remind and of your alert contacts.</li>
        <li>
          If a person agrees to calls, Telegram sends us their phone number once. We only check that it is the saved number. We do not store a number that is
          different.
        </li>
        {whatsapp && (
          <>
            <li>For people who choose WhatsApp: WhatsApp's own ID for the person and the time of their last message to Pillena.</li>
            <li>
              When someone writes to Pillena on WhatsApp, WhatsApp also sends us their profile name and sometimes their phone number. We do not store them, and we
              do not store the messages. For 8 days we keep a code for each message, so that we do not answer it twice. The code does not show who wrote.
            </li>
          </>
        )}
        <li>Medicine nicknames, schedules and dose history.</li>
        <li>Call records: how long a call was and how it ended.</li>
      </ul>

      <h3>Why</h3>
      <p>Only to send the reminders, calls and alerts that your family set up. No ads. We do not sell your data. We share it only with the services below.</p>

      <h3>Who processes it</h3>
      <ul>
        <li>
          <strong>Supabase</strong>: the database and sign-in.
        </li>
        <li>
          <strong>Railway</strong>: the server.
        </li>
        <li>
          <strong>Telegram</strong>: reminders and alerts.
        </li>
        {whatsapp && (
          <li>
            <strong>WhatsApp (Meta)</strong>: reminders and alerts that go to people who choose WhatsApp. An alert holds the name and the medicine nickname
            of the person it is about, also when that person uses Telegram. While we test with WhatsApp's test number, we can also send the phone number of a person who
            chose WhatsApp, to deliver the message.
          </li>
        )}
        <li>
          <strong>Twilio</strong>: phone calls.
        </li>
        <li>
          <strong>ElevenLabs</strong>: the AI voice on calls. It keeps call transcripts under its own policy.
        </li>
        <li>
          <strong>Resend</strong>: the sign-up and password emails.
        </li>
      </ul>

      <h3>How long we keep it</h3>
      <p>Until you delete your account. Then we delete it from our database at once. Backups roll off within 7 days.</p>

      <h3>How to delete it</h3>
      <p>
        Use the "Delete my account" button in Settings. Or email <a href={`mailto:${PRIVACY_EMAIL}`}>{PRIVACY_EMAIL}</a>.
      </p>
      {whatsapp && <p>To stop the WhatsApp messages, send STOP to Pillena on WhatsApp.</p>}

      <h3>Contact</h3>
      <p>
        Pillena is run as a small independent service. Write to <a href={`mailto:${PRIVACY_EMAIL}`}>{PRIVACY_EMAIL}</a>.
      </p>
    </main>
  );
}
