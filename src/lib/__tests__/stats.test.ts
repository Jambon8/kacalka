import { describe, expect, it } from 'vitest'
import type { Exercise, SetEntry, Workout } from '../../types'
import { e1rm, isoDate } from '../metrics'
import {
  bestE1rmBefore,
  calendarHeatmap,
  consistency,
  exerciseSeries,
  gymHistory,
  loggedWeeks,
  muscleBalance,
  muscleCredits,
  personalRecords,
  relativeWeeklyWork,
  trainedExercises,
  weekStart,
  weeklyVolume,
  type Dataset,
} from '../stats'

const EXERCISE = 1

function workout(id: number, date: string): Workout {
  return { id, date }
}

function set(overrides: Partial<SetEntry> & { workoutId: number }): SetEntry {
  return {
    id: overrides.workoutId * 100 + (overrides.setNumber ?? 1),
    exerciseId: EXERCISE,
    setNumber: 1,
    reps: 5,
    weight: 100,
    ...overrides,
  }
}

describe('exerciseSeries', () => {
  it('sorts sessions chronologically regardless of input order', () => {
    const data: Dataset = {
      workouts: [workout(1, '2024-01-10'), workout(2, '2024-01-05'), workout(3, '2024-01-08')],
      sets: [
        set({ workoutId: 1 }),
        set({ workoutId: 2 }),
        set({ workoutId: 3 }),
      ],
    }
    expect(exerciseSeries(data, EXERCISE).map((p) => p.date)).toEqual([
      '2024-01-05',
      '2024-01-08',
      '2024-01-10',
    ])
  })

  it('drops days that contain only warm-up sets', () => {
    const data: Dataset = {
      workouts: [workout(1, '2024-01-01'), workout(2, '2024-01-02')],
      sets: [
        set({ workoutId: 1, isWarmup: true }),
        set({ workoutId: 2, isWarmup: false }),
      ],
    }
    expect(exerciseSeries(data, EXERCISE).map((p) => p.date)).toEqual(['2024-01-02'])
  })
})

describe('bestE1rmBefore', () => {
  it('only counts sessions strictly before the given date', () => {
    const data: Dataset = {
      workouts: [workout(1, '2024-01-01'), workout(2, '2024-01-10')],
      sets: [
        set({ workoutId: 1, reps: 5, weight: 100 }), // earlier, smaller e1RM
        set({ workoutId: 2, reps: 5, weight: 500 }), // same day as the query date, much bigger
      ],
    }
    // Querying exactly on the later session's date must not see that session's own e1RM.
    const result = bestE1rmBefore(data, EXERCISE, '2024-01-10')
    expect(result).toBeCloseTo(100 * (1 + 5 / 30))
  })

  it('returns 0 when there is no earlier session', () => {
    const data: Dataset = {
      workouts: [workout(1, '2024-01-10')],
      sets: [set({ workoutId: 1 })],
    }
    expect(bestE1rmBefore(data, EXERCISE, '2024-01-10')).toBe(0)
    expect(bestE1rmBefore(data, EXERCISE, '2024-01-01')).toBe(0)
  })
})

describe('weekStart', () => {
  it('returns the Monday of the containing week for any weekday', () => {
    expect(weekStart('2024-01-08')).toBe('2024-01-08') // Monday itself
    expect(weekStart('2024-01-10')).toBe('2024-01-08') // Wednesday
    expect(weekStart('2024-01-14')).toBe('2024-01-08') // Sunday, same week as the Monday before it
    expect(weekStart('2024-01-15')).toBe('2024-01-15') // next Monday
  })
})

