import { db } from '../db'
import { DEFAULT_CONFIG, type CoachConfig } from './coach'

const KEY = 'coach'

/**
 * Merged over the defaults, so a config saved by an older version keeps working
 * when new thresholds are added.
 */
export async function loadCoachConfig(): Promise<CoachConfig> {
  const row = await db.settings.get(KEY)
  const stored = (row?.value ?? {}) as Partial<CoachConfig>
  return { ...DEFAULT_CONFIG, ...stored, repRange: stored.repRange ?? DEFAULT_CONFIG.repRange }
}

export async function saveCoachConfig(config: CoachConfig): Promise<void> {
  await db.settings.put({ key: KEY, value: config })
}

export async function resetCoachConfig(): Promise<void> {
  await db.settings.delete(KEY)
}

const REST_KEY = 'restTimer'

export interface RestPrefs {
  /** Whether logging a set starts the rest timer. */
  enabled: boolean
}

/**
 * On by default. A timer that has to be discovered and switched on is a timer
 * nobody uses, and it is one tap to skip — but it holds the screen awake, so
 * there has to be a way to turn it off for good.
 */
export async function loadRestPrefs(): Promise<RestPrefs> {
  const row = await db.settings.get(REST_KEY)
  const stored = row?.value as Partial<RestPrefs> | undefined
  return { enabled: stored?.enabled ?? true }
}

export async function saveRestPrefs(prefs: RestPrefs): Promise<void> {
  await db.settings.put({ key: REST_KEY, value: prefs })
}

const BACKUP_KEY = 'lastBackup'

export interface BackupMark {
  /** ISO timestamp of the last successful export. */
  at: string
  /** Sessions that existed at that moment, so "since then" is countable. */
  sessions: number
}

export async function loadBackupMark(): Promise<BackupMark | undefined> {
  const row = await db.settings.get(BACKUP_KEY)
  return row?.value as BackupMark | undefined
}

export async function markBackedUp(sessions: number, at: string): Promise<void> {
  await db.settings.put({ key: BACKUP_KEY, value: { at, sessions } satisfies BackupMark })
}

/**
 * Sessions logged since the last export. This is the number that matters: with
 * no server copy, it is exactly how much you would lose today.
 */
export async function sessionsAtRisk(): Promise<number> {
  const [mark, workouts, sets] = await Promise.all([
    loadBackupMark(),
    db.workouts.toArray(),
    db.sets.toArray(),
  ])
  const logged = new Set(sets.map((s) => s.workoutId))
  const sessions = workouts.filter((w) => logged.has(w.id!)).length
  return Math.max(0, sessions - (mark?.sessions ?? 0))
}
