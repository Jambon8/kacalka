# Kaçalka

A gym tracker that runs in your browser, keeps every set on your own device, and
tells you when a lift has stopped moving.

No account, no server, no subscription, no ads. Your training history lives in
IndexedDB on the phone you log it with and never leaves it — which is the whole
premise, and also the constraint that shapes most of what follows.

**[Live app](https://gymtrackerlocal.netlify.app/)** · React + TypeScript + Vite ·
Dexie/IndexedDB · Recharts · Vitest

---

## What it does

**Log** — pick a movement, add sets. Fields open prefilled from your last session
on that lift, and the `+` key steps by the increment *that machine* actually
moves in, learned from the weights you have already logged. A rest timer starts
itself, remembers how long you took, and survives the tab being suspended.

**History** — every session, editable and re-datable.

**Stats** — weekly volume, estimated 1RM per session, personal records, a muscle
map shaded by what you've trained, a calendar heatmap, and a projection card that
answers "when will I lift X?" — or explains why it won't.

**Coach** — plateau, regression, deload, staleness and imbalance detectors, each
citing the numbers that triggered it. Nothing is stored; it recomputes on read.

## Six things this app does that most don't

**It refuses to compare kilograms across gyms.** A selectorised stack is a number
somebody painted on a plate: the same cable pushdown reads 65 kg at one gym and
33.75 at another. Machine and cable series are scoped per gym everywhere they are
compared — charts, records, Coach trends, the learned increment — and the weekly
volume chart states which gym it's showing. Anything that has to *decide*
something uses a scale-free measure instead (`relativeWeeklyWork`), because on a
real log, raw kilograms got a week-on-week comparison backwards by 28 points.

**Confidence, not percentages.** A fixed "10% down = regression" threshold called
eleven of seventeen lifts a regression over one lighter week. Sessions swing
several percent between sittings, so a percentage is either under the noise on
most lifts or over the signal on the steady ones. The Coach fits a slope, divides
it by its own standard error, and refits without the most recent session to check
the trend isn't one bad day.

**Rep fall-off instead of RPE.** RPE needs a judgement call typed in mid-set, and
across hundreds of real sets it was recorded exactly zero times. Rep drop-off
across same-weight sets was already there in a third of them: `85 kg 6,6,4` is a
lifter reaching the end of what they had.

**Bodyweight movements are worth something.** Volume is `Σ reps × weight`, so a
set of pull-ups used to be worth zero — ten of the seeded exercises produced no
volume, no e1RM, no record and no advice. A dated weight log plus a per-movement
share of it (a pull-up moves all of you; a push-up about two thirds) fixes it, and
a set is valued at the bodyweight in force *on the day*.

**The projection card is built to refuse.** Set a goal and the fitted trend puts a
month on it with a range around it. There is no date when the lift is flat or
falling, when the trend can't be told from flat, when the goal is already beaten,
when the movement hasn't been trained in four weeks, when too few sessions fall in
the window, or when the answer is over two years out. It fits against *dates*, not
session numbers — a per-session slope quietly assumes you train as often forever.

**Every stats window is selectable, and each card keeps its own.** Volume and
consistency are trends; muscle balance is about what you trained *lately*, and a
year-wide balance says nothing about neglect.

## Running it

```sh
npm install
npm run dev          # http://localhost:5173
npm run build        # typecheck + production bundle into dist/
npm test             # Vitest over the pure modules — 150 tests
npm run ui-check     # headless Chrome, 5 widths × 5 screens
```

Node 18+. Dependencies are pinned to versions that build on Node 18 (Vite 5, not
7). Recharts is about two thirds of the JavaScript, so the Stats screen is lazily
loaded — opening the app to log a set doesn't pay for the charting library.

## How it's verified

Unit tests cover the pure modules — every metric, detector and helper is a pure
function over `{workouts, sets}`, which is what makes them testable at all.

Beyond that, three scripts drive a **real headless Chrome over raw CDP** (no
Puppeteer, no Playwright — about 400 lines of hand-rolled WebSocket), each in a
throwaway profile on its own port so they can run side by side and never touch a
browser holding real data:

| Script | What it proves |
|---|---|
| `node scripts/ui-check.mjs` | No horizontal overflow, no tap target under 44px, no clipped text — 5 screens × 5 widths |
| `node scripts/import-check.mjs [backup.json]` | Imports a backup through the actual file input and reads back what the app renders |
| `node scripts/log-check.mjs [backup.json]` | Drives set entry, the ± keys, undo, the rest timer and routines the way a thumb would |

Nothing writes to IndexedDB directly. That was the mistake that made an earlier
check lie: raw writes bypass Dexie's liveQuery, so the screen never updates and
the check passes against a UI that would never have appeared.

## The sample log

The app was developed against a real fifteen-month training history, which stays
on the machine that produced it — a training log is bodyweight, injuries and where
somebody was on which day.

What ships instead is `scripts/sample-log.mjs`: a generated year in the same shape,
deterministic from one seed. It keeps the awkward properties on purpose, because a
tidy fixture would have hidden every bug the real log found — three gyms on
different load scales, a different pin increment at each, two long gaps, session
noise, and a plateau over the closing weeks.

```sh
node scripts/build-backup.mjs sample-history.json   # regenerate the fixture
```

`sample-history.json` is committed, and both browser checks default to it. Import
it through **More → Import JSON** to see the app with a year of data in it.

## Data, and how you don't lose it

IndexedDB is not automatically permanent — a browser under storage pressure can
evict it, which for a local-only app means losing everything. So:

- the app requests `navigator.storage.persist()` and **reports the actual answer**
  in Settings rather than assuming success (Chrome grants it silently to installed
  PWAs);
- export/import is a plain JSON file, versioned and backward-compatible;
- backup staleness is tracked, and past eight un-exported sessions the Log screen
  says so. That is the app's only nag.

See [DEPLOY.md](DEPLOY.md) for getting it onto a phone.

## Design

**Plate** — a meet scoreboard in your pocket. Hard 2px borders, offset shadows
with no blur, keys that move under your thumb. Light only, on purpose: the warm
grey ground *is* the design, and the same tokens inverted go flat.

Red is spent **once per screen**, on the thing you're about to press. A PR badge is
black, because a record is a fact rather than an action. Deleting one set is
muted, so red stays meaningful. Type is Oswald, self-hosted (latin `woff2`, 44 KB,
precached — an offline launch falling back to a system face would change the whole
design).

Chart colours are the plates themselves: 25 red, 20 blue, 15 yellow, 10 green. The
real 15 kg yellow measured 1.79:1 against the card and failed validation, so it
ships a step darker.

## Licence

MIT.
