import { describe, expect, it } from 'vitest'
import { formatClock, restIsStale, restRemaining, STALE_AFTER_MS, type RestState } from '../rest'

function timer(startedAt: number, seconds: number): RestState {
  return { exerciseId: 1, startedAt, seconds }
}

describe('restRemaining', () => {
  const started = 1_000_000

  it('counts down from the target', () => {
    expect(restRemaining(timer(started, 180), started)).toBe(180)
    expect(restRemaining(timer(started, 180), started + 60_000)).toBe(120)
  })

  it('goes negative rather than stopping at zero', () => {
    // How long you actually rested is the useful number once the target is gone.
    expect(restRemaining(timer(started, 90), started + 100_000)).toBe(-10)
  })

  it('is right after the tab was suspended, because it never counted ticks', () => {
    // The whole reason the clock is a subtraction: a backgrounded phone stops
    // firing timers, and an accumulated count would be minutes wrong here.
    expect(restRemaining(timer(started, 120), started + 119_000)).toBe(1)
  })
})

describe('restIsStale', () => {
  it('holds while you are plausibly still in the gym', () => {
    expect(restIsStale(timer(0, 120), 20 * 60_000)).toBe(false)
  })

  it('gives up once the app has clearly been closed and reopened', () => {
    // Otherwise tomorrow morning greets you with a fourteen-hour rest.
    expect(restIsStale(timer(0, 120), STALE_AFTER_MS + 1)).toBe(true)
  })
})

describe('formatClock', () => {
  it('pads the seconds', () => {
    expect(formatClock(120)).toBe('2:00')
    expect(formatClock(7)).toBe('0:07')
    expect(formatClock(0)).toBe('0:00')
  })

  it('marks overtime with a plus', () => {
    expect(formatClock(-75)).toBe('+1:15')
  })
})
