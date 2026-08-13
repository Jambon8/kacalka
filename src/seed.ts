import type { Exercise } from './types'

/**
 * Seeded on first run. Deliberately covers each primary muscle across several
 * categories — the Coach's swap suggestions score candidates by "same primary
 * muscle, different category", so that spread is what makes swaps possible.
 *
 * Secondary muscles are load-bearing data, not decoration: each one earns half
 * credit toward that muscle's volume, so a wrong entry quietly distorts muscle
 * balance and the lagging-muscle advice. They were cross-checked against
 * free-exercise-db (public domain, 873 exercises) and corrected by anatomy where
 * that source is wrong or too coarse — it collapses all three deltoid heads into
 * "shoulders", and lists biceps as a secondary for dumbbell calf raises.
 *
 * The rule applied: a muscle is secondary if it contributes force to the
 * movement or holds a joint against load through it. Stabilisers that merely
 * brace isometrically are left out — counting calves for every squat would
 * inflate calf volume enough to hide genuine calf neglect, which is the one
 * thing muscle balance exists to catch.
 */
const seed: Omit<Exercise, 'id' | 'isCustom'>[] = [
  // chest
  { name: 'Barbell Bench Press', primaryMuscle: 'chest', secondaryMuscles: ['triceps', 'front-delts'], category: 'barbell' },
  { name: 'Incline Barbell Bench Press', primaryMuscle: 'chest', secondaryMuscles: ['front-delts', 'triceps'], category: 'barbell' },
  { name: 'Dumbbell Bench Press', primaryMuscle: 'chest', secondaryMuscles: ['triceps', 'front-delts'], category: 'dumbbell' },
  { name: 'Incline Dumbbell Press', primaryMuscle: 'chest', secondaryMuscles: ['front-delts', 'triceps'], category: 'dumbbell' },
  { name: 'Machine Chest Press', primaryMuscle: 'chest', secondaryMuscles: ['triceps', 'front-delts'], category: 'machine' },
  // A fly fixes the elbow, so the triceps do no work — the one press-adjacent
  // movement where leaving them out is the correction, not an omission.
  { name: 'Pec Deck', primaryMuscle: 'chest', secondaryMuscles: ['front-delts'], category: 'machine' },
  { name: 'Cable Fly', primaryMuscle: 'chest', secondaryMuscles: ['front-delts'], category: 'cable' },
  { name: 'Push-Up', primaryMuscle: 'chest', secondaryMuscles: ['triceps', 'front-delts', 'core'], category: 'bodyweight' },
  { name: 'Dip', primaryMuscle: 'chest', secondaryMuscles: ['triceps', 'front-delts'], category: 'bodyweight' },

  // back — lats
  { name: 'Pull-Up', primaryMuscle: 'lats', secondaryMuscles: ['biceps', 'upper-back', 'forearms', 'core'], category: 'bodyweight' },
  { name: 'Chin-Up', primaryMuscle: 'lats', secondaryMuscles: ['biceps', 'upper-back', 'forearms', 'core'], category: 'bodyweight' },
  { name: 'Lat Pulldown', primaryMuscle: 'lats', secondaryMuscles: ['biceps', 'upper-back', 'rear-delts', 'forearms'], category: 'cable' },
  // Elbows stay straight, so no biceps; the triceps' long head crosses the
  // shoulder and does assist extension.
  { name: 'Straight-Arm Pulldown', primaryMuscle: 'lats', secondaryMuscles: ['triceps', 'core'], category: 'cable' },

  // back — upper
  { name: 'Barbell Row', primaryMuscle: 'upper-back', secondaryMuscles: ['lats', 'biceps', 'rear-delts', 'traps', 'lower-back', 'forearms'], category: 'barbell' },
  { name: 'Pendlay Row', primaryMuscle: 'upper-back', secondaryMuscles: ['lats', 'biceps', 'traps', 'lower-back', 'forearms'], category: 'barbell' },
  // Supported at the torso, so the erectors are not holding the trunk up.
  { name: 'Dumbbell Row', primaryMuscle: 'upper-back', secondaryMuscles: ['lats', 'biceps', 'rear-delts', 'forearms'], category: 'dumbbell' },
  { name: 'Seated Cable Row', primaryMuscle: 'upper-back', secondaryMuscles: ['lats', 'biceps', 'rear-delts', 'forearms'], category: 'cable' },
  { name: 'Chest-Supported Row', primaryMuscle: 'upper-back', secondaryMuscles: ['lats', 'rear-delts', 'biceps', 'forearms'], category: 'machine' },
  { name: 'Inverted Row', primaryMuscle: 'upper-back', secondaryMuscles: ['lats', 'biceps', 'rear-delts', 'forearms', 'core'], category: 'bodyweight' },

  // traps & rear delts
  { name: 'Barbell Shrug', primaryMuscle: 'traps', secondaryMuscles: ['forearms', 'upper-back'], category: 'barbell' },
  { name: 'Dumbbell Shrug', primaryMuscle: 'traps', secondaryMuscles: ['forearms', 'upper-back'], category: 'dumbbell' },
  { name: 'Face Pull', primaryMuscle: 'rear-delts', secondaryMuscles: ['traps', 'upper-back'], category: 'cable' },

  // shoulders
  { name: 'Overhead Press', primaryMuscle: 'front-delts', secondaryMuscles: ['triceps', 'side-delts', 'traps', 'core'], category: 'barbell' },
  { name: 'Seated Dumbbell Shoulder Press', primaryMuscle: 'front-delts', secondaryMuscles: ['triceps', 'side-delts', 'traps'], category: 'dumbbell' },
  { name: 'Machine Shoulder Press', primaryMuscle: 'front-delts', secondaryMuscles: ['triceps', 'side-delts'], category: 'machine' },
  // Above about 90° the upper traps take over the scapular half of abduction.
  { name: 'Dumbbell Lateral Raise', primaryMuscle: 'side-delts', secondaryMuscles: ['traps'], category: 'dumbbell' },
  { name: 'Cable Lateral Raise', primaryMuscle: 'side-delts', secondaryMuscles: ['traps'], category: 'cable' },
  { name: 'Reverse Pec Deck', primaryMuscle: 'rear-delts', secondaryMuscles: ['upper-back', 'traps'], category: 'machine' },
  { name: 'Dumbbell Reverse Fly', primaryMuscle: 'rear-delts', secondaryMuscles: ['upper-back', 'traps'], category: 'dumbbell' },

  // arms
  { name: 'Barbell Curl', primaryMuscle: 'biceps', secondaryMuscles: ['forearms'], category: 'barbell' },
  { name: 'Dumbbell Curl', primaryMuscle: 'biceps', secondaryMuscles: ['forearms'], category: 'dumbbell' },
  { name: 'Hammer Curl', primaryMuscle: 'biceps', secondaryMuscles: ['forearms'], category: 'dumbbell' },
  { name: 'Cable Curl', primaryMuscle: 'biceps', secondaryMuscles: ['forearms'], category: 'cable' },
  { name: 'Preacher Curl', primaryMuscle: 'biceps', secondaryMuscles: ['forearms'], category: 'machine' },
  { name: 'Close-Grip Bench Press', primaryMuscle: 'triceps', secondaryMuscles: ['chest', 'front-delts'], category: 'barbell' },
  { name: 'Skull Crusher', primaryMuscle: 'triceps', secondaryMuscles: [], category: 'barbell' },
  { name: 'Triceps Pushdown', primaryMuscle: 'triceps', secondaryMuscles: [], category: 'cable' },
  { name: 'Overhead Cable Extension', primaryMuscle: 'triceps', secondaryMuscles: ['core'], category: 'cable' },
  { name: 'Wrist Curl', primaryMuscle: 'forearms', secondaryMuscles: [], category: 'dumbbell' },

  // quads
  { name: 'Back Squat', primaryMuscle: 'quads', secondaryMuscles: ['glutes', 'hamstrings', 'lower-back', 'core'], category: 'barbell' },
  // The front rack is held by the upper back for the length of every set.
  { name: 'Front Squat', primaryMuscle: 'quads', secondaryMuscles: ['glutes', 'hamstrings', 'upper-back', 'lower-back', 'core'], category: 'barbell' },
  { name: 'Leg Press', primaryMuscle: 'quads', secondaryMuscles: ['glutes', 'hamstrings'], category: 'machine' },
  { name: 'Hack Squat', primaryMuscle: 'quads', secondaryMuscles: ['glutes', 'hamstrings'], category: 'machine' },
  { name: 'Leg Extension', primaryMuscle: 'quads', secondaryMuscles: [], category: 'machine' },
  { name: 'Bulgarian Split Squat', primaryMuscle: 'quads', secondaryMuscles: ['glutes', 'hamstrings', 'core'], category: 'dumbbell' },
  { name: 'Walking Lunge', primaryMuscle: 'quads', secondaryMuscles: ['glutes', 'hamstrings', 'core'], category: 'dumbbell' },
  { name: 'Goblet Squat', primaryMuscle: 'quads', secondaryMuscles: ['glutes', 'hamstrings', 'core'], category: 'dumbbell' },

  // posterior chain
  { name: 'Deadlift', primaryMuscle: 'hamstrings', secondaryMuscles: ['glutes', 'lower-back', 'quads', 'traps', 'upper-back', 'lats', 'forearms'], category: 'barbell' },
  { name: 'Romanian Deadlift', primaryMuscle: 'hamstrings', secondaryMuscles: ['glutes', 'lower-back', 'upper-back', 'forearms'], category: 'barbell' },
  { name: 'Dumbbell Romanian Deadlift', primaryMuscle: 'hamstrings', secondaryMuscles: ['glutes', 'lower-back', 'forearms'], category: 'dumbbell' },
  // The gastrocnemius crosses the knee, so it genuinely assists knee flexion.
  { name: 'Lying Leg Curl', primaryMuscle: 'hamstrings', secondaryMuscles: ['calves'], category: 'machine' },
  { name: 'Seated Leg Curl', primaryMuscle: 'hamstrings', secondaryMuscles: ['calves'], category: 'machine' },
  { name: 'Nordic Curl', primaryMuscle: 'hamstrings', secondaryMuscles: ['glutes', 'calves', 'core'], category: 'bodyweight' },
  { name: 'Hip Thrust', primaryMuscle: 'glutes', secondaryMuscles: ['hamstrings', 'quads'], category: 'barbell' },
  { name: 'Cable Kickback', primaryMuscle: 'glutes', secondaryMuscles: ['hamstrings'], category: 'cable' },
  { name: 'Glute Bridge', primaryMuscle: 'glutes', secondaryMuscles: ['hamstrings', 'core'], category: 'bodyweight' },

  // calves & core
  { name: 'Standing Calf Raise', primaryMuscle: 'calves', secondaryMuscles: [], category: 'machine' },
  { name: 'Seated Calf Raise', primaryMuscle: 'calves', secondaryMuscles: [], category: 'machine' },
  { name: 'Dumbbell Calf Raise', primaryMuscle: 'calves', secondaryMuscles: ['forearms'], category: 'dumbbell' },
  { name: 'Plank', primaryMuscle: 'core', secondaryMuscles: ['front-delts', 'glutes'], category: 'bodyweight' },
  { name: 'Hanging Leg Raise', primaryMuscle: 'core', secondaryMuscles: ['forearms', 'lats'], category: 'bodyweight' },
  /*
   * The captain's chair is a different exercise, not a synonym. Hanging from a
   * bar, the grip and the lats hold you there — on forearm pads they hold
   * nothing, and crediting them would inflate forearm volume for work the
   * forearms didn't do. Same legs, so the same share of bodyweight.
   */
  { name: "Captain's Chair Leg Raise", primaryMuscle: 'core', secondaryMuscles: [], category: 'bodyweight' },
  { name: 'Cable Crunch', primaryMuscle: 'core', secondaryMuscles: [], category: 'cable' },
  { name: 'Ab Wheel Rollout', primaryMuscle: 'core', secondaryMuscles: ['lats', 'front-delts', 'lower-back'], category: 'bodyweight' },
]

export const SEED_EXERCISES: Omit<Exercise, 'id'>[] = seed.map((e) => ({
  ...e,
  isCustom: false,
}))
