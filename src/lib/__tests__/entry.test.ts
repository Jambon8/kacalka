import { describe, expect, it } from 'vitest'
import type { Category, Exercise, SetEntry } from '../../types'
import {
  DEFAULT_STEPS,
  matchingSet,
  nextSetTarget,
  restDefaultSeconds,
  weightStep,
} from '../entry'

function exercise(over: Partial<Exercise> = {}): Exercise {
  return {
    id: 1,
    name: 'Lat Pulldown',
    primaryMuscle: 'lats',
    secondaryMuscles: [],
    category: 'cable',
    isCustom: false,
    ...over,
  }
}

function set(setNumber: number, reps: number, weight: number): SetEntry {
  return { id: setNumber, workoutId: 1, exerciseId: 1, setNumber, reps, weight }
}

describe('weightStep', () => {
  it('falls back to the equipment until there is history', () => {
    for (const category of Object.keys(DEFAULT_STEPS) as Category[]) {
      expect(weightStep(exercise({ category }), [])).toBe(DEFAULT_STEPS[category])
    }
    // A single weight gives no gap to learn from.
    expect(weightStep(exercise({ category: 'barbell' }), [100, 100, 100])).toBe(2.5)
  })

  it('learns the stack this machine actually moves in', () => {
    // Real numbers off a pin stack: nothing in a table of defaults would guess 6.25.
    expect(weightStep(exercise(), [25, 31.25, 37.5, 43.75])).toBe(6.25)
    expect(weightStep(exercise(), [52, 57, 62])).toBe(5)
  })

  it('takes the most common gap, not the largest', () => {
    // 100 → 120 once, then 2.5s: the 2.5 is the increment, the 20 was a jump.
    expect(weightStep(exercise({ category: 'barbell' }), [100, 120, 122.5, 125, 127.5])).toBe(2.5)
  })

  it('prefers the smaller gap when two are equally common', () => {
    // Costing an extra tap beats overshooting and forcing the keyboard open.
    expect(weightStep(exercise(), [20, 22, 27])).toBe(2)
  })

  it('ignores a mistyped fraction of a kilo', () => {
    // Without a floor, one stray 57.5 for 57 would make every tap worth half a kilo.
    expect(weightStep(exercise(), [52, 57, 57.2, 62])).toBe(5)
  })

  it('uses the one gap it has when that is all the evidence there is', () => {
    expect(weightStep(exercise({ category: 'machine' }), [100, 120])).toBe(20)
  })
})

describe('nextSetTarget', () => {
  const lastTime = [set(1, 8, 57), set(2, 8, 57), set(3, 6, 57)]

  it('opens with how you opened last time', () => {
    expect(nextSetTarget([], lastTime)).toEqual({ reps: 8, weight: 57, source: 'last-session' })
  })

  it('repeats your last set once anything is logged today', () => {
    // You moved up to 60 today, so last session's set 2 is the wrong number to
    // offer however well it matches by position.
    const today = [set(1, 8, 60)]
    expect(nextSetTarget(today, lastTime)).toEqual({ reps: 8, weight: 60, source: 'repeat' })
  })

  it('has nothing to suggest on a movement you have never done', () => {
    expect(nextSetTarget([], [])).toBeUndefined()
  })
})

describe('matchingSet', () => {
  const lastTime = [set(1, 8, 57), set(2, 8, 57), set(3, 6, 57)]

  it('compares set for set', () => {
    expect(matchingSet(lastTime, 3)?.reps).toBe(6)
  })

  it('uses the final set when last time was shorter', () => {
    // The alternative is reporting a failure on every session that runs one set
    // longer than the one before.
    expect(matchingSet(lastTime, 5)?.reps).toBe(6)
  })

  it('has nothing to compare against with no previous session', () => {
    expect(matchingSet([], 1)).toBeUndefined()
  })
})

describe('restDefaultSeconds', () => {
  it('gives a barbell compound three minutes', () => {
    const squat = exercise({
      category: 'barbell',
      secondaryMuscles: ['glutes', 'hamstrings', 'lower-back', 'core'],
    })
    expect(restDefaultSeconds(squat)).toBe(180)
  })

  it('gives a single-muscle movement one', () => {
    expect(restDefaultSeconds(exercise({ category: 'cable', secondaryMuscles: [] }))).toBe(90)
  })

  it('gives everything in between two', () => {
    const pulldown = exercise({ secondaryMuscles: ['biceps', 'upper-back'] })
    expect(restDefaultSeconds(pulldown)).toBe(120)
  })

  it('prefers what the timer has learned about this movement', () => {
    expect(restDefaultSeconds(exercise({ restSeconds: 240 }))).toBe(240)
  })
})
