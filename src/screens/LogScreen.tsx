import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import {
  addSet,
  db,
  deleteSet,
  getOrCreateWorkout,
  repeatLastWorkout,
  setWorkoutGym,
  todayISO,
} from '../db'
import { isGymSpecific, type Exercise, type SetEntry, type Workout } from '../types'
import { e1rm, formatDate, formatKg, topE1rm, volume } from '../lib/metrics'
import { matchingSet, nextSetTarget, restDefaultSeconds, weightStep } from '../lib/entry'
import { loadRestPrefs } from '../lib/config'
import { loadRoutines, missingFrom, saveSessionAsRoutine } from '../lib/routines'
import { startRest, stopRest, useRest } from '../lib/rest'
import { ExercisePicker } from '../components/ExercisePicker'
import { MoveSession } from '../components/MoveSession'
import { BackupNudge } from '../components/BackupNudge'
import { GymPicker } from '../components/GymPicker'

export function LogScreen({
  date,
  onDateChange,
  onOpenSettings,
  initialExerciseId,
}: {
  date: string
  onDateChange: (date: string) => void
  onOpenSettings: () => void
  /** Set when the Coach sends you here to train something specific. */
  initialExerciseId?: number
}) {
  const [picking, setPicking] = useState(false)
  // Exercises added to the session but with no sets logged yet — they only exist
  // in the DB once a set lands, so hold them here until then.
  const [pending, setPending] = useState<number[]>(
    initialExerciseId ? [initialExerciseId] : [],
  )

  const workout = useLiveQuery(
    () => db.workouts.where('date').equals(date).first(),
    [date],
  )
  const sets = useLiveQuery(
    () => (workout?.id ? db.sets.where('workoutId').equals(workout.id).toArray() : []),
    [workout?.id],
  )
  const exercises = useLiveQuery(() => db.exercises.toArray(), [])
  const restPrefs = useLiveQuery(() => loadRestPrefs(), [])
  const routines = useLiveQuery(() => loadRoutines(), [])

  if (!exercises || sets === undefined) return <p className="empty">Loading…</p>

  const byId = new Map(exercises.map((e) => [e.id!, e]))

  // Order exercises by when they first appeared in the session, pending ones last.
  const firstSeen = new Map<number, number>()
  for (const s of sets) {
    if (!firstSeen.has(s.exerciseId)) firstSeen.set(s.exerciseId, s.id!)
  }
  const logged = [...firstSeen.entries()].sort((a, b) => a[1] - b[1]).map(([id]) => id)
  const shown = [...logged, ...pending.filter((id) => !firstSeen.has(id))]

  /*
   * Plate spends red once per screen, on the thing you're about to press. With
   * several exercises open that's whichever one you're actually working — the
   * one you just added, or failing that the one you last logged a set to. Every
   * other Add set is black, so the red tracks where you are in the session.
   */
  const lastLogged = sets.reduce<SetEntry | undefined>(
    (best, s) => (!best || s.id! > best.id! ? s : best),
    undefined,
  )
  const currentExerciseId = shown.length
    ? (pending[pending.length - 1] ?? lastLogged?.exerciseId ?? shown[shown.length - 1])
    : undefined

  async function ensureWorkout(): Promise<number> {
    return workout?.id ?? (await getOrCreateWorkout(date))
  }

  async function onRepeat() {
    const id = await ensureWorkout()
    const copied = await repeatLastWorkout(id)
    if (copied === 0) window.alert('No previous session to repeat yet.')
    setPending([])
  }

  async function saveNotes(notes: string) {
    const id = await ensureWorkout()
    await db.workouts.update(id, { notes })
  }

  const sessionVolume = volume(sets)

  return (
    <div className="screen">
      <BackupNudge onBackup={onOpenSettings} />

      <div className="date-row">
        <input
          type="date"
          value={date}
          max={todayISO()}
          onChange={(e) => e.target.value && onDateChange(e.target.value)}
        />
        {date !== todayISO() && (
          <button className="link" onClick={() => onDateChange(todayISO())}>
            Today
          </button>
        )}
        <GymPicker
          value={workout?.gym}
          onChange={(gym) => {
            void ensureWorkout().then((id) => setWorkoutGym(id, gym))
          }}
        />
      </div>
      {/* The picker above browses days; moving what's logged is a separate act. */}
      {workout?.id && sets.length > 0 && (
        <MoveSession workoutId={workout.id} currentDate={date} onMoved={onDateChange} />
      )}

      {shown.length === 0 ? (
        <div className="empty-state">
          <p>Nothing logged for this day yet.</p>
          {/*
           * "Repeat last workout" copies the session before this one, which on any
           * split is the wrong day — after push it offers push again when you came
           * in to pull. It stays for anyone training full-body every session; a
           * routine is the answer for everyone else.
           */}
          <button className="secondary" onClick={onRepeat}>
            Repeat last workout
          </button>
        </div>
      ) : (
        sets.length > 0 && (
          <p className="session-summary">
            {sets.filter((s) => !s.isWarmup).length} sets · {formatKg(sessionVolume)} volume
          </p>
        )
      )}

      {!!routines?.length && (
        <div className="routine-row">
          <span className="routine-label">Start a day</span>
          <div className="row gap wrap">
            {routines.map((r) => {
              const toAdd = missingFrom(r, shown)
              return (
                <button
                  key={r.id}
                  className="secondary routine-chip"
                  disabled={toAdd.length === 0}
                  onClick={() => setPending((p) => [...p, ...toAdd.filter((id) => !p.includes(id))])}
                >
                  {r.name}
                  <small>{toAdd.length ? `+${toAdd.length}` : 'loaded'}</small>
                </button>
              )
            })}
          </div>
        </div>
      )}

      {shown.map((exerciseId) => {
        const exercise = byId.get(exerciseId)
        if (!exercise) return null
        return (
          <ExerciseBlock
            key={exerciseId}
            exercise={exercise}
            date={date}
            gym={workout?.gym}
            restEnabled={restPrefs?.enabled ?? true}
            sets={sets
              .filter((s) => s.exerciseId === exerciseId)
              .sort((a, b) => a.setNumber - b.setNumber)}
            ensureWorkout={ensureWorkout}
            isCurrent={exerciseId === currentExerciseId}
            onRemove={() => setPending((p) => p.filter((id) => id !== exerciseId))}
          />
        )
      })}

      {/* Black, not red: the red on this screen belongs to logging a set. */}
      <button className="secondary wide" onClick={() => setPicking(true)}>
        + Add exercise
      </button>

      {/*
       * The whole authoring story for routines: you have already typed your
       * rotation in several times, so the fastest way to describe a training day
       * is to point at one you actually did.
       */}
      {workout?.id && sets.length > 0 && (
        <button
          className="link quiet"
          onClick={() => {
            const name = window.prompt('Name this day — Push, Pull, Legs…')?.trim()
            if (name) void saveSessionAsRoutine(workout.id!, name)
          }}
        >
          Save as a routine
        </button>
      )}

      <label className="notes">
        Session notes
        <textarea
          key={workout?.id ?? date}
          defaultValue={workout?.notes ?? ''}
          placeholder="How did it feel?"
          onBlur={(e) => void saveNotes(e.target.value)}
        />
      </label>

      {picking && (
        <ExercisePicker
          onCancel={() => setPicking(false)}
          onPick={(id) => {
            setPending((p) => (p.includes(id) ? p : [...p, id]))
            setPicking(false)
          }}
        />
      )}
    </div>
  )
}