describe('weeklyVolume', () => {
  it('includes weeks with zero volume and returns exactly the requested count', () => {
    const data: Dataset = {
      workouts: [workout(1, '2024-01-08')], // a Monday, volume only in that week
      sets: [set({ workoutId: 1, reps: 5, weight: 100 })],
    }
    const today = new Date(2024, 0, 22) // Monday 2024-01-22
    const result = weeklyVolume(data, 4, today)

    expect(result).toHaveLength(4)
    expect(result.map((w) => w.week)).toEqual(['2024-01-01', '2024-01-08', '2024-01-15', '2024-01-22'])
    expect(result.find((w) => w.week === '2024-01-08')?.volume).toBe(500)
    // Gaps are the point of the chart: weeks with nothing logged still appear, at 0.
    expect(result.find((w) => w.week === '2024-01-01')?.volume).toBe(0)
    expect(result.find((w) => w.week === '2024-01-15')?.volume).toBe(0)
  })

  it('can be narrowed to one gym, so two weeks are comparable', () => {
    const data: Dataset = {
      workouts: [
        { id: 1, date: '2024-01-08', gym: 1 },
        { id: 2, date: '2024-01-15', gym: 2 },
      ],
      sets: [
        set({ workoutId: 1, reps: 10, weight: 65 }),
        set({ workoutId: 2, reps: 10, weight: 33.75 }),
      ],
    }
    const today = new Date(2024, 0, 15)
    const first = weeklyVolume(data, 2, today, 1)
    expect(first.map((w) => w.volume)).toEqual([650, 0])
    const second = weeklyVolume(data, 2, today, 2)
    expect(second.map((w) => w.volume)).toEqual([0, 337.5])
  })
})

/*
 * The defect this function exists for: the same effort on the same movement,
 * one week at each gym, where one stack is labelled roughly half the other.
 */
describe('relativeWeeklyWork', () => {
  const CABLE: Exercise = {
    id: 1,
    name: 'Triceps Pushdown',
    primaryMuscle: 'triceps',
    secondaryMuscles: [],
    category: 'cable',
    isCustom: false,
  }

  const twoGyms: Dataset = {
    workouts: [
      { id: 1, date: '2024-01-08', gym: 1 },
      { id: 2, date: '2024-01-15', gym: 2 },
    ],
    sets: [
      set({ workoutId: 1, reps: 10, weight: 65 }),
      set({ workoutId: 2, reps: 10, weight: 33.75 }),
    ],
  }

  it('reads two identical weeks at different gyms identically', () => {
    const weeks = relativeWeeklyWork(twoGyms, [CABLE], 2, new Date(2024, 0, 15))
    expect(weeks[0].work).toBeCloseTo(10, 6)
    expect(weeks[1].work).toBeCloseTo(10, 6)
    // Which is exactly what raw kilograms cannot do: 650 against 337.5, a 48%
    // "drop" that the deload detector used to believe.
    const kg = weeklyVolume(twoGyms, 2, new Date(2024, 0, 15))
    expect(kg[1].volume / kg[0].volume).toBeLessThan(0.55)
  })

  it('still sees a genuinely lighter week', () => {
    const lighter: Dataset = {
      workouts: [
        { id: 1, date: '2024-01-08', gym: 1 },
        { id: 2, date: '2024-01-15', gym: 1 },
      ],
      sets: [
        set({ workoutId: 1, reps: 10, weight: 60 }),
        set({ workoutId: 2, reps: 5, weight: 60 }),
      ],
    }
    const weeks = relativeWeeklyWork(lighter, [CABLE], 2, new Date(2024, 0, 15))
    expect(weeks[1].work).toBeCloseTo(weeks[0].work / 2, 6)
  })

  it('pools free weights, which mean the same thing anywhere', () => {
    const barbell: Exercise = { ...CABLE, name: 'Back Squat', category: 'barbell' }
    const weeks = relativeWeeklyWork(
      {
        workouts: [
          { id: 1, date: '2024-01-08', gym: 1 },
          { id: 2, date: '2024-01-15', gym: 2 },
        ],
        sets: [
          set({ workoutId: 1, reps: 5, weight: 100 }),
          set({ workoutId: 2, reps: 5, weight: 120 }),
        ],
      },
      [barbell],
      2,
      new Date(2024, 0, 15),
    )
    // One median across both gyms (110), so the heavier week scores higher —
    // going to another gym does not reset a barbell.
    expect(weeks[1].work).toBeGreaterThan(weeks[0].work)
  })

  it('counts reps when there is no load to compare', () => {
    const plank: Exercise = { ...CABLE, name: 'Plank', category: 'bodyweight' }
    const weeks = relativeWeeklyWork(
      {
        workouts: [{ id: 1, date: '2024-01-08' }],
        sets: [set({ workoutId: 1, reps: 12, weight: 0 })],
      },
      [plank],
      1,
      new Date(2024, 0, 8),
    )
    expect(weeks[0].work).toBe(12)
  })
})

