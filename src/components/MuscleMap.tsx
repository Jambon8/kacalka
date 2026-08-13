import { useState } from 'react'
import { MUSCLE_LABELS, type Muscle } from '../types'
import { formatKg } from '../lib/metrics'
import { DETAILS, FIGURE, REGIONS, type View } from './bodyGeometry'

/**
 * Front and back body diagrams, shaded by how much each muscle was trained.
 *
 * Anatomical shapes, drawn with Plate's hard outline and flat fill: the rendering
 * belongs to the design system, the geometry belongs to the body. The geometry
 * itself lives in `bodyGeometry.ts` — the figure and its muscles are generated
 * from one shared profile, which is what stops the plates drifting apart from the
 * limbs they sit on.
 */

export interface MuscleLoad {
  muscle: Muscle
  volume: number
  lagging?: boolean
}

/**
 * Five steps of one hue, light to dark — a sequential ramp, never a rainbow,
 * because these are magnitudes of the same thing. Level 0 is a distinct state
 * rather than the palest step: "not trained" is not "trained a little", and it is
 * the whole reason to look at this.
 */
function level(volume: number, max: number): 0 | 1 | 2 | 3 | 4 {
  if (volume <= 0 || max <= 0) return 0
  const share = volume / max
  if (share < 0.25) return 1
  if (share < 0.5) return 2
  if (share < 0.75) return 3
  return 4
}

export function MuscleMap({
  loads,
  caption,
  selected: controlled,
  onSelect,
}: {
  loads: MuscleLoad[]
  /** Shown when nothing is selected, so the figure is never unexplained. */
  caption?: string
  /**
   * Optional controlled selection. A muscle region can never be a 44px tap
   * target — a side delt is a few millimetres wide on a phone — so where the
   * selection needs to be properly operable the caller drives it from a
   * full-width list instead, and the figure follows.
   */
  selected?: Muscle | null
  onSelect?: (muscle: Muscle | null) => void
}) {
  const [own, setOwn] = useState<Muscle | null>(null)
  const picked = controlled !== undefined ? controlled : own
  const setPicked = (m: Muscle | null) => (onSelect ? onSelect(m) : setOwn(m))

  const byMuscle = new Map(loads.map((l) => [l.muscle, l]))
  const max = Math.max(0, ...loads.map((l) => l.volume))
  const selected = picked ? byMuscle.get(picked) : undefined

  const draw = (view: View) => (
    <svg
      viewBox="0 0 160 420"
      className="body"
      role="img"
      aria-label={`${view === 'front' ? 'Front' : 'Back'} view, shaded by volume trained`}
    >
      {FIGURE[view].map((d, i) => (
        <path key={`figure-${i}`} d={d} className="body-neutral" />
      ))}
      {REGIONS.filter((r) => r.view === view).map((r, i) => {
        const load = byMuscle.get(r.muscle)
        const lit = level(load?.volume ?? 0, max)
        const classes = [
          'body-muscle',
          `heat-${lit}`,
          load?.lagging ? 'lagging' : '',
          picked === r.muscle ? 'picked' : '',
        ]
        return (
          <path
            key={`${r.muscle}-${i}`}
            d={r.d}
            className={classes.filter(Boolean).join(' ')}
            // Pointer only, and deliberately not a button: it is too small to be
            // one honestly. The figure is the picture; the list below it is the
            // control, and the whole SVG carries an aria-label describing it.
            onClick={() => setPicked(picked === r.muscle ? null : r.muscle)}
          >
            <title>{`${MUSCLE_LABELS[r.muscle]} — ${
              load ? formatKg(Math.round(load.volume)) : 'not trained'
            }`}</title>
          </path>
        )
      })}
      {DETAILS[view].map((d, i) => (
        <path key={`detail-${i}`} d={d} className="body-line" />
      ))}
    </svg>
  )

  return (
    <div className="muscle-map">
      <div className="body-pair">
        <span className="body-view-label">Front</span>
        <span className="body-view-label">Back</span>
        {draw('front')}
        {draw('back')}
      </div>

      {/* Never colour alone: the reading is spelled out in words underneath. */}
      <p className={selected?.lagging ? 'backup-warn' : 'hint'} aria-live="polite">
        {selected
          ? `${MUSCLE_LABELS[selected.muscle]} — ${formatKg(Math.round(selected.volume))}${
              selected.lagging ? ', behind your median' : ''
            }`
          : picked
            ? `${MUSCLE_LABELS[picked]} — not trained in this period`
            : (caption ?? 'Tap a muscle for its volume.')}
      </p>

      <div className="heat-legend">
        <span>None</span>
        {[1, 2, 3, 4].map((l) => (
          <span key={l} className={`map-swatch map-heat-${l}`} />
        ))}
        <span>Most</span>
      </div>
    </div>
  )
}
