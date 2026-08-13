import { isGymSpecific, type Exercise, type Muscle, type SetEntry, type Workout } from '../types'
import { e1rm, isoDate, parseISO, topE1rm, volume, workingSets } from './metrics'

/** Everything the Stats screen needs, loaded once and computed in memory. */
export interface Dataset {
  workouts: Workout[]
  sets: SetEntry[]
}

/** One exercise on one day, collapsed to the numbers that describe it. */
export interface SessionPoint {
  date: string
  e1rm: number
  volume: number
  topWeight: number
  setCount: number
}

function dateOf(workouts: Workout[]): Map<number, string> {
  return new Map(workouts.map((w) => [w.id!, w.date]))
}

/**
 * Workout ids at one gym. `gym` of `undefined` means "every session", which is
 * what free-weight lifts and single-gym users always want; passing a gym id
 * narrows to that place, including sessions logged before gyms existed only if
 * you explicitly ask for the unset group.
 */
function atGym(workouts: Workout[], gym: number | undefined): Set<number> | undefined {
  if (gym === undefined) return undefined
  return new Set(workouts.filter((w) => w.gym === gym).map((w) => w.id!))
}

/**
 * Chronological per-session series for one exercise. Warm-up-only days are dropped.
 *
 * Pass `gym` for anything loaded on a machine or a cable stack: those numbers
 * only mean something against themselves at the same gym, and mixing them
 * produces a chart that falls off a cliff every time you train somewhere else.
 */
export function exerciseSeries(
  { workouts, sets }: Dataset,
  exerciseId: number,
  gym?: number,
): SessionPoint[] {
  const dates = dateOf(workouts)
  const scope = atGym(workouts, gym)
  const byDate = new Map<string, SetEntry[]>()

  for (const s of sets) {
    if (s.exerciseId !== exerciseId || s.isWarmup) continue
    if (scope && !scope.has(s.workoutId)) continue
    const date = dates.get(s.workoutId)
    if (!date) continue
    const list = byDate.get(date) ?? []
    list.push(s)
    byDate.set(date, list)
  }

  return [...byDate.entries()]
    .map(([date, daySets]) => ({
      date,
      e1rm: round(topE1rm(daySets)),
      volume: volume(daySets),
      topWeight: Math.max(...daySets.map((s) => s.weight)),
      setCount: daySets.length,
    }))
    .sort((a, b) => a.date.localeCompare(b.date))
}

export interface PersonalRecords {
  heaviest?: { weight: number; reps: number; date: string }
  bestE1rm?: { e1rm: number; weight: number; reps: number; date: string }
  bestVolume?: { volume: number; date: string }
}

export function personalRecords(
  { workouts, sets }: Dataset,
  exerciseId: number,
  gym?: number,
): PersonalRecords {
  const dates = dateOf(workouts)
  const scope = atGym(workouts, gym)
  const relevant = sets.filter(
    (s) => s.exerciseId === exerciseId && !s.isWarmup && (!scope || scope.has(s.workoutId)),
  )
  if (relevant.length === 0) return {}

  let heaviest = relevant[0]
  let best = relevant[0]
  for (const s of relevant) {
    // Same weight, more reps is the better record.
    if (s.weight > heaviest.weight || (s.weight === heaviest.weight && s.reps > heaviest.reps)) {
      heaviest = s
    }
    if (e1rm(s.weight, s.reps) > e1rm(best.weight, best.reps)) best = s
  }

  const series = exerciseSeries({ workouts, sets }, exerciseId, gym)
  const bestVolume = series.reduce(
    (top, p) => (p.volume > (top?.volume ?? 0) ? p : top),
    undefined as SessionPoint | undefined,
  )

  return {
    heaviest: {
      weight: heaviest.weight,
      reps: heaviest.reps,
      date: dates.get(heaviest.workoutId) ?? '',
    },
    bestE1rm: {
      e1rm: round(e1rm(best.weight, best.reps)),
      weight: best.weight,
      reps: best.reps,
      date: dates.get(best.workoutId) ?? '',
    },
    bestVolume: bestVolume && { volume: bestVolume.volume, date: bestVolume.date },
  }
}

