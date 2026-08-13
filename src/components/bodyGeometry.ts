import type { Muscle } from '../types'

/**
 * The figure the muscle map is drawn on.
 *
 * Every earlier attempt hand-authored each muscle as its own path, and every one
 * of them came out as a constellation of islands floating in white space: plates
 * that didn't touch, a pec merged into a deltoid, buttocks that met in the middle
 * and read as a ball. The fault was the method, not the coordinates — nothing tied
 * a plate to the limb it belongs to.
 *
 * So both come from one source. A limb is a *profile*: a centre line with a
 * half-width at a series of heights. The silhouette is that profile at full
 * width; a muscle is the same profile clipped to a height range and a fraction of
 * the width. A quadriceps cannot escape the thigh, the two glutes cannot overlap,
 * and adjusting the figure moves the muscles with it.
 *
 * Coordinates are a 160 × 420 viewBox, figure centred on x = 80. Landmarks:
 *
 *   y  58 chin          y 110 armpit / nipple    y 197 hip     y 294 knee
 *   y  74 acromion      y 132 xiphoid            y 205 crotch  y 328 calf belly
 *   y  92 clavicle      y 160 waist              y 234 glute fold   y 380 ankle
 */

const CENTRE = 80

/** One slice of a limb: its centre and half-width at height `y`. */
interface Node {
  y: number
  cx: number
  half: number
}

/**
 * Torso, from the shoulder line to the hips. Widest at the ribcage, narrowest at
 * the waist, flaring again at the pelvis — the shape that makes a back look like a
 * back.
 */
const TORSO: Node[] = [
  { y: 74, cx: CENTRE, half: 27 },
  { y: 88, cx: CENTRE, half: 33 },
  { y: 104, cx: CENTRE, half: 34 },
  { y: 122, cx: CENTRE, half: 32.5 },
  { y: 142, cx: CENTRE, half: 28 },
  { y: 162, cx: CENTRE, half: 24.5 },
  { y: 178, cx: CENTRE, half: 24 },
  { y: 197, cx: CENTRE, half: 26 },
]

/**
 * Left arm, in a slight A-pose so it never covers the chest or the lats at phone
 * size. The narrow first node is what rounds the top of the shoulder: without it
 * the deltoid is a cylinder sawn off flat.
 *
 * The shoulder span this produces is about 2.4 head widths. An earlier pass sat
 * the arms further out at nearly three, which is the proportion of an action
 * figure rather than a person.
 */
const ARM: Node[] = [
  { y: 74, cx: 46, half: 7.5 },
  { y: 88, cx: 44, half: 11 },
  { y: 104, cx: 42.5, half: 11.5 },
  { y: 124, cx: 40.5, half: 11 },
  { y: 148, cx: 37.5, half: 9.5 },
  { y: 172, cx: 35, half: 8.5 },
  { y: 200, cx: 32.5, half: 7.5 },
  { y: 228, cx: 30, half: 6.2 },
]

/** Left leg, hip to ankle, with the calf belly bulge behind the knee. */
const LEG: Node[] = [
  { y: 197, cx: 66, half: 13 },
  { y: 216, cx: 66, half: 13.5 },
  { y: 250, cx: 67, half: 12 },
  { y: 276, cx: 68, half: 10 },
  { y: 294, cx: 68, half: 8.5 },
  { y: 312, cx: 68, half: 9.2 },
  { y: 330, cx: 68, half: 9.5 },
  { y: 354, cx: 68, half: 6.5 },
  { y: 380, cx: 68, half: 5 },
]

function at(profile: Node[], y: number): { cx: number; half: number } {
  const first = profile[0]
  const last = profile[profile.length - 1]
  if (y <= first.y) return first
  if (y >= last.y) return last
  for (let i = 1; i < profile.length; i++) {
    const a = profile[i - 1]
    const b = profile[i]
    if (y > b.y) continue
    const t = (y - a.y) / (b.y - a.y)
    return { cx: a.cx + (b.cx - a.cx) * t, half: a.half + (b.half - a.half) * t }
  }
  return last
}

/**
 * A fraction of the limb's width, left edge to right edge. A pair interpolates
 * from top to bottom of the band, which is how a trapezius narrows as it descends
 * and a latissimus sweeps inward toward the spine.
 */
type Fraction = number | [number, number]

function round(n: number): number {
  return Math.round(n * 10) / 10
}

