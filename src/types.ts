export type Muscle =
  | 'chest'
  | 'upper-back'
  | 'lats'
  | 'traps'
  | 'front-delts'
  | 'side-delts'
  | 'rear-delts'
  | 'biceps'
  | 'triceps'
  | 'forearms'
  | 'lower-back'
  | 'quads'
  | 'hamstrings'
  | 'glutes'
  | 'calves'
  | 'core'

export type Category = 'barbell' | 'dumbbell' | 'machine' | 'cable' | 'bodyweight'

export interface Exercise {
  id?: number
  name: string
  primaryMuscle: Muscle
  secondaryMuscles: Muscle[]
  category: Category
  isCustom: boolean
  /**
   * Set when this is a variation of another movement — a rope pushdown against
   * a V-bar one, a wide-grip pulldown against a narrow.
   *
   * A variation is a full exercise, not a tag on a set, because the load means
   * something different: 50 on the rope is not 50 on the bar, and one series
   * covering both hides every trend inside it. It carries the base's muscles so
   * volume and muscle balance still add up to one movement, while its own
   * chart, records and Coach advice stay separate. `name` already reads
   * "Triceps Pushdown (Rope)", so nothing that displays a name needs to know.
   */
  variantOf?: number
  /** Just the distinguishing part — "Rope", "Wide grip". */
  variantLabel?: string
  /**
   * Fraction of bodyweight this movement actually lifts, for `bodyweight`
   * exercises. A pull-up moves essentially all of you; a push-up moves about
   * two thirds; an inverted row rather less.
   *
   * Without it every bodyweight movement would be worth the same, which would
   * say a push-up is as hard as a pull-up. These are published estimates, not
   * measurements of you — a floor to build on, not a truth.
   */
  bodyweightFactor?: number
  /**
   * How long to rest after a set of this, in seconds.
   *
   * Learned, not configured: it starts as a guess from how much the movement
   * recruits, and adjusting the timer during a session overwrites it. A squat
   * needs three minutes and a lateral raise needs one, and nobody is going to
   * fill in a form saying so.
   */
  restSeconds?: number
  /**
   * A weight to aim at, as an estimated 1RM — "bench 100 kg" is a goal of 100.
   *
   * Stored on the exercise rather than in settings because that is what it is
   * about, and because it should survive a backup restore alongside the history
   * that gives it a date. Optional, and absent for almost every movement: a goal
   * on all sixty-three would be a chore, not a plan.
   */
  goalE1rm?: number
}

/**
 * A named day you train — Push, Pull, Legs — as an ordered list of movements.
 *
 * The app's only shortcut used to be "Repeat last workout", which copies the
 * session immediately before. On any rotation that is always the wrong day: after
 * a push day it offers you push again when you came in to pull. A routine says
 * which day you meant.
 *
 * Only the exercises are stored, not weights or sets. Those come from your last
 * session on each movement, which is fresher than anything a template could hold.
 */
export interface Routine {
  id?: number
  name: string
  /** Exercise ids, in the order you do them. */
  exerciseIds: number[]
}

/** A dated bodyweight reading. One per calendar day. */
export interface BodyWeight {
  /** "YYYY-MM-DD", the primary key. */
  date: string
  kg: number
}

/**
 * A place you train. Machines differ between gyms — the same effort can read
 * 57.5 on one cable stack and 31.25 on another — so the gym is recorded on the
 * session and loads are never converted between them.
 */
export interface Gym {
  id: number
  name: string
}

/** One gym session. `date` is a local calendar day, "YYYY-MM-DD". */
export interface Workout {
  id?: number
  date: string
  notes?: string
  /** `Gym.id`. Undefined on sessions logged before gyms existed. */
  gym?: number
}

/**
 * Whether a load on this equipment means the same thing at another gym.
 *
 * 70 kg on a barbell is 70 kg anywhere. A selectorised stack is a number on a
 * pin whose relationship to actual force depends on the pulley ratio and how
 * the manufacturer labelled the plates, so machine and cable loads are only
 * comparable against themselves at the same gym.
 */
export function isGymSpecific(category: Category): boolean {
  return category === 'machine' || category === 'cable'
}

export interface SetEntry {
  id?: number
  workoutId: number
  exerciseId: number
  setNumber: number
  reps: number
  /** Kilograms. Bodyweight moves may log 0. */
  weight: number
  rpe?: number
  isWarmup?: boolean
}

export const MUSCLE_LABELS: Record<Muscle, string> = {
  chest: 'Chest',
  'upper-back': 'Upper back',
  lats: 'Lats',
  traps: 'Traps',
  'front-delts': 'Front delts',
  'side-delts': 'Side delts',
  'rear-delts': 'Rear delts',
  biceps: 'Biceps',
  triceps: 'Triceps',
  'lower-back': 'Lower back',
  forearms: 'Forearms',
  quads: 'Quads',
  hamstrings: 'Hamstrings',
  glutes: 'Glutes',
  calves: 'Calves',
  core: 'Core',
}
