import type { Exercise, Muscle, SetEntry } from '../types'
import { MUSCLE_LABELS, isGymSpecific } from '../types'
import { daysBetween, formatDate, isoDate, parseISO, repDropOffPct, workingSets } from './metrics'
import {
  exerciseSeries,
  gymHistory,
  muscleCredits,
  relativeWeeklyWork,
  weekStart,
  type Dataset,
  type SessionPoint,
} from './stats'

/**
 * Every threshold the engine uses. Defaults encode ordinary training practice;
 * Settings will expose these unchanged (Phase 4).
 */
export interface CoachConfig {
  /** Sessions in the rolling trend window. */
  window: number
  /** Sessions on an exercise before any advice at all. */
  minSessions: number
  /** Weeks of overall history before whole-programme advice (balance, staleness). */
  minWeeks: number
  /**
   * How far a trend must stand out from an exercise's own scatter before it
   * counts, as a t-statistic on the fitted slope.
   *
   * This replaced a fixed percentage, which could not work: across a real log
   * the session-to-session e1RM swing ranges from 0.4% on a steady dumbbell
   * press to 10.8% on curls, so a single percentage is either under the noise on
   * most lifts or over the signal on the calm ones. Measuring each lift against
   * itself is the only threshold that means the same thing everywhere.
   */
  trendSensitivity: number
  /**
   * Smallest e1RM move across the window that counts as a direction at all, %.
   *
   * A floor, not the gate. Three perfectly consistent sessions rising 1% have no
   * residual scatter, so confidence alone calls that a certain trend — but an
   * estimated 1RM is not measurable to a fraction of a percent, and a move
   * smaller than the estimate's own resolution is not a move.
   */
  minChangePct: number
  /** Rep fall-off inside a session that counts as working near your limit, %. */
  dropOffPct: number
  /** A completed week this far below the median of the previous four is a deload, %. */
  deloadDropPct: number
  /** Most findings to return. Twenty cards is a list, not advice. */
  maxFindings: number
  /**
   * Most findings of any single kind.
   *
   * Without this the cap is filled by whichever detector is loudest, and a
   * neglected muscle loses its place to a fourth regression. Ranking should
   * decide what you see first, not crowd out every other kind of problem.
   */
  maxPerKind: number
  /** Weeks on one exercise before it counts as stale. */
  stalenessWeeks: number
  /** Weeks missing before a regular exercise counts as dropped. */
  droppedWeeks: number
  /**
   * Weeks missing after which it stops being news, because it is no longer a
   * lapse — it is a change of programme.
   *
   * Without a ceiling, a fifteen-month log reports every movement you have ever
   * abandoned, forever: three of eight cards were cable flyes and lateral raises
   * the lifter stopped doing when they changed gym half a year earlier. Worse, the advice
   * that came with them ("ease back in around 90% of your last weight") is
   * actively bad after six months away.
   */
  droppedMaxWeeks: number
  /** A muscle under this fraction of the median muscle's volume is lagging. */
  imbalanceRatio: number
  /** Working rep range for double progression. */
  repRange: [number, number]
  /** Deload size, %. */
  deloadPct: number
}

export const DEFAULT_CONFIG: CoachConfig = {
  window: 5,
  minSessions: 3,
  minWeeks: 4,
  // 1.5 on 5 sessions (3 degrees of freedom) is deliberately permissive — the
  // engine should still speak up early, just not about noise.
  trendSensitivity: 1.5,
  minChangePct: 1.5,
  dropOffPct: 20,
  deloadDropPct: 20,
  maxFindings: 8,
  maxPerKind: 3,
  stalenessWeeks: 8,
  droppedWeeks: 3,
  droppedMaxWeeks: 12,
  imbalanceRatio: 0.5,
  repRange: [8, 12],
  deloadPct: 10,
}

export type SuggestionKind =
  | 'deload'
  | 'fatigue'
  | 'more'
  | 'regression'
  | 'stall'
  | 'dropped'
  | 'staleness'
  | 'imbalance'
  | 'progress'