/** What's in the two fields. Null means "whatever the app would suggest". */
type Draft = { reps: string; weight: string } | null

function ExerciseBlock({
  exercise,
  date,
  gym,
  restEnabled,
  sets,
  ensureWorkout,
  isCurrent,
  onRemove,
}: {
  exercise: Exercise
  date: string
  gym: number | undefined
  restEnabled: boolean
  sets: SetEntry[]
  ensureWorkout: () => Promise<number>
  isCurrent: boolean
  onRemove: () => void
}) {
  const last = sets[sets.length - 1]
  const [draft, setDraft] = useState<Draft>(null)
  const [rpe, setRpe] = useState('')
  const [isWarmup, setIsWarmup] = useState(false)
  const rest = useRest()

  const context = useLiveQuery(
    () => exerciseContext(exercise, date, gym),
    [exercise.id, exercise.category, date, gym],
  )
  const previous = context?.previous
  const prSetIds = personalRecordSets(sets, context?.bestBefore ?? 0)

  /*
   * The fields arrive filled in, so the common set — the same again, or one notch
   * up — costs no typing at all. Held as a draft only once you touch something;
   * the rest of the time it recomputes, which is what makes the numbers follow
   * along as the session goes on.
   */
  const target = nextSetTarget(sets, previous?.sets ?? [])
  const shown = draft ?? {
    reps: target ? String(target.reps) : '',
    weight: target ? String(target.weight) : '',
  }
  const step = weightStep(exercise, context?.weights ?? [])
  // Assisted work is logged as negative added load, so bodyweight movements are
  // the one place the weight field may go below zero.
  const floor = exercise.category === 'bodyweight' ? -300 : 0

  function bump(field: 'reps' | 'weight', by: number) {
    const current = Number(shown[field] === '' ? 0 : shown[field])
    const base = Number.isFinite(current) ? current : 0
    const next = field === 'reps' ? Math.max(1, base + by) : Math.max(floor, base + by)
    // Two decimals: a 6.25 kg stack shouldn't accumulate float dust.
    setDraft({ ...shown, [field]: String(Math.round(next * 100) / 100) })
  }

  async function submit() {
    const reps = Number(shown.reps)
    const weight = Number(shown.weight === '' ? 0 : shown.weight)
    if (!Number.isFinite(reps) || reps <= 0 || !Number.isFinite(weight)) return
    const id = await ensureWorkout()
    await addSet(id, exercise.id!, reps, weight, rpe === '' ? undefined : Number(rpe), isWarmup)
    setDraft(null)
    setRpe('')
    // Rest starts when the set ends. Not after a warm-up: three minutes between
    // warm-up singles is nobody's programme.
    if (restEnabled && !isWarmup) startRest(exercise.id!, restDefaultSeconds(exercise))
  }

  async function undo() {
    if (!last?.id) return
    await deleteSet(last.id)
    if (rest?.exerciseId === exercise.id) stopRest()
  }

  const best = topE1rm(sets)
  const chasing = matchingSet(previous?.sets ?? [], sets.length + 1)

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <h2>{exercise.name}</h2>
          {previous && (
            <p className="hint">
              Last on {formatDate(previous.workout.date)}: {describeTopSet(previous.sets)}
            </p>
          )}
        </div>
        {sets.length === 0 && (
          <button className="link danger" onClick={onRemove}>
            Remove
          </button>
        )}
      </div>

      {sets.length > 0 && (
        <table className="sets">
          <thead>
            <tr>
              <th>#</th>
              <th>Reps</th>
              <th>Weight</th>
              {context?.usesRpe && <th>RPE</th>}
              <th>e1RM</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {sets.map((s) => (
              <tr key={s.id} className={s.isWarmup ? 'warmup' : ''}>
                <td>{s.isWarmup ? 'W' : s.setNumber}</td>
                <td>{s.reps}</td>
                <td>{formatKg(s.weight)}</td>
                {context?.usesRpe && <td>{s.rpe ?? '—'}</td>}
                <td>
                  {s.isWarmup ? '—' : formatKg(Math.round(e1rm(s.weight, s.reps) * 10) / 10)}
                  {prSetIds.has(s.id!) && <span className="pr-badge">PR</span>}
                </td>
                <td>
                  <button
                    className="link quiet"
                    aria-label={`Delete set ${s.setNumber}`}
                    onClick={() => void deleteSet(s.id!)}
                  >
                    ✕
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {/* The set-by-set comparison: what this same set was last time, to beat. */}
      {chasing && (
        <p className="hint">
          Set {sets.length + 1} last time: {chasing.reps} × {formatKg(chasing.weight)}
        </p>
      )}

      <form
        className="add-set"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <Stepper
          label="Reps"
          value={shown.reps}
          step={1}
          onStep={(by) => bump('reps', by)}
          onType={(reps) => setDraft({ ...shown, reps })}
        />
        <Stepper
          label="kg"
          value={shown.weight}
          step={step}
          onStep={(by) => bump('weight', by)}
          onType={(weight) => setDraft({ ...shown, weight })}
        />

        <div className="add-flags">
          {/*
           * RPE only where it is already in use. It was dropped from entry
           * because in a year of real logging not one set carried it, and rep
           * fall-off measures the same thing from numbers you do enter — but
           * hiding it outright would strand anyone who does log it.
           */}
          {context?.usesRpe && (
            <input
              className="f-rpe"
              type="number"
              inputMode="decimal"
              step="0.5"
              min="1"
              max="10"
              aria-label="RPE, optional"
              placeholder="RPE"
              value={rpe}
              onChange={(e) => setRpe(e.target.value)}
            />
          )}
          <label className="warmup-toggle">
            <input
              type="checkbox"
              checked={isWarmup}
              onChange={(e) => setIsWarmup(e.target.checked)}
            />
            warm-up
          </label>
        </div>

        <button className={isCurrent ? 'primary wide' : 'secondary wide'} type="submit">
          Add set
        </button>

        {/*
         * Undo rather than an edit form: a wrong set is nearly always the one you
         * just logged, and a full-width control in thumb reach beats aiming at a
         * ✕ in a table row while holding a bar.
         */}
        {last && (
          <button type="button" className="link quiet undo-set" onClick={() => void undo()}>
            Undo set {last.setNumber}
          </button>
        )}
      </form>

      {best > 0 && (
        <p className="hint">Best e1RM today: {formatKg(Math.round(best * 10) / 10)}</p>
      )}
    </section>
  )
}

/**
 * Label, minus, value, plus. The value stays typeable — a jump from 60 to 100 is
 * faster typed — but the set you actually log next is one or two taps away, and
 * neither of them opens a keyboard over the screen.
 */
function Stepper({
  label,
  value,
  step,
  onStep,
  onType,
}: {
  label: string
  value: string
  step: number
  onStep: (by: number) => void
  onType: (value: string) => void
}) {
  return (
    <div className="stepper">
      <span className="stepper-label">{label}</span>
      <button
        type="button"
        className="step-key"
        aria-label={`${label} down by ${step}`}
        onClick={() => onStep(-step)}
      >
        −
      </button>
      <input
        type="number"
        inputMode={step < 1 || label === 'kg' ? 'decimal' : 'numeric'}
        step={step}
        aria-label={label}
        value={value}
        onChange={(e) => onType(e.target.value)}
      />
      <button
        type="button"
        className="step-key"
        aria-label={`${label} up by ${step}`}
        onClick={() => onStep(step)}
      >
        +
      </button>
    </div>
  )
}

interface ExerciseContext {
  /** The most recent session containing this exercise, strictly before `date`. */
  previous?: { workout: Workout; sets: SetEntry[] }
  /** Best e1RM ever recorded for it before `date` — the bar a new PR has to clear. */
  bestBefore: number
  /** Working weights ever used, for learning this movement's increment. */
  weights: number[]
  /** Whether RPE has ever been recorded on it. */
  usesRpe: boolean
}

/**
 * `previous` and `bestBefore` are anchored on "strictly before this date", so
 * back-dating a workout never shows a later session as "last time" or as the
 * record to beat.
 *
 * `weights` is gym-scoped for machines and cables: a stack's numbers mean nothing
 * at another gym, so mixing them in would learn an increment from the gap between
 * two different machines.
 */
async function exerciseContext(
  exercise: Exercise,
  date: string,
  gym: number | undefined,
): Promise<ExerciseContext> {
  const rows = await db.sets.where('exerciseId').equals(exercise.id!).toArray()
  if (rows.length === 0) return { bestBefore: 0, weights: [], usesRpe: false }

  const workouts = await db.workouts.bulkGet([...new Set(rows.map((s) => s.workoutId))])
  const found = workouts.filter((w): w is Workout => !!w)
  const earlier = found
    .filter((w) => w.date < date)
    .sort((a, b) => b.date.localeCompare(a.date))

  const earlierIds = new Set(earlier.map((w) => w.id))
  const bestBefore = rows
    .filter((s) => !s.isWarmup && earlierIds.has(s.workoutId))
    .reduce((best, s) => Math.max(best, e1rm(s.weight, s.reps)), 0)

  const sameGym = new Set(
    isGymSpecific(exercise.category) && gym !== undefined
      ? found.filter((w) => w.gym === gym).map((w) => w.id)
      : found.map((w) => w.id),
  )
  const weights = rows
    .filter((s) => !s.isWarmup && sameGym.has(s.workoutId))
    .map((s) => s.weight)

  const previousWorkout = earlier[0]
  return {
    bestBefore,
    weights,
    usesRpe: rows.some((s) => s.rpe !== undefined),
    previous: previousWorkout && {
      workout: previousWorkout,
      // Set order, so set 3 can be compared against set 3.
      sets: rows
        .filter((s) => s.workoutId === previousWorkout.id && !s.isWarmup)
        .sort((a, b) => a.setNumber - b.setNumber),
    },
  }
}

/**
 * Sets that beat every set before them, today's included — so a 105 followed by
 * a 103 badges only the 105, not both.
 */
function personalRecordSets(sets: SetEntry[], bestBefore: number): Set<number> {
  const prs = new Set<number>()
  let running = bestBefore
  for (const s of sets) {
    if (s.isWarmup) continue
    const value = e1rm(s.weight, s.reps)
    // A first-ever session has nothing to beat, so it isn't a "record" yet.
    if (running > 0 && value > running) prs.add(s.id!)
    running = Math.max(running, value)
  }
  return prs
}

function describeTopSet(sets: SetEntry[]): string {
  const top = sets.reduce<SetEntry | undefined>(
    (best, s) => (!best || e1rm(s.weight, s.reps) > e1rm(best.weight, best.reps) ? s : best),
    undefined,
  )
  if (!top) return 'warm-ups only'
  return `${top.reps} × ${formatKg(top.weight)}`
}
