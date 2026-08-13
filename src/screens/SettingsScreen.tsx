import { useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, todayISO } from '../db'
import { DEFAULT_CONFIG, type CoachConfig } from '../lib/coach'
import {
  loadBackupMark,
  loadCoachConfig,
  loadRestPrefs,
  markBackedUp,
  resetCoachConfig,
  saveCoachConfig,
  saveRestPrefs,
  sessionsAtRisk,
} from '../lib/config'
import { formatDate } from '../lib/metrics'
import {
  bodyweightTrend,
  loadBodyweights,
  recordBodyweight,
  removeBodyweight,
} from '../lib/bodyweight'
import { loadRoutines, removeRoutine, renameRoutine } from '../lib/routines'
import {
  GymInUseError,
  addGym,
  gymSessionCounts,
  loadGyms,
  removeGym,
  renameGym,
} from '../lib/gyms'
import {
  formatBytes,
  requestPersistence,
  storageStatus,
  type StorageStatus,
} from '../lib/storage'
import {
  BackupError,
  buildBackup,
  downloadBackup,
  parseBackup,
  restoreBackup,
  summarize,
} from '../lib/backup'

type NumericKey = Exclude<keyof CoachConfig, 'repRange'>

const FIELDS: { key: NumericKey; label: string; hint: string; min: number; max: number; step: number }[] = [
  { key: 'window', label: 'Trend window', hint: 'Sessions the trend is measured over', min: 3, max: 12, step: 1 },
  { key: 'minSessions', label: 'Minimum sessions', hint: 'Before any advice on an exercise', min: 2, max: 10, step: 1 },
  { key: 'minWeeks', label: 'Minimum weeks', hint: 'Before balance and staleness advice', min: 2, max: 12, step: 1 },
  { key: 'trendSensitivity', label: 'Trend sensitivity', hint: 'How far past an exercise’s own scatter a trend must sit', min: 0.5, max: 4, step: 0.1 },
  { key: 'dropOffPct', label: 'Rep fall-off', hint: 'Drop across sets at one weight that counts as near your limit', min: 5, max: 50, step: 5 },
  { key: 'deloadDropPct', label: 'Deload drop', hint: 'Weekly volume fall that counts as a light week', min: 5, max: 50, step: 5 },
  { key: 'maxFindings', label: 'Findings shown', hint: 'Cards on the Coach tab before the rest are folded away', min: 3, max: 20, step: 1 },
  { key: 'maxPerKind', label: 'Per kind', hint: 'So one loud detector can’t crowd out the others', min: 1, max: 6, step: 1 },
  { key: 'stalenessWeeks', label: 'Stale after', hint: 'Weeks on one movement', min: 4, max: 26, step: 1 },
  { key: 'droppedWeeks', label: 'Dropped after', hint: 'Weeks missing before it is flagged', min: 1, max: 12, step: 1 },
  { key: 'droppedMaxWeeks', label: 'Dropped until', hint: 'Weeks missing after which it is a changed programme, not a lapse', min: 4, max: 52, step: 1 },
  { key: 'imbalanceRatio', label: 'Lagging muscle', hint: 'Fraction of the median muscle’s volume', min: 0.1, max: 1, step: 0.05 },
  { key: 'deloadPct', label: 'Deload size', hint: 'Percent to drop when deloading', min: 5, max: 25, step: 1 },
]