export interface Suggestion {
  kind: SuggestionKind
  /** Lower sorts first. */
  priority: number
  exerciseId?: number
  muscle?: Muscle
  /**
   * Set when the finding only looked at one gym, so the screen can say so —
   * otherwise "your last 5 sessions" silently means something narrower than
   * the sessions you remember doing.
   */
  gym?: number
  title: string
  /** Plain English, always citing the numbers that triggered it. */
  reason: string
  actions: string[]
}

export interface ExerciseFeatures {
  exerciseId: number
  series: SessionPoint[]
  /** e1RM change across the window, %. Reported, never used to decide. */
  changePct: number
  /** e1RM kg gained per session across the window. */
  slope: number
  /**
   * The slope divided by its own standard error. Sign carries direction, size
   * carries confidence: a lift that jumps around gets a large error and so a
   * small t, and stops generating advice about nothing.
   */
  slopeT: number
  /** Mean session-to-session e1RM swing across the whole series, %. */
  noisePct: number
  /** Change in heaviest working weight across the window, kg. */
  topWeightDelta: number
  /** Rep fall-off across same-weight sets in the latest session, %. */
  dropOffPct: number
  /** Mean rep fall-off across the window's earlier sessions, %. */
  baselineDropOffPct: number
  /**
   * Whether the fitted direction survives dropping the most recent session.
   *
   * Least squares reads a step as a slope: four sessions at 66.7 kg followed by
   * one at 63.3 has almost no residual in its flat part, so the standard error
   * collapses and a single ordinary session looks like a significant decline.
   * Refitting without the last point separates a trend from one bad day, and on
   * a real log it removed exactly the two false alarms confidence alone kept.
   */
  trendHoldsWithoutLatest: boolean
  daysSinceLast: number
  weeksTraining: number
  lastSets: SetEntry[]
}

export function exerciseFeatures(
  data: Dataset,
  exerciseId: number,
  config: CoachConfig,
  today = new Date(),
  gym?: number,
): ExerciseFeatures | undefined {
  const series = exerciseSeries(data, exerciseId, gym)
  if (series.length === 0) return undefined

  const window = series.slice(-config.window)
  const first = window[0]
  const last = window[window.length - 1]

  const fit = fitTrend(window.map((p) => p.e1rm))

  const dates = new Map(data.workouts.map((w) => [w.id!, w.date]))
  const setsOn = (date: string) =>
    data.sets.filter((s) => s.exerciseId === exerciseId && dates.get(s.workoutId) === date)
  const earlierDrops = window
    .slice(0, -1)
    .map((p) => repDropOffPct(setsOn(p.date)))
  const lastSets = workingSets(
    data.sets.filter((s) => s.exerciseId === exerciseId && dates.get(s.workoutId) === last.date),
  ).sort((a, b) => a.setNumber - b.setNumber)

  return {
    exerciseId,
    series,
    changePct: first.e1rm > 0 ? ((last.e1rm - first.e1rm) / first.e1rm) * 100 : 0,
    slope: fit.slope,
    slopeT: fit.t,
    // Measured over everything logged, not just the window: noise is a property
    // of the lift, and more sessions make a steadier estimate of it.
    noisePct: meanSwingPct(series.map((p) => p.e1rm)),
    topWeightDelta: last.topWeight - first.topWeight,
    dropOffPct: repDropOffPct(lastSets),
    baselineDropOffPct: earlierDrops.length
      ? earlierDrops.reduce((a, b) => a + b, 0) / earlierDrops.length
      : 0,
    trendHoldsWithoutLatest:
      window.length >= 4 &&
      Math.sign(fitTrend(window.slice(0, -1).map((p) => p.e1rm)).slope) ===
        Math.sign(fit.slope),
    daysSinceLast: daysBetween(last.date, isoDate(today)),
    weeksTraining: Math.floor(daysBetween(series[0].date, isoDate(today)) / 7),
    lastSets,
  }
}