/** Best e1RM for an exercise across all sessions strictly before `date`. 0 if none. */
export function bestE1rmBefore(
  { workouts, sets }: Dataset,
  exerciseId: number,
  date: string,
  gym?: number,
): number {
  const earlier = new Set(
    workouts.filter((w) => w.date < date && (gym === undefined || w.gym === gym)).map((w) => w.id!),
  )
  return sets
    .filter((s) => s.exerciseId === exerciseId && earlier.has(s.workoutId))
    .reduce((best, s) => Math.max(best, s.isWarmup ? 0 : e1rm(s.weight, s.reps)), 0)
}

export interface GymUsage {
  gym: number | undefined
  sessions: number
  last: string
}

/**
 * Where an exercise has actually been trained, most recent first.
 *
 * The Stats screen uses this to decide whether a gym is even worth mentioning:
 * one entry means there is nothing to disambiguate, so no picker appears.
 */
export function gymHistory({ workouts, sets }: Dataset, exerciseId: number): GymUsage[] {
  const byId = new Map(workouts.map((w) => [w.id!, w]))
  const usage = new Map<number | undefined, { sessions: Set<string>; last: string }>()

  for (const s of workingSets(sets)) {
    if (s.exerciseId !== exerciseId) continue
    const workout = byId.get(s.workoutId)
    if (!workout) continue
    const entry = usage.get(workout.gym) ?? { sessions: new Set<string>(), last: '' }
    entry.sessions.add(workout.date)
    if (workout.date > entry.last) entry.last = workout.date
    usage.set(workout.gym, entry)
  }

  return [...usage.entries()]
    .map(([gym, e]) => ({ gym, sessions: e.sessions.size, last: e.last }))
    .sort((a, b) => b.last.localeCompare(a.last))
}

/** Monday of the week containing `iso`. Weeks run Mon–Sun. */
export function weekStart(iso: string): string {
  const d = parseISO(iso)
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7))
  return isoDate(d)
}

/**
 * How many Mon–Sun weeks the log spans, from the first session's week to this
 * one, inclusive. Never less than 1.
 *
 * Every window on the Stats screen is a number of weeks, so "all of it" needs a
 * number too — and the honest one is the span actually logged rather than a
 * guess like 52, which would pad a three-month history with empty columns and
 * truncate a two-year one.
 */
export function loggedWeeks({ workouts, sets }: Dataset, today = new Date()): number {
  const logged = new Set(sets.map((s) => s.workoutId))
  const dates = workouts.filter((w) => logged.has(w.id!)).map((w) => w.date)
  if (dates.length === 0) return 1

  const first = parseISO(weekStart(dates.reduce((min, d) => (d < min ? d : min))))
  const current = parseISO(weekStart(isoDate(today)))
  // Rounded days, not exact division: a DST change shifts one of these two
  // midnights by an hour and would otherwise lose a week to a floor().
  const days = Math.round((current.getTime() - first.getTime()) / 86_400_000)
  return Math.max(1, Math.round(days / 7) + 1)
}

export interface WeekPoint {
  week: string
  volume: number
  sessions: number
}

/**
 * Volume per week for the last `weeks` weeks, including weeks with nothing
 * logged — gaps are the point of the chart, so they must not be skipped.
 *
 * Kilograms lifted, which is the number people want to see — but they are only
 * comparable week to week if the weeks were trained in the same place. The same
 * cable work reads 65 kg at one gym and 33.75 at another, so a week spent at the
 * lighter-labelled one posts half the volume for identical effort. Pass `gym` to
 * compare like with like. Anything that has to *decide* something from weekly
 * work should use `relativeWeeklyWork` instead, which has no such problem.
 */
