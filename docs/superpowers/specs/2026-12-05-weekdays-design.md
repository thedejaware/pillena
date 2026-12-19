# Day rule: days of the week

Approved by Mehmet on 2026-12-05.

## Why
The user takes vitamin D on Monday, Wednesday and Friday. "Every 2 days" cannot express this: it gives Mon, Wed, Fri, **Sun**, Tue…

## Design
- A fourth Days option, **Days of the week**: 7 toggle buttons, Mon–Sun. At least one day must be chosen. It repeats every week until paused, and it has no start date.
- **Stored as:** `day_rule = 'weekdays'` + `week_days int[]` (ISO 1 = Mon … 7 = Sun, sorted, no duplicates).
- **Taking day:** the local date's ISO weekday is in the list.
- **Preview:** "Next: Mon 07/12, Wed 09/12, Fri 11/12". Summary: "Mon, Wed, Fri".
- **All "Next" previews show weekday names** (Mehmet approved), e.g. "Next: Mon 07/12, Wed 09/12, Fri 11/12".
- **No evening heads-up:** that stays for cycles only.
- Other options unchanged.

## Approaches
- `int[]` column (chosen): simple, readable, and checkable in SQL.
- A bitmask int or text "1,3,5": harder to read and to validate.

## Rollout
Push the migration first, then the code. Tests come first.
