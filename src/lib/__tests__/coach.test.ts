import { describe, expect, it } from 'vitest'
import { coachSuggestions, swapCandidates, DEFAULT_CONFIG } from '../coach'
import type { Dataset } from '../stats'
import { isoDate } from '../metrics'
import type { Exercise, SetEntry, Workout } from '../../types'

// A fixed anchor so every test is deterministic — never call `new Date()` bare.
const TODAY = new Date(2024, 5, 1)

function daysBefore(base: Date, n: number): string {
  const d = new Date(base)
  d.setDate(d.getDate() - n)
  return isoDate(d)
}

function exercise(id: number, overrides: Partial<Exercise> = {}): Exercise {
  return {
    id,
    name: overrides.name ?? `Exercise ${id}`,
    primaryMuscle: overrides.primaryMuscle ?? 'chest',
    secondaryMuscles: overrides.secondaryMuscles ?? [],
    category: overrides.category ?? 'barbell',
    isCustom: overrides.isCustom ?? false,
  }
}

interface SessionSpec {
  date: string
  /** One working set at this weight/reps, unless `sets` overrides it. */
  weight?: number
  reps?: number
  sets?: { reps: number; weight: number }[]
}

/** One workout + its working sets per date, for a single exercise. */
function sessionsFor(exerciseId: number, workoutIdBase: number, specs: SessionSpec[]): Dataset {
  const workouts: Workout[] = specs.map((s, i) => ({ id: workoutIdBase + i, date: s.date }))
  const sets: SetEntry[] = specs.flatMap((s, i) => {
    const workoutId = workoutIdBase + i
    const rows = s.sets ?? [{ reps: s.reps ?? 5, weight: s.weight ?? 100 }]
    return rows.map((r, j) => ({
      id: workoutId * 10 + j,
      workoutId,
      exerciseId,
      setNumber: j + 1,
      reps: r.reps,
      weight: r.weight,
    }))
  })
  return { workouts, sets }
}

function merge(...parts: Dataset[]): Dataset {
  return { workouts: parts.flatMap((p) => p.workouts), sets: parts.flatMap((p) => p.sets) }
}

describe('confidence gating', () => {
  it('produces no suggestion at all for an exercise below minSessions, even if it would otherwise look dropped', () => {
    const ex1 = exercise(1)
    // Only 2 sessions (< minSessions of 3), and the last one was 50 days ago —
    // which would clear the droppedWeeks bar (21 days) if it were considered.
    const data = merge(
      sessionsFor(1, 100, [
        { date: daysBefore(TODAY, 60), weight: 100 },
        { date: daysBefore(TODAY, 50), weight: 100 },
      ]),
    )
    expect(coachSuggestions(data, [ex1], DEFAULT_CONFIG, TODAY)).toEqual([])
  })

  it('raising minSessions in the config suppresses a suggestion that fired under the default config', () => {
    const ex1 = exercise(1)
    const data = merge(
      sessionsFor(1, 200, [
        { date: daysBefore(TODAY, 28), weight: 100 },
        { date: daysBefore(TODAY, 21), weight: 100 },
        { date: daysBefore(TODAY, 14), weight: 100 },
        { date: daysBefore(TODAY, 7), weight: 100 },
        { date: daysBefore(TODAY, 0), weight: 100 },
      ]),
    )
    const withDefault = coachSuggestions(data, [ex1], DEFAULT_CONFIG, TODAY)
    expect(withDefault).toHaveLength(1)
    expect(withDefault[0].kind).toBe('stall')

    const withHigherBar = coachSuggestions(data, [ex1], { ...DEFAULT_CONFIG, minSessions: 6 }, TODAY)
    expect(withHigherBar).toEqual([])
  })
})

/**
 * A trend has to clear three separate bars, and each one exists because of a way
 * the old fixed-percentage rule was wrong on real sessions:
 *
 *   materiality  — a move under minChangePct isn't a move, however tidy
 *   confidence   — it must stand out from this lift's own scatter
 *   robustness   — it must survive dropping the most recent session
 */
