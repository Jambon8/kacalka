import { db } from '../db'
import type { BodyWeight, Exercise, Routine, SetEntry, Workout } from '../types'
import { todayISO } from '../db'

/**
 * 1 — the original export.
 * 2 — workouts carry `gym`, and settings carry the gym list.
 * 3 — adds the bodyweight log.
 * 4 — adds routines.
 *
 * Older files still import: `gym` is optional, and a v1 backup simply has no
 * gyms, which is exactly how the app behaved before they existed.
 */
export const BACKUP_VERSION = 4

export interface Backup {
  format: 'gymapp-backup'
  version: number
  exportedAt: string
  exercises: Exercise[]
  workouts: Workout[]
  sets: SetEntry[]
  settings: { key: string; value: unknown }[]
  bodyweights: BodyWeight[]
  routines: Routine[]
}

export async function buildBackup(): Promise<Backup> {
  const [exercises, workouts, sets, settings, bodyweights, routines] = await Promise.all([
    db.exercises.toArray(),
    db.workouts.toArray(),
    db.sets.toArray(),
    db.settings.toArray(),
    db.bodyweights.toArray(),
    db.routines.toArray(),
  ])
  return {
    format: 'gymapp-backup',
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    exercises,
    workouts,
    sets,
    settings,
    bodyweights,
    routines,
  }
}

export function downloadBackup(backup: Backup): void {
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `kacalka-backup-${todayISO()}.json`
  a.click()
  URL.revokeObjectURL(url)
}

export class BackupError extends Error {}

/**
 * Structure is checked before anything is written — an import replaces the whole
 * database, so a malformed file must fail before it can destroy real data.
 */
export function parseBackup(text: string): Backup {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new BackupError("That file isn't valid JSON.")
  }

  const b = raw as Partial<Backup>
  if (b?.format !== 'gymapp-backup') {
    throw new BackupError("That doesn't look like a Kaçalka backup.")
  }
  if (typeof b.version !== 'number' || b.version > BACKUP_VERSION) {
    throw new BackupError(
      `That backup is version ${String(b.version)}, newer than this app understands (${BACKUP_VERSION}).`,
    )
  }
  if (!Array.isArray(b.exercises) || !Array.isArray(b.workouts) || !Array.isArray(b.sets)) {
    throw new BackupError('That backup is missing its exercises, workouts or sets.')
  }
  for (const s of b.sets) {
    if (typeof s?.workoutId !== 'number' || typeof s?.reps !== 'number' || typeof s?.weight !== 'number') {
      throw new BackupError('That backup contains a malformed set entry.')
    }
  }

  return {
    format: 'gymapp-backup',
    version: b.version,
    exportedAt: typeof b.exportedAt === 'string' ? b.exportedAt : '',
    exercises: b.exercises,
    workouts: b.workouts,
    sets: b.sets,
    settings: Array.isArray(b.settings) ? b.settings : [],
    // Absent in versions 1 and 2 — an older backup simply has no weigh-ins.
    bodyweights: Array.isArray(b.bodyweights) ? b.bodyweights : [],
    // Absent before version 4.
    routines: Array.isArray(b.routines) ? b.routines : [],
  }
}

/** Replaces everything, in one transaction — a half-applied import is worse than none. */
export async function restoreBackup(backup: Backup): Promise<void> {
  // Table list as an array: Dexie's variadic form tops out before six tables.
  await db.transaction(
    'rw',
    [db.exercises, db.workouts, db.sets, db.settings, db.bodyweights, db.routines],
    async () => {
      await Promise.all([
        db.exercises.clear(),
        db.workouts.clear(),
        db.sets.clear(),
        db.settings.clear(),
        db.bodyweights.clear(),
        db.routines.clear(),
      ])
      await db.exercises.bulkAdd(backup.exercises)
      await db.workouts.bulkAdd(backup.workouts)
      await db.sets.bulkAdd(backup.sets)
      if (backup.settings.length) await db.settings.bulkAdd(backup.settings)
      if (backup.bodyweights.length) await db.bodyweights.bulkAdd(backup.bodyweights)
      if (backup.routines.length) await db.routines.bulkAdd(backup.routines)
    },
  )
}

export function summarize(backup: Backup): string {
  const sessions = new Set(backup.sets.map((s) => s.workoutId)).size
  const custom = backup.exercises.filter((e) => e.isCustom).length
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
  return [
    plural(sessions, 'session', 'sessions'),
    plural(backup.sets.length, 'set', 'sets'),
    plural(custom, 'custom exercise', 'custom exercises'),
  ].join(', ')
}
