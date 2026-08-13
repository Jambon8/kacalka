import { useSyncExternalStore } from 'react'

/**
 * The rest timer.
 *
 * Two rules shape the whole thing.
 *
 * The clock is never accumulated. It is `now - startedAt`, recomputed on every
 * render, because a phone throttles and then suspends timers in a background tab:
 * anything that counted its own ticks would drift, and would be minutes wrong
 * after you put the phone in your pocket — which is exactly what you do while
 * resting.
 *
 * And it lives in localStorage, not IndexedDB. A running timer is ephemeral state,
 * not training data: it must survive the tab being reloaded or evicted mid-set,
 * and it must never appear in a backup file.
 */

export interface RestState {
  exerciseId: number
  /** Epoch milliseconds at which the set was logged. */
  startedAt: number
  /** Target rest, seconds. */
  seconds: number
}

const KEY = 'gymapp.rest'

/**
 * Past this, whatever is stored is not rest — you closed the app and went home.
 * Without it, opening the app the next morning would greet you with a timer that
 * has been running for fourteen hours.
 */
export const STALE_AFTER_MS = 30 * 60_000

function read(): RestState | undefined {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return undefined
    const parsed = JSON.parse(raw) as Partial<RestState>
    if (
      typeof parsed?.exerciseId !== 'number' ||
      typeof parsed.startedAt !== 'number' ||
      typeof parsed.seconds !== 'number'
    ) {
      return undefined
    }
    return { exerciseId: parsed.exerciseId, startedAt: parsed.startedAt, seconds: parsed.seconds }
  } catch {
    // Private-mode Safari throws on access, and a corrupt value is not worth a
    // crash on the one screen you use in the gym.
    return undefined
  }
}

function write(state: RestState | undefined): void {
  try {
    if (state) localStorage.setItem(KEY, JSON.stringify(state))
    else localStorage.removeItem(KEY)
  } catch {
    /* Storage unavailable: the timer still works, it just won't survive a reload. */
  }
}

const hasStorage = typeof localStorage !== 'undefined'
let current: RestState | undefined = hasStorage ? read() : undefined
const listeners = new Set<() => void>()

function publish(next: RestState | undefined): void {
  current = next
  if (hasStorage) write(next)
  for (const listener of listeners) listener()
}

export function startRest(exerciseId: number, seconds: number, now = Date.now()): void {
  publish({ exerciseId, startedAt: now, seconds })
}

/** Extend or shorten the running timer without restarting it. */
export function adjustRest(bySeconds: number): number | undefined {
  if (!current) return undefined
  const seconds = Math.max(15, Math.min(600, current.seconds + bySeconds))
  publish({ ...current, seconds })
  return seconds
}

export function stopRest(): void {
  if (current) publish(undefined)
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function snapshot(): RestState | undefined {
  return current
}

/** The running timer, or undefined. Shared by every component that shows it. */
export function useRest(): RestState | undefined {
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}

/** Seconds left, negative once the target has passed. */
export function restRemaining(state: RestState, now: number): number {
  return Math.round((state.startedAt + state.seconds * 1000 - now) / 1000)
}

/** True once this has stopped being rest and started being tomorrow. */
export function restIsStale(state: RestState, now: number): boolean {
  return now - state.startedAt > STALE_AFTER_MS
}

/**
 * `2:00`, `0:07`, and `+1:15` once you are over. Overtime counts up rather than
 * stopping at zero, because how long you actually rested is the useful number
 * after the target is gone.
 */
export function formatClock(seconds: number): string {
  const over = seconds < 0
  const total = Math.abs(seconds)
  const mins = Math.floor(total / 60)
  const secs = total % 60
  return `${over ? '+' : ''}${mins}:${String(secs).padStart(2, '0')}`
}