/**
 * Heights to sample a band at: every few units, plus the profile's own nodes so
 * no bend in the silhouette is cut off. Sampling only at the nodes left short
 * bands — an abdominal segment spans fifteen units and may contain none — with
 * two points and therefore a straight edge, which is how the whole figure came
 * out looking like stacked boxes.
 */
function heightsBetween(profile: Node[], top: number, bottom: number): number[] {
  // Proportional, not absolute: the rounded end of a plate is a fraction of its
  // length, so a short abdominal segment needs samples just as closely spaced
  // relative to itself as a full thigh does.
  const step = Math.max(1.5, (bottom - top) / 16)
  const ys = new Set<number>([top, bottom])
  for (let y = top + step; y < bottom - step / 2; y += step) ys.add(round(y))
  for (const n of profile) if (n.y > top && n.y < bottom) ys.add(n.y)
  return [...ys].sort((a, b) => a - b)
}

/**
 * How wide the plate is at height fraction `t`, as a share of its full width.
 *
 * A quarter-ellipse over the first and last fifth: full width through the belly,
 * with a round shoulder into each end. The obvious formula — easing across the
 * whole length — produced chamfered hexagons instead, because it spends its whole
 * budget in the first few percent and then runs straight.
 */
function endScale(t: number, taper: number, cap = 0.2): number {
  if (taper <= 0) return 1
  const edge = Math.min(t, 1 - t) / cap
  if (edge >= 1) return 1
  return 1 - taper * (1 - Math.sqrt(1 - (1 - edge) ** 2))
}

/**
 * Smooth polyline: a quadratic through the midpoint of each segment. Straight
 * enough to stay in Plate's hard-edged language, curved enough that a thigh
 * doesn't look faceted.
 */
function sideCurve(points: [number, number][]): string {
  if (points.length < 3) return points.slice(1).map(([x, y]) => `L ${round(x)} ${round(y)}`).join(' ')
  const parts: string[] = []
  for (let i = 1; i < points.length - 1; i++) {
    const [cx, cy] = points[i]
    const [nx, ny] = points[i + 1]
    parts.push(`Q ${round(cx)} ${round(cy)} ${round((cx + nx) / 2)} ${round((cy + ny) / 2)}`)
  }
  const [lx, ly] = points[points.length - 1]
  parts.push(`L ${round(lx)} ${round(ly)}`)
  return parts.join(' ')
}

interface BandOptions {
  /** Clearance from the silhouette edge and from neighbouring plates. */
  inset?: number
  /**
   * How much narrower the plate is at its ends than in its belly, 0–1.
   *
   * Muscles are fusiform: they taper into tendon at both ends. Without this
   * every plate is a rectangle with square corners, and a shaded figure reads as
   * plate armour. 0 keeps the square ends, which is right for the silhouette and
   * nearly right for an abdominal segment.
   */
  taper?: number
}

/**
 * A closed shape: down one side of the limb, across, and back up the other.
 */
function band(
  profile: Node[],
  y0: number,
  y1: number,
  f0: Fraction,
  f1: Fraction,
  { inset = 1.1, taper = 0.3 }: BandOptions = {},
): string {
  const top = y0 + inset
  const bottom = y1 - inset
  const heights = heightsBetween(profile, top, bottom)
  const share = (f: Fraction, t: number) => (Array.isArray(f) ? f[0] + (f[1] - f[0]) * t : f)

  const edges = heights.map((y) => {
    const t = (y - top) / (bottom - top || 1)
    const { cx, half } = at(profile, y)
    const left = cx - half + share(f0, t) * 2 * half + inset
    const right = cx - half + share(f1, t) * 2 * half - inset
    const scale = endScale(t, taper)
    const mid = (left + right) / 2
    const reach = (Math.max(0, right - left) / 2) * scale
    return { y, left: mid - reach, right: mid + reach }
  })

  const left = edges.map((e) => [e.left, e.y] as [number, number])
  const right = edges.map((e) => [e.right, e.y] as [number, number]).reverse()
  return `M ${round(left[0][0])} ${round(left[0][1])} ${sideCurve(left)} L ${round(
    right[0][0],
  )} ${round(right[0][1])} ${sideCurve(right)} Z`
}

/**
 * Reflects a path about the centre line, so only the left half is ever authored
 * and the figure is symmetric by construction rather than by careful typing.
 *
 * Every number is treated as alternating x, y — true for M, L, Q and Z, which is
 * all `band` emits and all the hand-drawn paths below use.
 */
