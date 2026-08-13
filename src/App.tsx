import { lazy, Suspense, useState } from 'react'
import { todayISO } from './db'
import { useRest } from './lib/rest'
import { RestTimer } from './components/RestTimer'
import { LogScreen } from './screens/LogScreen'
import { HistoryScreen } from './screens/HistoryScreen'
import { CoachScreen } from './screens/CoachScreen'
import { SettingsScreen } from './screens/SettingsScreen'

// Charting is ~2/3 of the bundle and only Stats needs it — keep logging fast to open.
const StatsScreen = lazy(() =>
  import('./screens/StatsScreen').then((m) => ({ default: m.StatsScreen })),
)

type Tab = 'log' | 'history' | 'stats' | 'coach' | 'settings'

const TABS: [Tab, string][] = [
  ['log', 'Log'],
  ['history', 'History'],
  ['stats', 'Stats'],
  ['coach', 'Coach'],
  ['settings', 'More'],
]

export function App() {
  const [tab, setTab] = useState<Tab>('log')
  const [date, setDate] = useState(todayISO())
  const [preselected, setPreselected] = useState<number | undefined>()

  function openSession(d: string) {
    setDate(d)
    setPreselected(undefined)
    setTab('log')
  }

  function openExercise(exerciseId: number) {
    setDate(todayISO())
    setPreselected(exerciseId)
    setTab('log')
  }

  // The bar is fixed, so the page needs room to scroll clear of it.
  const resting = !!useRest()

  return (
    <div className={resting ? 'app resting' : 'app'}>
      <header className="app-header">
        <h1>Kaçalka</h1>
      </header>

      <main className="app-main">
        {tab === 'log' && (
          // Keyed by date so per-day draft state (exercises added but not yet
          // logged, half-typed sets) never leaks into another day.
          <LogScreen
            key={`${date}:${preselected ?? ''}`}
            date={date}
            onDateChange={setDate}
            onOpenSettings={() => setTab('settings')}
            initialExerciseId={preselected}
          />
        )}
        {tab === 'history' && <HistoryScreen onOpenSession={openSession} />}
        {tab === 'stats' && (
          <Suspense fallback={<p className="empty">Loading…</p>}>
            <StatsScreen />
          </Suspense>
        )}
        {tab === 'coach' && <CoachScreen onOpenExercise={openExercise} />}
        {tab === 'settings' && <SettingsScreen />}
      </main>

      <RestTimer />

      <nav className="tabbar">
        <div className="tabbar-inner">
          {TABS.map(([id, label]) => (
            <button
              key={id}
              className={tab === id ? 'tab active' : 'tab'}
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </div>
      </nav>
    </div>
  )
}