describe('consistency', () => {
  it('does not let an as-yet-untrained current week break the streak', () => {
    const data: Dataset = {
      workouts: [
        workout(1, '2024-01-01'), // Monday, week of Jan 1
        workout(2, '2024-01-08'), // Monday, week of Jan 8
        workout(3, '2024-01-15'), // Monday, week of Jan 15 (last full week)
        // No session yet in the week of Jan 22.
      ],
      sets: [set({ workoutId: 1 }), set({ workoutId: 2 }), set({ workoutId: 3 })],
    }
    // "Today" is the Wednesday of the current, still-untrained week.
    const today = new Date(2024, 0, 24)
    expect(consistency(data, today).weekStreak).toBe(3)
  })

  it('breaks the streak once a week is fully skipped', () => {
    const data: Dataset = {
      workouts: [
        workout(1, '2024-01-01'), // trained
        // week of Jan 8 skipped entirely
        workout(2, '2024-01-15'),
      ],
      sets: [set({ workoutId: 1 }), set({ workoutId: 2 })],
    }
    const today = new Date(2024, 0, 17)
    expect(consistency(data, today).weekStreak).toBe(1)
  })

  it('counts reps rather than kilograms, and ignores warm-ups', () => {
    const data: Dataset = {
      workouts: [workout(1, '2024-01-01'), workout(2, '2024-01-08')],
      sets: [
        set({ workoutId: 1, reps: 8, weight: 65 }),
        // The identical movement, logged at a gym whose stack is labelled lighter.
        set({ workoutId: 2, reps: 8, weight: 33.75 }),
        set({ workoutId: 2, setNumber: 2, reps: 10, weight: 20, isWarmup: true }),
      ],
    }
    // Two comparable sets of work read as 16 reps, where kilograms would have
    // called the second week half the first.
    expect(consistency(data, new Date(2024, 0, 10)).totalReps).toBe(16)
  })
})

describe('loggedWeeks', () => {
  it('spans the first logged session to the current week, inclusive', () => {
    const data: Dataset = {
      workouts: [workout(1, '2024-01-03'), workout(2, '2024-01-20')],
      sets: [set({ workoutId: 1 }), set({ workoutId: 2 })],
    }
    // Weeks of Jan 1, Jan 8, Jan 15, Jan 22 — four, counting the current one.
    expect(loggedWeeks(data, new Date(2024, 0, 24))).toBe(4)
  })

  it('ignores workouts with no sets, and never returns less than one week', () => {
    const data: Dataset = {
      workouts: [workout(1, '2023-06-01'), workout(2, '2024-01-24')],
      sets: [set({ workoutId: 2 })],
    }
    expect(loggedWeeks(data, new Date(2024, 0, 24))).toBe(1)
    expect(loggedWeeks({ workouts: [], sets: [] }, new Date(2024, 0, 24))).toBe(1)
  })
})

