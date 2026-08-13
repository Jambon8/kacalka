/**
 * A generated year of training, used as the repository's fixture.
 *
 * The app was developed against a real fifteen-month log, which stays on its
 * owner's machine — a training history is bodyweight, injuries, and where
 * somebody was on which day. This file stands in for it: same shape, same awkward
 * properties, none of it anyone's. `scripts/build-backup.mjs` reads whichever of
 * the two is present, so the checks and tests run the same way for everybody.
 *
 * The awkward properties are the point. A clean fixture would have hidden every
 * bug the real log found, so this one deliberately keeps:
 *
 *   - **Three gyms on different load scales.** The same pushdown reads 50 kg at
 *     one and 31.25 at another, because a selectorised stack is a number someone
 *     painted on a plate. Anything that compares kilograms across them is wrong.
 *   - **A different pin increment per gym** — 7.5, 2.5 and 5 kg — so the learned
 *     stepper has something real to learn.
 *   - **Gaps.** Two long ones, because life has them and a chart that hides them
 *     is lying.
 *   - **A plateau.** Progress flattens over the closing weeks, so the Coach's
 *     stall detector and the projection card both have something to refuse.
 *   - **Noise.** Sessions wobble either side of the trend; a straight line would
 *     make every confidence measure meaningless.
 *
 * Deterministic: one seeded generator, no clock, no randomness that isn't
 * reproducible. Re-running it produces byte-identical output.
 */

/* -------------------------------------------------------------------------- */
/* the athlete                                                                */
/* -------------------------------------------------------------------------- */

export const GYMS = [
  { id: 1, name: 'Gym A' },
  { id: 2, name: 'Gym B' },
  { id: 3, name: 'Gym C' },
]

/**
 * What a machine's plates read at each gym, against gym A, and the size of one
 * pin step there. Neither is convertible: the only honest thing to do with a
 * machine load is compare it with itself at the same gym.
 */
const GYM_SCALE = { 1: 1, 2: 0.5, 3: 0.75 }
const GYM_STEP = { 1: 7.5, 2: 2.5, 3: 5 }

export const BODYWEIGHTS = [
  { date: '2025-08-25', kg: 78 },
  { date: '2025-12-01', kg: 76.5 },
  { date: '2026-03-16', kg: 75 },
  { date: '2026-08-03', kg: 74.5 },
]

export const CUSTOM_EXERCISES = [
  { name: 'Machine Lateral Raise', primaryMuscle: 'side-delts', secondaryMuscles: ['traps'], category: 'machine' },
  { name: 'Cable Pullover', primaryMuscle: 'lats', secondaryMuscles: ['triceps', 'core'], category: 'cable' },
]

/**
 * The rotation. `base` is the working weight in week zero on gym A's scale;
 * `gain` is the share of it added per week before the plateau.
 *
 * `kind` decides two things at once: whether the load is a real kilogram (a
 * barbell weighs the same everywhere) or a gym's own number, and what the load
 * moves in.
 */
const DAYS = [
  {
    name: 'Push',
    lifts: [
      { name: 'Barbell Bench Press', kind: 'barbell', base: 47.5, gain: 0.014, reps: [6, 6, 5], ramp: true },
      { name: 'Incline Dumbbell Press', kind: 'dumbbell', base: 16, gain: 0.012, reps: [10, 10, 8] },
      { name: 'Machine Chest Press', kind: 'stack', base: 45, gain: 0.011, reps: [10, 10, 10] },
      { name: 'Triceps Pushdown', kind: 'stack', base: 40, gain: 0.013, reps: [12, 10, 10] },
      { name: 'Machine Lateral Raise', kind: 'stack', base: 25, gain: 0.01, reps: [12, 12, 12] },
    ],
  },
  {
    name: 'Pull',
    lifts: [
      { name: 'Lat Pulldown', kind: 'stack', base: 50, gain: 0.012, reps: [10, 10, 8] },
      { name: 'Seated Cable Row', kind: 'stack', base: 45, gain: 0.012, reps: [10, 10, 10] },
      { name: 'Barbell Curl', kind: 'barbell', base: 25, gain: 0.011, reps: [10, 8, 8] },
      { name: 'Face Pull', kind: 'stack', base: 20, gain: 0.015, reps: [15, 15, 12] },
      { name: 'Cable Pullover', kind: 'stack', base: 35, gain: 0.012, reps: [12, 12, 10] },
    ],
  },
  {
    name: 'Legs',
    lifts: [
      { name: 'Back Squat', kind: 'barbell', base: 62.5, gain: 0.014, reps: [6, 6, 5], ramp: true },
      { name: 'Romanian Deadlift', kind: 'barbell', base: 60, gain: 0.013, reps: [8, 8, 8] },
      { name: 'Leg Press', kind: 'stack', base: 90, gain: 0.013, reps: [10, 10, 10] },
      { name: 'Lying Leg Curl', kind: 'stack', base: 35, gain: 0.011, reps: [12, 12, 10] },
      { name: "Captain's Chair Leg Raise", kind: 'bodyweight', reps: [12, 12, 10] },
    ],
  },
]

/**
 * When training happened. Two gaps — one long autumn break, one shorter winter
 * one — and a month at a second gym in the middle of the summer block, which is
 * exactly the situation that makes pooled kilograms lie.
 */
