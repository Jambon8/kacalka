import { useState } from 'react'
import { moveWorkout, sessionExistsOn, todayISO } from '../db'
import { formatDate } from '../lib/metrics'

/**
 * Changes the day a logged session belongs to. Landing on a day that already has
 * a session merges the two, so that case is confirmed explicitly rather than
 * silently rewriting either one.
 */
export function MoveSession({
  workoutId,
  currentDate,
  onMoved,
}: {
  workoutId: number
  currentDate: string
  onMoved?: (date: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [target, setTarget] = useState(currentDate)
  const [error, setError] = useState<string | null>(null)

  async function commit() {
    setError(null)
    if (target === currentDate) {
      setOpen(false)
      return
    }

    if (await sessionExistsOn(target, workoutId)) {
      const ok = window.confirm(
        `${formatDate(target)} already has a session.\n\nMerge this one into it? The sets are added to that day and this session disappears.`,
      )
      if (!ok) return
    }

    const result = await moveWorkout(workoutId, target)
    if (result === 'noop') {
      setError('That session no longer exists.')
      return
    }
    setOpen(false)
    onMoved?.(target)
  }

  if (!open) {
    return (
      // Quiet, not accent: re-dating is routine, and it sits beside Delete.
      <button className="link quiet" onClick={() => setOpen(true)}>
        Change date
      </button>
    )
  }

  return (
    <div className="move-session">
      <label>
        Move to
        <input
          type="date"
          value={target}
          max={todayISO()}
          autoFocus
          onChange={(e) => e.target.value && setTarget(e.target.value)}
        />
      </label>
      <div className="row gap">
        {/* Black: this panel opens on the Log screen, where the red belongs to
            Add set. The date you pick is the commitment, not this button. */}
        <button className="secondary" onClick={() => void commit()}>
          Move
        </button>
        <button
          className="secondary"
          onClick={() => {
            setTarget(currentDate)
            setError(null)
            setOpen(false)
          }}
        >
          Cancel
        </button>
      </div>
      {error && <p className="hint">{error}</p>}
    </div>
  )
}