describe('what counts as a trend', () => {
  const window = (weights: number[]) =>
    weights.map((weight, i) => ({ date: daysBefore(TODAY, (weights.length - 1 - i) * 7), weight }))

  it('calls a steady decline a regression', () => {
    const data = merge(sessionsFor(1, 400, window([100, 97.5, 95, 92.5, 90])))
    const [suggestion] = coachSuggestions(data, [exercise(1)], DEFAULT_CONFIG, TODAY)
    expect(suggestion.kind).toBe('regression')
  })

  it('ignores a move smaller than the materiality floor, however little it scatters', () => {
    // A perfectly straight line has no residual, so confidence alone calls any
    // slope certain. The floor is what stops a rounding error becoming advice.
    const data = merge(sessionsFor(1, 300, window([100, 97.5, 95, 92.5, 90])))
    const asIs = coachSuggestions(data, [exercise(1)], DEFAULT_CONFIG, TODAY)
    expect(asIs[0].kind).toBe('regression')

    const floored = coachSuggestions(
      data,
      [exercise(1)],
      { ...DEFAULT_CONFIG, minChangePct: 15 },
      TODAY,
    )
    expect(floored[0].kind).not.toBe('regression')
  })

  it('does not read one bad session as a decline', () => {
    // Four sessions flat then a dip: the flat part leaves almost no residual, so
    // the standard error collapses and the t-statistic alone says "significant".
    const data = merge(sessionsFor(1, 500, window([100, 100, 100, 100, 94])))
    const [suggestion] = coachSuggestions(data, [exercise(1)], DEFAULT_CONFIG, TODAY)
    expect(suggestion.kind).not.toBe('regression')
  })

  it('holds the same decline against a noisier lift', () => {
    // Identical endpoints to the regression above, but this lift swings hard
    // between sessions, so the same move no longer stands out from its own noise.
    const steady = merge(sessionsFor(1, 600, window([100, 97.5, 95, 92.5, 90])))
    const jumpy = merge(sessionsFor(1, 700, window([100, 88, 104, 86, 90])))
    expect(coachSuggestions(steady, [exercise(1)], DEFAULT_CONFIG, TODAY)[0].kind).toBe(
      'regression',
    )
    expect(coachSuggestions(jumpy, [exercise(1)], DEFAULT_CONFIG, TODAY)[0].kind).not.toBe(
      'regression',
    )
  })

  it('never calls a lift you are loading heavier a regression', () => {
    // e1RM falls because the reps dropped, but the bar went up. The bar wins:
    // reps wander with sleep, the weight you loaded is a decision.
    const data: Dataset = merge({
      workouts: window([0, 0, 0, 0, 0]).map((s, i) => ({ id: 800 + i, date: s.date })),
      sets: [
        { id: 810, workoutId: 800, exerciseId: 1, setNumber: 1, reps: 12, weight: 100 },
        { id: 811, workoutId: 801, exerciseId: 1, setNumber: 1, reps: 10, weight: 102.5 },
        { id: 812, workoutId: 802, exerciseId: 1, setNumber: 1, reps: 8, weight: 105 },
        { id: 813, workoutId: 803, exerciseId: 1, setNumber: 1, reps: 6, weight: 107.5 },
        { id: 814, workoutId: 804, exerciseId: 1, setNumber: 1, reps: 4, weight: 110 },
      ],
    })
    expect(coachSuggestions(data, [exercise(1)], DEFAULT_CONFIG, TODAY)[0]?.kind).not.toBe(
      'regression',
    )
  })

  it('stays quiet rather than guessing when there are too few sessions', () => {
    const data = merge(sessionsFor(1, 900, window([100, 95, 90])))
    expect(coachSuggestions(data, [exercise(1)], DEFAULT_CONFIG, TODAY)).toEqual([])
  })
})

