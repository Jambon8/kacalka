import Dexie, { type Table } from 'dexie'
import type { BodyWeight, Exercise, Routine, SetEntry, Workout } from './types'
import { SEED_EXERCISES } from './seed'
import { isoDate } from './lib/metrics'

/** Single-row-per-key store; currently only holds the Coach's thresholds. */
export interface Setting {
  key: string
  value: unknown
}

export class GymDB extends Dexie {
  exercises!: Table<Exercise, number>
  bodyweights!: Table<BodyWeight, string>
  routines!: Table<Routine, number>
  workouts!: Table<Workout, number>
  sets!: Table<SetEntry, number>
  settings!: Table<Setting, string>

  constructor() {
    super('gymapp')
    this.version(1).stores({
      exercises: '++id, name, primaryMuscle, category, isCustom',
      workouts: '++id, &date',
      sets: '++id, workoutId, exerciseId, [workoutId+exerciseId]',
    })
    this.version(2).stores({
      settings: 'key',
    })
    // Bodyweight makes calisthenics measurable: without it a set of pull-ups is
    // reps times zero, so it sets no record and no detector ever sees it.
    this.version(3).stores({
      bodyweights: '&date',
    })
    /*
     * Secondary muscles became load-bearing when they started earning half
     * credit toward volume, and the seeded lists had real errors — no deadlift
     * named the lower back, no pull-up named the forearms.
     *
     * `populate` only ever runs on a brand-new database, so corrections have to
     * be pushed to existing ones explicitly. Matched by name, applied only to
     * seeded exercises: anything you created or renamed is yours, and an
     * explicit bodyweightFactor you set is preserved.
     */
    this.version(4).upgrade(async (tx) => {
      const table = tx.table<Exercise, number>('exercises')
      const bySeedName = new Map(SEED_EXERCISES.map((e) => [e.name, e]))
      const existing = await table.toArray()
      for (const current of existing) {
        if (current.isCustom) continue
        const seeded = bySeedName.get(current.name)
        if (!seeded) continue
        await table.update(current.id!, {
          primaryMuscle: seeded.primaryMuscle,
          secondaryMuscles: seeded.secondaryMuscles,
          category: seeded.category,
        })
      }
    })

    /*
     * Adds seeded exercises that didn't exist when this database was created.
     *
     * `populate` only ever runs once, on a brand-new database, so without this
     * the library can never grow for anyone already using the app: the captain's
     * chair leg raise would only appear for new installs. Matched by name and
     * additive only — nothing you created is touched, and v4 above keeps the
     * muscle lists of existing seeds current.
     */
    this.version(5).upgrade(async (tx) => {
      const table = tx.table<Exercise, number>('exercises')
      const known = new Set((await table.toArray()).map((e) => e.name))
      const missing = SEED_EXERCISES.filter((e) => !known.has(e.name))
      if (missing.length) await table.bulkAdd(missing)
    })

    // Named training days. A table rather than a settings row: routines are a
    // list you add to and reorder, which is what a table is for.
    this.version(6).stores({
      routines: '++id, name',
    })

    this.on('populate', () => {
      void this.exercises.bulkAdd(SEED_EXERCISES)
    })
  }
}

export const db = new GymDB()

/** Local calendar day as "YYYY-MM-DD" — never UTC, so late-evening sessions stay on today. */
export function todayISO(): string {
  return isoDate(new Date())
}

/**
 * One workout per calendar day; the `date` index is unique so this is idempotent.
 *
 * A new session inherits the gym of the one before it — you train at the same
 * place most weeks, and a wrong default you never notice is worse than no
 * default, so it is only ever inherited, never guessed.
 */
export async function getOrCreateWorkout(date: string): Promise<number> {
  const existing = await db.workouts.where('date').equals(date).first()
  if (existing?.id) return existing.id
  const previous = await lastLoggedWorkout(date)
  return db.workouts.add({ date, ...(previous?.gym ? { gym: previous.gym } : {}) })
}

export async function setWorkoutGym(workoutId: number, gym: number | undefined): Promise<void> {
  await db.workouts.update(workoutId, { gym })
}