describe('muscleBalance', () => {
  const exercises: Exercise[] = [
    { id: 1, name: 'Bench', primaryMuscle: 'chest', secondaryMuscles: [], category: 'barbell', isCustom: false },
    { id: 2, name: 'Squat', primaryMuscle: 'quads', secondaryMuscles: [], category: 'barbell', isCustom: false },
    { id: 3, name: 'Curl', primaryMuscle: 'biceps', secondaryMuscles: [], category: 'dumbbell', isCustom: false },
  ]

  it('only includes muscles trained at some point, sorted descending by volume, flagging laggers', () => {
    const data: Dataset = {
      workouts: [
        workout(1, '2024-01-20'), // inside the 4-week window ending 2024-01-22
        workout(2, '2024-01-20'),
        workout(3, '2023-10-01'), // biceps trained once, long before the window
      ],
      sets: [
        // chest: 5 * 100 = 500 volume, inside window
        set({ workoutId: 1, exerciseId: 1, reps: 5, weight: 100 }),
        // quads: 5 * 40 = 200 volume, inside window
        set({ workoutId: 2, exerciseId: 2, reps: 5, weight: 40 }),
        // biceps: trained ever, but not inside the window -> 0 volume in the report
        set({ workoutId: 3, exerciseId: 3, reps: 5, weight: 20 }),
      ],
    }
    const today = new Date(2024, 0, 22) // Monday
    const result = muscleBalance(data, exercises, 4, 0.5, today)

    // biceps appears (trained at some point) even though it has 0 volume in-window.
    expect(result.map((r) => r.muscle)).toEqual(['chest', 'quads', 'biceps'])
    expect(result.map((r) => r.volume)).toEqual([500, 200, 0])

    // median of [0, 200, 500] is 200; lagging threshold is 200 * 0.5 = 100.
    expect(result.find((r) => r.muscle === 'chest')?.lagging).toBe(false)
    expect(result.find((r) => r.muscle === 'quads')?.lagging).toBe(false)
    expect(result.find((r) => r.muscle === 'biceps')?.lagging).toBe(true)
  })

  it('excludes muscles that have never been trained', () => {
    const data: Dataset = {
      workouts: [workout(1, '2024-01-20')],
      sets: [set({ workoutId: 1, exerciseId: 1, reps: 5, weight: 100 })],
    }
    const result = muscleBalance(data, exercises, 4, 0.5, new Date(2024, 0, 22))
    expect(result.map((r) => r.muscle)).toEqual(['chest'])
  })
})

describe('calendarHeatmap', () => {
  it('returns weeks * 7 days with levels relative to the median session volume', () => {
    const data: Dataset = {
      workouts: [
        workout(1, '2024-01-15'), // Monday: typical session
        workout(2, '2024-01-16'), // Tuesday: typical session
        workout(3, '2024-01-17'), // Wednesday: a much bigger session
      ],
      sets: [
        set({ workoutId: 1, reps: 5, weight: 100 }), // 500
        set({ workoutId: 2, reps: 5, weight: 100 }), // 500
        set({ workoutId: 3, reps: 10, weight: 200 }), // 2000, well above median
      ],
    }
    const today = new Date(2024, 0, 22) // Monday, so the window ends on the week containing it
    const weeks = 2
    const result = calendarHeatmap(data, weeks, today)

    expect(result).toHaveLength(weeks * 7)

    const byDate = new Map(result.map((d) => [d.date, d]))
    // Median of [500, 500, 2000] is 500, so a 500-volume day sits right at "typical".
    expect(byDate.get('2024-01-15')?.level).toBe(2)
    // A day well above typical (2000 >= 500 * 1.25) tops out at level 3.
    expect(byDate.get('2024-01-17')?.level).toBe(3)
    // An untrained day is level 0.
    expect(byDate.get('2024-01-18')?.level).toBe(0)
    expect(byDate.get('2024-01-18')?.volume).toBe(0)
  })
})

describe('trainedExercises', () => {
  it('lists exercises with at least one working set, most recently trained first', () => {
    const data: Dataset = {
      workouts: [workout(1, '2024-01-05'), workout(2, '2024-01-10')],
      sets: [
        set({ workoutId: 1, exerciseId: 1 }),
        set({ workoutId: 2, exerciseId: 2 }),
        set({ workoutId: 1, exerciseId: 3, isWarmup: true }), // warm-up only, must not count
      ],
    }
    expect(trainedExercises(data)).toEqual([
      { exerciseId: 2, last: '2024-01-10' },
      { exerciseId: 1, last: '2024-01-05' },
    ])
  })
})

