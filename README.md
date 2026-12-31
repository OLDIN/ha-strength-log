# Strength Log for Home Assistant

<img src="custom_components/strength_log/brand/icon.png" alt="" width="96" align="right">

Keeps finished strength workouts in Home Assistant and shows them on a page of their own, «Сила», in the sidebar.
The workouts come from an iPhone app that sends a report to a secret webhook address.

**The phone app is a personal one and is not published.** Without it the page stays empty, unless something else sends
reports in the [format below](#the-report).

## What it does

- Stores every workout the phone sends. The phone can send the same workout again to correct it.
- Keeps the full records of the app as they are, so that a new phone can [get them back](#the-full-records).
- Adds the page «Сила», for admins only. The page is in Ukrainian and uses the whole width of the screen: one column on
  a phone, two on a wide screen.
  - A strip of days: what was done and, in outline, what is planned. The page opens on today. A click on a day shows that
    day in the rest of the page. For a day still to come, the muscles and the sets stay those of today.
  - A drawing of the body: how warm each muscle still is (it cools down in 7 days). A click on a muscle tells which
    exercises load it and when each was last done; on a phone also right under its row in the table of sets.
  - The workout of the day: every rep, records, reps missing from the plan, pulse, pain. Next to it, the next two
    workouts.
  - **Підходів за 7 днів**: sets for eight groups of muscles in the 7 days that end with the chosen one. The mark at 10 sets is
    an orientation, not a goal.
  - **Прогрес**: reps per workout for every exercise done so far, progress through the program, weight and waist.
- Creates no entities, events or actions.

The program and all decisions about it live in the phone app. The integration only stores and shows.

## Installation

Needs Home Assistant 2026.3 or later.

### HACS

[![Add to HACS via My Home Assistant][hacs-install-image]][hacs-install-url]

Or by hand:

1. HACS → three dots → **Custom repositories** → add `https://github.com/OLDIN/ha-strength-log` (Integration).
2. Install **Strength Log** and restart Home Assistant.

### Without HACS

Copy `custom_components/strength_log` into the `custom_components` folder of your configuration and restart
Home Assistant.

## Setup

1. Add the integration:

   [![Add the integration via My Home Assistant][config-flow-image]][config-flow-url]

   Or by hand: **Settings → Devices & services → Add integration → Strength Log**. There is nothing to fill in.
2. Check that Home Assistant has an external **https** address: **Settings → System → Network**. Without it
   there is a message instead of the QR code.
3. Open **Сила** in the sidebar. While there are no workouts, the page shows a QR code. Point the iPhone camera at it
   and tap the link: the app opens and remembers the address.

If the page is open on the phone itself, tap «Підключити цей телефон» under the code instead.

Once there are workouts, the page no longer shows the code. To connect another phone, open **Settings → Devices &
services → Strength Log** on another screen and click the gear: the same QR code is there. The button under
it checks whether a report has come since the window was opened. For 10 minutes a phone that has scanned this code can
also [take back the kept records](#the-full-records).

## The report

The app sends `POST` with JSON to the webhook address. The address is the `url` parameter of the link in the QR code.

```json
{
  "version": 1,
  "workouts": [
    {
      "id": "00000000-0000-0000-0000-000000000001",
      "start": "2026-01-10T17:00:00Z",
      "end": "2026-01-10T17:15:00Z",
      "exercises": [
        { "name": "pullUp", "test": false, "plan": [5, 4, 3], "sets": [5, 4, 2] },
        { "name": "kneeRaise", "variant": "knees", "test": false, "plan": [], "sets": [10, 8] }
      ],
      "maxPulse": 150,
      "pulseDrop": 25,
      "pain": true,
      "painAt": ["elbow"]
    }
  ],
  "deleted": [],
  "coming": [
    {
      "date": "2026-01-11",
      "exercises": [
        { "name": "pushUp", "variant": "regular", "sets": [], "rest": 120, "text": "First time: stop two reps early" },
        { "name": "squat", "variant": "regular" }
      ]
    }
  ],
  "next": {
    "date": "2026-01-12",
    "validUntil": "2026-01-24",
    "exercise": "pullUp",
    "sets": [5, 4, 3],
    "rest": 150,
    "text": "Repeat: one rep was missing"
  },
  "program": { "next": 1, "rows": [[5, 4, 2], [5, 4, 3], [5, 5, 3]] },
  "body": {
    "weight": { "2026-01-08": 80.5, "2026-01-10": 80.2 },
    "waist": { "2026-01-10": 88 }
  }
}
```

| Field | Required | Meaning |
|---|---|---|
| `version` | yes | always `1` |
| `workouts` | yes | finished workouts, may be empty |
| `workouts[].id` | yes | up to 64 characters; the same id replaces the stored workout |
| `workouts[].start`, `end` | yes | date and time with a time zone |
| `workouts[].exercises` | yes | at least one, in the order they were done |
| `…exercises[].name` | yes | up to 64 characters, see below |
| `…exercises[].test` | yes | `true` for a test of the maximum: missed reps are not counted then |
| `…exercises[].plan` | yes | planned reps for each set, may be empty |
| `…exercises[].sets` | yes | done reps for each set, at least one set |
| `…exercises[].unit` | no | `"s"` when the exercise is held and `plan` and `sets` are seconds; otherwise they are reps |
| `…exercises[].variant` | no | an easier or harder form of the exercise, up to 64 characters; records and charts compare only the same variant |
| `workouts[].maxPulse`, `pulseDrop` | no | highest pulse, and how much it fell in a minute of rest: whole numbers or `null` |
| `workouts[].pain` | no | `true` if something hurt |
| `workouts[].painAt` | no | where: a list of `elbow`, `shoulder`, `knee`, `back` or other names up to 64 characters |
| `deleted` | no | ids of workouts to remove |
| `coming` | no | the next workouts in order, up to 5; after 8 days without training a plan from before that is shown as a light day without numbers |
| `coming[].date` | yes | the first day the workout may be done |
| `coming[].exercises` | yes | at least one, with a `name` and maybe a `variant` and a `unit`, as above |
| `coming[].exercises[].sets` | no | planned reps for each set; empty means "as many as possible", absent means "not known yet" |
| `coming[].exercises[].rest`, `text` | no | rest between sets in seconds, up to 3600, and why this plan, up to 500 characters |
| `next` | no | the next workout in the form older apps send; the page uses it only without `coming` |
| `next.date`, `validUntil` | yes | the day of the workout; after `validUntil` the page offers a test of the maximum instead |
| `next.exercise` | yes | up to 64 characters |
| `next.sets` | yes | planned reps for each set; empty means "as many as possible in the first set" |
| `next.rest` | yes | rest between sets in seconds, up to 3600 |
| `next.text` | no | why this plan, up to 500 characters |
| `program` | no | the whole program |
| `program.rows` | yes | reps of every workout of the program, at least one row |
| `program.next` | no | index of the coming row, from 0, or `null` |
| `body` | no | measurements by day, from 0 to 1000; the page shows `weight` (kg) and `waist` (cm) |

"Required" for a field inside `coming`, `next` or `program` means: when that object is sent.

- Reps and seconds are whole numbers from 0 to 1000. Days are `YYYY-MM-DD`.
- The page has Ukrainian names for these exercises and variants. Others are shown as they came and colour no muscles.

  | Exercise | Variants |
  |---|---|
  | `pullUp`, `negative` (slow lowering) | |
  | `kneeRaise` | `knees`, `chest`, `straight` |
  | `pushUp` | `knees`, `regular`, `feetUp` |
  | `squat` | `chair`, `regular`, `lunge`, `split` |
  | `bridge` | `bothLegs`, `oneLeg` |
  | `facePull`, `bandHinge` | `light`, `medium`, `heavy` |
  | `hang`, `plank` | |

- Unknown fields inside a workout, an exercise, `coming`, `next` and `program` are stored as they are. Unknown fields
  at the top level are dropped.

### How reports are merged

- A workout is removed only when its id is in `deleted`. A phone that lost its history and sends an empty list erases
  nothing.
- For each measurement in `body`, everything from the earliest sent day on is replaced by what was sent. Older days
  stay.
- Every report replaces `coming`; a report without it removes the stored one, so that an older app leaves no old plan
  behind.
- Without `next` or `program` in the report, the stored ones stay.

### The reply

| Status | Body | When |
|---|---|---|
| 200 | `{"version": 1, "stored": ["<id>", …], "records": 12}` | the report is saved; `records` is how many [full records](#the-full-records) are kept |
| 200 | empty | the address is wrong: **nothing is saved** |
| 400 | `{"error": "invalid report", "at": "workouts/0/id"}` | the report does not fit the format; nothing is saved |
| 405 | empty | any method except `POST` |
| 413 | `{"error": "too large"}` | the request declares a size of more than 4 MiB |
| 500 | `{"error": "not stored"}` or `{"error": "internal"}` | the report could not be saved; send it again later |

Home Assistant answers 200 with an empty body even for an unknown webhook address. That is why the reply names the ids
of the workouts from this report that are now on disk: only an id in `stored` means that the workout has arrived. The
sender should keep a workout and send it again until its id is in the reply.

## The full records

A report holds what the page shows. The app itself knows more about a workout: every rep with its time, every reading
of the pulse. So that a new phone can go on where the old one stopped, Home Assistant also keeps the files of the app,
as they are, and gives them back. The page does not use them.

A record is the text of a file. Its name is `workouts/<id>`, `steptests/<id>` or `cardio/<id>`, the id an uppercase
UUID. The text is a JSON object with the same `id`, up to 2 MiB.

Three more requests go to the same webhook address:

| Body | Reply | |
|---|---|---|
| `{"version": 1, "have": {"workouts/<id>": "<SHA-256>"}}` | `{"version": 1, "lacks": ["workouts/<id>"], "others": {"workouts": 0, "steptests": 0, "cardio": 0}}` | which of these records are missing or different here, and how many others are kept |
| `{"version": 1, "records": {"workouts/<id>": "<text>"}}` | `{"version": 1, "records": {"workouts/<id>": "<SHA-256>"}}` | keeps the records, replacing older ones |
| `{"version": 1, "key": "<key>", "beyond": ["workouts/<id>"]}` | `{"version": 1, "records": {"workouts/<id>": "<text>"}}` | gives back up to 50 records that are not in `beyond`; ask again until none come |

- **Records are given back only with the key** from the QR code in the settings of the integration, which only an admin
  can open. The key is the parameter `key` of the link and works for 10 minutes. Otherwise the reply is 403
  `{"error": "closed"}`. The code on the page «Сила» has no key.
- Without the key no reply names an id that the sender has not named first.
- An id in `deleted` of a report removes its record too.

## Privacy

- The workouts stay in Home Assistant, in `.storage/strength_log` and `.storage/strength_log_records`, and in its
  backups. The integration sends nothing anywhere, except records back to a phone with the key above, and the page
  loads nothing from other sites.
- The records hold the pulse of whole workouts, step tests and cardio sessions. Photos and the settings of the app are
  not among them.
- The page and its data are for admins only.
- **The webhook address is a secret.** It works from the internet without a login, so whoever has it can add workouts,
  and change or delete those whose ids they know. The address alone lets nobody read workouts or records. Do not show
  the QR code or the link to anyone.
- To get a new address, remove the integration and add it again, then connect the phone again with the QR code
  in the settings of the integration. The workouts stay.
- When a report is rejected, the log names the place of the mistake, not the values.
- To delete the workouts too, remove the integration, stop Home Assistant and delete `.storage/strength_log` and
  `.storage/strength_log_records`.

## Development

```bash
scripts/setup_dev_env.sh            # .venv-ha with Home Assistant + test dependencies (Python 3.14)
npm ci                              # page test dependencies (vitest, jsdom)
.venv-ha/bin/pytest                 # tests against a real Home Assistant core
npm test                            # page tests
scripts/check.sh                    # what CI runs, except the HACS validation
```

A local Home Assistant with the integration already added:

```bash
scripts/dev_ha.sh up                              # http://127.0.0.1:8127; deletes ha_config/ and makes it anew
python3 tests/fixtures/make_two_groups.py --today "$(date +%F)" > /tmp/report.json
scripts/dev_ha.sh send /tmp/report.json           # a month of made-up workouts that ended yesterday
scripts/dev_ha.sh restart
scripts/dev_ha.sh down
```

`.venv-ha/bin/pre-commit install` adds the git hooks: ruff, whitespace and the hygiene check before each commit,
`scripts/check.sh push` before each push. The hygiene check (`tools/hygiene_check.py`) refuses webhook addresses,
workouts from a real phone and the values listed in the git-ignored `.hygiene-deny`; put the external host of your
Home Assistant there first. All workouts in this repository are made up.

Releases: [docs/VERSION_MANAGEMENT.md](docs/VERSION_MANAGEMENT.md).

## Credits

- Body shapes: [react-native-body-highlighter](https://github.com/HichamELBSI/react-native-body-highlighter),
  MIT, Copyright (c) 2022 ELABBASSI Hicham
  ([licence](custom_components/strength_log/frontend/body-shapes-LICENSE.txt)).
- How much each muscle works comes from EMG studies, rounded and scaled to the main muscle:
  - pull-up: Youdas JW et al., *Journal of Strength and Conditioning Research*, 2010
    ([PMID 21068680](https://pubmed.ncbi.nlm.nih.gov/21068680/)). Forearms were not measured there; their share is
    an estimate;
  - hanging knee raise: Escamilla RF et al., *Physical Therapy*, 2006
    ([PMID 16649890](https://pubmed.ncbi.nlm.nih.gov/16649890/));
  - push-up: Youdas JW et al., *Journal of Strength and Conditioning Research*, 2010
    ([PMID 20664364](https://pubmed.ncbi.nlm.nih.gov/20664364/)) for the chest and the triceps. The shares of the
    shoulders and the abdominal muscles are estimates;
  - squat: estimates, no measurement of a squat without a weight was found. The order of the thighs and the glutes is
    that of single-leg exercises in Muyor JM et al., *PLoS One*, 2020
    ([PMID 32236133](https://pubmed.ncbi.nlm.nih.gov/32236133/)).
- Icon: "arm-flex" from [Material Design Icons](https://pictogrammers.com/library/mdi/icon/arm-flex/) (`@mdi/svg`),
  [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0), recoloured and cropped.

## License

[MIT](LICENSE)

[hacs-install-url]: https://my.home-assistant.io/redirect/hacs_repository/?owner=OLDIN&repository=ha-strength-log&category=integration
[hacs-install-image]: https://my.home-assistant.io/badges/hacs_repository.svg
[config-flow-url]: https://my.home-assistant.io/redirect/config_flow_start/?domain=strength_log
[config-flow-image]: https://my.home-assistant.io/badges/config_flow_start.svg
