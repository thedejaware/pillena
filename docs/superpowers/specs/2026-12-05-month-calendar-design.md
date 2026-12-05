# Month calendar on the Today page

Approved by Mehmet on 2026-12-05.

## Why
To see a whole month of doses at once, above all the 21 on / 7 off blocks of a cycle.

## Design (Mehmet's choices)
- A **Day | Month** switch at the top of the Today page. Day is today's list and stays the default.
- **Month:** a Mon–Sun grid with ‹ › for the previous and next month. Today has a sage ring.
- **Each day:** small dots, **one colour per medicine**, with a colour key below the grid.
  - **Past dose:** a **green** dot if taken, **red** if missed.
  - **Today and future:** the medicine colour, so pending or planned doses look the same.
- **Tap a day:** switches to Day view for that date.
- **Data:** `GET /api/calendar?month=YYYY-MM` returns `{ days: [{ date, doses: [{ medicineId, personName, medicineNickname, status }] }] }`. It is built from the same day list as `/doses`: real rows plus planned doses from the schedules. Nothing is saved.

## My calls
- **Medicine colours:** ochre, slate teal, brown, dusty mauve and olive, then repeated. No green or red (those mean taken and missed), and no blue or purple. Colours are assigned in medicine order.
- **Days with no doses:** the cell shows only the date.
