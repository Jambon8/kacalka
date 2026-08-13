import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db'
import { coachSuggestions, type CoachConfig, type Suggestion, type SuggestionKind } from '../lib/coach'
import { loadCoachConfig } from '../lib/config'
import { exerciseSeries, type Dataset } from '../lib/stats'
import { gymName, loadGyms } from '../lib/gyms'
import { loadBodyweights, withEffectiveLoads } from '../lib/bodyweight'
import type { Gym } from '../types'

const KIND_LABEL: Record<SuggestionKind, string> = {
  deload: 'Lighter week',
  fatigue: 'Getting harder',
  more: 'Also',
  regression: 'Going backwards',
  stall: 'Stalled',
  dropped: 'Dropped',
  staleness: 'Getting stale',
  imbalance: 'Imbalance',
  progress: 'On track',
}

export function CoachScreen({
  onOpenExercise,
}: {
  onOpenExercise: (exerciseId: number) => void
}) {
  const data = useLiveQuery(async () => {
    const [workouts, rawSets, exercises, config, gyms, weights] = await Promise.all([
      db.workouts.toArray(),
      db.sets.toArray(),
      db.exercises.toArray(),
      loadCoachConfig(),
      loadGyms(),
      loadBodyweights(),
    ])
    const sets = withEffectiveLoads(rawSets, exercises, workouts, weights)
    return { workouts, sets, exercises, config, gyms }
  }, [])

  if (!data) return <p className="empty">Loading…</p>

  const dataset: Dataset = { workouts: data.workouts, sets: data.sets }
  const suggestions = coachSuggestions(dataset, data.exercises, data.config)

  if (suggestions.length === 0) {
    return <NotEnoughYet dataset={dataset} trained={trainedCount(dataset)} config={data.config} />
  }

  return (
    <div className="screen">
      <p className="hint">
        Recomputed from your log every time you open this — nothing here is stored.
      </p>
      {suggestions.map((s) => (
        <SuggestionCard
          key={`${s.kind}-${s.exerciseId ?? s.muscle}`}
          suggestion={s}
          gyms={data.gyms}
          onOpen={s.exerciseId ? () => onOpenExercise(s.exerciseId!) : undefined}
        />
      ))}
    </div>
  )
}

function SuggestionCard({
  suggestion,
  gyms,
  onOpen,
}: {
  suggestion: Suggestion
  gyms: Gym[]
  onOpen?: () => void
}) {
  // Machine work is judged one gym at a time, so the numbers in `reason` cover
  // fewer sessions than "your last 5" sounds like. Say which place they're from.
  const where = gymName(gyms, suggestion.gym)
  return (
    <section className={`card coach coach-${suggestion.kind}`}>
      <div className="card-head">
        <h2>{suggestion.title}</h2>
        <span className={`chip kind-${suggestion.kind}`}>{KIND_LABEL[suggestion.kind]}</span>
      </div>
      <p className="hint">
        {suggestion.reason}
        {where && ` Counting ${where} only — machine loads don't carry between gyms.`}
      </p>
      <ol className="actions">
        {suggestion.actions.map((a) => (
          <li key={a}>{a}</li>
        ))}
      </ol>
      {onOpen && (
        <button className="secondary" onClick={onOpen}>
          Log it today
        </button>
      )}
    </section>
  )
}

/** Says exactly what is still missing, rather than showing a blank screen. */
function NotEnoughYet({
  dataset,
  trained,
  config,
}: {
  dataset: Dataset
  trained: number
  config: CoachConfig
}) {
  const closest = Math.max(
    0,
    ...[...new Set(dataset.sets.map((s) => s.exerciseId))].map(
      (id) => exerciseSeries(dataset, id).length,
    ),
  )
  const needed = config.minSessions - closest

  return (
    <div className="empty-state">
      <p>No advice yet — and that's on purpose.</p>
      <p className="hint">
        {trained === 0
          ? 'Log a few workouts first. Advice from no data would just be guessing.'
          : `Advice turns on at ${config.minSessions} sessions of the same exercise. Your furthest along has ${closest} — ${needed} more to go.`}
      </p>
      <p className="hint">
        Whole-programme advice (muscle balance, staleness) needs about {config.minWeeks}{' '}
        weeks of history.
      </p>
    </div>
  )
}

function trainedCount(dataset: Dataset): number {
  return new Set(dataset.sets.map((s) => s.exerciseId)).size
}
