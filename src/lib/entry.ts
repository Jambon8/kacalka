import type { Category, Exercise, SetEntry } from '../types'

/**
 * The arithmetic behind fast set entry.
 *
 * Logging is the one thing this app does while you are standing in a gym with a
 * bar in your hands, and every keyboard it opens costs a set's worth of rest. So
 * the fields arrive filled in, and the adjustments you actually make — one more
 * rep, one notch heavier — are single taps. Typing stays possible; it stops being
 * required.
 */

/**
 * Where the steppers start when nothing has been logged on a movement yet.
 *
 * These are the smallest change most gyms can physically make: a 1.25 kg pair on
 * a barbell, fixed dumbbells that climb in 2s, a selectorised stack in 5s. They
 * are only a first guess — as soon as there is history, `weightStep` measures the
 * real thing.
 */
export const DEFAULT_STEPS: Record<Category, number> = {
  barbell: 2.5,
  dumbbell: 2,
  machine: 5,
  cable: 2.5,
  /** Added load on a belt or a dumbbell between the feet. */
  bodyweight: 1.25,
}

/**
 * Two readings closer together than this are the same weight, one of them
 * mistyped. Without the rule a single stray 57.2 for 57 would make every future
 * tap worth a fifth of a kilo — and merely *ignoring* the tiny gap is not enough,
 * because it leaves the next gap corrupted too: 52, 57, 57.2, 62 would report a
 * 4.8 kg stack.
 */
const MIN_STEP = 0.5

/**
 * The increment this movement actually moves in, learned from what you've lifted.
 *
 * A pin stack is whatever the manufacturer stamped on it — 5 kg at one gym,
 * 6.25 at another, 4.5 on an imperial machine sold in Europe — and no table of
 * category defaults can know that. The gaps between the distinct weights you
 * have used on a lift do know it.
 *
 * The most common gap wins, and ties go to the smaller one: a step that is too
 * small costs an extra tap, while one that is too large overshoots and forces
 * the keyboard open, so the cheap error is the one to prefer. With a single gap
 * in the history that gap *is* the evidence, and it is used — two sessions of
 * 100 then 120 on a leg press really do imply 20 kg jumps until a third weight
 * says otherwise.
 *
 * `weights` should be scoped to one gym for machines and cables, since a stack's
 * numbers mean nothing at another gym.
 */
export function weightStep(exercise: Exercise, weights: number[]): number {
  const settings: number[] = []
  for (const weight of [...new Set(weights)].sort((a, b) => a - b)) {
    const previous = settings[settings.length - 1]
    if (previous === undefined || weight - previous >= MIN_STEP) settings.push(weight)
  }

  const counts = new Map<number, number>()
  for (let i = 1; i < settings.length; i++) {
    // Two decimals: 26.25 → 31.25 is a clean 5, not 4.999999999999996.
    const gap = Math.round((settings[i] - settings[i - 1]) * 100) / 100
    counts.set(gap, (counts.get(gap) ?? 0) + 1)
  }

  let step: number | undefined
  let best = 0
  // Ascending, with a strict comparison, so an equal count keeps the smaller gap.
  for (const [gap, count] of [...counts.entries()].sort((a, b) => a[0] - b[0])) {
    if (count > best) {
      step = gap
      best = count
    }
  }
  return step ?? DEFAULT_STEPS[exercise.category]
}

export interface SetTarget {
  reps: number
  weight: number
  /** 'repeat' — your last set today. 'last-session' — how you opened last time. */
  source: 'repeat' | 'last-session'
}

/**
 * What to put in the fields for the set you are about to log.
 *
 * Once anything is logged today the answer is "the same again": weights hold
 * across a working set and reps usually do too, and if you have just moved up to
 * 60 kg then last session's 57 is the wrong number to offer, however well it
 * matches by set number. Only the first set of the day reaches back a session,
 * where opening with what you opened with last time is exactly right.
 *
 * The set-by-set comparison against last time is still worth showing — see
 * `matchingSet` — but as a target to read, not a value silently filled in.
 */
export function nextSetTarget(
  todaySets: SetEntry[],
  previousSets: SetEntry[],
): SetTarget | undefined {
  const last = todaySets[todaySets.length - 1]
  if (last) return { reps: last.reps, weight: last.weight, source: 'repeat' }

  const opener = previousSets[0]
  if (opener) return { reps: opener.reps, weight: opener.weight, source: 'last-session' }

  return undefined
}

/**
 * Last session's set in the same position, so set 3 is measured against set 3.
 *
 * Comparing a fourth set against last session's *best* set would report a
 * failure on every session that ran one set longer. Where last time was shorter,
 * its final set is the closest thing to a like-for-like: it was the one carrying
 * the same accumulated fatigue.
 *
 * `previousSets` must be in set order.
 */
export function matchingSet(previousSets: SetEntry[], position: number): SetEntry | undefined {
  if (previousSets.length === 0 || position < 1) return undefined
  return previousSets[position - 1] ?? previousSets[previousSets.length - 1]
}

/**
 * How long to rest, before the app has learned anything about this movement.
 *
 * Recruited mass sets the recovery cost, and the number of muscles a lift names
 * is the app's existing measure of that. A barbell compound gets three minutes;
 * anything else with helpers gets two; a single-muscle movement gets one, which
 * is all a cable lateral raise ever needs.
 *
 * Adjusting the timer overwrites this per exercise, so the guess only has to be
 * close enough to be worth adjusting from.
 */
export function restDefaultSeconds(exercise: Exercise): number {
  if (exercise.restSeconds) return exercise.restSeconds
  const compound = exercise.secondaryMuscles.length >= 2
  if (exercise.category === 'barbell') return compound ? 180 : 120
  return compound ? 120 : 90
}
