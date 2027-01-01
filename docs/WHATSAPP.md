# Pillena — WhatsApp (optional)

WhatsApp works next to Telegram. Each person and each alert contact uses **one** of the two.
Without the settings below, WhatsApp is off: no button, no text on the web page, no message.

**For now only the super admin account (`ADMIN_EMAIL`) can link WhatsApp.** Other families see only Telegram, because
Meta's test number reaches only a few confirmed phones. To open it for everyone when your own number and the templates are
ready: remove the admin check in `linkChannel` (`src/http/admin.ts`) and in `web/src/App.tsx`.

## What it does

- **Link:** People or Alerts → **Link WhatsApp** → the person opens the link and presses **Send**. The link holds a
  one-time code (valid 24 hours). A new link turns the old channel off.
- **Reminder:** with the buttons **Taken** and **Later**. Only the person who got the reminder can answer it.
- **Alerts:** missed dose, and the good news when it was taken after all.
- **STOP** ends every link of that WhatsApp. The web page then shows "Not linked". Doses go on, so a missed dose still
  gives an alert to the contacts that are linked.
- **No calls.** Pillena asks for the OK to call on Telegram only, and never calls a person who is on WhatsApp.
  Linking WhatsApp also ends an OK given before.

### Normal message or template

WhatsApp allows a free text only within 24 hours of the person's last message. Pillena then sends a normal message.
At any other time it sends one of the approved templates below. The words are the same.

### When WhatsApp does not deliver

WhatsApp can report a failure minutes after it took the message.

| What failed | What Pillena does |
| --- | --- |
| A reminder, because the 24 hours were over | Sends it again at once as a template |
| A reminder, for another reason | The next reminder comes at its time. After the last one, the missed alert |
| A missed alert or good news | Sends it again after 1, 5, 15 and 30 minutes, then writes an error in the log |
| A cycle note, a test message, a new-account note | Only a line in the log |

When WhatsApp does not answer at all, families that use only Telegram notice nothing. In a family that has an alert
contact on WhatsApp, the missed alert can come some minutes later, also on Telegram.

### With Meta's test number

It sends only to the few phones that you confirmed under Meta app → WhatsApp → API setup, and it can refuse WhatsApp's user
id with error 131030 although the phone is on that list. Pillena then sends the same message once more, to the phone
number: for an answer, the number that wrote; for a reminder, the number saved under People. Alert contacts have no saved
number, so an alert to a contact on WhatsApp may not arrive with the test number. With a real number none of this is used.

### What is stored

WhatsApp's own id of the person (text, for this business only) and the time of their last message. Not the phone number,
not the profile name, not the messages. A coded mark (hash) of each received event stays 8 days, so a repeated event
does nothing.

## Settings

Set all five, or none. If one is missing or has the wrong form, WhatsApp stays off, the log names the setting, and
Telegram works as always.

| Name | Where to get it |
| --- | --- |
| `WHATSAPP_ACCESS_TOKEN` | Meta Business settings → System users → a permanent token with `whatsapp_business_messaging`. Secret |
| `WHATSAPP_PHONE_NUMBER_ID` | Meta app → WhatsApp → API setup: the **id** of your number (digits), not the number |
| `WHATSAPP_NUMBER` | The WhatsApp number itself, with country code. It is in the link that people open |
| `WHATSAPP_APP_SECRET` | Meta app → App settings → Basic → App secret. It proves that an event is from Meta. Secret |
| `WHATSAPP_VERIFY_TOKEN` | Make one yourself: `openssl rand -hex 24` (16 or more of A-Z, a-z, 0-9, `_`, `-`). Secret |

In dev mode (`npm run dev`) none of this is needed: WhatsApp is fake and the terminal prints each message.

## Go-live order

The code can go live **before** the database file: with no settings it uses none of the new tables and columns. If the
settings are there but the database file did not run, WhatsApp stays off, with an error in the log.

1. **Database.** Run `supabase/migrations/20270101000000_whatsapp.sql`. It only adds; the old code keeps working.
2. **Code.** Deploy it. Nothing changes for anyone: WhatsApp is still off.
3. **Meta.** Make a Meta app with WhatsApp and add your number. Read WhatsApp's business policy and your local law
   about health information first.
