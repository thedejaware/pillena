# Admin page redesign — "Sage and paper"

Approved by Mehmet on 2026-12-05.

## Why
Mehmet: the website "looks so old". It uses the system font, thin grey boxes, a text-link menu and browser-default inputs. He uses it mostly on his phone. Sena only uses Telegram.

## Goals
- Calm and warm, like a good health app. It must not look AI-made: no navy, blue or purple, no glows, no gradients.
- Same pages, same buttons, same texts, same features. Only the look changes.

## Non-goals
- No new pages, no new layouts, no feature changes, no dark mode.

## Approaches
1. **Restyle the current CSS plus small markup changes (chosen).** It is one stylesheet and about 1,800 lines of React, so there is little risk and rollback is a single revert.
2. Tailwind or a UI library. Rejected: every page would be rewritten for the same result.
3. Colours and font only. Rejected by Mehmet: he chose "new look, same pages".

Direction: Mehmet chose **A · Sage and paper** out of three (A sage/paper, B clay/cream, C olive/linen).

## Design
- **Colours:**
  - paper `#F5F1E8`, cards `#FFFDF8`, lines `#E6DFD0`;
  - text `#23201B`, muted `#7A7364`;
  - accent sage `#3F6B4E`.
- **Status chips:**
  - Taken: `#E3EDE4` / `#2E5239`;
  - Missed: `#F6E1DC` / `#8E3226`;
  - Pending: `#EFE8D8` / `#6B5E3E`.
- **Fonts:** Newsreader (serif) for page titles and the wordmark; Figtree (sans) for everything else. Both are self-hosted through `@fontsource`, so there are no Google requests.
- **Shell:**
  - a slim top bar with the "Pillena" wordmark;
  - a bottom tab bar fixed to the bottom of the screen, with icons + labels for Today, People, Alerts and Settings;
  - the icons are inline SVG with Tabler outline shapes, so there is no new icon package.
- **Sign out** moves to the Settings page. It still clears the session the same way.
- **Today:** the dot + word becomes a coloured chip; the texts stay the same.
- **Everywhere:**
  - rounded 14 px cards;
  - softer inputs (cream fill, sage focus ring);
  - sage primary buttons, cream secondary buttons;
  - radio buttons and checkboxes in sage;
  - the busy bar in sage.
- **Rollout:** build on the `redesign` branch and check every screen locally (dev mode). Mehmet sees screenshots of every screen. Merge and deploy only after his OK and after his live test ends.

## Left to the builder
Exact spacing, sizes and focus styles, within the colours and fonts above.
