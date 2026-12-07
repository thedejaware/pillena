# Landing Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** pillena.com explains itself to logged-out visitors (option B landing page) and has a proper link preview, while logged-in users still go straight to the app.

**Architecture:** A new `Landing` React component in the existing web app. `App.tsx` picks the screen: no token and hash ≠ `#/login` → `Landing`; no token and `#/login` → `Login`; token → the app as today. Link preview tags live in the static `web/index.html`.

**Tech Stack:** React 19, Vite, Vitest + Testing Library (jsdom), plain CSS in `web/src/styles.css`.

**Spec:** `docs/superpowers/specs/2026-12-07-landing-page-design.md`

## Global Constraints

- Copy exactly as in the spec: title "Medicine reminders that don't give up.", subtitle "Telegram messages first, a phone call if needed, and an alert to you if a dose is missed.", note "Free for Telegram reminders. Coming soon.", section "For anyone who looks after someone's medicine" + "A parent, a partner, or yourself. Add their medicines and times once. Pillena does the asking every day, in their own timezone.", footer "Pillena reminds. It is not medical advice." No contact address.
- Chat demo texts match `src/domain/messages.ts`; the alert line is "⚠️ Sena has not confirmed blue pill (due 09:00). Reason: no answer to the messages and the call."
- Example name "Sena" (Mehmet asked for it, 2026-12-07) and "blue pill". No drug names.
- No new packages, no images in the page (the preview picture is only for link previews).
- Existing colours and fonts (`styles.css` variables). No glows, gradients, pill badges or rows of equal cards.
- Column max width 640px, as `.app` / `.login`.
- Push to `main` restarts the server: before pushing, `supabase db query --linked "select count(*) as open_now from doses where status='pending' and due_at < now() + interval '20 minutes'"` must return 0.

## Review Focus

1. A logged-in user reopening pillena.com sees the landing page flash before the app loads → must go straight to the app (Task 2 test "never shows the landing page while a saved session loads").
2. After logging in from `#/login`, the address stays `#/login` → must move to `#/overview` so the tab bar and back button make sense (Task 2 test).
3. Signing out from Settings → must land on the landing page, not a blank or broken screen (Task 2 test).
4. Link preview `og:image` given as a relative path → WhatsApp shows no picture; must be absolute `https://pillena.com/og.png` (Task 3 test).
5. A 320px-wide phone: chat bubbles and buttons must not overflow sideways (checked in the browser at the end; no unit test).

---

### Task 1: The landing page component

**Files:**
- Create: `web/src/Landing.tsx`, `web/src/Landing.test.tsx`
- Modify: `web/src/styles.css` (new `.landing*` and `.tg-*` rules at the end)

**Interfaces:**
- Produces: `export function Landing(): JSX.Element` — no props. Its "Log in" link is `<a href="#/login">Log in</a>`.

- [ ] **Step 1: Write the failing tests** in `Landing.test.tsx` (jsdom, same header as `Login.test.tsx`):
  - `shows the title, subtitle and the Log in link`: heading level 1 "Medicine reminders that don't give up."; text "Telegram messages first, a phone call if needed, and an alert to you if a dose is missed."; link "Log in" with `href="#/login"`; img "Pillena" (the `Logo`).
  - `shows the Telegram chat demo with the real texts`: text matching /Hi Sena, it's Pillena\. Did you take your/; "Taken ✅"; "Later ⏰"; /Pillena is calling/; text "⚠️ Sena has not confirmed blue pill (due 09:00). Reason: no answer to the messages and the call."
  - `Sign up cannot be pressed yet`: button "Sign up" `toBeDisabled()`; text "Free for Telegram reminders. Coming soon."
  - `explains who it is for and that it is not medical advice`: heading "For anyone who looks after someone's medicine"; text "Pillena reminds. It is not medical advice."; `queryByText(/@/)` is null.
- [ ] **Step 2: Run** `npx vitest run web/src/Landing.test.tsx` — Expected: FAIL (cannot find `./Landing`).
- [ ] **Step 3: Implement `Landing()`** in `web/src/Landing.tsx`: `<main className="landing">` with a top bar (`<Logo height={30} />` + Log in link), the `h1`, subtitle, the chat demo (`<div className="tg-demo" aria-label="Example: reminders on Telegram">` with "Sena's phone · 09:00" and "Your phone · 10:20" labels, bubbles, the two buttons as non-interactive `<span>`s), the disabled `<button type="button" disabled>Sign up</button>`, the note, the "For anyone…" section as `h2`, and a `<footer>`. Add the CSS from the mockup (`.superpowers/brainstorm/34540-1796666982/content/landing-directions.html`, column B) using the `styles.css` variables; the Telegram green `#dfe9d8` and button blue `#3b6b9c` are the only new colours.
- [ ] **Step 4: Run** `npx vitest run web/src/Landing.test.tsx` — Expected: PASS (4 tests).
- [ ] **Step 5: Commit** `git add web/src/Landing.tsx web/src/Landing.test.tsx web/src/styles.css && git commit -m "Landing page for logged-out visitors (option B)"`