export function coachSuggestions(
  data: Dataset,
  exercises: Exercise[],
  config: CoachConfig = DEFAULT_CONFIG,
  today = new Date(),
): Suggestion[] {
  const byId = new Map(exercises.map((e) => [e.id!, e]))
  const out: Suggestion[] = []

  const trainedIds = [...new Set(workingSets(data.sets).map((s) => s.exerciseId))]

  for (const exerciseId of trainedIds) {
    const exercise = byId.get(exerciseId)
    if (!exercise) continue

    /*
     * A machine or cable load is a number on a pin, not a force — 57.5 on one
     * gym's stack is 31.25 on another's. Judging those series across gyms would
     * report a deload every time they train somewhere else, so each gym-specific
     * lift is assessed only where it was last trained. Barbells and dumbbells
     * are absolute and stay pooled.
     */
    const gym = isGymSpecific(exercise.category)
      ? gymHistory(data, exerciseId)[0]?.gym
      : undefined
    const features = exerciseFeatures(data, exerciseId, config, today, gym)
    if (!features) continue

    // Confidence gate: two sessions is noise, not a trend.
    if (features.series.length < config.minSessions) continue

    // Every finding below is about this one exercise, so they all inherit the
    // gym it was judged at — the screen needs it to caption the numbers.
    const add = (s: Suggestion) => out.push(gym === undefined ? s : { ...s, gym })

    const name = exercise.name
    const { changePct, daysSinceLast, series } = features
    const sessions = Math.min(series.length, config.window)

    /*
     * Two different orderings live here, and they are not the same thing:
     *
     *   - The order of these checks decides which single finding applies to one
     *     exercise. Absence beats trend: if you haven't squatted in seven weeks,
     *     "your squat is down 7.5%" is measured over stale sessions, and telling
     *     you to deload and check your sleep is nonsense — you aren't training
     *     it at all. So `dropped` is tested before `regression`.
     *   - `priority` decides how findings rank against *other exercises* in the
     *     list. There, a lift actively getting worse while you train it (1)
     *     outranks one you've stopped doing (3).
     *
     * A single exercise therefore never reports as `regression` once it is also
     * `dropped`. That is intended, not an oversight.
     */
    if (daysSinceLast >= config.droppedWeeks * 7) {
      // Past the ceiling nothing is reported at all — and the trend detectors
      // below must not run either, since they would be reading a series that
      // stopped months ago.
      if (daysSinceLast <= config.droppedMaxWeeks * 7) {
        add({
          kind: 'dropped',
          priority: 3,
          exerciseId,
          title: `${name} has gone missing`,
          reason: `Last done ${daysSinceLast} days ago, after ${series.length} sessions. Strength you built is sitting idle.`,
          actions: [
            `Put it back in this week, starting around ${formatWeight(lastTopWeight(features) * 0.9)} to ease back in.`,
            'If you dropped it on purpose, swap in something for the same muscle so the volume is not lost.',
          ],
        })
      }
      continue
    }

    const { slopeT, noisePct, topWeightDelta } = features
    const heavier = topWeightDelta > 0
    const swing = noisePct >= 0.05 ? `${noisePct.toFixed(1)}%` : 'almost nothing'

    /*
     * One verdict on the trend, decided once and reused, so a lift can never be
     * "declining" for one detector and "still working" for the next.
     *
     * A direction only counts when it clears the lift's own scatter *and*
     * survives dropping the latest session. Everything else is 0 — no direction
     * — which is a real answer, not a missing one.
     */
    const trending =
      Math.abs(changePct) >= config.minChangePct &&
      Math.abs(slopeT) >= config.trendSensitivity &&
      features.trendHoldsWithoutLatest
    const direction = trending ? Math.sign(features.slope) : 0

    /*
     * Two independent readings have to agree before this claims a decline: the
     * fitted e1RM trend must stand clear of the lift's own scatter, and the
     * heaviest weight actually loaded must not have gone up. The second is
     * the anchor — reps wander with sleep and coffee, but the number on the bar
     * is a decision, and a lift being loaded heavier than it was is not going
     * backwards whatever the arithmetic says.
     */
    if (direction < 0 && !heavier) {
      add({
        kind: 'regression',
        priority: 1,
        exerciseId,
        title: `${name} is going backwards`,
        reason: `Estimated 1RM is down ${Math.abs(changePct).toFixed(1)}% over your last ${sessions} sessions — a bigger move than the ${swing} this lift usually swings between sessions, so it is unlikely to be noise.`,
        actions: [
          `Deload: drop about ${config.deloadPct}% to ${formatWeight(lastTopWeight(features) * (1 - config.deloadPct / 100))} for a week, then build back.`,
          'Check sleep, food and how much other work this muscle is getting — regression is usually recovery, not programming.',
          ...swapActions(exercise, exercises, data, today),
        ],
      })
      continue
    }

    // A stall is the absence of a trend, so it needs a full window to stand on;
    // and if the bar got heavier, nothing is stuck.
    if (direction === 0 && !heavier) {
      // Not enough sessions to call it either way. Saying nothing is the honest
      // answer; the previous fall-through called this "progressing".
      if (series.length < config.window) continue
      add({
        kind: 'stall',
        priority: 4,
        exerciseId,
        title: `${name} has stalled`,
        reason: `Across your last ${sessions} sessions the estimated 1RM has no clear direction and the top weight hasn't moved off ${formatWeight(lastTopWeight(features))}.`,
        actions: [
          repSchemeAction(features, config),
          'Add a set — more volume at the same weight often breaks a stall on its own.',
          ...swapActions(exercise, exercises, data, today),
        ],
      })
      continue
    }

    /*
     * Same weight, and the reps inside the session are falling further than they
     * used to. Nothing is down yet — the trend can still be flat or rising — but
     * finishing the same work is costing more than it did, which is what a
     * plateau looks like before it shows up in the estimated 1RM.
     */
    if (
      !heavier &&
      features.dropOffPct >= config.dropOffPct &&
      features.dropOffPct > features.baselineDropOffPct * 1.5 &&
      series.length >= config.minSessions
    ) {
      add({
        kind: 'fatigue',
        priority: 5,
        exerciseId,
        title: `${name} is costing you more`,
        reason: `Last session your reps fell ${features.dropOffPct.toFixed(0)}% across sets at the same weight, against ${features.baselineDropOffPct.toFixed(0)}% typical. The weight hasn't changed — finishing it has got harder.`,
        actions: [
          'Rest longer between sets before changing anything — this often is only that.',
          `Hold ${formatWeight(lastTopWeight(features))} and aim to match reps on every set before adding weight.`,
          'If it persists for a third session, take the light week now rather than after it stalls.',
        ],
      })
      continue
    }

    if (direction > 0 && features.weeksTraining >= config.stalenessWeeks) {
      add({
        kind: 'staleness',
        priority: 6,
        exerciseId,
        title: `${name} is still working, but it's been ${features.weeksTraining} weeks`,
        reason: `Up ${Math.abs(changePct).toFixed(1)}% over your last ${sessions} sessions, on the same movement since ${formatDate(series[0].date)}.`,
        actions: [
          'Nothing is broken — keep going while it works.',
          ...swapActions(exercise, exercises, data, today, 'Have a variation ready for when it stops: '),
        ],
      })
      continue
    }

    add({
      kind: 'progress',
      priority: 7,
      exerciseId,
      title: `${name} is progressing`,
      reason: heavier
        ? `Top weight is up ${formatWeight(topWeightDelta)} across your last ${sessions} sessions.`
        : `Estimated 1RM up ${changePct.toFixed(1)}% over your last ${sessions} sessions.`,
      actions: [doubleProgressionAction(features, config)],
    })
  }

  out.push(...imbalanceSuggestions(data, exercises, config, today))

  /*
   * A light week is one fact about the programme, not one fact per exercise.
   *
   * Before this, a single deload week produced eleven separate "going backwards"
   * cards, each prescribing a 10% drop — telling the lifter to deload movements they had
   * just deloaded. When the week itself explains the dip, the week is what gets
   * reported and the per-exercise decline advice stands down. Absences and
   * imbalances survive: those are not explained by training lighter.
   */
  const deload = weeklyDeload(data, exercises, config, today)
  let findings = out
  if (deload) {
    const explained = out.filter((f) => f.kind === 'regression')
    findings = out.filter((f) => f.kind !== 'regression')
    findings.push({
      kind: 'deload',
      priority: 2,
      title: 'You trained lighter last week',
      reason: `Week of ${formatDate(deload.week)}: ${Math.round(deload.dropPct)}% less work than your usual week.${
        explained.length
          ? ` ${explained.length} ${explained.length === 1 ? 'lift looks' : 'lifts look'} down as a result, which is what a lighter week looks like rather than ${explained.length === 1 ? 'a problem' : 'eleven problems'}.`
          : ''
      }`,
      actions: [
        'If that was deliberate, nothing to do — go back to your normal loads this week.',
        'If it was not, the usual causes are sleep, food and time, not your programme.',
        ...(explained.length
          ? [
              `Held back so you are not told to deload twice: ${explained
                .map((f) => f.title.replace(' is going backwards', ''))
                .join(', ')}.`,
            ]
          : []),
      ],
    })
  }

  findings.sort((a, b) => a.priority - b.priority || a.title.localeCompare(b.title))

  const perKind = new Map<SuggestionKind, number>()
  const total = findings.length
  findings = findings.filter((f) => {
    const seen = perKind.get(f.kind) ?? 0
    if (seen >= config.maxPerKind) return false
    perKind.set(f.kind, seen + 1)
    return true
  })
  const trimmedByKind = total - findings.length

  /*
   * Ranked, then cut. Everything above is still computed and still true — but a
   * screen of twenty cards is a list to scroll past, and the point of ranking is
   * that the tail is the part you were never going to act on.
   */
  if (findings.length <= config.maxFindings && trimmedByKind === 0) return findings
  const kept = findings.slice(0, Math.max(1, config.maxFindings - 1))
  const hidden = findings.length - kept.length + trimmedByKind
  kept.push({
    kind: 'more',
    priority: 99,
    title: `${hidden} smaller ${hidden === 1 ? 'finding' : 'findings'} not shown`,
    reason:
      'Ranked below the ones above. They are still in your numbers — the Stats tab has every exercise.',
    actions: [],
  })
  return kept
}

