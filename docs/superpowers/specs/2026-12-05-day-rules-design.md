# Day rules for schedules (cycles and every N days) — design

Date: 2026-12-05. Status: waiting for Mehmet's approval.

## Why

Some of Mehmet's wife's medicines are not daily:
- **Cycle:** 21 days on, 7 days off, then again 21 on, and so on.
- **Every N days:** every 2nd or every 3rd day.

Today a schedule only says *what time of day* (fixed times or every N hours) and repeats it every day. On break days she would get reminders she must not act on.

## Decisions (Mehmet)

1. Pillena knows where she is in the cycle from a **start date**: the first day of the current (or any past) "on" block, or the first day of "every N days". Pillena counts forward from it.
2. A cycle **repeats until paused**. No number of cycles, no end date.
3. **The evening before a new block**, at **20:00 her local time**, she gets one Telegram message: "Tomorrow your D Vitamin starts again." No buttons. Only for cycles. Only to her (not to the alert contacts).

## Approaches considered

- **A day rule on each schedule (chosen).** The schedule already holds the times and the ladder; the day rule sits next to them. Daily stays the default, so existing schedules do not change.
- A separate "plans" page/table: more screens and data, no gain.
- Generating doses months ahead: big data, harder edits, no gain (doses are made for today and tomorrow, which is enough).

## What changes

**Day rule** (per schedule), one of:
- `daily` (default, today's behaviour; no start date)
- `every_n_days`: `everyDays` 2–30, `startDate`
- `cycle`: `onDays` 1–365, `offDays` 1–365, `startDate`

**Active day:** a local date (person's timezone) is a taking day when
- daily: always;
- every N days: `date >= startDate` and `(date - startDate) mod everyDays == 0`;
- cycle: `date >= startDate` and `(date - startDate) mod (onDays + offDays) < onDays`.
Days before the start date are not taking days.

**Doses:** the generator makes doses only on taking days. Everything after that (messages, call, alert, Today page) is unchanged. A day rule works with both time kinds (fixed times and every N hours).

**Heads-up message (cycles only):** each minute the timer also checks every active cycle schedule (active medicine and person, person linked to Telegram). When the person's local time is 20:00 or later, today is not a taking day, tomorrow is a taking day, and no heads-up was sent yet for tomorrow's block, it sends "Tomorrow your <nickname> starts again." and saves tomorrow's date on the schedule so it is sent once. This also covers the very first block when the start date is tomorrow. If the server was down at 20:00, it sends when it is back, until midnight.

**Admin page — schedule form:** a "Days" choice above the times:

```
Days:   (•) Every day
        ( ) Every [2] days
        ( ) [21] days on, [7] days off
Starting on: [2026-11-28]
→ Next: on until 12-18 · break 12-19 to 12-25 · next block 12-26
```

The "Next" line lets Mehmet check the start date at a glance (every N days: the next 3 taking dates). The schedule list shows the rule in its summary line.

**Database:** new columns on `schedules`: `day_rule` (default `daily`), `every_days`, `on_days`, `off_days`, `start_date`, `block_notice_for` (date of the block start already announced). One additive migration; it can run before the code (existing rows become `daily`).

## Non-goals

- Number of cycles, end date, auto-stop.
- Messages when a break starts; heads-up to Mehmet; heads-up for "every N days".
- Different times for different days of a cycle.

## Anti-goals (would be a failure even if it works)

- Any change to existing daily schedules.
- A reminder, call or alert on a break or skipped day.
- The heads-up sent twice, or sent in the middle of a block.

## Testing (tests first)

- Active-day rule: cycle day 21 on, day 22 off, day 29 on again; every 2 and 3 days; before the start date; across the Dubai date change.
- Generator: no doses on break days; daily unchanged.
- Timer: heads-up at 20:00 the evening before, once, only for cycles, not mid-block, not for unlinked people, catch-up after 20:00.
- API validation (ranges, start date required) and mapping; page form, "Next" line and summary.

## Left to the builder

- Whether the "Next" calculation is shared code or a small copy in the web app (each tested).
- The exact wording of the summary line, close to the sketch above.
