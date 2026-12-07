# pillena.com landing page — design (short)

Date: 2026-12-07. Status: waiting for Mehmet's OK. Mockup: option B in `.superpowers/brainstorm/landing-directions.png` (git-ignored).

## Why
Today a visitor to pillena.com sees only the logo, an email box and "Send code". Nothing says what Pillena is or who it is for. Mehmet wants the page to explain itself.

## Goals
- A logged-out visitor understands in a few seconds: what Pillena does, who it is for, and what happens step by step.
- A link shared on WhatsApp or Telegram shows a proper preview (title, one line, picture).
- Logged-in users (Mehmet) still go straight to the app.

## Non-goals
- No sign-up yet. Sign-up is Phase 1. Until then the Sign up button is shown but cannot be pressed, with "Coming soon" under it.
- No price page, no help page, no FAQ list, no other languages (Phase 5).
- No change to the app screens after login.

## Anti-goals
- A page that looks like "made by AI": glows, gradients, pill badges, rows of equal feature cards.
- Real names or drug names in the examples.

## Approaches (Mehmet chose 1)
1. **Same address, logged-out only (chosen).** pillena.com shows the landing page when nobody is logged in. "Log in" opens the login form. Nothing moves, so home-screen icons and links keep working.
2. Landing at `/`, app moves to `/app` (Phase 5's plan). Faster first load and better for Google, but icons, login links and Phase 1 email links must move. Can be done later in Phase 5.

## The page (option B, as Mehmet picked it)
Phone width first. On a wide screen it stays one centred column (max 640px, as the app).

1. **Top bar:** the Pillena logo (the real `Logo` component) on the left, a **Log in** link on the right.
2. **Title:** "Medicine reminders that don't give up."
3. **Subtitle:** "Telegram messages first, a phone call if needed, and an alert to you if a dose is missed."
4. **The chat demo:** a light-green box that looks like Telegram, with:
   - "Sena's phone · 09:00"
   - "Hi Sena, it's Pillena. Did you take your **blue pill**?" with the buttons **Taken ✅** and **Later ⏰**
   - 09:40: "Reminder: did you have a chance to take your **blue pill**? If not, Pillena will call you soon."
   - "📞 Pillena is calling… 10:00"
   - "Your phone · 10:20"
   - The alert, red tint: "⚠️ Sena has not confirmed blue pill (due 09:00). Reason: no answer to the messages and the call."
   The texts match the real bot texts in `src/domain/messages.ts`. (My call: the alert uses the real wording, not the mockup's shorter line.)
5. **Sign up** button (berry), not pressable yet. Under it: "Free for Telegram reminders. Coming soon."
6. **"For anyone who looks after someone's medicine"**, then: "A parent, a partner, or yourself. Add their medicines and times once. Pillena does the asking every day, in their own timezone."
7. **Footer:** "Pillena reminds. It is not medical advice." No contact address yet (Mehmet, 2026-12-07: add it when a mailbox exists).

## How it works in the app (builder notes)
- New `web/src/Landing.tsx`. `App.tsx` shows it when there is no token and the address is not `#/login`. "Log in" goes to `#/login`, which shows today's `Login` form. The logo on the login form links back to the landing page.
- The chat demo is plain HTML and CSS. No images, no new packages.
- `web/index.html`: title "Pillena — medicine reminders that don't give up", a `description` meta, and Open Graph tags (`og:title`, `og:description`, `og:image`, `og:url`, `twitter:card`).
- Preview picture: `web/public/og.png`, 1200×630, the logo and the title on the paper colour. (My call: made once from an HTML file with headless Chrome and committed.)
- Phase 1 later turns the Sign up button into a link to the sign-up page.

## Tests (written first)
- Logged out: the landing page shows the title, the chat demo and the Log in link.
- Clicking Log in shows the email form. The logo there goes back to the landing page.
- Logged in: the app opens, not the landing page.
- The Sign up button is disabled and "Coming soon" is shown.
- `index.html` has the description and Open Graph tags.


## Version 2 — Mehmet's own design (2026-12-07, later the same day)
Mehmet gave a new landing design (`~/Downloads/pillena_landing_page.html`, made with Tailwind + Material icons). It replaces option B. His answers:
- **Logo:** our `Logo`, not the design's.
- **Colours:** our palette everywhere (berry buttons, terracotta accents, paper background, `--tint` cards). No green.
- **Fonts:** ours (Newsreader titles, Figtree text).
- **Sign-up buttons** ("Sign up", "Start free reminders", "Set up a reminder", "Sign up free"): shown but not pressable (`aria-disabled`), described by "Free for Telegram reminders. Coming soon." No fake email pop-up. "Log in" goes to `#/login`.
- **True text only:** "Phone calls & caregiver alerts coming soon" → "Free for Telegram reminders. Coming soon."; the three features become "Your own timezone", "Works in Telegram", "Calls on any phone"; "Add your first schedule in under a minute" → "Sign-up is coming soon."; "+60 min if unread" → "+60 min, no answer".

Builder calls (mine):
- No Tailwind, no icon font: plain CSS in `styles.css` and inline Tabler SVG icons (as in `App.tsx`), so nothing loads from Google.
- The chat demo is interactive as in the design (Taken hides the call and alert; Reset brings them back). The replies use the real bot texts: Taken → "✅ Taken at 09:02: blue pill."; Later → "OK. I'll remind you again in 20 minutes."
- "How it works" and "For caregivers" scroll to their section without changing the address.
- Two columns from 1024px wide; one column on phones.

Demo card (Mehmet, 2026-12-07, after v2 went live): keep the demo exactly as in his design image: its green card, green Taken, grey Later, brown call pill, red alert, monospace times; texts "Reminder: did you take your blue pill? …" and "Your phone (Caregiver alert)". The rest of the page keeps our colours.
Demo card colours, later the same day: Mehmet disliked the green and the earlier peach. From 4 options (Berry screen, Clean white, Plum mist, Oat and ink) he chose **Clean white**: white card on the paper page, paper-coloured messages, berry Taken and call pill, red alert.
