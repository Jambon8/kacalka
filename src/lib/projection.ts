import { daysBetween, isoDate, parseISO } from './metrics'
import type { SessionPoint } from './stats'

/**
 * "When will I bench 100 kg?"
 *
 * Ask a chatbot and you get a guess — twelve to fourteen months — from one data
 * point and a rule of thumb about how fast beginners add weight. A year of your
 * own sessions gives a different kind of answer: one that can be wrong in a way
 * you can see, and one that can refuse.
 *
 * Refusing matters more than projecting. A straight line through a rising lift
 * says something; the same line through a lift that jumps around says whatever
 * the last session felt like, and a fitted line will happily promise 100 kg on a
 * Tuesday in 2031. So every path out of here is either a date with a range
 * around it or a stated reason there is no date.
 */

export interface Projection {
  /** Estimated-1RM kilograms per week, fitted against real dates. */
  perWeek: number
  /**
   * The slope over its own standard error — the same confidence measure the
   * Coach uses. Below `minT` the trend is not distinguishable from flat.
   */
  t: number
  sessions: number
  /** Where the fitted line sits today, in kg — the line's own "you are here". */
  fitted: number
  /** Days since the last session in the window. */
  daysSinceLast: number
  /** The best est. 1RM ever recorded for this series, in kg. */
  best: number
  /** Present only when a target was asked for and the trend can reach it. */
  target?: TargetDate
  /** Present instead of `target` when no honest date exists. */
  blocked?: BlockedReason
}

export interface TargetDate {
  kg: number
  /** The fit's own answer. */
  date: string
  /** One standard error either side of the slope: faster, and slower. */
  earliest: string
  /** Undefined when the slower slope is flat or negative — no upper bound. */
  latest?: string
}

export type BlockedReason =
  | 'not-enough-data'
  | 'reached'
  | 'stale'
  | 'flat'
  | 'noisy'
  | 'too-far'

export interface ProjectionOptions {
  /** e1RM to aim at. Without one you get the trend and no date. */
  target?: number
  /** How far back to fit. Recent trend, not a career average. */
  weeks?: number
  /** Fewer sessions than this in the window and there is nothing to fit. */
  minSessions?: number
  /** Confidence floor on the slope, as a t-statistic. */
  minT?: number
  /** Past this horizon the honest answer is "not on this trend". */
  maxYears?: number
  /**
   * How long a lift can go untrained before its trend stops meaning anything.
   *
   * Without this the fit runs on. A movement dropped in the spring still had a
   * year-long line through it, and that line cheerfully projected a date which had
   * already passed. A line through sessions predicts the next session, not the
   * months you spent not doing it.
   */
  staleDays?: number
  today?: Date
}

export function projectE1rm(
  series: SessionPoint[],
  {
    target,
    weeks = 26,
    minSessions = 5,
    minT = 1.5,
    maxYears = 2,
    staleDays = 28,
    today = new Date(),
  }: ProjectionOptions = {},
): Projection {
  const best = series.reduce((top, p) => Math.max(top, p.e1rm), 0)
  const now = isoDate(today)
  const cutoff = isoDate(new Date(today.getTime() - weeks * 7 * 86_400_000))
  const window = series.filter((p) => p.date >= cutoff)

  if (window.length < minSessions) {
    return {
      perWeek: 0,
      t: 0,
      sessions: window.length,
      fitted: 0,
      daysSinceLast: series.length ? daysBetween(series[series.length - 1].date, now) : 0,
      best,
      blocked: 'not-enough-data',
    }
  }

  // Against days, not against session number: sessions are not evenly spaced,
  // and a per-session slope silently assumes the same training frequency
  // forever. Twice a week and once a fortnight are different answers.
  const first = window[0].date
  const fit = fitAgainstDays(
    window.map((p) => [daysBetween(first, p.date), p.e1rm] as const),
  )
  const last = window[window.length - 1]
  const daysSinceLast = daysBetween(last.date, now)
  // Read the line where you are standing, not where you were in February: the
  // answer to "when" is counted from today, so the line is evaluated there too.
  const fitted = fit.intercept + fit.slope * daysBetween(first, now)
  const base: Projection = {
    perWeek: round(fit.slope * 7, 2),
    t: round(fit.t, 2),
    sessions: window.length,
    fitted: round(fitted, 1),
    daysSinceLast,
    best,
  }

  if (target === undefined) return base
  // Against the best ever, not the fitted line: being told you will hit 100 kg
  // next spring when you already put 102.5 overhead in March is nonsense.
  if (target <= best) return { ...base, blocked: 'reached' }
  if (daysSinceLast > staleDays) return { ...base, blocked: 'stale' }
  if (fit.slope <= 0) return { ...base, blocked: 'flat' }
  if (fit.t < minT) return { ...base, blocked: 'noisy' }

  // Never negative: the line can already be past a target the bar isn't, and
  // "around this month" is the honest reading of that.
  const days = Math.max(0, (target - fitted) / fit.slope)
  if (days > maxYears * 365) return { ...base, blocked: 'too-far' }

  // One standard error either side. Not a confidence interval anyone should
  // quote — it is a way of showing that the date is soft, in the units of the
  // question.
  const fast = fit.slope + fit.se
  const slow = fit.slope - fit.se
  const at = (d: number) => addDays(now, Math.max(0, d))

  return {
    ...base,
    target: {
      kg: target,
      date: at(days),
      earliest: at((target - fitted) / fast),
      latest: slow > 0 ? at((target - fitted) / slow) : undefined,
    },
  }
}

/** Least squares of y against x, with the standard error of the slope. */
function fitAgainstDays(
  points: readonly (readonly [number, number])[],
): { slope: number; intercept: number; se: number; t: number } {
  const n = points.length
  const meanX = points.reduce((s, [x]) => s + x, 0) / n
  const meanY = points.reduce((s, [, y]) => s + y, 0) / n

  let sxx = 0
  let sxy = 0
  for (const [x, y] of points) {
    sxx += (x - meanX) ** 2
    sxy += (x - meanX) * (y - meanY)
  }
  // Every session on one day: a vertical line has no slope to report.
  if (sxx === 0) return { slope: 0, intercept: meanY, se: 0, t: 0 }

  const slope = sxy / sxx
  const intercept = meanY - slope * meanX

  const df = n - 2
  let sse = 0
  for (const [x, y] of points) sse += (y - (intercept + slope * x)) ** 2
  if (df <= 0) return { slope, intercept, se: 0, t: 0 }

  const se = Math.sqrt(sse / df / sxx)
  // A perfect fit is not infinite confidence, it is too few points: three
  // sessions on a straight line happen all the time. Cap it where the Coach
  // caps its own.
  if (se === 0) return { slope, intercept, se: 0, t: slope === 0 ? 0 : Math.sign(slope) * 8 }
  return { slope, intercept, se, t: slope / se }
}

function addDays(iso: string, days: number): string {
  const d = parseISO(iso)
  d.setDate(d.getDate() + Math.round(days))
  return isoDate(d)
}

function round(n: number, places: number): number {
  const f = 10 ** places
  return Math.round(n * f) / f
}

/**
 * Month and year, never a day.
 *
 * "Around April 2027" is as precise as a fitted line through gym sessions can
 * honestly be. "Around 14 April 2027" is the same number wearing a lab coat.
 */
export function projectionMonth(iso: string): string {
  return parseISO(iso).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
}