/**
 * Double progression: climb the rep range at a fixed weight, then add weight and
 * drop back to the bottom of the range. The whole progressive-overload loop,
 * driven only by what you logged.
 */
function doubleProgressionAction(features: ExerciseFeatures, config: CoachConfig): string {
  const [low, high] = config.repRange
  const sets = features.lastSets
  if (sets.length === 0) return `Keep going — aim for ${low}–${high} reps a set.`

  const weight = sets[sets.length - 1].weight
  const allAtTop = sets.every((s) => s.reps >= high)
  if (allAtTop) {
    const next = roundToPlate(weight * 1.025)
    return `You hit ${high} reps on every set at ${formatWeight(weight)} — add weight: go to ${formatWeight(next)} and drop back to ${low} reps.`
  }
  const lowest = Math.min(...sets.map((s) => s.reps))
  return `Stay at ${formatWeight(weight)} and add a rep — your weakest set was ${lowest}, aim for ${Math.min(lowest + 1, high)} before adding weight.`
}

function repSchemeAction(features: ExerciseFeatures, config: CoachConfig): string {
  const reps = features.lastSets.map((s) => s.reps)
  const avg = reps.length ? reps.reduce((a, b) => a + b, 0) / reps.length : config.repRange[0]
  if (avg <= 5) {
    return `Change the rep scheme: you've been at ~${Math.round(avg)} reps — try 8–12 for a few weeks, then come back heavy.`
  }
  if (avg >= 10) {
    return `Change the rep scheme: you've been at ~${Math.round(avg)} reps — try heavy triples or 5s for a few weeks.`
  }
  return `Change the rep scheme: you've been at ~${Math.round(avg)} reps — move to either heavy 3–5s or higher 12–15s to change the stimulus.`
}

