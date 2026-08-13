import { describe, expect, it } from 'vitest'
import type { BodyWeight, Exercise, SetEntry, Workout } from '../../types'
import {
  bodyweightFactor,
  bodyweightOn,
  bodyweightTrend,
  withEffectiveLoads,
} from '../bodyweight'
import { topE1rm, volume } from '../metrics'

function exercise(id: number, over: Partial<Exercise> = {}): Exercise {
  return {
    id,
    name: 'Pull-Up',
    primaryMuscle: 'lats',
    secondaryMuscles: [],
    category: 'bodyweight',
    isCustom: false,
    ...over,
  }
}

const WORKOUTS: Workout[] = [
  { id: 1, date: '2026-04-01' },
  { id: 2, date: '2026-06-01' },
  { id: 3, date: '2026-08-01' },
]

function set(workoutId: number, over: Partial<SetEntry> = {}): SetEntry {
  return { id: workoutId * 10, workoutId, exerciseId: 1, setNumber: 1, reps: 10, weight: 0, ...over }
}

describe('bodyweightOn', () => {
  const history: BodyWeight[] = [
    { date: '2026-06-01', kg: 74 },
    { date: '2026-07-01', kg: 75 },
  ]

  it('uses the most recent reading at or before the date', () => {
    expect(bodyweightOn(history, '2026-06-15')).toBe(74)
    expect(bodyweightOn(history, '2026-07-01')).toBe(75)
    expect(bodyweightOn(history, '2026-12-31')).toBe(75)
  })

  it('falls back to the first reading for sessions logged before it', () => {
    // The alternative is discarding every bodyweight set from before the day you
    // first thought to step on a scale.
    expect(bodyweightOn(history, '2026-01-01')).toBe(74)
  })

  it('is undefined only when nothing has ever been recorded', () => {
    expect(bodyweightOn([], '2026-06-01')).toBeUndefined()
  })
})

describe('bodyweightFactor', () => {
  it('defaults from the movement when nothing is set', () => {
    // Derived from segment masses: a pull-up lifts everything except the
    // forearms and hands holding the bar, which are 5% of body mass.
    expect(bodyweightFactor(exercise(1, { name: 'Pull-Up' }))).toBe(0.95)
    // Measured, from sources spanning 64–75%.
    expect(bodyweightFactor(exercise(1, { name: 'Push-Up' }))).toBe(0.68)
    // Both legs, which are what actually travel: 2 x 16.68%.
    expect(bodyweightFactor(exercise(1, { name: 'Hanging Leg Raise' }))).toBe(0.33)
  })

  it('is zero for isometrics, which reps and weight cannot describe', () => {
    expect(bodyweightFactor(exercise(1, { name: 'Plank' }))).toBe(0)
  })

  it('prefers an explicit factor over the built-in estimate', () => {
    expect(bodyweightFactor(exercise(1, { name: 'Pull-Up', bodyweightFactor: 0.9 }))).toBe(0.9)
  })

  it('is zero for anything that is not a bodyweight movement', () => {
    expect(bodyweightFactor(exercise(1, { name: 'Bench', category: 'barbell' }))).toBe(0)
  })
})

describe('withEffectiveLoads', () => {
  const history: BodyWeight[] = [{ date: '2026-08-10', kg: 74 }]

  it('turns a set of pull-ups from nothing into something', () => {
    const raw = [set(3)]
    expect(volume(raw)).toBe(0)
    expect(topE1rm(raw)).toBe(0)

    const [effective] = withEffectiveLoads(raw, [exercise(1)], WORKOUTS, history)
    expect(effective.weight).toBeCloseTo(70.3, 4) // 0.95 x 74
    expect(volume([effective])).toBeCloseTo(703, 4)
    expect(topE1rm([effective])).toBeGreaterThan(0)
  })

  it('adds a weighted belt on top of bodyweight', () => {
    const [effective] = withEffectiveLoads([set(3, { weight: 20 })], [exercise(1)], WORKOUTS, history)
    expect(effective.weight).toBeCloseTo(90.3, 4)
  })

  it('subtracts assistance but never below zero', () => {
    const [assisted] = withEffectiveLoads([set(3, { weight: -30 })], [exercise(1)], WORKOUTS, history)
    expect(assisted.weight).toBeCloseTo(40.3, 4)

    const [overAssisted] = withEffectiveLoads(
      [set(3, { weight: -200 })],
      [exercise(1)],
      WORKOUTS,
      history,
    )
    expect(overAssisted.weight).toBe(0)
  })

  it('scales by the movement, so a push-up is not a pull-up', () => {
    const pushup = exercise(1, { name: 'Push-Up', primaryMuscle: 'chest' })
    const [effective] = withEffectiveLoads([set(3)], [pushup], WORKOUTS, history)
    expect(effective.weight).toBeCloseTo(50.32, 2)
  })

  it('leaves loaded lifts and isometrics exactly as they were', () => {
    const barbell = exercise(1, { name: 'Bench', category: 'barbell' })
    const plank = exercise(2, { name: 'Plank' })
    const sets = [set(3, { weight: 100 }), set(3, { exerciseId: 2, id: 99 })]
    const out = withEffectiveLoads(sets, [barbell, plank], WORKOUTS, history)
    expect(out[0].weight).toBe(100)
    expect(out[1].weight).toBe(0)
  })

  it('changes nothing at all for someone who never records a weight', () => {
    const raw = [set(3), set(2, { weight: 50 })]
    expect(withEffectiveLoads(raw, [exercise(1)], WORKOUTS, [])).toBe(raw)
  })

  it('uses the weight in force at the time, not the latest one', () => {
    const gaining: BodyWeight[] = [
      { date: '2026-05-01', kg: 70 },
      { date: '2026-07-01', kg: 80 },
    ]
    const out = withEffectiveLoads([set(2), set(3)], [exercise(1)], WORKOUTS, gaining)
    expect(out[0].weight).toBeCloseTo(66.5, 4) // June session, before the July weigh-in
    expect(out[1].weight).toBeCloseTo(76, 4) // August session
  })
})

describe('bodyweightTrend', () => {
  it('reports the change and the span it covers', () => {
    const trend = bodyweightTrend([
      { date: '2026-06-01', kg: 74 },
      { date: '2026-07-01', kg: 76 },
    ])
    expect(trend.latest?.kg).toBe(76)
    expect(trend.changeKg).toBe(2)
    expect(trend.overDays).toBe(30)
  })

  it('has a latest but no change from a single weigh-in', () => {
    const trend = bodyweightTrend([{ date: '2026-08-10', kg: 74 }])
    expect(trend.latest?.kg).toBe(74)
    expect(trend.changeKg).toBeUndefined()
  })

  it('is empty when nothing is recorded', () => {
    expect(bodyweightTrend([])).toEqual({})
  })
})
