import { describe, expect, it } from 'vitest'
import { BACKUP_VERSION, BackupError, parseBackup, summarize, type Backup } from '../backup'

function validPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    format: 'gymapp-backup',
    version: BACKUP_VERSION,
    exportedAt: '2024-01-01T00:00:00.000Z',
    exercises: [],
    workouts: [],
    sets: [],
    settings: [],
    ...overrides,
  }
}

describe('parseBackup validation', () => {
  it('rejects text that is not valid JSON', () => {
    expect(() => parseBackup('{not valid json')).toThrow(BackupError)
    expect(() => parseBackup('{not valid json')).toThrow(/valid JSON/)
  })

  it('rejects a payload with the wrong format field', () => {
    const text = JSON.stringify(validPayload({ format: 'some-other-app-backup' }))
    expect(() => parseBackup(text)).toThrow(BackupError)
    expect(() => parseBackup(text)).toThrow(/doesn't look like a Kaçalka backup/)
  })

  it('rejects a version newer than this app understands', () => {
    const text = JSON.stringify(validPayload({ version: BACKUP_VERSION + 1 }))
    expect(() => parseBackup(text)).toThrow(BackupError)
    expect(() => parseBackup(text)).toThrow(/newer than this app understands/)
  })

  it('rejects a malformed set entry', () => {
    const text = JSON.stringify(
      validPayload({
        sets: [{ workoutId: '1', exerciseId: 1, setNumber: 1, reps: 5, weight: 100 }],
      }),
    )
    expect(() => parseBackup(text)).toThrow(BackupError)
    expect(() => parseBackup(text)).toThrow(/malformed set entry/)
  })

  it('parses a valid backup and fills in sensible defaults for optional fields', () => {
    const text = JSON.stringify({
      format: 'gymapp-backup',
      version: BACKUP_VERSION,
      exercises: [],
      workouts: [],
      sets: [],
      // exportedAt and settings deliberately omitted.
    })
    const backup = parseBackup(text)
    expect(backup.exportedAt).toBe('')
    expect(backup.settings).toEqual([])
  })
})

describe('summarize', () => {
  it('pluralises correctly for exactly one session, one set, and one custom exercise', () => {
    const backup: Backup = {
      format: 'gymapp-backup',
      version: BACKUP_VERSION,
      exportedAt: '2024-01-01T00:00:00.000Z',
      settings: [],
      bodyweights: [],
      routines: [],
      exercises: [
        { id: 1, name: 'Custom Move', primaryMuscle: 'chest', secondaryMuscles: [], category: 'barbell', isCustom: true },
      ],
      workouts: [{ id: 1, date: '2024-01-01' }],
      sets: [{ id: 1, workoutId: 1, exerciseId: 1, setNumber: 1, reps: 5, weight: 100 }],
    }
    expect(summarize(backup)).toBe('1 session, 1 set, 1 custom exercise')
  })

  it('pluralises normally for more than one of each', () => {
    const backup: Backup = {
      format: 'gymapp-backup',
      version: BACKUP_VERSION,
      exportedAt: '2024-01-01T00:00:00.000Z',
      settings: [],
      bodyweights: [],
      routines: [],
      exercises: [
        { id: 1, name: 'Custom Move', primaryMuscle: 'chest', secondaryMuscles: [], category: 'barbell', isCustom: true },
        { id: 2, name: 'Another Move', primaryMuscle: 'quads', secondaryMuscles: [], category: 'barbell', isCustom: true },
      ],
      workouts: [
        { id: 1, date: '2024-01-01' },
        { id: 2, date: '2024-01-08' },
      ],
      sets: [
        { id: 1, workoutId: 1, exerciseId: 1, setNumber: 1, reps: 5, weight: 100 },
        { id: 2, workoutId: 2, exerciseId: 1, setNumber: 1, reps: 5, weight: 100 },
      ],
    }
    expect(summarize(backup)).toBe('2 sessions, 2 sets, 2 custom exercises')
  })
})

describe('older backups', () => {
  it('imports a version-1 file, which has neither gyms nor bodyweights', () => {
    const v1 = JSON.stringify({
      format: 'gymapp-backup',
      version: 1,
      exportedAt: '2024-01-01T00:00:00.000Z',
      exercises: [
        { id: 1, name: 'Bench', primaryMuscle: 'chest', secondaryMuscles: [], category: 'barbell', isCustom: false },
      ],
      workouts: [{ id: 1, date: '2024-01-01' }],
      sets: [{ id: 1, workoutId: 1, exerciseId: 1, setNumber: 1, reps: 5, weight: 100 }],
    })
    const parsed = parseBackup(v1)
    expect(parsed.bodyweights).toEqual([])
    expect(parsed.settings).toEqual([])
    expect(parsed.workouts[0].gym).toBeUndefined()
  })

  it('refuses a file from a newer version than it understands', () => {
    const future = JSON.stringify({
      format: 'gymapp-backup',
      version: BACKUP_VERSION + 1,
      exercises: [],
      workouts: [],
      sets: [],
    })
    expect(() => parseBackup(future)).toThrow(/newer than this app understands/)
  })
})