### Task 2: Show the landing page, the login form or the app

**Files:**
- Modify: `web/src/App.tsx`, `web/src/App.test.tsx`, `web/src/Login.tsx`, `web/src/Login.test.tsx`

**Interfaces:**
- Consumes: `Landing()` from Task 1.
- Produces: routing rule in `App`: `!token && hash !== '#/login'` → `<Landing />`; `!token` → `<Login …/>`; token → app. On getting a token while hash is `#/login`, set `window.location.hash = '#/overview'`.

- [ ] **Step 1: Write the failing tests** in `App.test.tsx`:
  - `shows the landing page to a logged-out visitor`: non-dev config → heading "Medicine reminders that don't give up." is shown; `queryByLabelText('Email')` is null.
  - `Log in on the landing page opens the email form`: click link "Log in" → `findByLabelText('Email')`.
  - `after logging in from #/login the address becomes #/overview`: dev config, hash `#/login`, click "Sign in (dev mode)" → `window.location.hash === '#/overview'` and Overview heading shown.
  - `signing out goes back to the landing page` (replaces the old sign-out test's last line): expect heading "Medicine reminders that don't give up.".
  - `never shows the landing page while a saved session loads`: `vi.mock('@supabase/supabase-js')` so `createClient` returns `{ auth: { getSession: async () => ({ data: { session: { access_token: 'dev' } } }), signOut: vi.fn() } }`; non-dev config; render; assert the landing heading is never in the document before `findByRole('navigation', { name: 'Main' })` resolves (check `queryByRole('heading', { name: "Medicine reminders that don't give up." })` is null right after the config fetch resolves and after the nav appears). Put this test in its own file `web/src/App.session.test.tsx` so the module mock does not affect the other App tests.
  - Update the existing dev-mode tests to set `window.location.hash = '#/login'` first (the `#/today` test keeps `#/today` and instead clicks "Log in" first).
  - Update `shows email and code login when not in dev mode`: set hash `#/login` first.
  - In `Login.test.tsx`, add `the logo links back to the landing page`: link with name "Pillena" has `href="#/"`.
- [ ] **Step 2: Run** `npx vitest run web/src/App.test.tsx web/src/App.session.test.tsx web/src/Login.test.tsx` — Expected: the new tests FAIL.
- [ ] **Step 3: Implement** in `App.tsx`: the routing rule above; call `setConfig(c)` only after the saved-session check has finished (so no screen shows before we know if there is a session); the `#/login` → `#/overview` move inside `setToken` when `t` is not null. In `Login.tsx`: wrap the logo in `<a href="#/">` in both the dev and the normal form (the `h1` keeps the accessible name "Pillena").
- [ ] **Step 4: Run** `npm test` — Expected: all tests PASS.
- [ ] **Step 5: Commit** `git add web/src && git commit -m "Logged-out visitors see the landing page; Log in opens the form"`

### Task 3: Link preview tags and picture

**Files:**
- Modify: `web/index.html`
- Create: `web/public/og.png` (1200×630), `web/src/indexHtml.test.ts`, `scripts/og-image.html` (source of the picture)

- [ ] **Step 1: Write the failing test** `indexHtml.test.ts` (node environment): read `web/index.html` with `fs`; expect `<title>Pillena — medicine reminders that don't give up</title>`; `meta name="description"` with content "Telegram messages first, a phone call if needed, and an alert to you if a dose is missed."; `og:title`, `og:description` (same text), `og:url` = `https://pillena.com/`, `og:image` = `https://pillena.com/og.png`, `og:type` = `website`, `twitter:card` = `summary_large_image`. Also expect the file `web/public/og.png` to exist.
- [ ] **Step 2: Run** `npx vitest run web/src/indexHtml.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement**: add the tags to `web/index.html`. Make `scripts/og-image.html` (paper background `#f8f0ea`, the logo SVG from `Logo.tsx`, the title in Newsreader, berry `#5a2a3c`) and render it once: `"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --hide-scrollbars --window-size=1200,630 --screenshot=web/public/og.png file://$PWD/scripts/og-image.html`. Look at the PNG before committing.
- [ ] **Step 4: Run** `npm test && npm run typecheck:web && npm run build` — Expected: all PASS, build writes `dist/web/og.png`.
- [ ] **Step 5: Commit** `git add web/index.html web/public/og.png web/src/indexHtml.test.ts scripts/og-image.html && git commit -m "Link preview: description, Open Graph tags and picture"`

### Finish

- [ ] Run the app (`npm run dev`), open it in the browser pane at 375px and 320px wide: landing page, Log in, back, dev sign-in, sign out. Screenshot for Mehmet.
- [ ] Run the open-doses check (Global Constraints); when it returns 0, `git push`. Then open https://pillena.com logged out and check the page.