describe('dropped exercises', () => {
  it('flags a dropped exercise once the gap since the last session reaches droppedWeeks, but not just under it', () => {
    const ex1 = exercise(1)
    const droppedData = merge(
      sessionsFor(1, 500, [
        { date: daysBefore(TODAY, 35), weight: 100 },
        { date: daysBefore(TODAY, 28), weight: 100 },
        { date: daysBefore(TODAY, 21), weight: 100 }, // exactly droppedWeeks (3) * 7 days ago
      ]),
    )
    expect(coachSuggestions(droppedData, [ex1], DEFAULT_CONFIG, TODAY)[0]?.kind).toBe('dropped')

    const notYetDroppedData = merge(
      sessionsFor(1, 1000, [
        { date: daysBefore(TODAY, 48), weight: 100 },
        { date: daysBefore(TODAY, 41), weight: 100 },
        { date: daysBefore(TODAY, 34), weight: 100 },
        { date: daysBefore(TODAY, 27), weight: 100 },
        { date: daysBefore(TODAY, 20), weight: 100 }, // one day short of the threshold
      ]),
    )
    expect(coachSuggestions(notYetDroppedData, [ex1], DEFAULT_CONFIG, TODAY)[0]?.kind).toBe('stall')
  })
})

describe('staleness', () => {
  it('treats a long-running exercise as stale only when it is not also stalling', () => {
    const flatEx = exercise(1, { name: 'Flat Press' })
    const risingEx = exercise(2, { name: 'Rising Press' })

    // Both trained weekly for 8 weeks (9 sessions), ending today.
    const dates = Array.from({ length: 9 }, (_, i) => daysBefore(TODAY, (8 - i) * 7))
    const flatData = sessionsFor(1, 700, dates.map((date) => ({ date, weight: 100 })))
    const risingWeights = [100, 105, 110, 115, 120, 125, 130, 135, 140]
    const risingData = sessionsFor(2, 800, dates.map((date, i) => ({ date, weight: risingWeights[i] })))

    const data = merge(flatData, risingData)
    const result = coachSuggestions(data, [flatEx, risingEx], DEFAULT_CONFIG, TODAY)

    expect(result).toHaveLength(2)
    expect(result.find((s) => s.exerciseId === 1)?.kind).toBe('stall')
    expect(result.find((s) => s.exerciseId === 2)?.kind).toBe('staleness')
  })
})

