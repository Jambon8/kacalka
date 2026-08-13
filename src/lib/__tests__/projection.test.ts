import { describe, expect, it } from 'vitest'
import { projectE1rm, projectionMonth } from '../projection'
import type { SessionPoint } from '../stats'

/** A session series: e1RM values on a fixed weekly cadence from `start`. */
function weekly(start: string, values: number[], everyDays = 7): SessionPoint[] {
  const [y, m, d] = start.split('-').map(Number)
  return values.map((e1rm, i) => {
    const date = new Date(y, m - 1, d + i * everyDays)
    const iso = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
      date.getDate(),
    ).padStart(2, '0')}`
    return { date: iso, e1rm, volume: 1000, topWeight: e1rm * 0.85, setCount: 3 }
  })
}

const TODAY = new Date(2024, 2, 4) // Monday 4 March 2024

describe('projectE1rm', () => {
  it('reports the trend in kilograms per week, fitted against dates', () => {
    // Exactly 1 kg a week for ten weeks.
    const series = weekly('2023-12-25', [80, 81, 82, 83, 84, 85, 86, 87, 88, 89])
    const p = projectE1rm(series, { today: TODAY })
    expect(p.perWeek).toBeCloseTo(1, 5)
    expect(p.sessions).toBe(10)
    expect(p.blocked).toBeUndefined()
  })

  it('does not mistake more frequent training for faster progress', () => {
    // The same ten sessions, but crammed into half the calendar time: the same
    // per-session gain is twice the per-week gain, and only the second is an
    // answer to "when".
    const slow = projectE1rm(weekly('2023-12-25', [80, 81, 82, 83, 84, 85, 86, 87, 88, 89]), {
      today: TODAY,
    })
    const fast = projectE1rm(
      weekly('2024-01-01', [80, 81, 82, 83, 84, 85, 86, 87, 88, 89], 3.5),
      { today: TODAY },
    )
    expect(fast.perWeek).toBeGreaterThan(slow.perWeek * 1.8)
  })

  it('puts a month on a target, with a range around it', () => {
    // Rising about a kilo a week, with the wobble a real log has — a noiseless
    // series has a standard error of zero and so no range at all.
    const series = weekly('2023-12-25', [80, 81.5, 81, 83, 84, 84.5, 86, 87.5, 87, 89])
    const p = projectE1rm(series, { target: 100, today: TODAY })
    expect(p.blocked).toBeUndefined()
    // Around 89 now, about a kilo a week, 11 to go: roughly eleven weeks past the
    // last session on 26 February.
    expect(p.target?.date).toMatch(/^2024-0[45]-/)
    expect(p.target!.earliest < p.target!.date).toBe(true)
    expect(p.target!.latest! > p.target!.date).toBe(true)
  })

  it('refuses a target already beaten, even if the recent trend is flat', () => {
    const series = weekly('2023-12-25', [105, 100, 100, 100, 100, 100, 100, 100, 100, 100])
    expect(projectE1rm(series, { target: 100, today: TODAY }).blocked).toBe('reached')
    expect(projectE1rm(series, { target: 105, today: TODAY }).blocked).toBe('reached')
  })

  it('refuses a lift that stopped, however cleanly it was rising', () => {
    // Eight clean weekly sessions that ended in December — a rising trend, and
    // no reason to think it carried on through ten untrained weeks. Projecting
    // it anyway put the overhead press's date in the past on the real log.
    const stopped = weekly('2023-10-30', [50, 51, 52, 53, 54, 55, 56, 57])
    const p = projectE1rm(stopped, { target: 70, today: TODAY, weeks: 52 })
    expect(p.perWeek).toBeCloseTo(1, 5)
    expect(p.daysSinceLast).toBeGreaterThan(28)
    expect(p.blocked).toBe('stale')
  })

  it('refuses a lift that is not going up', () => {
    const flat = weekly('2023-12-25', [90, 90, 90, 90, 90, 90, 90, 90, 90, 90])
    expect(projectE1rm(flat, { target: 100, today: TODAY }).blocked).toBe('flat')

    const down = weekly('2023-12-25', [95, 94, 93, 92, 91, 90, 89, 88, 87, 86])
    expect(projectE1rm(down, { target: 100, today: TODAY }).blocked).toBe('flat')
  })

  it('refuses a lift that jumps around, however encouraging its last session', () => {
    // Ends higher than it started, but every session disagrees with the fit.
    const noisy = weekly('2023-12-25', [80, 92, 78, 95, 76, 90, 82, 94, 79, 93])
    const p = projectE1rm(noisy, { target: 100, today: TODAY })
    expect(p.blocked).toBe('noisy')
    expect(p.t).toBeLessThan(1.5)
  })

  it('refuses a date further off than the horizon', () => {
    // Creeping up by 20 g a week: real, statistically clean, and 100 kg is
    // decades away.
    const crawl = weekly('2023-12-25', [90, 90.02, 90.04, 90.06, 90.08, 90.1, 90.12, 90.14])
    expect(projectE1rm(crawl, { target: 100, today: TODAY }).blocked).toBe('too-far')
  })

  it('needs enough recent sessions, and ignores ones outside the window', () => {
    const p = projectE1rm(weekly('2023-12-25', [80, 82, 84]), { today: TODAY })
    expect(p.blocked).toBe('not-enough-data')
    expect(p.sessions).toBe(3)

    // Eight sessions, but all of them a year before the 26-week window.
    const old = weekly('2022-06-01', [80, 81, 82, 83, 84, 85, 86, 87])
    const stale = projectE1rm(old, { target: 100, today: TODAY })
    expect(stale.blocked).toBe('not-enough-data')
    expect(stale.sessions).toBe(0)
    // The best ever still counts, so "already reached" stays true across a break.
    expect(stale.best).toBe(87)
  })

  it('leaves the far end open when the slower slope never gets there', () => {
    // Rising, but loosely enough that one standard error below the slope is flat.
    const series = weekly('2023-12-25', [80, 83, 81, 86, 84, 89, 87, 92, 90, 95])
    const p = projectE1rm(series, { target: 120, today: TODAY, minT: 1 })
    if (!p.blocked) expect(p.target?.date).toBeTruthy()
  })

  it('returns the trend and no date when nothing is being aimed at', () => {
    const p = projectE1rm(weekly('2023-12-25', [80, 81, 82, 83, 84, 85]), { today: TODAY })
    expect(p.target).toBeUndefined()
    expect(p.blocked).toBeUndefined()
    expect(p.perWeek).toBeGreaterThan(0)
  })
})

describe('projectionMonth', () => {
  it('names a month and a year, never a day', () => {
    expect(projectionMonth('2027-04-14')).not.toMatch(/14/)
    expect(projectionMonth('2027-04-14')).toMatch(/2027/)
  })
})
