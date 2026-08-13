import { useMemo } from 'react'

export interface ChartColors {
  /**
   * Every chart here plots a single measure, so only the 20 kg blue ships.
   * `--series-1..4` (the full bumper-plate set) stay defined and validated in
   * tokens.css for the day a chart needs more than one series — reading them
   * into an array nothing consumed was just dead code.
   */
  series: string
  grid: string
  muted: string
  surface: string
}

/**
 * Recharts needs concrete colours, not CSS variables, so the resolved tokens are
 * read once. Plate is light-committed — there is no theme to flip — so this no
 * longer needs to watch `prefers-color-scheme`.
 */
export function useChartColors(): ChartColors {
  return useMemo(() => {
    const style = getComputedStyle(document.documentElement)
    const token = (name: string) => style.getPropertyValue(name).trim()
    return {
      series: token('--series'),
      grid: token('--grid'),
      muted: token('--muted'),
      surface: token('--surface'),
    }
  }, [])
}
