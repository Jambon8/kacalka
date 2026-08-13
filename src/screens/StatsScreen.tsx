import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipContentProps,
} from 'recharts'
import { db } from '../db'
import { formatDate, formatKg } from '../lib/metrics'
import { useChartColors } from '../lib/theme'
import {
  calendarHeatmap,
  consistency,
  exerciseSeries,
  gymHistory,
  loggedWeeks,
  muscleBalance,
  personalRecords,
  trainedExercises,
  weeklyVolume,
  type SessionPoint,
  type WeekPoint,
} from '../lib/stats'
import { gymName, loadGyms } from '../lib/gyms'
import { MuscleMap } from '../components/MuscleMap'
import { loadBodyweights, withEffectiveLoads } from '../lib/bodyweight'
import { projectE1rm, projectionMonth, type Projection } from '../lib/projection'
import { MUSCLE_LABELS, isGymSpecific, type Exercise, type Muscle } from '../types'

export function StatsScreen() {
  const [exerciseId, setExerciseId] = useState<number | null>(null)
  // null = follow the exercise's most recent gym; a number = the one you picked.
  const [gymChoice, setGymChoice] = useState<number | null>(null)
  const [muscle, setMuscle] = useState<Muscle | null>(null)
  // null = every gym pooled, which is what the chart has always shown.
  const [volumeGym, setVolumeGym] = useState<number | null>(null)
  /*
   * How far back each card looks, in weeks, or 'all' for the whole log.
   *
   * Three separate windows rather than one shared control, because the cards ask
   * different questions: volume and consistency are about a trend, while the
   * balance cards are about what you have trained *lately* — a year-wide balance
   * says nothing about neglect. Each keeps the fixed window it used to have as
   * its default, so nothing moves under an existing user; what changed is that a
   * year of log is no longer invisible past week 26.
   */
  const [volumeWeeks, setVolumeWeeks] = useState<Span>(12)
  const [balanceWeeks, setBalanceWeeks] = useState<Span>(4)
  const [heatWeeks, setHeatWeeks] = useState<Span>(26)
  const gyms = useLiveQuery(() => loadGyms(), [])
  const heatmapRef = useRef<HTMLDivElement>(null)
  const { series: SERIES, grid: GRID, muted: MUTED, surface: SURFACE } = useChartColors()

  const data = useLiveQuery(async () => {
    const [workouts, rawSets, exercises, weights] = await Promise.all([
      db.workouts.toArray(),
      db.sets.toArray(),
      db.exercises.toArray(),
      loadBodyweights(),
    ])
    // Bodyweight sets carry only their *added* load until this point, so every
    // chart below would otherwise value a set of pull-ups at zero.
    const sets = withEffectiveLoads(rawSets, exercises, workouts, weights)
    return { workouts, sets, exercises, names: new Map(exercises.map((e) => [e.id!, e.name])) }
  }, [])

  const trained = useMemo(() => (data ? trainedExercises(data) : []), [data])

  // 26 weeks don't fit on a phone, and the whole log fits even less. Open on the
  // recent end — the left edge is months of rest cells nobody scrolls back to
  // see — and re-anchor whenever the window widens.
  useEffect(() => {
    const el = heatmapRef.current
    if (el) el.scrollLeft = el.scrollWidth
  }, [data, heatWeeks])

  if (!data) return <p className="empty">Loading…</p>
  if (trained.length === 0) {
    return (
      <div className="empty-state">
        <p>No stats yet.</p>
        <p className="hint">Log a few sessions and your progress shows up here.</p>
      </div>
    )
  }

  const overall = consistency(data)

  /*
   * Weekly volume is honest kilograms, and kilograms are only comparable across
   * weeks trained in the same place: the same cable work reads 65 kg at one gym
   * and 33.75 at another. On a real log that flips comparisons outright — a week
   * reading 20% *up* in kilograms was 8% *down* in actual work. So the chart
   * offers a gym filter, and anything that decides something (the deload
   * detector) uses `relativeWeeklyWork` instead.
   */
  const loggedGyms = [...new Set(data.workouts.map((w) => w.gym))].filter(
    (g): g is number => g !== undefined,
  )
  const splitVolume = loggedGyms.length > 1
  const logged = loggedWeeks(data)
  const span = (choice: Span): number => (choice === 'all' ? logged : choice)

  const weeks = weeklyVolume(data, span(volumeWeeks), new Date(), volumeGym ?? undefined)
  const windowVolume = weeks.reduce((sum, w) => sum + w.volume, 0)
  const balance = muscleBalance(data, data.exercises, span(balanceWeeks))
  const heat = calendarHeatmap(data, span(heatWeeks))
  const selected = exerciseId ?? trained[0].exerciseId

  /*
   * A machine's load only means something at the machine it was lifted on, so
   * for machine and cable work the chart shows one gym at a time — pooling them
   * draws a cliff where you simply walked into a different building. Free weights
   * are absolute and stay pooled, and a lift only ever done at one place needs
   * no picker at all.
   */
  const exercise = data.exercises.find((e) => e.id === selected)
  const usage = gymHistory(data, selected)
  const splitByGym = !!exercise && isGymSpecific(exercise.category) && usage.length > 1
  const scope = splitByGym ? (gymChoice ?? usage[0].gym) : undefined

  const series = exerciseSeries(data, selected, scope)
  const records = personalRecords(data, selected, scope)
  const e1rmScale = niceScale(series.length ? series.map((p) => p.e1rm) : [0, 1])

  return (
    <div className="screen">
      <section className="tiles">
        <Tile label="Sessions" value={String(overall.totalSessions)} />
        <Tile label="Week streak" value={String(overall.weekStreak)} />
        <Tile label="Sessions / week" value={overall.sessionsPerWeek.toFixed(1)} />
        {/* Reps, not kilograms. A lifetime kilogram total was the one figure left
            that pooled every gym's loads — including one whose plates are labelled
            in pounds — and it compared nothing, so there was no honest reading of
            it. Kilograms live in the volume card now, behind a gym filter.
            Unit in the label, not the figure: "131k kg" wrapped at 48px and made
            the tile double-height at every width. */}
        <Tile label="Total reps" value={compact(overall.totalReps)} />
      </section>

      <section className="card">
        <h2>Weekly volume</h2>
        <p className="hint">
          {windowLabel(volumeWeeks, logged)}, working sets only.
          {splitVolume &&
            (volumeGym === null
              ? ` All ${loggedGyms.length} gyms pooled — machine loads are labelled differently at each, so compare weeks at one gym.`
              : ` ${gymName(gyms ?? [], volumeGym) ?? 'No gym'} only.`)}
        </p>
        <SpanPicker
          value={volumeWeeks}
          onChange={setVolumeWeeks}
          options={[4, 12, 26]}
          logged={logged}
        />
        {/* Its own class as well as the shared layout one: there are now two
            filter rows on this screen, and "the filter row" has to stay
            unambiguous for anything selecting into the page. */}
        {splitVolume && (
          <div className="filter-row for-volume">
            <label>
              Gym
              <select
                value={volumeGym ?? ''}
                onChange={(e) =>
                  setVolumeGym(e.target.value === '' ? null : Number(e.target.value))
                }
              >
                <option value="">All gyms, pooled</option>
                {loggedGyms.map((g) => (
                  <option key={g} value={g}>
                    {gymName(gyms ?? [], g) ?? `Gym ${g}`}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
        <ResponsiveContainer width="100%" height={200}>
          <BarChart data={weeks} margin={{ top: 8, right: 4, bottom: 0, left: -8 }}>
            <CartesianGrid stroke={GRID} vertical={false} />
            <XAxis
              dataKey="week"
              tickFormatter={shortDate}
              tick={{ fill: MUTED, fontSize: 11 }}
              tickLine={false}
              axisLine={{ stroke: GRID }}
              interval="preserveStartEnd"
              minTickGap={16}
            />
            <YAxis
              tickFormatter={compact}
              tick={{ fill: MUTED, fontSize: 11 }}
              tickLine={false}
              axisLine={false}
              width={44}
            />
            <Tooltip
              cursor={{ fill: GRID, fillOpacity: 0.45 }}
              content={tipContent<WeekPoint>((w) => ({
                title: `Week of ${formatDate(w.week)}`,
                rows: [
                  ['Volume', formatKg(w.volume)],
                  ['Sessions', String(w.sessions)],
                ],
              }))}
            />
            {/* Square: a 4px cap was double the 2px radius token, in a design
                whose whole premise is hard edges. */}
            <Bar dataKey="volume" fill={SERIES} maxBarSize={24} />
          </BarChart>
        </ResponsiveContainer>

        {/* The kilogram total the tiles used to carry, in the one place it means
            something. Window and gym are stated on the line itself, not just in
            the paragraph above: this figure is the one people screenshot, and it
            should never travel without the scope that makes it readable. */}
        <p className="endpoint">
          {windowLabel(volumeWeeks, logged)}: <strong>{groupedKg(windowVolume)}</strong>
          {splitVolume &&
            (volumeGym === null
              ? `, all ${loggedGyms.length} gyms pooled`
              : ` at ${gymName(gyms ?? [], volumeGym) ?? 'no gym'}`)}
        </p>

        <TableView
          caption="Weekly volume"
          head={['Week', 'Volume', 'Sessions']}
          rows={weeks.map((w) => [formatDate(w.week), formatKg(w.volume), String(w.sessions)])}
        />
      </section>

      <section className="card">
        <h2>What you've trained</h2>
        <p className="hint">
          {windowLabel(balanceWeeks, logged)}. Front and back, shaded by volume — indirect
          work counts half, so your triceps are lit by every press.
        </p>
        {/* Both balance cards read one window: they are the same numbers drawn
            twice, and showing them over different spans would put an amber
            outline on the map beside a black bar in the list. */}
        <SpanPicker
          value={balanceWeeks}
          onChange={setBalanceWeeks}
          options={[4, 8, 12]}
          logged={logged}
        />
        <MuscleMap
          loads={balance.map((b) => ({ muscle: b.muscle, volume: b.volume, lagging: b.lagging }))}
          caption="Pick a muscle below to highlight it. Amber outline means behind your median."
          selected={muscle}
          onSelect={setMuscle}
        />
      </section>

      <section className="card">
        <h2>Muscle balance</h2>
        <p className="hint">
          Volume per muscle, {windowLabel(balanceWeeks, logged).toLowerCase()}, against your
          biggest. Indirect work counts half — your triceps get credit for every press.
          Only muscles you've trained before appear.
        </p>
        <SpanPicker
          value={balanceWeeks}
          onChange={setBalanceWeeks}
          options={[4, 8, 12]}
          logged={logged}
        />
        <div className="balance">
          {balance.map((b) => (
            <button
              key={b.muscle}
              className={muscle === b.muscle ? 'balance-row picked' : 'balance-row'}
              aria-pressed={muscle === b.muscle}
              onClick={() => setMuscle(muscle === b.muscle ? null : b.muscle)}
            >
              <span className="balance-name">{MUSCLE_LABELS[b.muscle]}</span>
              <div className={b.lagging ? 'balance-track lagging' : 'balance-track'}>
                <div
                  className={b.lagging ? 'balance-fill lagging' : 'balance-fill'}
                  style={{ width: `${Math.max(b.share * 100, b.volume > 0 ? 2 : 0)}%` }}
                />
              </div>
              <span className="balance-value">{compactKg(b.volume)}</span>
            </button>
          ))}
        </div>
        <p className="hint">
          Amber marks a muscle under half your median — the same rule the Coach uses.
          {balanceWeeks !== 4 && ' The Coach always looks at 4 weeks.'}
        </p>
        <TableView
          caption={`Volume per muscle, ${windowLabel(balanceWeeks, logged).toLowerCase()}`}
          head={['Muscle', 'Volume', 'Status']}
          rows={balance.map((b) => [
            MUSCLE_LABELS[b.muscle],
            formatKg(b.volume),
            b.lagging ? 'Lagging' : 'OK',
          ])}
        />
      </section>

      <section className="card">
        <h2>Consistency</h2>
        <p className="hint">
          {windowLabel(heatWeeks, logged)}. Shade is volume against your typical session.
        </p>
        <SpanPicker
          value={heatWeeks}
          onChange={setHeatWeeks}
          options={[12, 26]}
          logged={logged}
        />
        <div className="heatmap" ref={heatmapRef}>
          {heat.map((d) => (
            <div
              key={d.date}
              className={`heat-cell heat-${d.level}`}
              title={
                d.volume > 0 ? `${formatDate(d.date)} — ${formatKg(d.volume)}` : formatDate(d.date)
              }
            />
          ))}
        </div>
        <div className="heat-legend">
          <span>Rest</span>
          <span className="heat-cell heat-0" />
          <span className="heat-cell heat-1" />
          <span className="heat-cell heat-2" />
          <span className="heat-cell heat-3" />
          <span>Big session</span>
        </div>
        <TableView
          caption={`Sessions, ${windowLabel(heatWeeks, logged).toLowerCase()}`}
          head={['Date', 'Volume']}
          rows={heat.filter((d) => d.volume > 0).map((d) => [formatDate(d.date), formatKg(d.volume)])}
        />
      </section>

      <div className="filter-row">
        <label>
          Exercise
          <select
            value={selected}
            onChange={(e) => {
              setExerciseId(Number(e.target.value))
              // The gym you picked for one machine means nothing for the next.
              setGymChoice(null)
            }}
          >
            {trained.map((t) => (
              <option key={t.exerciseId} value={t.exerciseId}>
                {data.names.get(t.exerciseId) ?? 'Unknown'}
              </option>
            ))}
          </select>
        </label>
        {splitByGym && (
          <label>
            Gym
            <select
              value={scope ?? ''}
              onChange={(e) => setGymChoice(e.target.value === '' ? null : Number(e.target.value))}
            >
              {usage.map((u) => (
                <option key={u.gym ?? 'none'} value={u.gym ?? ''}>
                  {gymName(gyms ?? [], u.gym) ?? 'No gym'} ({u.sessions})
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      <section className="card">
        <h2>Estimated 1RM</h2>
        <p className="hint">
          {data.names.get(selected)} · Epley, best working set per session.
          {splitByGym && ` ${gymName(gyms ?? [], scope) ?? 'No gym'} only — stacks differ between gyms.`}
        </p>

        {series.length < 2 ? (
          <p className="empty">
            One session logged — the curve needs at least two to show a trend.
          </p>
        ) : (
          <ResponsiveContainer width="100%" height={200}>
            <LineChart data={series} margin={{ top: 12, right: 28, bottom: 0, left: -8 }}>
              <CartesianGrid stroke={GRID} vertical={false} />
              <XAxis
                dataKey="date"
                tickFormatter={shortDate}
                tick={{ fill: MUTED, fontSize: 11 }}
                tickLine={false}
                axisLine={{ stroke: GRID }}
                interval="preserveStartEnd"
                minTickGap={16}
              />
              <YAxis
                domain={e1rmScale.domain}
                ticks={e1rmScale.ticks}
                tickFormatter={(v: number) => String(Math.round(v))}
                tick={{ fill: MUTED, fontSize: 11 }}
                tickLine={false}
                axisLine={false}
                width={44}
              />
              <Tooltip
                cursor={{ stroke: GRID }}
                content={tipContent<SessionPoint>((p) => ({
                  title: formatDate(p.date),
                  rows: [
                    ['Est. 1RM', formatKg(p.e1rm)],
                    ['Top weight', formatKg(p.topWeight)],
                    ['Volume', formatKg(p.volume)],
                  ],
                }))}
              />
              <Line
                // Linear, not a spline: sessions are discrete measurements and a
                // curve would imply values between them that were never lifted.
                type="linear"
                dataKey="e1rm"
                stroke={SERIES}
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                dot={{ r: 4, fill: SERIES, stroke: SURFACE, strokeWidth: 2 }}
                activeDot={{ r: 6, fill: SERIES, stroke: SURFACE, strokeWidth: 2 }}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        )}

        {series.length > 0 && (
          <p className="endpoint">
            Latest: <strong>{formatKg(series[series.length - 1].e1rm)}</strong> on{' '}
            {formatDate(series[series.length - 1].date)}
          </p>
        )}

        <TableView
          caption="Estimated 1RM per session"
          head={['Date', 'Est. 1RM', 'Top weight', 'Volume']}
          rows={series.map((p) => [
            formatDate(p.date),
            formatKg(p.e1rm),
            formatKg(p.topWeight),
            formatKg(p.volume),
          ])}
        />
      </section>

      <ProjectionCard
        key={selected}
        exercise={exercise}
        name={data.names.get(selected) ?? 'this lift'}
        series={series}
        logged={logged}
        gymNote={splitByGym ? (gymName(gyms ?? [], scope) ?? 'no gym') : undefined}
      />

      <section className="card">
        <h2>Personal records</h2>
        <p className="hint">{data.names.get(selected)}</p>
        <div className="tiles">
          {records.heaviest && (
            <Tile
              label="Heaviest"
              value={formatKg(records.heaviest.weight)}
              sub={`${records.heaviest.reps} reps · ${formatDate(records.heaviest.date)}`}
            />
          )}
          {records.bestE1rm && (
            <Tile
              label="Best est. 1RM"
              value={formatKg(records.bestE1rm.e1rm)}
              sub={`${records.bestE1rm.reps} × ${formatKg(records.bestE1rm.weight)} · ${formatDate(
                records.bestE1rm.date,
              )}`}
            />
          )}
          {records.bestVolume && (
            <Tile
              label="Best session, kg"
              value={compact(records.bestVolume.volume)}
              sub={formatDate(records.bestVolume.date)}
            />
          )}
        </div>
      </section>
    </div>
  )
}

/**
 * "When will I bench 100 kg?" — answered from your own sessions, or refused.
 *
 * The card is deliberately as ready to say no as yes. On the real log today, a
 * 12- or 26-week fit refuses every big lift (they have flattened since spring)
 * while the year-long fit gives dates, and that disagreement is the useful part:
 * it is the plateau, drawn in months. Hiding it behind one hard-coded window
 * would have shown only whichever answer that window happened to like.
 */
function ProjectionCard({
  exercise,
  name,
  series,
  logged,
  gymNote,
}: {
  exercise?: Exercise
  name: string
  series: SessionPoint[]
  logged: number
  gymNote?: string
}) {
  const [fitWeeks, setFitWeeks] = useState<Span>(26)
  const [draft, setDraft] = useState(exercise?.goalE1rm ? String(exercise.goalE1rm) : '')

  const goal = exercise?.goalE1rm
  const weeks = fitWeeks === 'all' ? logged : fitWeeks
  const projection = projectE1rm(series, { target: goal, weeks })

  const commit = () => {
    if (!exercise?.id) return
    const value = Number(draft.replace(',', '.'))
    const next = draft.trim() === '' || !Number.isFinite(value) || value <= 0 ? undefined : value
    if (next === goal) return
    // `undefined` deletes the field in Dexie, which is what clearing the box means.
    void db.exercises.update(exercise.id, { goalE1rm: next })
  }

  return (
    <section className="card">
      <h2>Where it's going</h2>
      <p className="hint">
        {name} · a straight line through your past sessions, not a promise.
        {gymNote && ` ${gymNote} only.`}
      </p>
      <SpanPicker value={fitWeeks} onChange={setFitWeeks} options={[12, 26]} logged={logged} />

      <p className="endpoint">
        {projection.blocked === 'not-enough-data' ? (
          <>
            {windowLabel(fitWeeks, logged)}: {projection.sessions}{' '}
            {projection.sessions === 1 ? 'session' : 'sessions'} — too few to fit a trend.
          </>
        ) : (
          <>
            Trend: <strong>{signedKg(projection.perWeek)} a week</strong> over{' '}
            {windowPhrase(fitWeeks, logged)} ({projection.sessions} sessions).
          </>
        )}
      </p>

      <label className="goal-row">
        Goal, est. 1RM
        <input
          type="number"
          inputMode="decimal"
          step="2.5"
          min="0"
          placeholder="—"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
          }}
        />
        <span>kg</span>
      </label>

      {goal !== undefined && (
        <p className="endpoint">{projectionSentence(projection, goal)}</p>
      )}
    </section>
  )
}

/** The one sentence the whole card exists for — a month, or why there isn't one. */
function projectionSentence(p: Projection, goal: number): ReactNode {
  if (p.target) {
    const range = p.target.latest
      ? `between ${projectionMonth(p.target.earliest)} and ${projectionMonth(p.target.latest)}`
      : `${projectionMonth(p.target.earliest)} at the earliest, with no honest upper end`
    return (
      <>
        {formatKg(goal)} around <strong>{projectionMonth(p.target.date)}</strong> — {range}, if this
        trend holds.
      </>
    )
  }

  switch (p.blocked) {
    case 'reached':
      return <>Already done: your best is {formatKg(p.best)}. Set a bigger goal.</>
    case 'stale':
      return (
        <>
          Last trained {p.daysSinceLast} days ago. A trend through sessions you've stopped doing
          can't say when.
        </>
      )
    case 'flat':
      return (
        <>
          Not on this trend — over this window the estimate is going{' '}
          {p.perWeek < 0 ? 'down' : 'nowhere'}, {signedKg(p.perWeek)} a week.
        </>
      )
    case 'noisy':
      return (
        <>
          This lift swings too much over this window to put a month on. A wider window may settle
          it.
        </>
      )
    case 'too-far':
      return <>Further off than two years at {signedKg(p.perWeek)} a week.</>
    default:
      return <>Not enough sessions in this window to say.</>
  }
}

function signedKg(kg: number): string {
  return `${kg > 0 ? '+' : ''}${kg} kg`
}

/** How far back one card looks: a number of weeks, or the whole log. */
type Span = number | 'all'

function windowLabel(choice: Span, logged: number): string {
  return choice === 'all' ? `All ${logged} weeks` : `Last ${choice} weeks`
}

/** The same window mid-sentence — "over the last 26 weeks", "over all 51 weeks". */
function windowPhrase(choice: Span, logged: number): string {
  return choice === 'all' ? `all ${logged} weeks` : `the last ${choice} weeks`
}

/**
 * A row of window keys. Keys rather than a `<select>`: there are three or four
 * choices, they are two characters wide, and one tap beats a tap plus a picker
 * plus a tap on a phone held in one hand at the gym.
 *
 * "All" appears only once the log has outgrown the widest fixed option — before
 * that it would be a duplicate of the last key, and offering both invites the
 * question of how they differ.
 */
function SpanPicker({
  value,
  onChange,
  options,
  logged,
}: {
  value: Span
  onChange: (span: Span) => void
  options: number[]
  logged: number
}) {
  const choices: Span[] = logged > Math.max(...options) ? [...options, 'all'] : options

  return (
    <div className="span-row" role="group" aria-label="How far back to look">
      {choices.map((choice) => (
        <button
          key={String(choice)}
          type="button"
          className="span-key"
          aria-pressed={value === choice}
          aria-label={windowLabel(choice, logged)}
          onClick={() => onChange(choice)}
        >
          {choice === 'all' ? 'All' : `${choice}w`}
        </button>
      ))}
    </div>
  )
}

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="tile">
      <span className="tile-label">{label}</span>
      <span className="tile-value">{value}</span>
      {sub && <span className="tile-sub">{sub}</span>}
    </div>
  )
}

/** Recharts hands the tooltip the raw datum; each chart says how to describe it. */
function tipContent<T>(describe: (row: T) => { title: string; rows: [string, string][] }) {
  return function Content({ active, payload }: TooltipContentProps) {
    if (!active || !payload?.length) return null
    const { title, rows } = describe(payload[0].payload as T)
    return <ChartTip title={title} rows={rows} />
  }
}

function ChartTip({ title, rows }: { title: string; rows: [string, string][] }) {
  return (
    <div className="chart-tip">
      <strong>{title}</strong>
      {rows.map(([k, v]) => (
        <span key={k}>
          {k}: {v}
        </span>
      ))}
    </div>
  )
}

/** Every chart's WCAG-clean twin — tooltips enhance, they never gate a value. */
function TableView({
  caption,
  head,
  rows,
}: {
  caption: string
  head: string[]
  rows: string[][]
}) {
  return (
    <details className="table-view">
      <summary>Show table</summary>
      <table>
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r[0]}>
              {r.map((cell, i) => (
                <td key={i}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  )
}

/**
 * Picks a round step, then pads the domain outward to a multiple of it — so every
 * tick is a clean number instead of whatever an even split of the data produces.
 */
function niceScale(values: number[]): { domain: [number, number]; ticks: number[] } {
  const min = Math.min(...values)
  const max = Math.max(...values)
  const span = Math.max(max - min, 1)
  const step = [1, 2, 2.5, 5, 10, 20, 25, 50, 100].find((s) => span / s <= 4) ?? 100

  const lo = Math.max(0, Math.floor((min - step / 2) / step) * step)
  const hi = Math.ceil((max + step / 2) / step) * step

  const ticks: number[] = []
  for (let v = lo; v <= hi + 1e-9; v += step) ticks.push(Math.round(v * 10) / 10)
  return { domain: [lo, hi], ticks }
}

function shortDate(iso: string): string {
  const [, m, d] = iso.split('-').map(Number)
  return `${d}.${m}.`
}

function compact(n: number): string {
  if (n >= 10000) return `${Math.round(n / 1000)}k`
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`
  return String(n)
}

function compactKg(n: number): string {
  return `${compact(n)} kg`
}

/** Grouped, not compacted: a whole year's kilograms is six digits and "373233" is unreadable. */
function groupedKg(n: number): string {
  return `${Math.round(n).toLocaleString()} kg`
}
