import { db } from '../db'
import type { Gym } from '../types'

const KEY = 'gyms'

/**
 * Two gyms, because that is the case that forces the feature to exist: the same
 * cable pullover reads 57.5 at one and 31.25 at the other. Someone who trains in
 * one place can ignore all of this — a session with no gym set behaves exactly
 * as it did before gyms existed.
 */
export const DEFAULT_GYMS: Gym[] = [
  { id: 1, name: 'Gym 1' },
  { id: 2, name: 'Gym 2' },
]

export async function loadGyms(): Promise<Gym[]> {
  const row = await db.settings.get(KEY)
  const stored = row?.value as Gym[] | undefined
  return Array.isArray(stored) && stored.length ? stored : DEFAULT_GYMS
}

export async function saveGyms(gyms: Gym[]): Promise<void> {
  await db.settings.put({ key: KEY, value: gyms })
}

export async function renameGym(id: number, name: string): Promise<void> {
  const gyms = await loadGyms()
  await saveGyms(gyms.map((g) => (g.id === id ? { ...g, name } : g)))
}

export async function addGym(name: string): Promise<Gym> {
  const gyms = await loadGyms()
  // Ids are never reused: a deleted gym's id must not silently adopt another
  // gym's history if one is added later.
  const gym = { id: Math.max(0, ...gyms.map((g) => g.id)) + 1, name }
  await saveGyms([...gyms, gym])
  return gym
}

/** Sessions logged at each gym, by id — what makes deleting one unsafe. */
export async function gymSessionCounts(): Promise<Map<number, number>> {
  const workouts = await db.workouts.toArray()
  const counts = new Map<number, number>()
  for (const w of workouts) {
    if (w.gym === undefined) continue
    counts.set(w.gym, (counts.get(w.gym) ?? 0) + 1)
  }
  return counts
}

export class GymInUseError extends Error {}

/**
 * Removing a gym would orphan its sessions — and worse, silently pool their
 * machine loads back in with another gym's, which is the exact error the whole
 * feature exists to prevent. So a gym with history can't be deleted; rename it.
 */
export async function removeGym(id: number): Promise<void> {
  const counts = await gymSessionCounts()
  const used = counts.get(id) ?? 0
  if (used > 0) {
    throw new GymInUseError(
      `${used} ${used === 1 ? 'session is' : 'sessions are'} logged there — rename it instead.`,
    )
  }
  const gyms = await loadGyms()
  await saveGyms(gyms.filter((g) => g.id !== id))
}

export function gymName(gyms: Gym[], id: number | undefined): string | undefined {
  if (id === undefined) return undefined
  return gyms.find((g) => g.id === id)?.name
}