describe('suggestion ordering', () => {
  it('sorts suggestions by priority: regression, dropped, stall, staleness, then progress', () => {
    const exRegress = exercise(1, { name: 'Regress Lift' })
    const exStall = exercise(2, { name: 'Stall Lift' })
    const exDropped = exercise(3, { name: 'Dropped Lift' })
    const exStale = exercise(4, { name: 'Stale Lift' })
    const exProgress = exercise(5, { name: 'Progress Lift' })

    const regressData = sessionsFor(1, 1000, [
      { date: daysBefore(TODAY, 28), weight: 130 },
      { date: daysBefore(TODAY, 21), weight: 120 },
      { date: daysBefore(TODAY, 14), weight: 110 },
      { date: daysBefore(TODAY, 7), weight: 100 },
      { date: daysBefore(TODAY, 0), weight: 90 },
    ])
    const stallData = sessionsFor(2, 1100, [
      { date: daysBefore(TODAY, 28), weight: 100 },
      { date: daysBefore(TODAY, 21), weight: 100 },
      { date: daysBefore(TODAY, 14), weight: 100 },
      { date: daysBefore(TODAY, 7), weight: 100 },
      { date: daysBefore(TODAY, 0), weight: 100 },
    ])
    const droppedData = sessionsFor(3, 1200, [
      { date: daysBefore(TODAY, 39), weight: 100 },
      { date: daysBefore(TODAY, 32), weight: 100 },
      { date: daysBefore(TODAY, 25), weight: 100 },
    ])
    const staleDates = Array.from({ length: 9 }, (_, i) => daysBefore(TODAY, (8 - i) * 7))
    const staleWeights = [100, 105, 110, 115, 120, 125, 130, 135, 140]
    const staleData = sessionsFor(4, 1300, staleDates.map((date, i) => ({ date, weight: staleWeights[i] })))
    const progressData = sessionsFor(5, 1400, [
      { date: daysBefore(TODAY, 28), weight: 100 },
      { date: daysBefore(TODAY, 21), weight: 102.5 },
      { date: daysBefore(TODAY, 14), weight: 105 },
      { date: daysBefore(TODAY, 7), weight: 107.5 },
      { date: daysBefore(TODAY, 0), weight: 110 },
    ])

    const data = merge(regressData, stallData, droppedData, staleData, progressData)
    const result = coachSuggestions(
      data,
      [exRegress, exStall, exDropped, exStale, exProgress],
      DEFAULT_CONFIG,
      TODAY,
    )

    // 'dropped' outranks 'stall': a lift you have stopped doing is a bigger
    // problem than one that is merely not moving.
    expect(result.map((s) => s.kind)).toEqual(['regression', 'dropped', 'stall', 'staleness', 'progress'])
  })

  // Absence beats trend, deliberately: an exercise you stopped doing has a trend
  // measured over stale sessions, and "deload, check your sleep" is useless advice
  // for a lift you aren't training. The `priority` numbers order findings across
  // *different* exercises; they don't order these checks. See the comment above
  // the detector chain in coach.ts.
  it('reports an overdue-and-regressing exercise as dropped, not regression', () => {
    const ex1 = exercise(1)
    const data = merge(
      sessionsFor(1, 1500, [
        { date: daysBefore(TODAY, 58), weight: 130 },
        { date: daysBefore(TODAY, 51), weight: 120 },
        { date: daysBefore(TODAY, 44), weight: 110 },
        { date: daysBefore(TODAY, 37), weight: 100 },
        { date: daysBefore(TODAY, 30), weight: 90 }, // -30.8% AND 30 days since last session
      ]),
    )
    const [suggestion] = coachSuggestions(data, [ex1], DEFAULT_CONFIG, TODAY)
    expect(suggestion.kind).toBe('dropped')
  })
})

describe('double progression advice', () => {
  it('advises adding weight when every set of the last session hit the top of the rep range', () => {
    const ex1 = exercise(1)
    const data = merge(
      sessionsFor(1, 1600, [
        { date: daysBefore(TODAY, 14), weight: 100 },
        { date: daysBefore(TODAY, 7), weight: 105 },
        {
          date: daysBefore(TODAY, 0),
          sets: [
            { reps: 12, weight: 110 },
            { reps: 12, weight: 110 },
            { reps: 12, weight: 110 },
          ],
        },
      ]),
    )
    const [suggestion] = coachSuggestions(data, [ex1], DEFAULT_CONFIG, TODAY)
    expect(suggestion.kind).toBe('progress')
    expect(suggestion.actions[0]).toMatch(/add weight/i)
  })

  it('advises adding a rep when at least one set of the last session fell short of the top of the rep range', () => {
    const ex1 = exercise(1)
    const data = merge(
      sessionsFor(1, 1700, [
        { date: daysBefore(TODAY, 14), weight: 100 },
        { date: daysBefore(TODAY, 7), weight: 105 },
        {
          date: daysBefore(TODAY, 0),
          sets: [
            { reps: 12, weight: 110 },
            { reps: 9, weight: 110 },
            { reps: 12, weight: 110 },
          ],
        },
      ]),
    )
    const [suggestion] = coachSuggestions(data, [ex1], DEFAULT_CONFIG, TODAY)
    expect(suggestion.kind).toBe('progress')
    expect(suggestion.actions[0]).toMatch(/add a rep/i)
  })
})

