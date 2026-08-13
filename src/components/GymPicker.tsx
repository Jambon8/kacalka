import { useLiveQuery } from 'dexie-react-hooks'
import { loadGyms } from '../lib/gyms'

/**
 * Which gym this session happened at.
 *
 * It sits next to the date because it is the same kind of fact — a property of
 * the session, set once when you arrive, not per exercise. A new session
 * inherits the previous one's gym, so most weeks this is already right and you
 * never touch it.
 */
export function GymPicker({
  value,
  onChange,
}: {
  value: number | undefined
  onChange: (gym: number | undefined) => void
}) {
  const gyms = useLiveQuery(() => loadGyms(), [])
  if (!gyms || gyms.length < 2) return null

  return (
    <label className="gym-picker">
      <span className="sr-only">Gym</span>
      <select
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))}
      >
        <option value="">No gym</option>
        {gyms.map((g) => (
          <option key={g.id} value={g.id}>
            {g.name}
          </option>
        ))}
      </select>
    </label>
  )
}
