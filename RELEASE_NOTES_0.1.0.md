# 0.1.0 — first release

- Takes finished strength workouts from a phone app through a secret webhook address and keeps them in Home Assistant.
  The app itself is personal and not published; the format of the report is described in the README.
- Page «Сила» in the sidebar, for admins only, in Ukrainian:
  - the last workout: reps set by set, missed reps, the muscles that worked, what comes next;
  - all workouts: how the muscles cool down over 7 days, records, progress through the program, weight and waist.
- The phone is connected with a QR code from the page. Home Assistant needs an external https address for that.
- A workout is removed only when the phone names it, so a reinstalled app cannot erase the log.
- Needs Home Assistant 2026.3 or later.
