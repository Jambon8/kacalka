import type { SetEntry } from '../types'

/** Epley estimated 1-rep max — the fair way to compare 5×100kg against 8×90kg. */
export function e1rm(weight: number, reps: number): number {
  if (weight <= 0 || reps <= 0) return 0
  return weight * (1 + reps / 30)
}

export function workingSets(sets: SetEntry[]): SetEntry[] {
  return sets.filter((s) => !s.isWarmup)
}

/** Σ reps × weight, warm-ups excluded. */
export function volume(sets: SetEntry[]): number {
  return workingSets(sets).reduce((sum, s) => sum + s.reps * s.weight, 0)
}

/** Best estimated 1RM across the given sets — the per-session "how strong today" number. */
export function topE1rm(sets: SetEntry[]): number {
  return workingSets(sets).reduce((best, s) => Math.max(best, e1rm(s.weight, s.reps)), 0)
}

/** A Date rendered as a local calendar day, "YYYY-MM-DD" — never UTC. */
export function isoDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function parseISO(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d)
}

/**
 * Whole days from one calendar day to another. Rounded, because a spring
 * clock change makes a day 23 hours long and a truncating division would lose
 * it — and these numbers end up as slopes per day.
 */
export function daysBetween(fromISO: string, toISO: string): number {
  return Math.round((parseISO(toISO).getTime() - parseISO(fromISO).getTime()) / 86_400_000)
}

export function formatKg(kg: number): string {
  return `${Number.isInteger(kg) ? kg : kg.toFixed(1)} kg`
}

export function formatDate(iso: string): string {
  return parseISO(iso).toLocaleDateString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}

/**
 * How far reps fell across sets at the same weight, as a percentage.
 *
 * This is proximity to failure, recorded for free. RPE was the obvious way to
 * capture it, but it needs a judgement call typed in mid-set and it has never
 * been used once in this log; rep drop-off is already there, in a third of all
 * same-weight runs. `85 kg 6,6,4` is a lifter reaching the end of what they had.
 *
 * Runs of one set say nothing and are skipped. The worst run in the group wins,
 * because one exercise ground to a halt is the signal, not the average.
 */
export function repDropOffPct(sets: SetEntry[]): number {
  const byWeight = new Map<number, number[]>()
  for (const s of workingSets(sets)) {
    const list = byWeight.get(s.weight) ?? []
    list.push(s.reps)
    byWeight.set(s.weight, list)
  }

  let worst = 0
  for (const reps of byWeight.values()) {
    if (reps.length < 2) continue
    const first = reps[0]
    const last = reps[reps.length - 1]
    if (first <= 0 || last >= first) continue
    worst = Math.max(worst, ((first - last) / first) * 100)
  }
  return worst
}
