/**
 * Renders the real MuscleMap component to a static page and photographs it.
 *
 * The map is hand-authored SVG, so the only way to know whether a path reads as
 * a pec or a lat is to look at it — and the app can only ever show one real
 * dataset at a time. This puts every state side by side: nothing trained, a
 * single session, and every muscle at maximum.
 *
 * It renders the *component*, via react-dom/server, rather than re-implementing
 * its markup — so what you photograph is what ships.
 *
 *   node scripts/map-preview.mjs [out.png] [width]
 */
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { CDP, MiniWebSocket, findChromeBinary, killTree, sleep, waitForHttp } from './ui-check.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const [out = 'map-preview.png', width = '900'] = process.argv.slice(2)
const DEBUG = 9229
const state = {}

const MUSCLES = [
  'chest', 'upper-back', 'lats', 'traps', 'front-delts', 'side-delts', 'rear-delts',
  'biceps', 'triceps', 'forearms', 'lower-back', 'quads', 'hamstrings', 'glutes',
  'calves', 'core',
]

/** A real leg day: quads led, posterior chain and lower back along for the ride. */
const LEG_DAY = {
  quads: 9200, glutes: 4600, hamstrings: 4100, calves: 2400, 'lower-back': 1800, core: 900,
}

async function main() {
  state.work = mkdtempSync(path.join(tmpdir(), 'gymapp-map-'))
  // Inside node_modules, not the temp dir: with react left external, the bundle
  // has to sit somewhere Node's resolver can walk up from to find it.
  state.bundle = path.join(ROOT, 'node_modules', '.map-preview.mjs')
  const bundle = state.bundle
  await build({
    entryPoints: [path.join(ROOT, 'src/components/MuscleMap.tsx')],
    outfile: bundle,
    bundle: true,
    format: 'esm',
    jsx: 'automatic',
    external: ['react', 'react-dom'],
    logLevel: 'silent',
  })

  const { MuscleMap } = await import(bundle)
  const { createElement: h } = await import('react')
  const { renderToStaticMarkup } = await import('react-dom/server')

  const panel = (title, loads, caption) =>
    `<section class="card"><h2>${title}</h2>${renderToStaticMarkup(
      h(MuscleMap, { loads, caption }),
    )}</section>`

  const html = `<!doctype html>
<meta charset="utf-8">
<link rel="stylesheet" href="file://${path.join(ROOT, 'src/styles.css')}">
<style>
  body { padding: 12px; }
  .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; align-items: start; }
  /* The app caps the figure so it fits a phone; uncapped here to inspect detail. */
  .tall { grid-template-columns: 1fr; margin-top: 16px; }
  .tall .body { max-height: none; }
</style>
<div class="grid">
  ${panel('Every muscle', MUSCLES.map((m) => ({ muscle: m, volume: 1000 })), 'All at one level.')}
  ${panel('A leg day', Object.entries(LEG_DAY).map(([m, v]) => ({ muscle: m, volume: v })), 'One session.')}
  ${panel('Nothing yet', [], 'No sessions in range.')}
</div>
<div class="grid tall">
  ${panel('Detail, front and back', MUSCLES.map((m, i) => ({ muscle: m, volume: (i % 4 + 1) * 250, lagging: m === 'calves' })), 'Mixed levels; calves lagging.')}
</div>`

  const page = path.join(state.work, 'preview.html')
  writeFileSync(page, html)

  state.profile = mkdtempSync(path.join(tmpdir(), 'gymapp-mapprofile-'))
  state.chrome = spawn(findChromeBinary(), [
    '--headless=new', `--remote-debugging-port=${DEBUG}`, `--user-data-dir=${state.profile}`,
    '--no-first-run', '--no-default-browser-check', '--hide-scrollbars',
    '--allow-file-access-from-files', `--window-size=${width},1200`, `file://${page}`,
  ], { stdio: 'ignore', detached: true })

  await waitForHttp(`http://127.0.0.1:${DEBUG}/json/version`, 15000, 'devtools')
  const targets = await (await fetch(`http://127.0.0.1:${DEBUG}/json/list`)).json()
  const ws = new MiniWebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl)
  await ws.connect()
  const cdp = new CDP(ws)
  await cdp.send('Page.enable')
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: Number(width), height: 1200, deviceScaleFactor: 2, mobile: false,
  })
  await sleep(1200)

  const { data } = await cdp.send('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: true,
  })
  writeFileSync(out, Buffer.from(data, 'base64'))
  console.log(`wrote ${out}`)
}

main()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(async () => {
    if (state.chrome) await killTree(state.chrome)
    if (state.profile) rmSync(state.profile, { recursive: true, force: true })
    if (state.work) rmSync(state.work, { recursive: true, force: true })
    if (state.bundle) rmSync(state.bundle, { force: true })
  })
