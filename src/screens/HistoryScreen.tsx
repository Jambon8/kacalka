import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, deleteWorkout } from '../db'
import { MoveSession } from '../components/MoveSession'
import type { SetEntry } from '../types'
import { formatDate, formatKg, topE1rm, volume } from '../lib/metrics'
import { gymName, loadGyms } from '../lib/gyms'
import { loadBodyweights, withEffectiveLoads } from '../lib/bodyweight'
import { MuscleMap, type MuscleLoad } from '../components/MuscleMap'
import { muscleCredits } from '../lib/stats'
import type { Exercise, Muscle } from '../types'

export function HistoryScreen({ onOpenSession }: { onOpenSession: (date: string) => void }) {
  const [expanded, setExpanded] = useState<number | null>(null)

  const sessions = useLiveQuery(async () => {
    const workouts = await db.workouts.orderBy('date').reverse().toArray()
    const exercises = await db.exercises.toArray()
    const names = new Map(exercises.map((e) => [e.id!, e.name]))
    const gyms = await loadGyms()
    const weights = await loadBodyweights()
    const byExerciseId = exercises

    const rows = await Promise.all(
      workouts.map(async (w) => {
        const raw = await db.sets.where('workoutId').equals(w.id!).toArray()
        // Volume and e1RM here are computed numbers, so they use the effective
        // load; the per-set "reps×weight" list below deliberately shows what was
        // logged, which for a weighted dip is the added plate, not the total.
        const sets = withEffectiveLoads(raw, exercises, [w], weights)
        return { workout: w, sets, raw, names, gyms, exercises: byExerciseId }
      }),
    )
    // Empty workouts are an artifact of opening a date, not real sessions.
    return rows.filter((r) => r.sets.length > 0)
  }, [])

  if (!sessions) return <p className="empty">Loading…</p>
  if (sessions.length === 0) {
    return (
      <div className="empty-state">
        <p>No sessions logged yet.</p>
        <p className="hint">Log your first workout and it will show up here.</p>
      </div>
    )
  }

  return (
    <div className="screen">
      {sessions.map(({ workout, sets, raw, names, gyms, exercises }) => {
        const exerciseById = new Map(exercises.map((e) => [e.id!, e]))
        const isOpen = expanded === workout.id
        // Two views of the same sets: `raw` for the "8×70" list, which must read
        // back what was entered, and `effective` for e1RM, which must count what
        // a bodyweight set actually lifted.
        const byExercise = groupByExercise(raw)
        const effective = groupByExercise(sets)

        return (
          <section key={workout.id} className={isOpen ? 'card session open' : 'card session'}>
            <button
              className="card-head as-button"
              onClick={() => setExpanded(isOpen ? null : workout.id!)}
            >
              <div>
                <h2>{formatDate(workout.date)}</h2>
                <p className="hint">
                  {plural(byExercise.size, 'exercise', 'exercises')} ·{' '}
                  {plural(sets.filter((s) => !s.isWarmup).length, 'set', 'sets')} ·{' '}
                  {formatKg(volume(sets))}
                  {gymName(gyms, workout.gym) && ` · ${gymName(gyms, workout.gym)}`}
                </p>
              </div>
              <span className="chevron">{isOpen ? '▾' : '▸'}</span>
            </button>

            {isOpen && (
              <>
                <ul className="session-detail">
                  {[...byExercise.entries()].map(([exerciseId, exSets]) => (
                    <li key={exerciseId}>
                      <strong>{names.get(exerciseId) ?? 'Unknown exercise'}</strong>
                      <span className="hint">
                        {exSets
                          .filter((s) => !s.isWarmup)
                          .map((s) => `${s.reps}×${describeLoad(s.weight, exerciseById.get(exerciseId))}`)
                          .join(', ') || 'warm-ups only'}
                        {topE1rm(effective.get(exerciseId) ?? exSets) > 0 &&
                          ` · e1RM ${formatKg(
                            Math.round(topE1rm(effective.get(exerciseId) ?? exSets) * 10) / 10,
                          )}`}
                      </span>
                    </li>
                  ))}
                </ul>

                <MuscleMap
                  loads={sessionLoads(sets, exercises)}
                  caption="What this session trained. Indirect work counts half."
                />

                {workout.notes && <p className="notes-view">{workout.notes}</p>}

                <div className="row gap wrap">
                  <button className="secondary" onClick={() => onOpenSession(workout.date)}>
                    Edit session
                  </button>
                  <MoveSession workoutId={workout.id!} currentDate={workout.date} />
                  <button
                    className="link danger"
                    onClick={() => {
                      if (window.confirm(`Delete the session on ${formatDate(workout.date)}?`)) {
                        void deleteWorkout(workout.id!)
                      }
                    }}
                  >
                    Delete
                  </button>
                </div>
              </>
            )}
          </section>
        )
      })}
    </div>
  )
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`
}

/**
 * What a set's logged weight should read as.
 *
 * On a bodyweight movement `weight` is *added* load, so a plain set of pull-ups
 * stores 0 — and printing "10×0" beside an estimated 1RM of 32.6 kg reads as a
 * bug. "10×BW" says what actually happened, and "+20" says it too.
 */
function describeLoad(weight: number, exercise: Exercise | undefined): string {
  if (exercise?.category !== 'bodyweight') return String(weight)
  if (weight === 0) return 'BW'
  return weight > 0 ? `BW+${weight}` : `BW${weight}`
}

/**
 * Per-muscle load for one session, on the same half-credit rule as Stats — so a
 * push day lights the triceps and front delts, not just the chest.
 */
function sessionLoads(sets: SetEntry[], exercises: Exercise[]): MuscleLoad[] {
  const byId = new Map(exercises.map((e) => [e.id!, e]))
  const totals = new Map<Muscle, number>()
  for (const s of sets) {
    if (s.isWarmup) continue
    const exercise = byId.get(s.exerciseId)
    if (!exercise) continue
    const load = s.reps * s.weight
    for (const [muscle, share] of muscleCredits(exercise)) {
      totals.set(muscle, (totals.get(muscle) ?? 0) + load * share)
    }
  }
  return [...totals.entries()].map(([muscle, volume]) => ({ muscle, volume }))
}

/** Keeps exercises in the order they were first logged that session. */
function groupByExercise(sets: SetEntry[]): Map<number, SetEntry[]> {
  const grouped = new Map<number, SetEntry[]>()
  for (const s of [...sets].sort((a, b) => a.id! - b.id!)) {
    const list = grouped.get(s.exerciseId) ?? []
    list.push(s)
    grouped.set(s.exerciseId, list)
  }
  for (const list of grouped.values()) list.sort((a, b) => a.setNumber - b.setNumber)
  return grouped
}