describe('swapCandidates', () => {
  it('restricts candidates to the same primary muscle, excludes the stalled exercise, and prefers a different category', () => {
    const stalled = exercise(1, { name: 'Barbell Bench Press', primaryMuscle: 'chest', category: 'barbell' })
    const sameMuscleDiffCategory = exercise(2, {
      name: 'Dumbbell Bench Press',
      primaryMuscle: 'chest',
      category: 'dumbbell',
    })
    const sameMuscleSameCategory = exercise(3, {
      name: 'Incline Barbell Bench Press',
      primaryMuscle: 'chest',
      category: 'barbell',
    })
    const differentMuscle = exercise(4, { name: 'Back Squat', primaryMuscle: 'quads', category: 'barbell' })

    const candidates = swapCandidates(
      stalled,
      [stalled, sameMuscleDiffCategory, sameMuscleSameCategory, differentMuscle],
      { workouts: [], sets: [] },
      TODAY,
    )

    // Different muscle is excluded, the stalled exercise never appears, and the
    // different-category candidate outranks the same-category one.
    expect(candidates.map((c) => c.id)).toEqual([2, 3])
  })
})

describe('muscle-balance suggestions', () => {
  it('flags a muscle only if it has been trained at some point, ignoring muscles that were never touched', () => {
    const chestEx = exercise(1, { primaryMuscle: 'chest' })
    const quadsEx = exercise(2, { primaryMuscle: 'quads' })
    const hamstringsEx = exercise(3, { primaryMuscle: 'hamstrings' }) // never logged a set

    const chestData = sessionsFor(1, 1800, [
      { date: daysBefore(TODAY, 40), weight: 100 },
      {
        date: daysBefore(TODAY, 2),
        sets: [
          { reps: 10, weight: 100 },
          { reps: 10, weight: 100 },
        ],
      },
    ])
    const quadsData = sessionsFor(2, 1900, [{ date: daysBefore(TODAY, 40), weight: 100 }])
    const data = merge(chestData, quadsData)

    const result = coachSuggestions(data, [chestEx, quadsEx, hamstringsEx], DEFAULT_CONFIG, TODAY)
    const imbalance = result.filter((s) => s.kind === 'imbalance')

    expect(imbalance).toHaveLength(1)
    expect(imbalance[0].muscle).toBe('quads')
  })

  it('withholds muscle-balance suggestions until minWeeks of overall history has passed', () => {
    const chestEx = exercise(1, { primaryMuscle: 'chest' })
    const quadsEx = exercise(2, { primaryMuscle: 'quads' })

    // Only 10 days of history — well short of the default minWeeks (4 * 7 = 28 days) —
    // even though the volumes are heavily skewed toward chest.
    const chestData = sessionsFor(1, 2000, [
      {
        date: daysBefore(TODAY, 10),
        sets: [
          { reps: 10, weight: 100 },
          { reps: 10, weight: 100 },
        ],
      },
    ])
    const quadsData = sessionsFor(2, 2100, [{ date: daysBefore(TODAY, 10), weight: 100 }])
    const data = merge(chestData, quadsData)

    const result = coachSuggestions(data, [chestEx, quadsEx], DEFAULT_CONFIG, TODAY)
    expect(result).toEqual([])
  })
})

