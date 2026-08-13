/**
 * Screenshots one tab of the app with the real history loaded.
 *
 * Exists because the muscle map is hand-authored SVG: there is no way to know
 * whether a path reads as a deltoid without looking at it.
 *
 *   node scripts/shoot.mjs <tab> <width> <out.png> [backup.json]
 */
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { CDP, MiniWebSocket, callInPage, findChromeBinary, killTree, sleep, waitForHttp } from './ui-check.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const [tab = 'stats', width = '430', out = 'shot.png', backup = 'gymapp-history.json'] = process.argv.slice(2)
const PORT = 5183
const DEBUG = 9227
const URL = `http://localhost:${PORT}/`
const state = {}

async function main() {
  state.preview = spawn('npm', ['run', 'preview', '--', '--port', String(PORT)], { cwd: ROOT, stdio: 'ignore', detached: true })
  await waitForHttp(URL, 30000, 'preview')
  state.profile = mkdtempSync(path.join(tmpdir(), 'gymapp-shot-'))
  state.chrome = spawn(findChromeBinary(), [
    '--headless=new', `--remote-debugging-port=${DEBUG}`, `--user-data-dir=${state.profile}`,
    '--no-first-run', '--no-default-browser-check', '--hide-scrollbars',
    '--force-device-scale-factor=2', `--window-size=${width},900`, URL,
  ], { stdio: 'ignore', detached: true })

  await waitForHttp(`http://127.0.0.1:${DEBUG}/json/version`, 15000, 'devtools')
  const targets = await (await fetch(`http://127.0.0.1:${DEBUG}/json/list`)).json()
  const ws = new MiniWebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl)
  await ws.connect()
  const cdp = new CDP(ws)
  await cdp.send('Page.enable'); await cdp.send('Runtime.enable'); await cdp.send('DOM.enable')
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: Number(width), height: 900, deviceScaleFactor: 2, mobile: true,
  })
  await cdp.send('Page.navigate', { url: URL })
  await sleep(2500)

  await callInPage(cdp, () => { window.confirm = () => true; return true })
  await callInPage(cdp, (w) => {
    const t = [...document.querySelectorAll('.tabbar button')].find((b) => b.textContent.trim().toLowerCase() === w)
    t?.click(); return true
  }, ['more'])
  await sleep(500)
  const { root } = await cdp.send('DOM.getDocument')
  const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: 'input[type="file"]' })
  await cdp.send('DOM.setFileInputFiles', { nodeId, files: [path.resolve(backup)] })
  await sleep(2000)

  await callInPage(cdp, (w) => {
    const t = [...document.querySelectorAll('.tabbar button')].find((b) => b.textContent.trim().toLowerCase() === w)
    t?.click(); return true
  }, [tab])
  await sleep(1800)

  // Optional 7th arg: something to click first — History rows are collapsed
  // until tapped, so the thing worth photographing doesn't exist yet.
  const clickFirst = process.argv[7]
  if (clickFirst) {
    await callInPage(cdp, (sel) => {
      document.querySelector(sel)?.click()
      return true
    }, [clickFirst])
    await sleep(900)
  }

  // Optional 5th arg: a selector to clip to. Without it the fixed tab bar sits
  // across the middle of any full-page capture.
  const selector = process.argv[6]
  let clip
  if (selector) {
    const box = await callInPage(cdp, (sel) => {
      const el = document.querySelector(sel)
      if (!el) return null
      el.scrollIntoView({ block: 'center' })
      const r = el.getBoundingClientRect()
      return { x: r.x + window.scrollX, y: r.y + window.scrollY, width: r.width, height: r.height }
    }, [selector])
    if (!box) throw new Error(`no element matches ${selector}`)
    clip = { ...box, scale: 2 }
  }
  const { data } = await cdp.send('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: true,
    ...(clip ? { clip } : {}),
  })
  writeFileSync(out, Buffer.from(data, 'base64'))
  console.log(`wrote ${out}`)
}

main().catch((e) => { console.error(e); process.exitCode = 1 }).finally(async () => {
  if (state.chrome) await killTree(state.chrome)
  if (state.preview) await killTree(state.preview)
  if (state.profile) rmSync(state.profile, { recursive: true, force: true })
})