export function weeklyVolume(
  { workouts, sets }: Dataset,
  weeks = 12,
  today = new Date(),
  gym?: number,
): WeekPoint[] {
  const dates = dateOf(workouts)
  const only = atGym(workouts, gym)
  const totals = new Map<string, { volume: number; sessions: Set<string> }>()

  for (const s of workingSets(sets)) {
    const date = dates.get(s.workoutId)
    if (!date || (only && !only.has(s.workoutId))) continue
    const week = weekStart(date)
    const entry = totals.get(week) ?? { volume: 0, sessions: new Set<string>() }
    entry.volume += s.reps * s.weight
    entry.sessions.add(date)
    totals.set(week, entry)
  }

  const out: WeekPoint[] = []
  const cursor = parseISO(weekStart(isoDate(today)))
  cursor.setDate(cursor.getDate() - (weeks - 1) * 7)
  for (let i = 0; i < weeks; i++) {
    const week = isoDate(cursor)
    const entry = totals.get(week)
    out.push({ week, volume: entry?.volume ?? 0, sessions: entry?.sessions.size ?? 0 })
    cursor.setDate(cursor.getDate() + 7)
  }
  return out
}

export interface WeekWork {
  week: string
  /**
   * Reps done, each weighted by how heavy it was against what that lift usually
   * runs at. Unitless: 40 means "the equivalent of forty reps at your normal
   * loads", so the figure is only ever compared with another week's.
   */
  work: number
  sessions: number
}

/**
 * Weekly training work on a scale that survives training at two gyms.
 *
 * Kilograms cannot do this job. A selectorised stack is a number someone painted
 * on a plate: the same cable pushdown is 65 kg in one gym and 33.75 in another,
 * so summing raw kilos makes a perfectly normal week at the second one look like
 * a 20% deload — and the deload detector reads exactly that sum. It was reporting
 * a light week for walking into a different building.
 *
 * Dividing each set's load by the median that lift normally runs at removes the
 * label entirely: 65/65 and 33.75/33.75 are both 1. What's left is reps, weighted
 * by how heavy they were *for you on that movement*, which is what a deload
 * actually is.
 *
 * A second, unintended improvement: raw volume let a leg press at 110 kg drown
 * out a lateral raise at 10, so a week that skipped legs read as a collapse. Here
 * every movement contributes in proportion to its own normal.
 *
 * Machines and cables are keyed per gym; free weights and bodyweight movements
 * pool, because 70 kg is 70 kg anywhere.
 */
export function relativeWeeklyWork(
  { workouts, sets }: Dataset,
  exercises: Exercise[],
  weeks = 8,
  today = new Date(),
): WeekWork[] {
  const dates = dateOf(workouts)
  const gyms = new Map(workouts.map((w) => [w.id!, w.gym]))
  const byId = new Map(exercises.map((e) => [e.id!, e]))
  const working = workingSets(sets)

  const seriesKey = (s: SetEntry): string => {
    const exercise = byId.get(s.exerciseId)
    return exercise && isGymSpecific(exercise.category)
      ? `${s.exerciseId}@${gyms.get(s.workoutId) ?? '-'}`
      : String(s.exerciseId)
  }

  // What each series normally runs at. The median over the whole log, so a lift
  // that has climbed all year scores under 1 early and over 1 lately — which is
  // progressive overload showing up as more work, exactly as it should.
  const loads = new Map<string, number[]>()
  for (const s of working) {
    const key = seriesKey(s)
    const list = loads.get(key)
    if (list) list.push(s.weight)
    else loads.set(key, [s.weight])
  }
  const reference = new Map<string, number>()
  for (const [key, list] of loads) reference.set(key, median(list))

  const totals = new Map<string, { work: number; sessions: Set<string> }>()
  for (const s of working) {
    const date = dates.get(s.workoutId)
    if (!date) continue
    const normal = reference.get(seriesKey(s)) ?? 0
    // With no load to compare — an unweighted movement, or bodyweight before any
    // weigh-in — the reps are the work.
    const share = normal > 0 ? s.weight / normal : 1
    const week = weekStart(date)
    const entry = totals.get(week) ?? { work: 0, sessions: new Set<string>() }
    entry.work += s.reps * share
    entry.sessions.add(date)
    totals.set(week, entry)
  }

  const out: WeekWork[] = []
  const cursor = parseISO(weekStart(isoDate(today)))
  cursor.setDate(cursor.getDate() - (weeks - 1) * 7)
  for (let i = 0; i < weeks; i++) {
    const week = isoDate(cursor)
    const entry = totals.get(week)
    out.push({ week, work: entry?.work ?? 0, sessions: entry?.sessions.size ?? 0 })
    cursor.setDate(cursor.getDate() + 7)
  }
  return out
}