const BLOCKS = [
  { gym: 3, from: '2025-08-25', to: '2025-09-12', perWeek: 2 },
  { gym: 3, from: '2025-11-24', to: '2026-01-07', perWeek: 2 },
  { gym: 1, from: '2026-03-16', to: '2026-06-05', perWeek: 3 },
  { gym: 2, from: '2026-06-15', to: '2026-07-17', perWeek: 2 },
  { gym: 1, from: '2026-07-20', to: '2026-08-10', perWeek: 3 },
]

/** Weeks of straight-line progress before it flattens out. */
const PLATEAU_WEEK = 38

const NOTES = new Map([
  ['2025-08-25', 'First session back after a long time off.'],
  ['2025-12-01', 'Short on time, cut the last movement.'],
  ['2026-03-16', 'New gym — everything is labelled differently here.'],
  ['2026-06-15', 'Travelling for a month. Machines here read about half.'],
  ['2026-07-20', 'Home gym again.'],
  ['2026-08-10', 'Felt heavy. Third session this week.'],
])

/* -------------------------------------------------------------------------- */
/* the generator                                                              */
/* -------------------------------------------------------------------------- */

/** mulberry32 — small, seeded, and identical on every machine. */
function rng(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const day = (iso) => {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d)
}
const iso = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** Session dates: Mon/Wed/Fri for three a week, Mon/Thu for two. */
function datesIn({ from, to, perWeek }) {
  const wanted = perWeek === 3 ? [1, 3, 5] : [1, 4]
  const out = []
  const cursor = day(from)
  const end = day(to)
  while (cursor <= end) {
    if (wanted.includes(cursor.getDay())) out.push(iso(cursor))
    cursor.setDate(cursor.getDate() + 1)
  }
  return out
}

const weeksBetween = (fromISO, toISO) =>
  Math.round((day(toISO).getTime() - day(fromISO).getTime()) / (7 * 86_400_000))

function stepFor(lift, gym) {
  if (lift.kind === 'stack') return GYM_STEP[gym]
  return lift.kind === 'dumbbell' ? 2 : 5
}

/**
 * What this lift is worth on this day, at this gym.
 *
 * Progress is linear in weeks until `PLATEAU_WEEK` and then nearly stops, which
 * is what a year of ordinary training looks like and what gives the Coach and
 * the projection card something to disagree about.
 */
function loadFor(lift, gym, week, random) {
  const effective = week <= PLATEAU_WEEK ? week : PLATEAU_WEEK + (week - PLATEAU_WEEK) * 0.12
  const raw = lift.base * (1 + lift.gain * effective) * (lift.kind === 'stack' ? GYM_SCALE[gym] : 1)
  const step = stepFor(lift, gym)
  const pinned = Math.round(raw / step) * step
  // One session in four sits a notch off the trend. Without it every series is
  // a perfect line, every standard error is zero, and every confidence measure
  // in the app silently becomes meaningless.
  const wobble = random() < 0.25 ? (random() < 0.5 ? -step : step) : 0
  return Math.max(step, pinned + wobble)
}

function buildSessions() {
  const random = rng(20260811)
  const sessions = []
  const scheduled = BLOCKS.flatMap((b) => datesIn(b).map((date) => ({ date, gym: b.gym })))
  scheduled.sort((a, b) => a.date.localeCompare(b.date))
  const start = scheduled[0].date

  scheduled.forEach(({ date, gym }, index) => {
    const day = DAYS[index % DAYS.length]
    const week = weeksBetween(start, date)
    const sets = []

    for (const lift of day.lifts) {
      if (lift.kind === 'bodyweight') {
        sets.push([lift.name, lift.reps.map((r) => `bwx${r}`).join(', ')])
        continue
      }
      const top = loadFor(lift, gym, week, random)
      const step = stepFor(lift, gym)
      // A ramp opens two notches light and finishes at the top set, which is how
      // the big barbell lifts are actually worked up to.
      const weights = lift.ramp ? [top - 2 * step, top - step, top] : lift.reps.map(() => top)
      sets.push([
        lift.name,
        weights.map((w, i) => `${round(w)}x${lift.reps[i] ?? lift.reps.at(-1)}`).join(', '),
      ])
    }

    sessions.push({
      date,
      gym,
      ...(NOTES.has(date) ? { notes: NOTES.get(date) } : {}),
      sets,
    })
  })

  return pinNewestBench(sessions)
}

/**
 * The newest bench session is pinned to 60/65/70.
 *
 * `scripts/log-check.mjs` opens a fresh day and asserts the entry fields prefill
 * from the last one, which needs a weight that doesn't drift every time this
 * generator is touched. Everything before it is generated; only the last bench
 * day is fixed, and 70 kg is where the trend lands anyway.
 */
function pinNewestBench(sessions) {
  for (let i = sessions.length - 1; i >= 0; i--) {
    const entry = sessions[i].sets.find(([name]) => name === 'Barbell Bench Press')
    if (entry) {
      entry[1] = '60x6, 65x6, 70x5'
      break
    }
  }
  return sessions
}

function round(n) {
  return Math.round(n * 100) / 100
}

export const SESSIONS = buildSessions()
