import { db } from '../db'
import type { Routine, SetEntry } from '../types'

/**
 * Named training days.
 *
 * The point is to replace "Repeat last workout", which copies the session
 * immediately before this one — on a three-way rotation that is always the wrong
 * day, so the app's one shortcut was useless to anyone who trains a split.
 *
 * Routines hold movements only. Weights come from your last session on each
 * movement, which is both fresher than a template and already how the entry
 * fields fill themselves in.
 */

export async function loadRoutines(): Promise<Routine[]> {
  return db.routines.orderBy('name').toArray()
}

export async function addRoutine(name: string, exerciseIds: number[]): Promise<number> {
  return db.routines.add({ name: name.trim(), exerciseIds: dedupe(exerciseIds) })
}

export async function renameRoutine(id: number, name: string): Promise<void> {
  await db.routines.update(id, { name: name.trim() })
}

export async function removeRoutine(id: number): Promise<void> {
  await db.routines.delete(id)
}

/**
 * The movements of a logged session, in the order they were first trained.
 *
 * This is the whole authoring story: you have already typed your rotation into
 * the app several times over, so the fastest way to describe a training day is to
 * point at one you actually did.
 */
export function exerciseOrder(sets: SetEntry[]): number[] {
  const firstSeen = new Map<number, number>()
  for (const s of sets) {
    const at = s.id ?? Number.MAX_SAFE_INTEGER
    const seen = firstSeen.get(s.exerciseId)
    if (seen === undefined || at < seen) firstSeen.set(s.exerciseId, at)
  }
  return [...firstSeen.entries()].sort((a, b) => a[1] - b[1]).map(([id]) => id)
}

export async function saveSessionAsRoutine(workoutId: number, name: string): Promise<number> {
  const sets = await db.sets.where('workoutId').equals(workoutId).toArray()
  return addRoutine(name, exerciseOrder(sets))
}

/**
 * Which of a routine's movements still need adding to today's session.
 *
 * Applying a routine twice, or applying one that overlaps what you have already
 * started, must not produce the same exercise twice — order is preserved so the
 * session still reads the way the routine was written.
 */
export function missingFrom(routine: Routine, present: number[]): number[] {
  const already = new Set(present)
  return routine.exerciseIds.filter((id) => !already.has(id))
}

function dedupe(ids: number[]): number[] {
  return [...new Set(ids)]
}