export function SettingsScreen() {
  const config = useLiveQuery(() => loadCoachConfig(), [])
  const customExercises = useLiveQuery(
    () => db.exercises.filter((e) => e.isCustom).toArray(),
    [],
  )
  const [status, setStatus] = useState<string | null>(null)
  const [storage, setStorage] = useState<StorageStatus | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  const weights = useLiveQuery(() => loadBodyweights(), [])
  const trend = bodyweightTrend(weights ?? [])
  const restPrefs = useLiveQuery(() => loadRestPrefs(), [])
  const gyms = useLiveQuery(() => loadGyms(), [])
  const routines = useLiveQuery(() => loadRoutines(), [])
  const gymCounts = useLiveQuery(() => gymSessionCounts(), [])
  const mark = useLiveQuery(() => loadBackupMark(), [])
  const atRisk = useLiveQuery(() => sessionsAtRisk(), [])

  useEffect(() => {
    void storageStatus().then(setStorage)
  }, [])

  async function askForPersistence() {
    setStorage(await requestPersistence())
  }

  if (!config) return <p className="empty">Loading…</p>

  async function update(patch: Partial<CoachConfig>) {
    await saveCoachConfig({ ...config!, ...patch })
  }

  async function onExport() {
    const backup = await buildBackup()
    downloadBackup(backup)
    const sessions = new Set(backup.sets.map((s) => s.workoutId)).size
    await markBackedUp(sessions, backup.exportedAt)
    setStatus(`Exported ${summarize(backup)}.`)
  }

  async function onImportFile(file: File) {
    try {
      const backup = parseBackup(await file.text())
      const ok = window.confirm(
        `Import ${summarize(backup)}?\n\nThis REPLACES everything currently in the app. Export first if you want to keep it.`,
      )
      if (!ok) return
      await restoreBackup(backup)
      setStatus(`Imported ${summarize(backup)}.`)
    } catch (error) {
      setStatus(
        error instanceof BackupError ? error.message : 'Import failed — nothing was changed.',
      )
    } finally {
      if (fileInput.current) fileInput.current.value = ''
    }
  }

  return (
    <div className="screen">
      <section className="card">
        <h2>Coach thresholds</h2>
        <p className="hint">
          These drive every suggestion on the Coach tab. Advice recomputes immediately.
        </p>

        {FIELDS.map((f) => (
          <NumberSetting
            key={f.key}
            label={f.label}
            hint={f.hint}
            value={config[f.key]}
            min={f.min}
            max={f.max}
            step={f.step}
            onCommit={(v) => void update({ [f.key]: v } as Partial<CoachConfig>)}
          />
        ))}

        <NumberSetting
          label="Rep range, low"
          hint="Bottom of your working range"
          value={config.repRange[0]}
          min={1}
          max={config.repRange[1] - 1}
          step={1}
          onCommit={(v) => void update({ repRange: [v, config.repRange[1]] })}
        />
        <NumberSetting
          label="Rep range, high"
          hint="Add weight once every set hits this"
          value={config.repRange[1]}
          min={config.repRange[0] + 1}
          max={30}
          step={1}
          onCommit={(v) => void update({ repRange: [config.repRange[0], v] })}
        />

        <button
          className="secondary"
          onClick={() => {
            if (window.confirm('Reset all Coach thresholds to their defaults?')) {
              void resetCoachConfig()
            }
          }}
          disabled={isDefault(config)}
        >
          Reset to defaults
        </button>
      </section>

      <section className="card">
        <h2>Rest timer</h2>
        <p className="hint">
          Starts on its own when you log a working set, and holds the screen awake
          while it runs. How long it waits is learned per movement: use −15 or +30
          and that becomes the length for that exercise.
        </p>
        <label className="check-setting">
          <input
            type="checkbox"
            checked={restPrefs?.enabled ?? true}
            onChange={(e) => void saveRestPrefs({ enabled: e.target.checked })}
          />
          <span>
            Start a timer after each set
            <small>Off means nothing appears and the screen is left alone</small>
          </span>
        </label>
      </section>

      <section className="card">
        <h2>Backup</h2>
        <p className="hint">
          Your data lives only in this browser. Nothing leaves your device — so if you
          clear site data or change phone, an export is the only copy.
        </p>
        {atRisk !== undefined && (
          <p className={atRisk > 0 ? 'backup-warn' : 'hint'}>
            {mark
              ? atRisk > 0
                ? `${atRisk} ${atRisk === 1 ? 'session' : 'sessions'} logged since your last export on ${formatDate(mark.at.slice(0, 10))}.`
                : `Backed up on ${formatDate(mark.at.slice(0, 10))}. Nothing logged since.`
              : 'Never exported. Nothing would survive clearing this browser.'}
          </p>
        )}
        <div className="row gap wrap">
          <button className="primary" onClick={() => void onExport()}>
            Export JSON
          </button>
          <button className="secondary" onClick={() => fileInput.current?.click()}>
            Import JSON
          </button>
        </div>
        <input
          ref={fileInput}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) void onImportFile(file)
          }}
        />
        {status && <p className="hint">{status}</p>}
      </section>

      <section className="card">
        <h2>Storage</h2>
        {storage?.supported ? (
          <>
            <p className={storage.persisted ? 'hint' : 'backup-warn'}>
              {storage.persisted
                ? 'This browser has marked your data as persistent — it will not be cleared to free up space.'
                : 'Your data is not marked persistent, so the browser may clear it under storage pressure. Installing the app to your home screen usually earns persistence.'}
            </p>
            {storage.usageBytes !== undefined && (
              <p className="hint">
                Using {formatBytes(storage.usageBytes)}
                {storage.quotaBytes ? ` of ${formatBytes(storage.quotaBytes)} available` : ''}.
              </p>
            )}
            {!storage.persisted && (
              <button className="secondary" onClick={() => void askForPersistence()}>
                Ask again for persistent storage
              </button>
            )}
          </>
        ) : (
          <p className="hint">This browser doesn't report storage persistence.</p>
        )}
      </section>

      <section className="card">
        <h2>Bodyweight</h2>
        <p className="hint">
          Pull-ups, dips and push-ups are worth nothing without it — the app has no
          other way to know what a set of them lifted. Record it now and then; it
          does not have to be often.
        </p>
        <label className="setting">
          <span className="setting-label">
            Today
            <small>Replaces any figure already saved for today</small>
          </span>
          <input
            type="number"
            inputMode="decimal"
            min={20}
            max={400}
            step={0.1}
            placeholder="kg"
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur()
            }}
            onBlur={(e) => {
              const kg = Number(e.target.value)
              if (!Number.isFinite(kg) || kg < 20 || kg > 400) return
              void recordBodyweight(todayISO(), kg).then(() => setStatus(`Saved ${kg} kg.`))
              e.target.value = ''
            }}
          />
        </label>
        {weights?.length ? (
          <>
            <p className="hint">
              {trend.latest && `Latest ${trend.latest.kg} kg on ${formatDate(trend.latest.date)}.`}
              {trend.changeKg !== undefined &&
                ` ${trend.changeKg === 0 ? 'Level' : trend.changeKg > 0 ? `Up ${trend.changeKg.toFixed(1)} kg` : `Down ${Math.abs(trend.changeKg).toFixed(1)} kg`} over ${trend.overDays} days.`}
            </p>
            <ul className="session-detail">
              {[...weights]
                .reverse()
                .slice(0, 6)
                .map((w) => (
                  <li key={w.date}>
                    <div className="row gap" style={{ justifyContent: 'space-between' }}>
                      <span>{formatDate(w.date)}</span>
                      <span className="balance-value">{w.kg} kg</span>
                      <button
                        className="link danger"
                        onClick={() => void removeBodyweight(w.date)}
                      >
                        Delete
                      </button>
                    </div>
                  </li>
                ))}
            </ul>
            <p className="hint">
              Sessions before your first entry use that first figure — otherwise every
              bodyweight set you logged before today would still count for nothing.
            </p>
          </>
        ) : (
          <p className="backup-warn">
            Nothing recorded, so bodyweight movements contribute no volume and can set
            no records.
          </p>
        )}
      </section>

      <section className="card">
        <h2>Gyms</h2>
        <p className="hint">
          Machines and cable stacks are only comparable against themselves, so charts
          and Coach advice for them count one gym at a time. Barbells and dumbbells
          are pooled — 70 kg is 70 kg anywhere.
        </p>
        <ul className="session-detail">
          {gyms?.map((g) => (
            <li key={g.id}>
              <div className="row gap" style={{ justifyContent: 'space-between' }}>
                <input
                  className="gym-name"
                  type="text"
                  defaultValue={g.name}
                  aria-label={`Name of gym ${g.id}`}
                  onBlur={(e) => {
                    const name = e.target.value.trim()
                    if (name && name !== g.name) void renameGym(g.id, name)
                    else e.target.value = g.name
                  }}
                />
                <span className="hint">
                  {plural(gymCounts?.get(g.id) ?? 0, 'session', 'sessions')}
                </span>
                <button
                  className="link danger"
                  onClick={() => void dropGym(g.id, g.name, setStatus)}
                >
                  Delete
                </button>
              </div>
            </li>
          ))}
        </ul>
        <button
          className="secondary"
          onClick={() => {
            const name = window.prompt('What do you call it?')?.trim()
            if (name) void addGym(name)
          }}
        >
          Add a gym
        </button>
      </section>

      <section className="card">
        <h2>Routines</h2>
        <p className="hint">
          Named training days. They hold the movements only — the weights come from
          your last session on each, which is fresher than any template. Create one
          by logging a session and tapping “Save as a routine”.
        </p>
        {routines?.length ? (
          <ul className="session-detail">
            {routines.map((r) => (
              <li key={r.id}>
                <div className="row gap" style={{ justifyContent: 'space-between' }}>
                  <input
                    className="gym-name"
                    type="text"
                    defaultValue={r.name}
                    aria-label={`Name of routine ${r.name}`}
                    onBlur={(e) => {
                      const name = e.target.value.trim()
                      if (name && name !== r.name) void renameRoutine(r.id!, name)
                      else e.target.value = r.name
                    }}
                  />
                  <span className="hint">
                    {plural(r.exerciseIds.length, 'exercise', 'exercises')}
                  </span>
                  <button
                    className="link danger"
                    onClick={() => void removeRoutine(r.id!).then(() => setStatus(`Deleted “${r.name}”.`))}
                  >
                    Delete
                  </button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="hint">
            None yet. Log a session the way you like it, then save it as a day.
          </p>
        )}
      </section>

      <section className="card">
        <h2>Custom exercises</h2>
        {customExercises?.length ? (
          <ul className="session-detail">
            {customExercises.map((e) => (
              <li key={e.id}>
                <div className="row gap" style={{ justifyContent: 'space-between' }}>
                  <span>
                    {e.name} <span className="chip">{e.category}</span>
                  </span>
                  <button
                    className="link danger"
                    onClick={() => void removeCustom(e.id!, e.name, setStatus)}
                  >
                    Delete
                  </button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="hint">
            None yet — create one from the “Add exercise” picker when you can’t find
            what you did.
          </p>
        )}
      </section>

      <section className="card danger-zone">
        <h2>Delete everything</h2>
        <p className="hint">
          Wipes every workout, set and custom exercise from this browser. There is no
          undo, and no copy on a server.
        </p>
        {/* Red text, like every other delete in the app — this was styled
            identically to Import, which made the one irreversible action the
            only delete that didn't look like one. */}
        <button
          className="link danger"
          onClick={() => {
            if (
              window.confirm(
                'Delete ALL your data? This cannot be undone. Export a backup first if you might want it back.',
              )
            ) {
              void wipeEverything(setStatus)
            }
          }}
        >
          Delete all data
        </button>
      </section>
    </div>
  )
}

/**
 * Held as a string while you type, so clearing the box to retype doesn't fight
 * you, and clamped to the field's range only when you leave it.
 */
function NumberSetting({
  label,
  hint,
  value,
  min,
  max,
  step,
  onCommit,
}: {
  label: string
  hint: string
  value: number
  min: number
  max: number
  step: number
  onCommit: (value: number) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)

  return (
    <label className="setting">
      <span className="setting-label">
        {label}
        <small>{hint}</small>
      </span>
      <input
        type="number"
        inputMode="decimal"
        min={min}
        max={max}
        step={step}
        value={draft ?? value}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          if (draft === null) return
          const parsed = Number(draft)
          setDraft(null)
          if (!Number.isFinite(parsed)) return
          onCommit(Math.min(max, Math.max(min, parsed)))
        }}
      />
    </label>
  )
}

async function dropGym(
  id: number,
  name: string,
  setStatus: (s: string) => void,
): Promise<void> {
  try {
    await removeGym(id)
    setStatus(`Deleted “${name}”.`)
  } catch (error) {
    setStatus(
      error instanceof GymInUseError
        ? `“${name}” can’t be deleted: ${error.message}`
        : 'Could not delete that gym.',
    )
  }
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`
}

async function removeCustom(
  id: number,
  name: string,
  setStatus: (s: string) => void,
): Promise<void> {
  const used = await db.sets.where('exerciseId').equals(id).count()
  if (used > 0) {
    setStatus(`“${name}” is used in ${used} logged sets — delete those sessions first.`)
    return
  }
  await db.exercises.delete(id)
  setStatus(`Deleted “${name}”.`)
}

async function wipeEverything(setStatus: (s: string) => void): Promise<void> {
  await db.transaction('rw', db.exercises, db.workouts, db.sets, db.settings, async () => {
    await Promise.all([db.workouts.clear(), db.sets.clear(), db.settings.clear()])
    await db.exercises.filter((e) => e.isCustom).delete()
  })
  setStatus('Everything deleted.')
}

function isDefault(config: CoachConfig): boolean {
  return (Object.keys(DEFAULT_CONFIG) as (keyof CoachConfig)[]).every((k) =>
    k === 'repRange'
      ? config.repRange[0] === DEFAULT_CONFIG.repRange[0] &&
        config.repRange[1] === DEFAULT_CONFIG.repRange[1]
      : config[k] === DEFAULT_CONFIG[k],
  )
}