describe('gym scoping', () => {
  /*
   * The case this exists for: a cable stack that reads 60 at one gym and 30 at
   * the other for the same effort. Pooled, that is a 50% collapse; scoped, both
   * gyms show a lift going up.
   */
  const twoGyms: Dataset = {
    workouts: [
      { id: 1, date: '2024-01-01', gym: 1 },
      { id: 2, date: '2024-01-08', gym: 1 },
      { id: 3, date: '2024-01-15', gym: 2 },
      { id: 4, date: '2024-01-22', gym: 2 },
    ],
    sets: [
      set({ workoutId: 1, weight: 60, reps: 10 }),
      set({ workoutId: 2, weight: 62.5, reps: 10 }),
      set({ workoutId: 3, weight: 30, reps: 10 }),
      set({ workoutId: 4, weight: 32.5, reps: 10 }),
    ],
  }

  it('pooling two gyms invents a collapse that never happened', () => {
    const pooled = exerciseSeries(twoGyms, EXERCISE)
    expect(pooled).toHaveLength(4)
    expect(pooled[2].e1rm).toBeLessThan(pooled[1].e1rm / 1.9)
  })

  it('scoped to one gym, the same data is a steady climb', () => {
    for (const gym of [1, 2]) {
      const series = exerciseSeries(twoGyms, EXERCISE, gym)
      expect(series).toHaveLength(2)
      expect(series[1].e1rm).toBeGreaterThan(series[0].e1rm)
    }
  })

  it('scopes personal records so one gym cannot hold the other s record', () => {
    expect(personalRecords(twoGyms, EXERCISE, 2).heaviest?.weight).toBe(32.5)
    expect(personalRecords(twoGyms, EXERCISE, 1).heaviest?.weight).toBe(62.5)
    expect(personalRecords(twoGyms, EXERCISE).heaviest?.weight).toBe(62.5)
  })

  it('scopes bestE1rmBefore to the gym asked for', () => {
    expect(bestE1rmBefore(twoGyms, EXERCISE, '2024-01-22', 2)).toBe(e1rm(30, 10))
    expect(bestE1rmBefore(twoGyms, EXERCISE, '2024-01-22', 1)).toBe(e1rm(62.5, 10))
  })

  it('reports gyms most recently trained first, with session counts', () => {
    expect(gymHistory(twoGyms, EXERCISE)).toEqual([
      { gym: 2, sessions: 2, last: '2024-01-22' },
      { gym: 1, sessions: 2, last: '2024-01-08' },
    ])
  })

  it('leaves sessions with no gym alone', () => {
    const noGym: Dataset = {
      workouts: [{ id: 1, date: '2024-01-01' }, { id: 2, date: '2024-01-08' }],
      sets: [set({ workoutId: 1 }), set({ workoutId: 2 })],
    }
    expect(exerciseSeries(noGym, EXERCISE)).toHaveLength(2)
    expect(gymHistory(noGym, EXERCISE)).toEqual([
      { gym: undefined, sessions: 2, last: '2024-01-08' },
    ])
  })
})

describe('secondary muscles', () => {
  /*
   * Half credit for indirect work, and the reason it matters: before this, a
   * bench press credited chest and nothing else, so triceps and front delts read
   * as neglected no matter how much pressing you did.
   */
  const bench: Exercise = {
    id: 1,
    name: 'Bench',
    primaryMuscle: 'chest',
    secondaryMuscles: ['triceps', 'front-delts'],
    category: 'barbell',
    isCustom: false,
  }

  const data: Dataset = {
    workouts: [{ id: 1, date: isoDate(new Date()) }],
    sets: [set({ workoutId: 1, reps: 10, weight: 100 })],
  }

  it('gives the primary full credit and each secondary half', () => {
    expect(muscleCredits(bench)).toEqual([
      ['chest', 1],
      ['triceps', 0.5],
      ['front-delts', 0.5],
    ])
  })

  it('never double-counts a muscle listed as both primary and secondary', () => {
    const sloppy = { ...bench, secondaryMuscles: ['chest' as const, 'triceps' as const] }
    expect(muscleCredits(sloppy)).toEqual([
      ['chest', 1],
      ['triceps', 0.5],
    ])
  })

  it('credits the assisting muscles of a single set of bench press', () => {
    const balance = muscleBalance(data, [bench])
    const byMuscle = new Map(balance.map((b) => [b.muscle, b.volume]))
    expect(byMuscle.get('chest')).toBe(1000)
    expect(byMuscle.get('triceps')).toBe(500)
    expect(byMuscle.get('front-delts')).toBe(500)
  })

  it('stops calling a muscle neglected when the presses feeding it are counted', () => {
    // Chest 1000, triceps and front delts 500 each: median 500, so nothing sits
    // under half of it. Counting the primary alone left two muscles at zero.
    const balance = muscleBalance(data, [bench])
    expect(balance.filter((b) => b.lagging)).toEqual([])
  })
})
