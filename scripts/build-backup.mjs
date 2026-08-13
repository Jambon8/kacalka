/**
 * Turns scripts/training-log.mjs into an importable GymApp backup.
 *
 * Re-runnable: edit the log, run this again, import the result.
 *
 * Exercises are read out of src/seed.ts rather than copied from an old export,
 * so corrections to the seeded muscle lists reach the generated file instead of
 * being frozen at whatever the export happened to contain. Ids follow seed
 * order, which is how Dexie assigned them on first run; customs are appended.
 *
 *   node scripts/build-backup.mjs <out.json>
 */
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
/*
 * Two possible logs. `training-log.mjs` is a real training history and is not in
 * the repository — a year of sessions is bodyweight, injuries and where somebody
 * was on which day, which is nobody's business but theirs. `sample-log.mjs` is
 * generated, ships with the code, and has the same awkward shape, so every test
 * and check runs the same way whether or not the real one is on the machine.
 */
const source = await import('./training-log.mjs').catch(() => import('./sample-log.mjs'))
const { CUSTOM_EXERCISES, SESSIONS } = source
const { GYMS, BODYWEIGHTS } = source.GYMS
  ? source
  : await import('./gyms-default.mjs')

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outPath = process.argv[2]
if (!outPath) {
  console.error('usage: node scripts/build-backup.mjs <out.json>')
  process.exit(1)
}

/** Parses the seed table out of the TypeScript source. */
function readSeed() {
  const src = readFileSync(path.join(ROOT, 'src/seed.ts'), 'utf8')
  // The name may be double-quoted, because "Captain's Chair" contains an
  // apostrophe — matching only single quotes silently dropped it from the library
  // and then failed on the first session that used it.
  const re =
    /\{ name: (?:'([^']+)'|"([^"]+)"), primaryMuscle: '([^']+)', secondaryMuscles: \[([^\]]*)\], category: '([^']+)' \}/g
  const out = []
  for (const m of src.matchAll(re)) {
    out.push({
      name: m[1] ?? m[2],
      primaryMuscle: m[3],
      secondaryMuscles: m[4]
        .split(',')
        .map((x) => x.trim().replace(/^'|'$/g, ''))
        .filter(Boolean),
      category: m[5],
      isCustom: false,
      id: out.length + 1,
    })
  }
  if (out.length < 60) throw new Error(`only parsed ${out.length} seeded exercises — check the regex`)
  return out
}

const exercises = readSeed()
const byName = new Map(exercises.map((e) => [e.name, e]))

let nextExerciseId = Math.max(...exercises.map((e) => e.id)) + 1
for (const custom of CUSTOM_EXERCISES) {
  if (byName.has(custom.name)) {
    throw new Error(`custom exercise "${custom.name}" already exists in the seed list`)
  }
  const exercise = { ...custom, isCustom: true, id: nextExerciseId++ }
  exercises.push(exercise)
  byName.set(exercise.name, exercise)
}

/**
 * "57.5x10, 65x8" -> [{weight, reps}, ...]. "bw" means bodyweight, stored as 0 —
 * which is also how the app has always stored it, and why those sets currently
 * counted for nothing anywhere until bodyweight loads existed.
 */
function parseSets(spec, where) {
  return spec.split(',').map((chunk) => {
    const m = chunk.trim().match(/^(bw|\d+(?:\.\d+)?)x(\d+)$/)
    if (!m) throw new Error(`${where}: cannot read set "${chunk.trim()}"`)
    const weight = m[1] === 'bw' ? 0 : Number(m[1])
    const reps = Number(m[2])
    if (weight < 0 || !(reps > 0)) throw new Error(`${where}: bad set "${chunk.trim()}"`)
    return { weight, reps }
  })
}

const workouts = []
const sets = []
let nextWorkoutId = 1
let nextSetId = 1
const seenDates = new Set()

// Oldest first, so ids run in the same direction as time. Nothing depends on
// that, but a backup you have to read by hand is much easier this way.
for (const session of [...SESSIONS].sort((a, b) => a.date.localeCompare(b.date))) {
  if (seenDates.has(session.date)) {
    throw new Error(`two sessions on ${session.date} — one workout per calendar day`)
  }
  seenDates.add(session.date)

  const workoutId = nextWorkoutId++
  workouts.push({
    date: session.date,
    ...(session.notes ? { notes: session.notes } : {}),
    ...(session.gym ? { gym: session.gym } : {}),
    id: workoutId,
  })

  // setNumber restarts per exercise, and an exercise repeated later in the
  // session continues its own count rather than starting over.
  const counts = new Map()
  for (const [name, spec] of session.sets) {
    const exercise = byName.get(name)
    if (!exercise) throw new Error(`${session.date}: unknown exercise "${name}"`)
    for (const { weight, reps } of parseSets(spec, `${session.date} ${name}`)) {
      const setNumber = (counts.get(exercise.id) ?? 0) + 1
      counts.set(exercise.id, setNumber)
      sets.push({
        workoutId,
        exerciseId: exercise.id,
        setNumber,
        reps,
        weight,
        id: nextSetId++,
      })
    }
  }
}

const backup = {
  format: 'gymapp-backup',
  version: 3,
  exportedAt: new Date().toISOString(),
  exercises,
  workouts,
  sets,
  settings: [{ key: 'gyms', value: GYMS }],
  bodyweights: BODYWEIGHTS,
}

writeFileSync(outPath, JSON.stringify(backup, null, 2))

const volume = sets.reduce((t, s) => t + s.reps * s.weight, 0)
console.log(`${workouts.length} sessions, ${sets.length} sets, ${exercises.length} exercises`)
const withSecondary = exercises.filter((e) => e.secondaryMuscles.length).length
console.log(`${withSecondary} exercises carry secondary muscles`)
console.log(`${CUSTOM_EXERCISES.length} custom added, total volume ${Math.round(volume).toLocaleString()} kg`)
console.log(`range ${workouts[0].date} .. ${workouts[workouts.length - 1].date}`)
console.log(`${BODYWEIGHTS.length} bodyweight ${BODYWEIGHTS.length === 1 ? 'entry' : 'entries'}`)
console.log(`wrote ${outPath}`)
