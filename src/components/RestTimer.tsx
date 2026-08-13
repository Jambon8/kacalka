import { useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db'
import { adjustRest, formatClock, restIsStale, restRemaining, stopRest, useRest } from '../lib/rest'

/**
 * The bar that counts your rest down, pinned above the tab bar.
 *
 * It lives at the app level rather than inside the Log screen so that checking a
 * chart or last week's session mid-set doesn't throw away the count.
 */
export function RestTimer() {
  const rest = useRest()
  const exercise = useLiveQuery(
    () => (rest ? db.exercises.get(rest.exerciseId) : undefined),
    [rest?.exerciseId],
  )

  /*
   * A repaint tick, not a clock. The number on screen is always derived from the
   * stored timestamp, so a throttled or suspended background tab can slow this
   * interval down as much as it likes without the timer ever being wrong.
   */
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!rest) return
    const id = window.setInterval(() => setNow(Date.now()), 500)
    // Returning to the app after it was backgrounded: catch up immediately rather
    // than waiting out an interval that the browser may have stopped firing.
    const onVisible = () => setNow(Date.now())
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [rest])

  const remaining = rest ? restRemaining(rest, now) : 0
  const done = remaining <= 0

  // Whatever is left over from a session you walked away from isn't rest.
  useEffect(() => {
    if (rest && restIsStale(rest, now)) stopRest()
  }, [rest, now])

  useWakeLock(!!rest && !done)
  useBuzzOnce(rest?.startedAt, done)

  if (!rest) return null

  const label = exercise ? exercise.name : 'Rest'

  return (
    <div className={done ? 'rest-bar done' : 'rest-bar'} role="status" aria-live="off">
      {/* Full-bleed bar, inner row constrained — a fixed element capped at the
          app width leaves its border stopping dead in mid-air on a desktop. */}
      <div className="rest-inner">
        <div className="rest-read">
          <span className="rest-clock">{formatClock(remaining)}</span>
          <span className="rest-what">
            {done ? 'Ready' : 'Rest'} · {label}
          </span>
        </div>
        <div className="rest-actions">
          {/* Adjusting sets this exercise's default too — see `restSeconds`. */}
          <button className="rest-adjust" onClick={() => void nudge(rest.exerciseId, -15)}>
            −15
          </button>
          <button className="rest-adjust" onClick={() => void nudge(rest.exerciseId, 30)}>
            +30
          </button>
          <button className="rest-adjust strong" onClick={() => stopRest()}>
            {done ? 'Clear' : 'Skip'}
          </button>
        </div>
      </div>
    </div>
  )
}

/**
 * Changes the running timer and remembers the new length for this movement, so
 * the same correction never has to be made twice.
 */
async function nudge(exerciseId: number, bySeconds: number): Promise<void> {
  const seconds = adjustRest(bySeconds)
  if (seconds !== undefined) await db.exercises.update(exerciseId, { restSeconds: seconds })
}

interface Sentinel {
  release(): Promise<void>
}
interface WakeLockish {
  request(type: 'screen'): Promise<Sentinel>
}

/**
 * Keeps the screen on while resting.
 *
 * A phone that locks after thirty seconds means unlocking it between every set,
 * which is the thing that makes people give up on logging. Best effort only: the
 * API is absent in Firefox and older Safari, and the browser may refuse — the
 * timer is still correct either way, because it is computed from a timestamp.
 */
function useWakeLock(active: boolean): void {
  useEffect(() => {
    const api = (navigator as Navigator & { wakeLock?: WakeLockish }).wakeLock
    if (!active || !api) return

    let held: Sentinel | undefined
    let released = false
    const acquire = () => {
      if (released || document.visibilityState !== 'visible') return
      api.request('screen').then(
        (sentinel) => {
          if (released) void sentinel.release()
          else held = sentinel
        },
        () => {
          /* Refused. Nothing to fall back to. */
        },
      )
    }

    acquire()
    // The browser drops the lock whenever the page is hidden, so it has to be
    // taken again each time you come back.
    const onVisible = () => acquire()
    document.addEventListener('visibilitychange', onVisible)

    return () => {
      released = true
      document.removeEventListener('visibilitychange', onVisible)
      void held?.release()
    }
  }, [active])
}

/**
 * One buzz when the rest is up, if the device has a motor.
 *
 * Enhancement, never the mechanism: Safari has no Vibration API at all, so the
 * bar turning green has to be enough on its own.
 */
function useBuzzOnce(startedAt: number | undefined, done: boolean): void {
  const buzzed = useRef<number>()
  useEffect(() => {
    if (!done || startedAt === undefined || buzzed.current === startedAt) return
    buzzed.current = startedAt
    const vibrate = (navigator as Navigator & { vibrate?: (p: number | number[]) => boolean })
      .vibrate
    try {
      vibrate?.call(navigator, [180, 90, 180])
    } catch {
      /* Some browsers expose it and then throw. */
    }
  }, [done, startedAt])
}