/**
 * Same primary muscle is mandatory; a different movement pattern, equipment you
 * have used before, and freshness all add to the score.
 */
export function swapCandidates(
  stalled: Exercise,
  exercises: Exercise[],
  data: Dataset,
  today = new Date(),
  limit = 3,
): Exercise[] {
  const dates = new Map(data.workouts.map((w) => [w.id!, w.date]))
  const lastDone = new Map<number, string>()
  for (const s of workingSets(data.sets)) {
    const date = dates.get(s.workoutId)
    if (!date) continue
    const current = lastDone.get(s.exerciseId)
    if (!current || date > current) lastDone.set(s.exerciseId, date)
  }

  return exercises
    .filter((e) => e.id !== stalled.id && e.primaryMuscle === stalled.primaryMuscle)
    .map((e) => {
      const last = lastDone.get(e.id!)
      let score = 0
      if (e.category !== stalled.category) score += 2
      if (last) score += 1
      if (!last || daysBetween(last, isoDate(today)) > 14) score += 1
      return { exercise: e, score }
    })
    .sort((a, b) => b.score - a.score || a.exercise.name.localeCompare(b.exercise.name))
    .slice(0, limit)
    .map((c) => c.exercise)
}

function swapActions(
  stalled: Exercise,
  exercises: Exercise[],
  data: Dataset,
  today: Date,
  prefix = 'Swap it: ',
): string[] {
  const candidates = swapCandidates(stalled, exercises, data, today)
  if (candidates.length === 0) return []
  const names = candidates.map((c) => `${c.name} (${c.category})`).join(', ')
  return [`${prefix}${names} — same ${MUSCLE_LABELS[stalled.primaryMuscle].toLowerCase()}, different movement.`]
}

