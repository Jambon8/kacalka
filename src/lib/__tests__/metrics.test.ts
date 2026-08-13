import { describe, expect, it } from 'vitest'
import type { SetEntry } from '../../types'
import { e1rm, formatDate, formatKg, isoDate, parseISO, topE1rm, volume, workingSets , repDropOffPct } from '../metrics'

function set(overrides: Partial<SetEntry> = {}): SetEntry {
  return {
    id: 1,
    workoutId: 1,
    exerciseId: 1,
    setNumber: 1,
    reps: 5,
    weight: 100,
    ...overrides,
  }
}

describe('e1rm', () => {
  it('uses the Epley formula', () => {
    expect(e1rm(100, 5)).toBeCloseTo(100 * (1 + 5 / 30))
    expect(e1rm(80, 8)).toBeCloseTo(80 * (1 + 8 / 30))
  })

  it('returns 0 for non-positive weight or reps', () => {
    expect(e1rm(0, 5)).toBe(0)
    expect(e1rm(-10, 5)).toBe(0)
    expect(e1rm(100, 0)).toBe(0)
    expect(e1rm(100, -5)).toBe(0)
  })
})

describe('workingSets', () => {
  it('excludes warm-up sets', () => {
    const sets = [set({ id: 1, isWarmup: true }), set({ id: 2, isWarmup: false }), set({ id: 3 })]
    expect(workingSets(sets).map((s) => s.id)).toEqual([2, 3])
  })
})

describe('volume', () => {
  it('sums reps times weight, excluding warm-ups', () => {
    const sets = [
      set({ reps: 5, weight: 100, isWarmup: true }), // 500, must not count
      set({ reps: 5, weight: 100 }), // 500
      set({ reps: 8, weight: 90 }), // 720
    ]
    expect(volume(sets)).toBe(1220)
  })
})

describe('topE1rm', () => {
  it('takes the best e1RM across working sets only', () => {
    const sets = [
      set({ reps: 3, weight: 200, isWarmup: true }), // huge e1RM, but a warm-up
      set({ reps: 5, weight: 100 }), // e1rm ~116.67
      set({ reps: 8, weight: 90 }), // e1rm 90*(1+8/30) = 114
    ]
    expect(topE1rm(sets)).toBeCloseTo(100 * (1 + 5 / 30))
  })

  it('is 0 when there are no working sets', () => {
    expect(topE1rm([set({ isWarmup: true })])).toBe(0)
    expect(topE1rm([])).toBe(0)
  })
})

describe('isoDate', () => {
  it('formats year, month and day as local calendar fields, zero-padded', () => {
    expect(isoDate(new Date(2024, 2, 5))).toBe('2024-03-05')
    expect(isoDate(new Date(2024, 11, 31))).toBe('2024-12-31')
  })

  it('uses local calendar days, never UTC, even near a UTC day boundary', () => {
    const originalTZ = process.env.TZ
    try {
      // UTC+14: local midnight is still the previous day in UTC.
      process.env.TZ = 'Pacific/Kiritimati'
      const justAfterLocalMidnight = new Date(2024, 0, 1, 0, 30)
      expect(justAfterLocalMidnight.toISOString().slice(0, 10)).toBe('2023-12-31')
      expect(isoDate(justAfterLocalMidnight)).toBe('2024-01-01')

      // UTC-11: local 23:30 is already the next day in UTC.
      process.env.TZ = 'Etc/GMT+11'
      const justBeforeLocalMidnight = new Date(2024, 0, 1, 23, 30)
      expect(justBeforeLocalMidnight.toISOString().slice(0, 10)).toBe('2024-01-02')
      expect(isoDate(justBeforeLocalMidnight)).toBe('2024-01-01')
    } finally {
      process.env.TZ = originalTZ
    }
  })
})

describe('parseISO', () => {
  it('round-trips with isoDate', () => {
    expect(isoDate(parseISO('2024-03-05'))).toBe('2024-03-05')
  })

  it('parses to local midnight, not UTC midnight', () => {
    const d = parseISO('2024-03-05')
    expect(d.getFullYear()).toBe(2024)
    expect(d.getMonth()).toBe(2)
    expect(d.getDate()).toBe(5)
    expect(d.getHours()).toBe(0)
  })
})

describe('formatKg', () => {
  it('renders whole numbers without decimals', () => {
    expect(formatKg(100)).toBe('100 kg')
  })

  it('renders fractional kilos to one decimal place', () => {
    expect(formatKg(92.5)).toBe('92.5 kg')
  })
})

describe('formatDate', () => {
  it('renders a human-readable weekday, day, month and year', () => {
    // 2024-03-05 is a Tuesday.
    expect(formatDate('2024-03-05')).toBe('Tue, Mar 5, 2024')
  })
})

describe('repDropOffPct', () => {
  const at = (weight: number, reps: number, i: number): SetEntry =>
    set({ id: i, setNumber: i, reps, weight })

  it('measures how far reps fell across sets at one weight', () => {
    // 85 kg for 6,6,4 — the shape of a lifter reaching the end of what they had.
    expect(repDropOffPct([at(85, 6, 1), at(85, 6, 2), at(85, 4, 3)])).toBeCloseTo(33.33, 2)
  })

  it('is zero when every set held its reps', () => {
    expect(repDropOffPct([at(60, 8, 1), at(60, 8, 2), at(60, 8, 3)])).toBe(0)
  })

  it('is zero when reps went up', () => {
    expect(repDropOffPct([at(60, 6, 1), at(60, 8, 2)])).toBe(0)
  })

  it('ignores ascending sets, where a rep change means a weight change', () => {
    // 80x6, 85x4, 90x3 is a ramp, not fatigue — no weight repeats.
    expect(repDropOffPct([at(80, 6, 1), at(85, 4, 2), at(90, 3, 3)])).toBe(0)
  })

  it('takes the worst run when several weights repeat', () => {
    const sets = [at(60, 10, 1), at(60, 9, 2), at(70, 8, 3), at(70, 4, 4)]
    expect(repDropOffPct(sets)).toBeCloseTo(50, 2)
  })

  it('ignores warm-ups, which are meant to be easy', () => {
    const sets = [
      { ...at(85, 10, 1), isWarmup: true },
      { ...at(85, 3, 2), isWarmup: true },
      at(85, 6, 3),
      at(85, 6, 4),
    ]
    expect(repDropOffPct(sets)).toBe(0)
  })
})
