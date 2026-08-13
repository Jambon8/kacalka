import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { BodyWeight, Exercise, SetEntry, Workout } from '../../types'
import { withEffectiveLoads } from '../bodyweight'
import { DEFAULT_CONFIG, coachSuggestions, exerciseFeatures } from '../coach'
import { exerciseSeries, gymHistory, type Dataset } from '../stats'
import { volume } from '../metrics'
import { weightStep } from '../entry'
import { isGymSpecific } from '../../types'

/*
 * The Coach measured against a whole year of sessions rather than a handful of
 * hand-written fixtures.
 *
 * This is where the thresholds were fitted. A tidy fixture hides the defect this
 * file exists to catch: with a fixed percentage threshold the engine called
 * eleven of seventeen lifts "going backwards" over one lighter week. Sessions
 * swing several percent between sittings, so any fixed percentage is either below
 * the noise on most lifts or above the signal on the steady ones — which is why
 * the Coach uses a t-statistic instead.
 *
 * The log is generated (`scripts/sample-log.mjs` → `sample-history.json`): a year
 * across three gyms on different load scales, with gaps, noise and a closing
 * plateau. It stands in for the real fifteen-month history the app was developed
 * against, which stays on its owner's machine. Assertions are written against
 * properties rather than magic numbers, so they hold for either.
 */
const BACKUP = path.resolve(__dirname, '../../../sample-history.json')

interface Backup {
  exercises: Exercise[]
  workouts: Workout[]
  sets: SetEntry[]
  bodyweights?: BodyWeight[]
}

/** Mirrors what the screens do, so the harness measures the shipped pipeline. */
function load(): { data: Dataset; exercises: Exercise[]; raw: SetEntry[] } {
  const backup = JSON.parse(readFileSync(BACKUP, 'utf8')) as Backup
  const sets = withEffectiveLoads(
    backup.sets,
    backup.exercises,
    backup.workouts,
    backup.bodyweights ?? [],
  )
  return {
    data: { workouts: backup.workouts, sets },
    exercises: backup.exercises,
    raw: backup.sets,
  }
}

/** The last logged day, so the run doesn't drift as the calendar moves on. */
function lastDay(data: Dataset): Date {
  const latest = [...data.workouts].sort((a, b) => b.date.localeCompare(a.date))[0]
  return new Date(`${latest.date}T12:00:00`)
}

describe('the Coach over a year of sessions', () => {
  const { data, exercises } = load()
  const today = lastDay(data)
  const findings = coachSuggestions(data, exercises, DEFAULT_CONFIG, today)
  const byKind = (kind: string) => findings.filter((f) => f.kind === kind)

  it('reads the log it is measured against', () => {
    // A year of training, not a week: the Coach's window is five sessions and its
    // noise estimate spans the whole series, so a short log proves nothing.
    expect(data.workouts.length).toBeGreaterThan(50)
    expect(data.sets.length).toBeGreaterThan(900)
    // Three gyms, and every session belongs to one of them.
    expect(new Set(data.workouts.map((w) => w.gym))).toEqual(new Set([1, 2, 3]))
    expect(data.workouts.every((w) => w.gym !== undefined)).toBe(true)
  })

  /**
   * The headline defect. Eleven of seventeen trained lifts were reported as
   * regressing, each with its own "deload 10%" — advice that was wrong both
   * individually (every move was inside that lift's own scatter) and collectively
   * (it was one lighter week, not eleven failing exercises).
   */
  it('does not call half the programme a regression', () => {
    // The bar is a fraction of the trained series rather than a count, so this
    // keeps meaning the same thing as the log grows.
    const regressions = byKind('regression')
    const trained = new Set(data.sets.map((s) => s.exerciseId)).size
    expect(regressions.length / trained).toBeLessThan(1 / 3)
  })

  it('says a light week once, not once per exercise', () => {
    // Whichever way the week is read, it cannot be read eleven times.
    const deloads = byKind('deload')
    expect(deloads.length).toBeLessThanOrEqual(1)
    if (deloads.length) expect(deloads[0].exerciseId).toBeUndefined()
  })

  it('gives a readable number of findings rather than a list of everything', () => {
    expect(findings.length).toBeLessThanOrEqual(DEFAULT_CONFIG.maxFindings)
  })

  it('never advises a deload on a lift whose top weight is climbing', () => {
    for (const f of findings) {
      if (f.kind !== 'regression' || !f.exerciseId) continue
      const exercise = exercises.find((e) => e.id === f.exerciseId)!
      const gym = isGymSpecific(exercise.category)
        ? gymHistory(data, f.exerciseId)[0]?.gym
        : undefined
      const series = exerciseSeries(data, f.exerciseId, gym).slice(-DEFAULT_CONFIG.window)
      const weights = series.map((p) => p.topWeight)
      expect(weights[weights.length - 1]).toBeLessThanOrEqual(Math.max(...weights))
    }
  })

  it('still finds the things that are actually true', () => {
    // The log ends in a plateau, so there is something to say — and an engine
    // that goes quiet everywhere has failed in the other direction.
    expect(findings.length).toBeGreaterThan(0)
  })
})

