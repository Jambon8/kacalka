import { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db'
import { MUSCLE_LABELS, type Category, type Exercise, type Muscle } from '../types'

const CATEGORIES: Category[] = ['barbell', 'dumbbell', 'machine', 'cable', 'bodyweight']

export function ExercisePicker({
  onPick,
  onCancel,
}: {
  onPick: (exerciseId: number) => void
  onCancel: () => void
}) {
  const [query, setQuery] = useState('')
  const [creating, setCreating] = useState(false)
  const [varying, setVarying] = useState(false)
  const exercises = useLiveQuery(() => db.exercises.orderBy('name').toArray(), [])

  const matches = useMemo(() => {
    if (!exercises) return []
    const q = query.trim().toLowerCase()
    const hits = q
      ? exercises.filter(
          (e) =>
            e.name.toLowerCase().includes(q) ||
            MUSCLE_LABELS[e.primaryMuscle].toLowerCase().includes(q),
        )
      : exercises

    const byMuscle = new Map<Muscle, Exercise[]>()
    for (const e of hits) {
      const list = byMuscle.get(e.primaryMuscle) ?? []
      list.push(e)
      byMuscle.set(e.primaryMuscle, list)
    }
    return [...byMuscle.entries()]
  }, [exercises, query])

  return (
    <div className="modal-backdrop" onClick={onCancel}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Add exercise</h2>
          <button className="link" onClick={onCancel}>
            Cancel
          </button>
        </div>

        {creating ? (
          <NewExerciseForm
            initialName={query.trim()}
            onCreated={onPick}
            onBack={() => setCreating(false)}
          />
        ) : varying ? (
          <NewVariationForm
            exercises={exercises ?? []}
            onCreated={onPick}
            onBack={() => setVarying(false)}
          />
        ) : (
          <>
            <input
              className="search"
              autoFocus
              placeholder="Search exercises or muscles…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />

            <div className="picker-list">
              {matches.map(([muscle, list]) => (
                <section key={muscle}>
                  <h3 className="muscle-head">{MUSCLE_LABELS[muscle]}</h3>
                  {list.map((e) => (
                    <button key={e.id} className="picker-row" onClick={() => onPick(e.id!)}>
                      <span>{e.name}</span>
                      <span className="chip">{e.category}</span>
                    </button>
                  ))}
                </section>
              ))}
              {matches.length === 0 && <p className="empty">No match.</p>}
            </div>

            <div className="row gap wrap">
              <button className="secondary" onClick={() => setCreating(true)}>
                + Custom exercise
              </button>
              <button className="secondary" onClick={() => setVarying(true)}>
                + Grip variation
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

function NewExerciseForm({
  initialName,
  onCreated,
  onBack,
}: {
  initialName: string
  onCreated: (exerciseId: number) => void
  onBack: () => void
}) {
  const [name, setName] = useState(initialName)
  const [primaryMuscle, setPrimaryMuscle] = useState<Muscle>('chest')
  const [category, setCategory] = useState<Category>('barbell')
  // Percent of bodyweight, asked for only when it can matter. 100 suits most
  // hanging work; a push-up is nearer 64, a plank is 0 because rep × weight
  // cannot describe an isometric.
  const [bodyweightPct, setBodyweightPct] = useState('100')

  async function save() {
    const trimmed = name.trim()
    if (!trimmed) return
    const pct = Number(bodyweightPct)
    const id = await db.exercises.add({
      name: trimmed,
      primaryMuscle,
      secondaryMuscles: [],
      category,
      isCustom: true,
      ...(category === 'bodyweight' && Number.isFinite(pct) && pct >= 0 && pct <= 200
        ? { bodyweightFactor: pct / 100 }
        : {}),
    })
    onCreated(id)
  }

  return (
    <div className="form-stack">
      <label>
        Name
        <input value={name} autoFocus onChange={(e) => setName(e.target.value)} />
      </label>
      <label>
        Primary muscle
        <select
          value={primaryMuscle}
          onChange={(e) => setPrimaryMuscle(e.target.value as Muscle)}
        >
          {(Object.keys(MUSCLE_LABELS) as Muscle[]).map((m) => (
            <option key={m} value={m}>
              {MUSCLE_LABELS[m]}
            </option>
          ))}
        </select>
      </label>
      <label>
        Category
        <select value={category} onChange={(e) => setCategory(e.target.value as Category)}>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </label>
      {category === 'bodyweight' && (
        <label>
          Share of bodyweight lifted, %
          <input
            type="number"
            inputMode="numeric"
            min={0}
            max={200}
            step={1}
            value={bodyweightPct}
            onChange={(e) => setBodyweightPct(e.target.value)}
          />
          <small className="hint">
            A pull-up is about 100, a push-up 64, an inverted row 60. Set 0 for holds
            like a plank, which reps and weight can't describe.
          </small>
        </label>
      )}
      <div className="row gap">
        <button className="secondary" onClick={onBack}>
          Back
        </button>
        <button className="primary wide" onClick={save} disabled={!name.trim()}>
          Create & add
        </button>
      </div>
    </div>
  )
}

/** Common attachments and grips, offered so the usual case is one tap. */
const COMMON_VARIATIONS = [
  'Rope',
  'V-bar',
  'Straight bar',
  'Wide grip',
  'Narrow grip',
  'Neutral grip',
  'Reverse grip',
  'Single arm',
]

/**
 * Creates a variation of an existing movement.
 *
 * The base's muscles and category are copied rather than asked for, because a
 * rope pushdown trains what a V-bar pushdown trains — the only thing that
 * genuinely differs is the load, which is exactly why it needs its own series.
 */
function NewVariationForm({
  exercises,
  onCreated,
  onBack,
}: {
  exercises: Exercise[]
  onCreated: (exerciseId: number) => void
  onBack: () => void
}) {
  // Variations of variations get silly; only real movements can be a base.
  const bases = exercises.filter((e) => e.variantOf === undefined)
  const [baseId, setBaseId] = useState<number | ''>('')
  const [label, setLabel] = useState('')

  const base = bases.find((e) => e.id === baseId)
  const trimmed = label.trim()
  const name = base && trimmed ? `${base.name} (${trimmed})` : ''
  const duplicate = !!name && exercises.some((e) => e.name === name)

  async function save() {
    if (!base?.id || !trimmed || duplicate) return
    const id = await db.exercises.add({
      name,
      primaryMuscle: base.primaryMuscle,
      secondaryMuscles: base.secondaryMuscles,
      category: base.category,
      isCustom: true,
      variantOf: base.id,
      variantLabel: trimmed,
    })
    onCreated(id)
  }

  return (
    <div className="form-stack">
      <p className="hint">
        A variation keeps its own weights, chart and records, but counts toward the
        same muscle as the movement it comes from.
      </p>
      <label>
        Variation of
        <select
          value={baseId}
          onChange={(e) => setBaseId(e.target.value === '' ? '' : Number(e.target.value))}
        >
          <option value="">Pick a movement…</option>
          {bases.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Grip or attachment
        <input
          value={label}
          placeholder="Rope, wide grip…"
          onChange={(e) => setLabel(e.target.value)}
        />
      </label>
      <div className="row gap wrap">
        {COMMON_VARIATIONS.map((v) => (
          <button key={v} className="link quiet" onClick={() => setLabel(v)}>
            {v}
          </button>
        ))}
      </div>
      {name && (
        <p className={duplicate ? 'backup-warn' : 'hint'}>
          {duplicate ? `You already have “${name}”.` : `Will be saved as “${name}”.`}
        </p>
      )}
      <div className="row gap">
        <button className="secondary" onClick={onBack}>
          Back
        </button>
        <button
          className="primary wide"
          onClick={save}
          disabled={!base || !trimmed || duplicate}
        >
          Create &amp; add
        </button>
      </div>
    </div>
  )
}