export function mirror(d: string): string {
  let index = 0
  return d.replace(/-?\d+(?:\.\d+)?/g, (n) => {
    const isX = index++ % 2 === 0
    return isX ? String(round(CENTRE * 2 - Number(n))) : n
  })
}

function pair(d: string): [string, string] {
  return [d, mirror(d)]
}

export type View = 'front' | 'back'

export interface Region {
  muscle: Muscle
  view: View
  d: string
}

function both(muscle: Muscle, view: View, d: string): Region[] {
  return pair(d).map((p) => ({ muscle, view, d: p }))
}

// --- the figure --------------------------------------------------------------

/** Flares toward the shoulders, so the head doesn't sit on a post. */
const NECK = 'M70 48 L90 48 L93 79 L67 79 Z'
/** A jaw that tapers to a chin — the front of a head. */
const HEAD_FRONT =
  'M80 8 C 93 8 99 19 99 32 C 99 46 91 58 80 58 C 69 58 61 46 61 32 C 61 19 67 8 80 8 Z'
/** A rounder dome, no chin — the back of one. */
const HEAD_BACK =
  'M80 8 C 94 8 100 20 100 34 C 100 48 92 58 80 58 C 68 58 60 48 60 34 C 60 20 66 8 80 8 Z'
const HAND = 'M23.5 227 L36.5 228 C 36 241 34 252 30 257 C 24.5 256 22 249 22.5 240 Z'
const FOOT = 'M62.5 378 L73.5 378 C 76 388 79 395 79 401 L57 401 C 57 392 60 384 62.5 378 Z'

/** The outline of a limb is the same profile at full width, with square ends. */
const OUTLINE: BandOptions = { inset: 0, taper: 0 }

function figure(view: View): string[] {
  return [
    view === 'front' ? HEAD_FRONT : HEAD_BACK,
    NECK,
    band(TORSO, 74, 197, 0, 1, OUTLINE),
    ...pair(band(ARM, 74, 228, 0, 1, OUTLINE)),
    ...pair(HAND),
    ...pair(band(LEG, 197, 380, 0, 1, OUTLINE)),
    ...pair(FOOT),
  ]
}

export const FIGURE: Record<View, string[]> = {
  front: figure('front'),
  back: figure('back'),
}

/**
 * Stroke-only anatomy, drawn last so it reads across the plates. These lines
 * carry most of the front/back distinction — clavicles and the sternum on one
 * side, the spine and the gluteal cleft on the other — and they cost nothing in
 * colour, which the shading has all of.
 */
export const DETAILS: Record<View, string[]> = {
  front: [
    ...pair('M78 82 C 70 79 62 80 55 84'),
    'M80 92 L80 131',
    ...pair('M57 190 C 65 197 72 201 78 203'),
  ],
  back: ['M80 76 L80 196', 'M80 199 L80 232', ...pair('M68 354 L68 378')],
}

// --- muscle plates ----------------------------------------------------------

/** Abdominal segments are the one place square-ish blocks are the truth. */
const SEGMENT: BandOptions = { taper: 0.12 }
/** A shoulder cap is round, so its plate carries more taper than most. */
const CAP: BandOptions = { taper: 0.42 }

// Deltoids and forearms show from either side, so they are declared once.
const DELT_FRONT_BACK = band(ARM, 74, 124, 0.26, 1, CAP)
const DELT_SIDE = band(ARM, 76, 128, 0, 0.26, { taper: 0.35 })
const FOREARM = band(ARM, 174, 228, 0.08, 0.95, { taper: 0.22 })