4. **Templates.** Create all templates below and wait until each one is **Approved**. Check that the category is still
   **Utility**: Meta can change it to Marketing.
5. **Settings.** Set the five names on the server and restart it. Link buttons for WhatsApp now show for the super
   admin account.
6. **Webhook.** Meta app → WhatsApp → Configuration: callback URL `https://<your-domain>/whatsapp/webhook`, verify token =
   `WHATSAPP_VERIFY_TOKEN`. Then subscribe to the field **messages**. Do this right after step 5: Meta checks the
   address at once, and links do not work before it.
   Saving this is not always enough: the WhatsApp account must also be subscribed to the app. If messages show two ticks
   but nothing reaches the server, send a `POST` to `<WhatsApp Business Account ID>/subscribed_apps` in Meta's Graph API
   Explorer (permission `whatsapp_business_management`).
7. **First test, with your own phone.** Link yourself under Alerts, then Settings → **Send me a test message**. Link
   yourself under People, add a medicine, press **Taken** once, and let one dose go to the missed alert. Wait a day
   without writing, and check that a reminder comes as a template.
8. Then link the people you care for, with their OK.

**To turn it off:** first move everyone to Telegram, because people who are still on WhatsApp get **nothing** after this
step. Then remove the five settings and restart. The privacy page no longer names WhatsApp then, so if it stays off, also
remove what is stored (Supabase → SQL Editor):

```sql
update people set whatsapp_user_id = null, whatsapp_last_message_at = null;
update alert_contacts set whatsapp_user_id = null, whatsapp_last_message_at = null;
update reminders set whatsapp_user_id = null;
delete from whatsapp_alerts;
delete from whatsapp_events;
```

## Templates

Create each one in WhatsApp Manager → Message templates. For all of them:

- **Category:** Utility
- **Language:** English (`en`), not "English (US)"
- **Variables:** numbers, `{{1}}`, `{{2}}`…
- **Header:** none
- **Buttons:** type "Quick reply", in this order. No emoji

The name, the words and the buttons must be exactly these; a test compares this page with the code.

### `pillena_reminder_first`

```text
Hi {{1}}, it's Pillena. Did you take your {{2}}? Please tap a button.
```

- Footer: `Send STOP to end these messages.`
- Quick reply buttons: `Taken`, `Later`
- Sample values: `Anna`, `vitamin D`

### `pillena_reminder_again`

```text
Reminder from Pillena: did you have a chance to take your {{1}}? Please tap a button.
```

- Footer: `Send STOP to end these messages.`
- Quick reply buttons: `Taken`, `Later`
- Sample values: `vitamin D`

### `pillena_missed_alert`

```text
Missed dose alert from Pillena: {{1}} has not confirmed {{2}} (due {{3}}). Reason: {{4}}. Please check on them.
```

- Footer: `Send STOP to end these messages.`
- Sample values: `Anna`, `vitamin D`, `09:00`, `no answer to the messages`

### `pillena_taken_late`

```text
Good news from Pillena: {{1}} took {{2}} after all (due {{3}}, confirmed at {{4}}). No action is needed.
```

- Footer: `Send STOP to end these messages.`
- Sample values: `Anna`, `vitamin D`, `09:00`, `10:45`

### `pillena_cycle_start`

```text
Note from Pillena: tomorrow your {{1}} starts again.
```

- Footer: `Send STOP to end these messages.`
- Sample values: `vitamin D`

### `pillena_cycle_end`

```text
Note from Pillena: today was the last day of your {{1}} block. The next block starts on {{2}}, after a {{3}}-day break.
```

- Footer: `Send STOP to end these messages.`
- Sample values: `vitamin D`, `Mon 08/03`, `7`

### `pillena_test`

```text
This is a test message from Pillena. Alerts on WhatsApp work.
```

- Footer: `Send STOP to end these messages.`

### `pillena_new_account`

```text
A new account was created in your Pillena service (sign-in: {{1}}). No action is needed.
```

- Sample values: `Google`