/**
 * Not an assertion — a printout, so the effect of a threshold change on a year of
 * sessions can be read directly instead of inferred from a pass/fail.
 */
describe('coach report', () => {
  it('prints what the Coach says and why', () => {
    const { data, exercises } = load()
    const today = lastDay(data)
    const findings = coachSuggestions(data, exercises, DEFAULT_CONFIG, today)

    const lines: string[] = []
    for (const f of findings) {
      lines.push(`[${f.kind}] ${f.title}`)
      if (!f.exerciseId) continue
      const exercise = exercises.find((e) => e.id === f.exerciseId)!
      const gym = isGymSpecific(exercise.category)
        ? gymHistory(data, f.exerciseId)[0]?.gym
        : undefined
      const features = exerciseFeatures(data, f.exerciseId, DEFAULT_CONFIG, today, gym)!
      const w = features.series.slice(-DEFAULT_CONFIG.window)
      lines.push(
        `    e1RM ${w.map((p) => p.e1rm).join(' → ')}` +
          `  | top ${w.map((p) => p.topWeight).join(' → ')}`,
      )
      lines.push(
        `    t=${features.slopeT.toFixed(2)}  noise=${features.noisePct.toFixed(1)}%` +
          `  change=${features.changePct.toFixed(1)}%  topΔ=${features.topWeightDelta}`,
      )
    }
    console.log(`\n${findings.length} findings\n${lines.join('\n')}\n`)
    expect(findings.length).toBeGreaterThan(0)
  })
})

describe('bodyweight work', () => {
  const { data, exercises, raw } = load()

  it('counts the leg raises that used to be worth nothing', () => {
    // The captain's chair holds you by the forearms, so no grip or lat credit.
    const legRaise = exercises.find((e) => e.name === "Captain's Chair Leg Raise")!
    expect(legRaise.secondaryMuscles).toEqual([])
    const before = raw.filter((s) => s.exerciseId === legRaise.id)
    const after = data.sets.filter((s) => s.exerciseId === legRaise.id)

    // Logged with no load at all — which is why every one of them was worth
    // exactly zero to volume, e1RM, records and the Coach before bodyweight
    // existed.
    expect(before.length).toBeGreaterThan(0)
    expect(before.every((s) => s.weight === 0)).toBe(true)

    // 0.33 of you: both legs, which are what actually travel — not all of you.
    // The weigh-in used is the one in force on the day, so a set in August is
    // valued at August's bodyweight and not at today's.
    expect(after.every((s) => s.weight > 20 && s.weight < 30)).toBe(true)
    expect(new Set(after.map((s) => s.weight)).size).toBeGreaterThan(1)
    expect(volume(after)).toBeGreaterThan(0)
  })

  it('leaves every loaded lift untouched', () => {
    const loaded = exercises.filter((e) => e.category !== 'bodyweight').map((e) => e.id)
    const changed = data.sets.filter((s, i) => loaded.includes(s.exerciseId) && s.weight !== raw[i].weight)
    expect(changed).toEqual([])
  })
})

/**
 * The stepper's increment, learned from the stacks themselves.
 *
 * This is the case no table of category defaults can reach: one movement, one
 * person, two gyms, two entirely different pin stacks. Both increments are read
 * out of the weights already logged, because nobody is going to fill in a form
 * describing the cable machine.
 */
describe('learned weight steps', () => {
  const { data, exercises, raw } = load()
  const workoutById = new Map(data.workouts.map((w) => [w.id!, w]))

  function stepFor(name: string, gym?: number): number {
    const exercise = exercises.find((e) => e.name === name)!
    const scoped = raw.filter(
      (s) =>
        s.exerciseId === exercise.id &&
        !s.isWarmup &&
        (gym === undefined || workoutById.get(s.workoutId)?.gym === gym),
    )
    return weightStep(exercise, scoped.map((s) => s.weight))
  }

  it('learns a different increment per gym for the same cable movement', () => {
    // One gym's face-pull stack climbs in 7.5 kg, another's in 2.5. Neither is
    // guessable from the category, and pooling the two invents a step that
    // belongs to no machine anywhere.
    expect(stepFor('Face Pull', 1)).toBe(7.5)
    expect(stepFor('Face Pull', 2)).toBe(2.5)
    expect(stepFor('Face Pull', 3)).toBe(5)
  })

  it('learns barbell increments without a gym at all', () => {
    // A barbell is the same bar in every building, so its series is never split.
    expect(stepFor('Barbell Bench Press')).toBe(5)
    expect(stepFor('Back Squat')).toBe(5)
  })

  it('pooling the gyms gives the wrong key for the gym you are standing in', () => {
    // The reason the scoping exists. Read together, three stacks collapse to the
    // smallest gap anyone ever took, so the + key at the main gym would offer
    // 2.5 kg on a machine whose pin moves in 7.5.
    expect(stepFor('Face Pull')).not.toBe(stepFor('Face Pull', 1))
  })
})