/**
 * Compares recent volume per primary muscle. Only muscles you have actually
 * trained are considered — the app shouldn't lecture you about calves you've
 * never done, only about the ones you've quietly stopped doing.
 */
function imbalanceSuggestions(
  data: Dataset,
  exercises: Exercise[],
  config: CoachConfig,
  today: Date,
): Suggestion[] {
  const firstSession = data.workouts
    .filter((w) => data.sets.some((s) => s.workoutId === w.id))
    .map((w) => w.date)
    .sort()[0]
  if (!firstSession) return []
  if (daysBetween(firstSession, isoDate(today)) < config.minWeeks * 7) return []

  const byId = new Map(exercises.map((e) => [e.id!, e]))
  const dates = new Map(data.workouts.map((w) => [w.id!, w.date]))
  const cutoff = parseISO(weekStart(isoDate(today)))
  cutoff.setDate(cutoff.getDate() - (config.minWeeks - 1) * 7)
  const since = isoDate(cutoff)

  // Same half-credit rule as the Stats screen, from the same helper — the two
  // must agree, or the chart and the advice contradict each other.
  const recent = new Map<Muscle, number>()
  const everTrained = new Set<Muscle>()
  for (const s of workingSets(data.sets)) {
    const exercise = byId.get(s.exerciseId)
    const date = dates.get(s.workoutId)
    if (!exercise || !date) continue
    const load = s.reps * s.weight
    for (const [muscle, share] of muscleCredits(exercise)) {
      everTrained.add(muscle)
      if (date >= since) recent.set(muscle, (recent.get(muscle) ?? 0) + load * share)
    }
  }
  if (everTrained.size < 2) return []

  const volumes = [...everTrained].map((m) => recent.get(m) ?? 0)
  const mid = median(volumes)
  if (mid <= 0) return []

  return [...everTrained]
    .filter((m) => (recent.get(m) ?? 0) < mid * config.imbalanceRatio)
    .sort((a, b) => (recent.get(a) ?? 0) - (recent.get(b) ?? 0))
    .map((muscle) => {
      const vol = recent.get(muscle) ?? 0
      return {
        kind: 'imbalance' as const,
        priority: 5,
        muscle,
        // Phrased around the muscle rather than "Hamstrings is…", since some
        // muscle labels are plural and some singular.
        title: `Falling behind on ${MUSCLE_LABELS[muscle].toLowerCase()}`,
        reason:
          vol === 0
            ? `Nothing logged for ${MUSCLE_LABELS[muscle].toLowerCase()} in the last ${config.minWeeks} weeks, though you have trained it before.`
            : `Only ${Math.round(vol)} kg of volume in the last ${config.minWeeks} weeks — under half the ${Math.round(mid)} kg your median muscle gets.`,
        actions: [
          `Add a set or two for ${MUSCLE_LABELS[muscle].toLowerCase()} to your next couple of sessions.`,
          `Exercises you already know: ${exercises
            .filter((e) => e.primaryMuscle === muscle)
            .slice(0, 3)
            .map((e) => e.name)
            .join(', ')}.`,
          ...directWorkNote(exercises, muscle),
        ],
      }
    })
}

