import { useLiveQuery } from 'dexie-react-hooks'
import { sessionsAtRisk } from '../lib/config'

/** Sessions you can lose before the app says something. */
const THRESHOLD = 8

/**
 * The app has no server copy, so an un-exported session exists in exactly one
 * place. This is the only place the app nags — it stays quiet until the amount
 * you'd lose is worth interrupting a workout for.
 */
export function BackupNudge({ onBackup }: { onBackup: () => void }) {
  const atRisk = useLiveQuery(() => sessionsAtRisk(), [])
  if (atRisk === undefined || atRisk < THRESHOLD) return null

  return (
    <div className="nudge">
      <span>
        <strong>{atRisk} sessions</strong> have never been exported. They exist only in
        this browser.
      </span>
      <button className="secondary" onClick={onBackup}>
        Back up
      </button>
    </div>
  )
}