export interface Consistency {
  totalSessions: number
  /**
   * Reps in working sets, ever.
   *
   * This replaces a lifetime kilogram total, which was the last number in the app
   * that added up loads from different buildings: the identical pushdown is 65 kg
   * at one gym and 33.75 at another, and at the third several plates are labelled
   * in pounds and were logged unconverted. A rep is a rep anywhere. Kilograms now
   * appear only inside the weekly-volume card, where a gym filter makes them
   * comparable before they are summed.
   */
  totalReps: number
  /** Consecutive weeks, counting back from this week, with at least one session. */
  weekStreak: number
  /** Average sessions per week over the last 8 weeks. */
  sessionsPerWeek: number
  lastSession?: string
}

export function consistency(data: Dataset, today = new Date()): Consistency {
  const logged = new Set(data.sets.map((s) => s.workoutId))
  const sessions = data.workouts
    .filter((w) => logged.has(w.id!))
    .sort((a, b) => a.date.localeCompare(b.date))

  const activeWeeks = new Set(sessions.map((w) => weekStart(w.date)))

  // The current week doesn't break a streak until it ends — start counting at
  // this week if it has a session, otherwise at last week.
  const cursor = parseISO(weekStart(isoDate(today)))
  if (!activeWeeks.has(isoDate(cursor))) cursor.setDate(cursor.getDate() - 7)
  let weekStreak = 0
  while (activeWeeks.has(isoDate(cursor))) {
    weekStreak++
    cursor.setDate(cursor.getDate() - 7)
  }

  const recent = weeklyVolume(data, 8, today)
  const sessionsPerWeek = recent.reduce((sum, w) => sum + w.sessions, 0) / recent.length

  return {
    totalSessions: sessions.length,
    totalReps: workingSets(data.sets).reduce((n, s) => n + s.reps, 0),
    weekStreak,
    sessionsPerWeek: Math.round(sessionsPerWeek * 10) / 10,
    lastSession: sessions[sessions.length - 1]?.date,
  }
}

export interface MuscleVolume {
  muscle: Muscle
  volume: number
  /** Share of the largest muscle's volume, 0–1 — what the bar length encodes. */
  share: number
  lagging: boolean
}

/**
 * Credit a set gives each muscle it trains: full for the primary, half for every
 * secondary.
 *
 * Secondary muscles were stored for all 63 seeded exercises and read by nothing,
 * so a bench press credited chest and nothing else and your triceps looked
 * untrained however much you pressed. Half credit for indirect work is the
 * convention — and the one that empirically predicts growth best, ahead of both
 * counting every set equally and ignoring indirect work altogether.
 */
export const SECONDARY_CREDIT = 0.5

/** Muscles a set trains, each with its share. */
export function muscleCredits(exercise: Exercise): [Muscle, number][] {
  const credits: [Muscle, number][] = [[exercise.primaryMuscle, 1]]
  for (const m of exercise.secondaryMuscles) {
    // A badly-entered exercise could name its primary again; full credit wins.
    if (m !== exercise.primaryMuscle) credits.push([m, SECONDARY_CREDIT])
  }
  return credits
}

/**
 * Volume per muscle over the last `weeks` weeks, counting indirect work at half.
 * Only muscles you have trained at some point appear; the chart is for spotting
 * neglect, not for listing everything you've never done.
 */
