import { db } from '../db'
import type { BodyWeight, Exercise, SetEntry, Workout } from '../types'

/**
 * Bodyweight movements, made measurable.
 *
 * A set of ten pull-ups used to be reps × 0 kg: no volume, no estimated 1RM, no
 * record it could ever set, and invisible to every Coach detector. The fix needs
 * two things the app didn't have — what you weigh, and how much of you a given
 * movement actually lifts.
 *
 * The `weight` on a bodyweight set keeps its original meaning: *added* load. Zero
 * for a plain pull-up, 20 for a weighted dip, and a negative number for assisted
 * work. Nothing that displays a logged weight needs to change; only the analysis
 * substitutes an effective load.
 */

/**
 * Share of bodyweight each seeded movement lifts.
 *
 * Two kinds of number live here, and the difference matters.
 *
 * The hanging and knee-fixed movements are *derived* from measured segment
 * masses (Plagenhoef, Evans & Abdelnour 1983 — water immersion on 135 subjects;
 * men's means): hand 0.65%, forearm 1.87%, foot 1.43%, shank 4.75%, thigh 10.5%
 * of body mass. Whatever is anchored isn't being lifted, so:
 *
 *   pull-up / chin-up / dip   100% − both forearms and hands (5.0%)  ≈ 0.95
 *   hanging leg raise         both whole legs (2 × 16.68%)           ≈ 0.33
 *   nordic curl               100% − both shanks and feet (12.4%)    ≈ 0.88
 *
 * The floor-supported movements are *measured*, and the sources disagree: a
 * force-plate study puts a standard push-up at 64% of bodyweight, while a study
 * weighing 28 trained men on scales found 69% at the top and 75% at the bottom.
 * 0.68 sits between them; pretending to more precision than that would be
 * dishonest.
 *
 * Two are frank estimates — the glute bridge and the ab rollout share load
 * between two contact points in a way nobody appears to have measured. They are
 * marked below and editable per exercise, like all of these.
 *
 * Isometrics are 0 on purpose. A plank has no reps and no distance; rep × weight
 * is the wrong model for it, and inventing a number would be worse than leaving
 * it uncounted.
 */
export const DEFAULT_BODYWEIGHT_FACTORS: Record<string, number> = {
  // Derived from segment masses — everything but the forearms and hands.
  'Pull-Up': 0.95,
  'Chin-Up': 0.95,
  Dip: 0.95,
  // Derived: everything above the knees.
  'Nordic Curl': 0.88,
  // Derived: both legs, which are what actually travel. The same on a bar or in
  // a captain's chair — the difference between them is what holds you up, not
  // what you lift.
  'Hanging Leg Raise': 0.33,
  "Captain's Chair Leg Raise": 0.33,
  // Measured, sources spanning 64–75%.
  'Push-Up': 0.68,
  // Measured but strongly angle-dependent — the more horizontal you hang, the
  // closer to bodyweight it gets. 0.6 suits a bar at roughly hip height.
  'Inverted Row': 0.6,
  // Estimates. Load is split between shoulders and feet (bridge) or hands and
  // knees (rollout), and no measurement of the split turned up.
  'Glute Bridge': 0.27,
  'Ab Wheel Rollout': 0.45,
  Plank: 0,
}

/** Falls back to the whole of you, which is right for most hanging movements. */
export function bodyweightFactor(exercise: Exercise): number {
  if (exercise.category !== 'bodyweight') return 0
  return exercise.bodyweightFactor ?? DEFAULT_BODYWEIGHT_FACTORS[exercise.name] ?? 1
}

export async function loadBodyweights(): Promise<BodyWeight[]> {
  return db.bodyweights.orderBy('date').toArray()
}

export async function recordBodyweight(date: string, kg: number): Promise<void> {
  await db.bodyweights.put({ date, kg })
}

export async function removeBodyweight(date: string): Promise<void> {
  await db.bodyweights.delete(date)
}

/**
 * What you weighed on `date`, from a list sorted oldest first.
 *
 * The most recent reading at or before the date, because that is the last thing
 * actually known. Sessions *before* your first weigh-in fall back to that first
 * reading: the alternative is discarding every bodyweight set you logged before
 * you thought to record a number, and a slightly stale weight is far closer to
 * the truth than zero. Undefined only when nothing has ever been recorded.
 */
export function bodyweightOn(history: BodyWeight[], date: string): number | undefined {
  if (history.length === 0) return undefined
  let match: BodyWeight | undefined
  for (const entry of history) {
    if (entry.date > date) break
    match = entry
  }
  return (match ?? history[0]).kg
}

/**
 * Rewrites bodyweight sets so their `weight` is what was actually lifted.
 *
 * Applied where analysis begins, so every metric downstream — volume, e1RM,
 * records, muscle balance, the Coach — needs no knowledge of bodyweight at all.
 * Screens that show a *logged* weight keep using the raw sets: the Log screen
 * must still read "+20", not "94".
 *
 * With no bodyweight recorded this returns the sets untouched, so the app
 * behaves exactly as it did for anyone who never enters one.
 */
export function withEffectiveLoads(
  sets: SetEntry[],
  exercises: Exercise[],
  workouts: Workout[],
  history: BodyWeight[],
): SetEntry[] {
  if (history.length === 0) return sets

  const byId = new Map(exercises.map((e) => [e.id!, e]))
  const dateOf = new Map(workouts.map((w) => [w.id!, w.date]))
  const factors = new Map<number, number>()

  return sets.map((s) => {
    const exercise = byId.get(s.exerciseId)
    if (!exercise || exercise.category !== 'bodyweight') return s

    let factor = factors.get(s.exerciseId)
    if (factor === undefined) {
      factor = bodyweightFactor(exercise)
      factors.set(s.exerciseId, factor)
    }
    if (factor === 0) return s

    const date = dateOf.get(s.workoutId)
    const kg = date ? bodyweightOn(history, date) : undefined
    if (kg === undefined) return s

    // Assisted work logs negative added load, so this can legitimately shrink;
    // it must never go below zero or the set would count against you.
    return { ...s, weight: Math.max(0, factor * kg + s.weight) }
  })
}

export interface BodyweightTrend {
  latest?: BodyWeight
  /** Change over the window, kg — undefined when there is nothing to compare. */
  changeKg?: number
  /** Days the change is measured over. */
  overDays?: number
}

export function bodyweightTrend(history: BodyWeight[], days = 90): BodyweightTrend {
  const latest = history[history.length - 1]
  if (!latest) return {}

  const cutoff = new Date(`${latest.date}T12:00:00`)
  cutoff.setDate(cutoff.getDate() - days)
  const iso = cutoff.toISOString().slice(0, 10)
  const earlier = history.filter((h) => h.date >= iso && h.date < latest.date)
  const from = earlier[0] ?? history.find((h) => h.date < latest.date)
  if (!from) return { latest }

  const spanDays = Math.round(
    (new Date(`${latest.date}T12:00:00`).getTime() - new Date(`${from.date}T12:00:00`).getTime()) /
      86_400_000,
  )
  return { latest, changeKg: latest.kg - from.kg, overDays: spanDays }
}