describe('a lighter week', () => {
  /** Five weekly sessions, the last one at `lastFraction` of the usual volume. */
  function programme(lastFraction: number): { data: Dataset; exercises: Exercise[] } {
    const workouts: Workout[] = []
    const sets: SetEntry[] = []
    const exercises: Exercise[] = []
    // Four lifts, each declining hard enough to be flagged on its own.
    for (let ex = 1; ex <= 4; ex++) {
      exercises.push(exercise(ex, { name: `Lift ${ex}` }))
      for (let week = 0; week < 6; week++) {
        const id = ex * 100 + week
        // Offsets stop at 7, never 0: the current week is deliberately excluded
        // from the comparison, so a light week has to be a *completed* one.
        if (ex === 1) workouts.push({ id: 900 + week, date: daysBefore(TODAY, (6 - week) * 7) })
        const light = week === 5 ? lastFraction : 1
        const weight = 120 - week * 6
        for (let set = 0; set < Math.max(1, Math.round(3 * light)); set++) {
          sets.push({
            id: id * 10 + set,
            workoutId: 900 + week,
            exerciseId: ex,
            setNumber: set + 1,
            reps: 5,
            weight: week === 5 ? weight * lastFraction : weight,
          })
        }
      }
    }
    return { data: { workouts, sets }, exercises }
  }

  it('reports the week once instead of every lift that dipped with it', () => {
    const { data, exercises } = programme(0.4)
    const findings = coachSuggestions(data, exercises, DEFAULT_CONFIG, TODAY)
    const deloads = findings.filter((f) => f.kind === 'deload')

    expect(deloads).toHaveLength(1)
    expect(deloads[0].exerciseId).toBeUndefined()
    // The per-lift decline advice stands down — its cause is already on screen.
    expect(findings.filter((f) => f.kind === 'regression')).toEqual([])
    // A percentage of your usual work, not a kilogram total: the figure has to
    // mean the same thing whichever gym the week was trained in.
    expect(deloads[0].reason).toMatch(/% less work than your usual week/)
  })

  it('says nothing about a week that was not actually lighter', () => {
    const { data, exercises } = programme(1)
    const findings = coachSuggestions(data, exercises, DEFAULT_CONFIG, TODAY)
    expect(findings.filter((f) => f.kind === 'deload')).toEqual([])
    // And the individual declines are still reported, since nothing explains them.
    expect(findings.some((f) => f.kind === 'regression')).toBe(true)
  })
})

/*
 * A movement you stopped months ago is not a lapse you can be nudged out of.
 * The long half of the real log turned three of eight cards into cable flyes and
 * lateral raises abandoned on changing gym, each advising the lifter to "ease back
 * in around 90% of your last weight" — a weight from six months earlier.
 */
describe('a movement abandoned long ago', () => {
  const TODAY = new Date('2026-08-11T12:00:00')

  /** Five sessions on one exercise, the last of them `daysAgo` days back. */
  function abandoned(daysAgo: number): { data: Dataset; exercises: Exercise[] } {
    const workouts: Workout[] = []
    const sets: SetEntry[] = []
    for (let i = 0; i < 5; i++) {
      const id = i + 1
      workouts.push({ id, date: daysBefore(TODAY, daysAgo + (4 - i) * 7) })
      sets.push({ id, workoutId: id, exerciseId: 1, setNumber: 1, reps: 8, weight: 50 })
    }
    return {
      data: { workouts, sets },
      exercises: [
        {
          id: 1,
          name: 'Cable Fly',
          primaryMuscle: 'chest',
          secondaryMuscles: [],
          category: 'cable',
          isCustom: false,
        },
      ],
    }
  }

  const kinds = (daysAgo: number) => {
    const { data, exercises } = abandoned(daysAgo)
    return coachSuggestions(data, exercises, DEFAULT_CONFIG, TODAY).map((f) => f.kind)
  }

  it('is reported while coming back is still realistic', () => {
    expect(kinds(5 * 7)).toContain('dropped')
  })

  it('goes quiet once it is a changed programme rather than a gap', () => {
    expect(kinds(30 * 7)).not.toContain('dropped')
  })

  it('does not fall through to the trend detectors either', () => {
    // The alternative failure: no "gone missing" card, but a solemn regression
    // reading measured across sessions that stopped seven months ago.
    const said = kinds(30 * 7)
    expect(said).not.toContain('regression')
    expect(said).not.toContain('stall')
    expect(said).not.toContain('progress')
  })
})