export function muscleBalance(
  { workouts, sets }: Dataset,
  exercises: Exercise[],
  weeks = 4,
  laggingRatio = 0.5,
  today = new Date(),
): MuscleVolume[] {
  const byId = new Map(exercises.map((e) => [e.id!, e]))
  const dates = new Map(workouts.map((w) => [w.id!, w.date]))

  const cursor = parseISO(weekStart(isoDate(today)))
  cursor.setDate(cursor.getDate() - (weeks - 1) * 7)
  const since = isoDate(cursor)

  const totals = new Map<Muscle, number>()
  const everTrained = new Set<Muscle>()
  for (const s of workingSets(sets)) {
    const exercise = byId.get(s.exerciseId)
    const date = dates.get(s.workoutId)
    if (!exercise || !date) continue
    const load = s.reps * s.weight
    for (const [muscle, share] of muscleCredits(exercise)) {
      everTrained.add(muscle)
      if (date >= since) totals.set(muscle, (totals.get(muscle) ?? 0) + load * share)
    }
  }
  if (everTrained.size === 0) return []

  const rows = [...everTrained].map((muscle) => ({ muscle, volume: totals.get(muscle) ?? 0 }))
  const max = Math.max(...rows.map((r) => r.volume))
  const mid = median(rows.map((r) => r.volume))

  return rows
    .sort((a, b) => b.volume - a.volume)
    .map((r) => ({
      ...r,
      share: max > 0 ? r.volume / max : 0,
      lagging: mid > 0 && r.volume < mid * laggingRatio,
    }))
}

export interface HeatDay {
  date: string
  volume: number
  /** 0 = rest, 1–3 = increasing volume against your own typical session. */
  level: 0 | 1 | 2 | 3
}

/**
 * A Mon–Sun grid of the last `weeks` weeks. Levels are relative to your own
 * median session, so the scale means the same thing for a beginner and for
 * someone squatting twice bodyweight.
 */
export function calendarHeatmap({ workouts, sets }: Dataset, weeks = 26, today = new Date()): HeatDay[] {
  const byWorkout = new Map<number, number>()
  for (const s of workingSets(sets)) {
    byWorkout.set(s.workoutId, (byWorkout.get(s.workoutId) ?? 0) + s.reps * s.weight)
  }
  const byDate = new Map<string, number>()
  for (const w of workouts) {
    const volume = byWorkout.get(w.id!) ?? 0
    if (volume > 0) byDate.set(w.date, volume)
  }

  const sessionVolumes = [...byDate.values()]
  const typical = sessionVolumes.length ? median(sessionVolumes) : 0

  const start = parseISO(weekStart(isoDate(today)))
  start.setDate(start.getDate() - (weeks - 1) * 7)

  const out: HeatDay[] = []
  const cursor = new Date(start)
  for (let i = 0; i < weeks * 7; i++) {
    const date = isoDate(cursor)
    const volume = byDate.get(date) ?? 0
    out.push({ date, volume, level: heatLevel(volume, typical) })
    cursor.setDate(cursor.getDate() + 1)
  }
  return out
}

function heatLevel(volume: number, typical: number): 0 | 1 | 2 | 3 {
  if (volume <= 0) return 0
  if (typical <= 0) return 2
  if (volume < typical * 0.75) return 1
  if (volume < typical * 1.25) return 2
  return 3
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  if (sorted.length === 0) return 0
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

/** Exercises that have at least one logged working set, most recently trained first. */
export function trainedExercises({ workouts, sets }: Dataset): { exerciseId: number; last: string }[] {
  const dates = dateOf(workouts)
  const last = new Map<number, string>()
  for (const s of workingSets(sets)) {
    const date = dates.get(s.workoutId)
    if (!date) continue
    const current = last.get(s.exerciseId)
    if (!current || date > current) last.set(s.exerciseId, date)
  }
  return [...last.entries()]
    .map(([exerciseId, l]) => ({ exerciseId, last: l }))
    .sort((a, b) => b.last.localeCompare(a.last))
}

function round(n: number): number {
  return Math.round(n * 10) / 10
}