/**
 * Least-squares slope of y against its index, plus how much to believe it.
 *
 * `t` is the slope over its standard error. Two points can define a line but say
 * nothing about whether it is real, so anything under three sessions returns
 * t = 0 and generates no trend advice. A perfectly straight line has no residual
 * error and would give t = Infinity; it is clamped, because "certain" is not a
 * number this engine should ever print.
 */
function fitTrend(values: number[]): { slope: number; t: number } {
  const n = values.length
  if (n < 2) return { slope: 0, t: 0 }

  const meanX = (n - 1) / 2
  const meanY = values.reduce((a, b) => a + b, 0) / n
  let sxy = 0
  let sxx = 0
  for (let i = 0; i < n; i++) {
    sxy += (i - meanX) * (values[i] - meanY)
    sxx += (i - meanX) ** 2
  }
  if (sxx === 0) return { slope: 0, t: 0 }
  const slope = sxy / sxx

  const df = n - 2
  if (df <= 0) return { slope, t: 0 }
  const intercept = meanY - slope * meanX
  let sse = 0
  for (let i = 0; i < n; i++) sse += (values[i] - (intercept + slope * i)) ** 2
  const se = Math.sqrt(sse / df / sxx)
  if (se === 0) return { slope, t: slope === 0 ? 0 : Math.sign(slope) * MAX_T }
  return { slope, t: clamp(slope / se, -MAX_T, MAX_T) }
}

const MAX_T = 12

function clamp(n: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, n))
}

/** Mean absolute session-to-session change, as a % of the earlier session. */
function meanSwingPct(values: number[]): number {
  if (values.length < 2) return 0
  let total = 0
  let count = 0
  for (let i = 1; i < values.length; i++) {
    if (values[i - 1] <= 0) continue
    total += (Math.abs(values[i] - values[i - 1]) / values[i - 1]) * 100
    count++
  }
  return count ? total / count : 0
}

/**
 * A completed week whose volume fell well below the recent norm.
 *
 * The current week is excluded — comparing a week that is one session old
 * against four finished ones reports a deload every Monday. Volume is used
 * rather than e1RM because it is a sum over the whole session and barely moves
 * on rep-to-rep luck, which is exactly what makes it readable at week scale.
 */
function weeklyDeload(
  data: Dataset,
  exercises: Exercise[],
  config: CoachConfig,
  today: Date,
): { week: string; dropPct: number } | undefined {
  // Not kilograms. Raw weekly volume sums machine loads across gyms, so a normal
  // week at the gym whose stacks are labelled lower read as a 20% deload — this
  // detector was reporting a light week for changing buildings.
  const weeks = relativeWeeklyWork(data, exercises, 8, today)
  const thisWeek = weekStart(isoDate(today))
  const completed = weeks.filter((w) => w.week < thisWeek && w.work > 0)
  if (completed.length < 3) return undefined

  const latest = completed[completed.length - 1]
  const before = completed.slice(-5, -1).map((w) => w.work)
  if (before.length < 2) return undefined
  const usual = median(before)
  if (usual <= 0) return undefined

  const dropPct = ((usual - latest.work) / usual) * 100
  if (dropPct < config.deloadDropPct) return undefined
  return { week: latest.week, dropPct }
}

function lastTopWeight(features: ExerciseFeatures): number {
  return features.series[features.series.length - 1]?.topWeight ?? 0
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

/** Nearest 2.5 kg — the smallest jump most gyms can actually load. */
function roundToPlate(kg: number): number {
  return Math.round(kg / 2.5) * 2.5
}

function formatWeight(kg: number): string {
  const rounded = roundToPlate(kg)
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)} kg`
}

/**
 * With indirect work counted, a muscle can be "behind" while still getting a lot
 * of half-credit volume — triceps from every press, biceps from every row. That
 * is a different problem from never training it, and it wants different advice.
 */
function directWorkNote(exercises: Exercise[], muscle: Muscle): string[] {
  const direct = exercises.filter((e) => e.primaryMuscle === muscle).length
  if (direct === 0) return []
  return [
    `Indirect work counts half here, so pressing and rowing already feed ${MUSCLE_LABELS[
      muscle
    ].toLowerCase()} — if it is still behind, it needs a movement of its own.`,
  ]
}