export async function addSet(
  workoutId: number,
  exerciseId: number,
  reps: number,
  weight: number,
  rpe?: number,
  isWarmup?: boolean,
): Promise<number> {
  const count = await db.sets.where({ workoutId, exerciseId }).count()
  return db.sets.add({
    workoutId,
    exerciseId,
    setNumber: count + 1,
    reps,
    weight,
    ...(rpe !== undefined ? { rpe } : {}),
    ...(isWarmup ? { isWarmup } : {}),
  })
}

/** Delete a set, then renumber the remaining sets of that exercise so gaps don't appear. */
export async function deleteSet(setId: number): Promise<void> {
  await db.transaction('rw', db.sets, async () => {
    const set = await db.sets.get(setId)
    if (!set) return
    await db.sets.delete(setId)
    const rest = await db.sets
      .where({ workoutId: set.workoutId, exerciseId: set.exerciseId })
      .sortBy('setNumber')
    await Promise.all(rest.map((s, i) => db.sets.update(s.id!, { setNumber: i + 1 })))
  })
}

export type MoveResult = 'moved' | 'merged' | 'noop'

/**
 * Move a session to another calendar day.
 *
 * `date` is a unique index — one session per day — so landing on a day that
 * already has one can't just rewrite the date. Rather than refuse, the sets are
 * folded into the existing session (which is what "I logged this on the wrong
 * day" almost always means); the caller confirms first and gets told which
 * happened.
 */
export async function moveWorkout(workoutId: number, newDate: string): Promise<MoveResult> {
  return db.transaction('rw', db.workouts, db.sets, async () => {
    const workout = await db.workouts.get(workoutId)
    if (!workout || workout.date === newDate) return 'noop'

    const target = await db.workouts.where('date').equals(newDate).first()
    if (!target?.id) {
      await db.workouts.update(workoutId, { date: newDate })
      return 'moved'
    }

    const moving = await db.sets.where('workoutId').equals(workoutId).sortBy('setNumber')
    for (const s of moving) {
      // Renumber as we go, so each exercise keeps a clean 1..n in its new home.
      const count = await db.sets
        .where({ workoutId: target.id, exerciseId: s.exerciseId })
        .count()
      await db.sets.update(s.id!, { workoutId: target.id, setNumber: count + 1 })
    }

    const notes = [target.notes, workout.notes].filter(Boolean).join('\n')
    if (notes) await db.workouts.update(target.id, { notes })
    await db.workouts.delete(workoutId)
    return 'merged'
  })
}

/** Whether moving onto `date` would merge into an existing session. */
export async function sessionExistsOn(date: string, excludeId?: number): Promise<boolean> {
  const existing = await db.workouts.where('date').equals(date).first()
  return !!existing && existing.id !== excludeId
}

export async function deleteWorkout(workoutId: number): Promise<void> {
  await db.transaction('rw', db.workouts, db.sets, async () => {
    await db.sets.where('workoutId').equals(workoutId).delete()
    await db.workouts.delete(workoutId)
  })
}

/** The most recent workout with sets, strictly before `beforeDate`. */
export async function lastLoggedWorkout(beforeDate: string): Promise<Workout | undefined> {
  const workouts = await db.workouts.orderBy('date').reverse().toArray()
  for (const w of workouts) {
    if (w.date >= beforeDate) continue
    const count = await db.sets.where('workoutId').equals(w.id!).count()
    if (count > 0) return w
  }
  return undefined
}

/** Copy every set of the preceding session into `targetId`, keeping weights and reps. */
export async function repeatLastWorkout(targetId: number): Promise<number> {
  const target = await db.workouts.get(targetId)
  if (!target) return 0
  const source = await lastLoggedWorkout(target.date)
  if (!source?.id) return 0
  const sets = await db.sets.where('workoutId').equals(source.id).toArray()
  if (sets.length === 0) return 0

  await db.transaction('rw', db.sets, async () => {
    const existing = await db.sets.where('workoutId').equals(targetId).count()
    if (existing > 0) await db.sets.where('workoutId').equals(targetId).delete()
    await db.sets.bulkAdd(
      sets.map(({ id: _id, ...s }) => ({ ...s, workoutId: targetId })),
    )
  })
  return sets.length
}