export const REGIONS: Region[] = [
  // ---- front ---------------------------------------------------------
  // Upper trapezius: from the neck out to the shoulder, thinning as it goes.
  ...both('traps', 'front', band(TORSO, 71, 90, [0.02, 0.08], [0.34, 0.24], { taper: 0.2 })),
  // Pec major, sternal edge at the midline, lateral border rising to the armpit.
  ...both('chest', 'front', band(TORSO, 90, 132, [0.14, 0.03], 0.48, { taper: 0.22 })),
  // Rectus abdominis: four segments a side, narrowing toward the pubis. The gap
  // down the middle is the linea alba, which the sternum line continues into.
  // The rectus sheath is about the middle half of the waist — an earlier pass gave
  // it a third of that and the abdomen came out as a ladder of little rungs.
  ...both('core', 'front', band(TORSO, 134, 149, 0.26, 0.485, SEGMENT)),
  ...both('core', 'front', band(TORSO, 149, 164, 0.27, 0.485, SEGMENT)),
  ...both('core', 'front', band(TORSO, 164, 180, 0.29, 0.485, SEGMENT)),
  ...both('core', 'front', band(TORSO, 180, 197, 0.31, 0.485, SEGMENT)),
  // Obliques, following the taper of the waist because they share its profile.
  ...both('core', 'front', band(TORSO, 134, 196, 0.04, 0.25, { taper: 0.25 })),
  // Three quadriceps heads across the thigh: vastus lateralis, rectus femoris,
  // and the vastus medialis that bulges low above the knee. A narrow inset here —
  // a leg is only 27 units wide, and three plates at the usual clearance came out
  // as thin stripes with more gap than muscle.
  ...both('quads', 'front', band(LEG, 202, 286, 0.02, 0.35, { inset: 0.6, taper: 0.3 })),
  ...both('quads', 'front', band(LEG, 200, 292, 0.35, 0.68, { inset: 0.6, taper: 0.24 })),
  ...both('quads', 'front', band(LEG, 212, 293, 0.68, 0.98, { inset: 0.6, taper: 0.36 })),
  // The gastrocnemius shows from the front too, as a bulge either side of the
  // tibia. Without it the front view has a bare lower leg while the back is
  // shaded, and a calf day looks like it only half happened.
  ...both('calves', 'front', band(LEG, 300, 342, 0, 0.27, { inset: 0.5, taper: 0.45 })),
  ...both('calves', 'front', band(LEG, 300, 342, 0.73, 1, { inset: 0.5, taper: 0.45 })),
  ...both('front-delts', 'front', DELT_FRONT_BACK),
  ...both('side-delts', 'front', DELT_SIDE),
  ...both('biceps', 'front', band(ARM, 126, 170, 0.1, 0.93, { taper: 0.38 })),
  ...both('forearms', 'front', FOREARM),

  // ---- back ----------------------------------------------------------
  // The trapezius diamond: the full shoulder at the top, a narrow tail at the
  // spine. Each half meets its mirror on the midline, where the spine line falls.
  ...both('traps', 'back', band(TORSO, 70, 130, [0.02, 0.3], 0.5, { taper: 0.16 })),
  // Rhomboids, between the shoulder blades.
  ...both('upper-back', 'back', band(TORSO, 132, 156, 0.3, 0.485, { taper: 0.2 })),
  // The latissimus V, in two plates that share an edge: narrow and lateral at the
  // armpit, broad across the mid-back, converging on the lower spine.
  ...both('lats', 'back', band(TORSO, 104, 150, [0.01, 0.03], [0.17, 0.45], { taper: 0.12 })),
  ...both('lats', 'back', band(TORSO, 150, 188, [0.03, 0.27], [0.45, 0.485], { taper: 0.12 })),
  // Erector columns either side of the spine.
  ...both('lower-back', 'back', band(TORSO, 156, 196, 0.32, 0.485, { taper: 0.2 })),
  // Glutes ride the top of the leg, so they can never merge across the midline.
  ...both('glutes', 'back', band(LEG, 195, 238, 0.02, 0.97, { taper: 0.28 })),
  // Hamstrings: biceps femoris outside, semitendinosus inside.
  ...both('hamstrings', 'back', band(LEG, 240, 292, 0.02, 0.49, { inset: 0.6, taper: 0.28 })),
  ...both('hamstrings', 'back', band(LEG, 240, 292, 0.51, 0.98, { inset: 0.6, taper: 0.28 })),
  // Gastrocnemius, two heads — the medial one hangs lower, as it does on a leg.
  ...both('calves', 'back', band(LEG, 298, 346, 0.04, 0.49, { inset: 0.6, taper: 0.36 })),
  ...both('calves', 'back', band(LEG, 298, 354, 0.51, 0.96, { inset: 0.6, taper: 0.36 })),
  ...both('rear-delts', 'back', DELT_FRONT_BACK),
  ...both('side-delts', 'back', DELT_SIDE),
  // Triceps: lateral head outside, long head inside.
  ...both('triceps', 'back', band(ARM, 126, 170, 0.07, 0.5, { inset: 0.7, taper: 0.34 })),
  ...both('triceps', 'back', band(ARM, 126, 170, 0.5, 0.94, { inset: 0.7, taper: 0.34 })),
  ...both('forearms', 'back', FOREARM),
]
