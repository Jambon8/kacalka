#!/usr/bin/env node
/**
 * Repeatable local UI check for GymApp.
 *
 * Builds the app, serves the production build, drives real headless Chrome
 * over raw CDP (no Puppeteer/Playwright — zero new npm dependencies), seeds a
 * deterministic dataset straight into IndexedDB, then walks every tab at
 * several viewport widths taking screenshots and asserting:
 *
 *   - no horizontal overflow
 *   - every button/link/input is at least 44px tall (the tap-target minimum)
 *   - no visible text is clipped
 *
 * Node 18 has no global WebSocket, so the CDP transport is a from-scratch
 * RFC6455 client over `net`. The DevTools HTTP endpoints (/json/*) are read
 * with the global `fetch` that Node 18 already ships.
 *
 * Usage:
 *   npm run ui-check
 *   node scripts/ui-check.mjs --help
 */

import { spawn, spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// Node's fetch is still "experimental" in v18 and logs a one-line warning the
// first time it's used. Harmless, but it just adds noise above our report.
process.removeAllListeners('warning')

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SCREENSHOTS_DIR = path.join(PROJECT_ROOT, 'screenshots')
const PREVIEW_PORT = 5178
const DEVTOOLS_PORT = 9222
const PREVIEW_URL = `http://localhost:${PREVIEW_PORT}/`
const DEVTOOLS_HTTP = `http://127.0.0.1:${DEVTOOLS_PORT}`
const DEFAULT_WIDTHS = [360, 390, 430, 768, 1280]
const MIN_TAP_PX = 44
const CHROME_CANDIDATES = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']

const TABS = [
  { label: 'Log', slug: 'log' },
  { label: 'History', slug: 'history' },
  { label: 'Stats', slug: 'stats' },
  { label: 'Coach', slug: 'coach' },
  { label: 'More', slug: 'more' },
]

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function printHelp() {
  console.log(`
ui-check — repeatable local UI check for GymApp (headless Chrome, raw CDP)

Usage:
  node scripts/ui-check.mjs [options]
  npm run ui-check -- [options]

Options:
  --no-build         Skip "npm run build" and use the existing dist/ as-is.
  --widths=W,W,...   Comma-separated viewport widths to test.
                      Default: ${DEFAULT_WIDTHS.join(',')}
  --keep-open        Leave Chrome and the preview server running afterwards
                      instead of killing them (temp profile dir is kept too,
                      since Chrome is still using it).
  --help             Show this help and exit.

What it does:
  1. Builds the app (unless --no-build).
  2. Starts "npm run preview -- --port ${PREVIEW_PORT}" and waits for it.
  3. Launches headless Chrome with a fresh throwaway profile dir.
  4. Seeds a deterministic multi-week dataset directly into IndexedDB.
  5. For each width x each tab (Log, History, Stats, Coach, More):
       - saves screenshots/<width>-<tab>.png
       - asserts no horizontal overflow, no tap target under 44px,
         and no visibly clipped text.
  6. Prints a PASS/FAIL table and exits 0 iff everything passed.

Always kills Chrome + the preview server and removes the temp profile dir on
exit, including on Ctrl-C, unless --keep-open was given.
`)
}

function parseArgs(argv) {
  const args = { build: true, widths: DEFAULT_WIDTHS, keepOpen: false, help: false }
  for (const raw of argv) {
    if (raw === '--help' || raw === '-h') args.help = true
    else if (raw === '--no-build') args.build = false
    else if (raw === '--keep-open') args.keepOpen = true
    else if (raw.startsWith('--widths=')) {
      const widths = raw
        .slice('--widths='.length)
        .split(',')
        .map((s) => Number.parseInt(s.trim(), 10))
        .filter((n) => Number.isFinite(n) && n > 0)
      if (widths.length === 0) {
        throw new Error(`--widths needs at least one positive integer, got "${raw}"`)
      }
      args.widths = widths
    } else {
      throw new Error(`Unknown argument: ${raw} (see --help)`)
    }
  }
  return args
}

// ---------------------------------------------------------------------------
// small helpers
// ---------------------------------------------------------------------------

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export async function waitForHttp(url, timeoutMs, label) {
  const start = Date.now()
  let lastErr
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url)
      if (res.ok) return
    } catch (err) {
      lastErr = err
    }
    await sleep(200)
  }
  throw new Error(`Timed out waiting for ${label} at ${url}${lastErr ? ` (${lastErr.message})` : ''}`)
}

export function findChromeBinary() {
  for (const candidate of CHROME_CANDIDATES) {
    const found = spawnSync('which', [candidate])
    if (found.status === 0) return found.stdout.toString().trim()
  }
  throw new Error(
    `Could not find a Chrome/Chromium binary (tried: ${CHROME_CANDIDATES.join(', ')}). Install google-chrome or set one up on PATH.`,
  )
}

/** Kill a detached child's whole process group, SIGTERM then SIGKILL. */
export async function killTree(child) {
  if (!child || child.exitCode !== null || child.killed) return
  try {
    process.kill(-child.pid, 'SIGTERM')
  } catch {
    try {
      child.kill('SIGTERM')
    } catch {
      /* already gone */
    }
  }
  await sleep(300)
  try {
    process.kill(-child.pid, 'SIGKILL')
  } catch {
    try {
      child.kill('SIGKILL')
    } catch {
      /* already gone */
    }
  }
}

// ---------------------------------------------------------------------------
// Minimal RFC6455 WebSocket client over `net` (Node 18 has no global WebSocket)
// ---------------------------------------------------------------------------

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'

function parseWsFrame(buf) {
  if (buf.length < 2) return null
  const b0 = buf[0]
  const b1 = buf[1]
  const fin = (b0 & 0x80) !== 0
  const opcode = b0 & 0x0f
  const masked = (b1 & 0x80) !== 0
  let len = b1 & 0x7f
  let offset = 2

  if (len === 126) {
    if (buf.length < offset + 2) return null
    len = buf.readUInt16BE(offset)
    offset += 2
  } else if (len === 127) {
    if (buf.length < offset + 8) return null
    len = Number(buf.readBigUInt64BE(offset))
    offset += 8
  }

  let maskKey = null
  if (masked) {
    if (buf.length < offset + 4) return null
    maskKey = buf.subarray(offset, offset + 4)
    offset += 4
  }

  if (buf.length < offset + len) return null
  let payload = buf.subarray(offset, offset + len)
  if (masked) {
    const unmasked = Buffer.alloc(len)
    for (let i = 0; i < len; i++) unmasked[i] = payload[i] ^ maskKey[i % 4]
    payload = unmasked
  }
  return { fin, opcode, payload, totalLength: offset + len }
}

export class MiniWebSocket extends EventEmitter {
  constructor(wsUrl) {
    super()
    const u = new URL(wsUrl)
    this.host = u.hostname
    this.port = Number(u.port) || 80
    this.path = u.pathname + u.search
    this._recvBuf = Buffer.alloc(0)
    this._fragments = []
    this._fragOpcode = null
  }

  connect() {
    return new Promise((resolve, reject) => {
      const key = crypto.randomBytes(16).toString('base64')
      let headerBuf = Buffer.alloc(0)
      let handshakeDone = false

      this.socket = net.connect(this.port, this.host, () => {
        const req =
          `GET ${this.path} HTTP/1.1\r\n` +
          `Host: ${this.host}:${this.port}\r\n` +
          'Upgrade: websocket\r\n' +
          'Connection: Upgrade\r\n' +
          `Sec-WebSocket-Key: ${key}\r\n` +
          'Sec-WebSocket-Version: 13\r\n\r\n'
        this.socket.write(req)
      })

      this.socket.on('error', (err) => {
        if (!handshakeDone) reject(err)
        this.emit('error', err)
      })

      const onHandshakeData = (chunk) => {
        headerBuf = Buffer.concat([headerBuf, chunk])
        const idx = headerBuf.indexOf('\r\n\r\n')
        if (idx === -1) return

        const headerText = headerBuf.subarray(0, idx).toString('utf8')
        const rest = headerBuf.subarray(idx + 4)
        const statusLine = headerText.split('\r\n')[0]
        if (!/\s101\s/.test(` ${statusLine} `)) {
          reject(new Error(`WebSocket handshake failed: ${statusLine}`))
          this.socket.destroy()
          return
        }
        const acceptMatch = /Sec-WebSocket-Accept:\s*(.+)/i.exec(headerText)
        const expected = crypto
          .createHash('sha1')
          .update(key + WS_GUID)
          .digest('base64')
        if (!acceptMatch || acceptMatch[1].trim() !== expected) {
          reject(new Error('WebSocket handshake Sec-WebSocket-Accept mismatch'))
          this.socket.destroy()
          return
        }

        handshakeDone = true
        this.socket.off('data', onHandshakeData)
        this.socket.on('data', (d) => this._onData(d))
        if (rest.length) this._onData(rest)
        resolve()
      }

      this.socket.on('data', onHandshakeData)
    })
  }

  _onData(chunk) {
    this._recvBuf = Buffer.concat([this._recvBuf, chunk])
    for (;;) {
      const frame = parseWsFrame(this._recvBuf)
      if (!frame) return
      this._recvBuf = this._recvBuf.subarray(frame.totalLength)
      this._handleFrame(frame)
    }
  }

  _handleFrame(frame) {
    if (frame.opcode === 0x8) {
      this.emit('close')
      try {
        this.socket.end()
      } catch {
        /* ignore */
      }
      return
    }
    if (frame.opcode === 0x9) {
      this._sendFrame(0xa, frame.payload) // pong
      return
    }
    if (frame.opcode === 0xa) return // pong, nothing to do

    if (frame.opcode === 0x1 || frame.opcode === 0x2) {
      this._fragOpcode = frame.opcode
      this._fragments = [frame.payload]
    } else if (frame.opcode === 0x0) {
      this._fragments.push(frame.payload)
    }

    if (frame.fin) {
      const full = Buffer.concat(this._fragments)
      this._fragments = []
      const wasText = this._fragOpcode === 0x1
      this._fragOpcode = null
      this.emit('message', wasText ? full.toString('utf8') : full)
    }
  }

  send(text) {
    this._sendFrame(0x1, Buffer.from(text, 'utf8'))
  }

  _sendFrame(opcode, payload) {
    const len = payload.length
    let header
    if (len <= 125) {
      header = Buffer.alloc(2)
      header[0] = 0x80 | opcode
      header[1] = 0x80 | len
    } else if (len <= 0xffff) {
      header = Buffer.alloc(4)
      header[0] = 0x80 | opcode
      header[1] = 0x80 | 126
      header.writeUInt16BE(len, 2)
    } else {
      header = Buffer.alloc(10)
      header[0] = 0x80 | opcode
      header[1] = 0x80 | 127
      header.writeBigUInt64BE(BigInt(len), 2)
    }
    const mask = crypto.randomBytes(4)
    const masked = Buffer.alloc(len)
    for (let i = 0; i < len; i++) masked[i] = payload[i] ^ mask[i % 4]
    this.socket.write(Buffer.concat([header, mask, masked]))
  }

  close() {
    try {
      this._sendFrame(0x8, Buffer.alloc(0))
    } catch {
      /* ignore */
    }
    try {
      this.socket.destroy()
    } catch {
      /* ignore */
    }
  }
}

/** Thin JSON-RPC layer over MiniWebSocket implementing the CDP wire protocol. */
export class CDP {
  constructor(ws) {
    this.ws = ws
    this._nextId = 1
    this._pending = new Map()
    ws.on('message', (data) => {
      let msg
      try {
        msg = JSON.parse(typeof data === 'string' ? data : data.toString('utf8'))
      } catch {
        return
      }
      if (msg.id !== undefined && this._pending.has(msg.id)) {
        const { resolve, reject } = this._pending.get(msg.id)
        this._pending.delete(msg.id)
        if (msg.error) reject(new Error(`CDP error (${msg.error.code}): ${msg.error.message}`))
        else resolve(msg.result)
      }
      // Events (method + params, no id) are ignored — this script polls the
      // DOM instead of relying on Page/Network lifecycle events.
    })
  }

  send(method, params = {}, timeoutMs = 20000) {
    const id = this._nextId++
    const payload = JSON.stringify({ id, method, params })
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this._pending.delete(id)
        reject(new Error(`CDP call ${method} timed out after ${timeoutMs}ms`))
      }, timeoutMs)
      this._pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer)
          resolve(v)
        },
        reject: (e) => {
          clearTimeout(timer)
          reject(e)
        },
      })
      this.ws.send(payload)
    })
  }
}

/** Runs `fn` inside the page, passing JSON-serializable `args`, via Runtime.evaluate. */
export async function callInPage(cdp, fn, args = [], { awaitPromise = false } = {}) {
  const expression = `(${fn.toString()})(${args.map((a) => JSON.stringify(a)).join(', ')})`
  const result = await cdp.send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise,
  })
  if (result.exceptionDetails) {
    const ex = result.exceptionDetails
    const desc = ex.exception?.description || ex.text || JSON.stringify(ex)
    throw new Error(`Page evaluation failed: ${desc}`)
  }
  return result.result?.value
}

// ---------------------------------------------------------------------------
// Deterministic seed dataset
// ---------------------------------------------------------------------------

const EXERCISES = {
  bench: 'Barbell Bench Press',
  squat: 'Back Squat',
  dead: 'Deadlift',
  ohp: 'Overhead Press',
  row: 'Barbell Row',
}

function isoDate(d) {
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function addDays(d, days) {
  const copy = new Date(d)
  copy.setDate(copy.getDate() + days)
  return copy
}

/** Nearest quarter kg — enough precision to look plate-loaded without being silly. */
function roundKg(n) {
  return Math.round(n * 4) / 4
}

/**
 * ~9 weeks, three sessions a week, across 5 exercises spanning 5 different
 * primary muscles — enough for Stats charts and past every Coach threshold
 * (minSessions: 3, minWeeks: 4, window: 5). Deliberately varied:
 *   - Bench: steady progression the whole time.
 *   - Squat/Deadlift: alternating leg days, Squat plateaus near the end.
 *   - OHP: rises then tails off near the end (a real regression).
 *   - Row: trained only in the first half, then dropped entirely.
 */
function buildSeedPlan() {
  const SESSIONS = 27
  const gapCycle = [2, 2, 3] // ~3 sessions/week
  const today = new Date()
  const dates = new Array(SESSIONS)
  dates[SESSIONS - 1] = isoDate(today)
  let cursor = today
  for (let i = SESSIONS - 2; i >= 0; i--) {
    cursor = addDays(cursor, -gapCycle[(SESSIONS - 2 - i) % gapCycle.length])
    dates[i] = isoDate(cursor)
  }

  const occ = { bench: 0, squat: 0, dead: 0, ohp: 0, row: 0 }
  const sessions = []

  const benchSets = (n) => {
    const w = roundKg(60 + n * 1.25)
    return [
      { reps: 5, weight: roundKg(w * 0.6), isWarmup: true },
      { reps: 8, weight: w },
      { reps: 8, weight: w },
      { reps: 7, weight: w },
    ]
  }
  const squatSets = (n) => {
    const w = roundKg(80 + Math.min(n, 8) * 2.5) // plateaus after the 8th session
    return [
      { reps: 5, weight: roundKg(w * 0.6), isWarmup: true },
      { reps: 8, weight: w },
      { reps: 8, weight: w },
      { reps: 6, weight: w },
    ]
  }
  const deadSets = (n) => {
    const w = roundKg(100 + n * 2.5)
    return [
      { reps: 5, weight: roundKg(w * 0.6), isWarmup: true },
      { reps: 6, weight: w },
      { reps: 6, weight: w },
      { reps: 5, weight: w },
    ]
  }
  const ohpSets = (n) => {
    const rising = Math.min(n, 10)
    const falling = Math.max(0, n - 10)
    const w = roundKg(40 + rising * 1.25 - falling * 1.25) // tails off near the end
    return [
      { reps: 8, weight: w },
      { reps: 8, weight: w },
      { reps: 7, weight: w },
    ]
  }
  const rowSets = (n) => {
    const w = roundKg(50 + n * 1)
    return [
      { reps: 8, weight: w },
      { reps: 8, weight: w },
      { reps: 8, weight: w },
    ]
  }

  for (let i = 0; i < SESSIONS; i++) {
    const entries = []

    entries.push({ exerciseName: EXERCISES.bench, sets: benchSets(occ.bench++) })

    if (i % 2 === 0) entries.push({ exerciseName: EXERCISES.squat, sets: squatSets(occ.squat++) })
    else entries.push({ exerciseName: EXERCISES.dead, sets: deadSets(occ.dead++) })

    if (i % 3 !== 2) entries.push({ exerciseName: EXERCISES.ohp, sets: ohpSets(occ.ohp++) })

    // Row only in the first half, and dropped well past the "3 weeks missing" threshold.
    if (i < 15 && i % 2 === 0) entries.push({ exerciseName: EXERCISES.row, sets: rowSets(occ.row++) })

    sessions.push({ date: dates[i], entries })
  }

  return { exerciseNames: Object.values(EXERCISES), sessions }
}

// ---------------------------------------------------------------------------
// In-page functions (stringified and run via Runtime.evaluate — must be
// self-contained, browser-context only, no closures over Node variables)
// ---------------------------------------------------------------------------

function waitForTabsInPage(timeoutMs) {
  return new Promise((resolve, reject) => {
    const start = Date.now()
    ;(function poll() {
      if (document.querySelectorAll('.tab').length >= 5) {
        resolve(true)
        return
      }
      if (Date.now() - start > timeoutMs) {
        reject(new Error('Tab bar never rendered'))
        return
      }
      setTimeout(poll, 100)
    })()
  })
}

function seedInPage(plan) {
  return new Promise((resolve, reject) => {
    function openDb() {
      return new Promise((res, rej) => {
        const req = indexedDB.open('gymapp')
        req.onsuccess = () => res(req.result)
        req.onerror = () => rej(req.error)
      })
    }

    function waitForExercises(db, tries) {
      return new Promise((res, rej) => {
        const tx = db.transaction('exercises', 'readonly')
        const countReq = tx.objectStore('exercises').count()
        countReq.onsuccess = () => {
          if (countReq.result > 0) {
            res()
          } else if (tries > 150) {
            rej(new Error('exercises store was never populated by the app'))
          } else {
            setTimeout(() => waitForExercises(db, tries + 1).then(res, rej), 100)
          }
        }
        countReq.onerror = () => rej(countReq.error)
      })
    }

    function getIdsByName(db, names) {
      return new Promise((res, rej) => {
        const tx = db.transaction('exercises', 'readonly')
        const idx = tx.objectStore('exercises').index('name')
        const out = {}
        let remaining = names.length
        names.forEach((name) => {
          const req = idx.get(name)
          req.onsuccess = () => {
            if (!req.result) {
              rej(new Error(`Seed exercise not found by name: "${name}"`))
              return
            }
            out[name] = req.result.id
            if (--remaining === 0) res(out)
          }
          req.onerror = () => rej(req.error)
        })
      })
    }

    function clearAndInsert(db, ids) {
      return new Promise((res, rej) => {
        const tx = db.transaction(['workouts', 'sets', 'settings'], 'readwrite')
        const workouts = tx.objectStore('workouts')
        const sets = tx.objectStore('sets')
        const settings = tx.objectStore('settings')
        let workoutCount = 0
        let setCount = 0

        tx.oncomplete = () => res({ workouts: workoutCount, sets: setCount })
        tx.onerror = () => rej(tx.error)
        tx.onabort = () => rej(tx.error || new Error('seed transaction aborted'))

        workouts.clear()
        sets.clear()
        settings.clear()

        plan.sessions.forEach((session) => {
          const wReq = workouts.add({ date: session.date })
          wReq.onsuccess = () => {
            const workoutId = wReq.result
            workoutCount++
            session.entries.forEach((entry) => {
              const exerciseId = ids[entry.exerciseName]
              entry.sets.forEach((s, i) => {
                const rec = {
                  workoutId,
                  exerciseId,
                  setNumber: i + 1,
                  reps: s.reps,
                  weight: s.weight,
                }
                if (s.isWarmup) rec.isWarmup = true
                sets.add(rec)
                setCount++
              })
            })
          }
        })
      })
    }

    openDb()
      .then((db) =>
        waitForExercises(db, 0)
          .then(() => getIdsByName(db, plan.exerciseNames))
          .then((ids) => clearAndInsert(db, ids))
          .then((result) => {
            db.close()
            resolve(result)
          }),
      )
      .catch(reject)
  })
}

function runTabCheckInPage(label, maxWaitMs) {
  function isVisible(el) {
    const style = window.getComputedStyle(el)
    if (style.display === 'none' || style.visibility === 'hidden') return false
    if (el.closest('[hidden]')) return false
    return true
  }

  function describe(el) {
    let s = el.tagName.toLowerCase()
    if (el.id) s += `#${el.id}`
    if (el.className && typeof el.className === 'string' && el.className.trim()) {
      s += `.${el.className.trim().split(/\s+/).join('.')}`
    }
    return s
  }

  function collect() {
    const de = document.documentElement
    const overflow = {
      scrollWidth: de.scrollWidth,
      innerWidth: window.innerWidth,
      ok: de.scrollWidth <= window.innerWidth,
    }

    const undersized = []
    document
      .querySelectorAll('button, a[href], input, select, textarea, [role="button"]')
      .forEach((el) => {
        if (!isVisible(el)) return
        const tag = el.tagName.toLowerCase()
        const type = (el.getAttribute('type') || '').toLowerCase()
        // Native checkbox/radio controls are deliberately drawn small in this
        // design, with the surrounding <label> carrying the real 44px tap
        // target — that's a legitimate pattern, not a clipped control.
        if (tag === 'input' && (type === 'checkbox' || type === 'radio' || type === 'hidden')) return
        const rect = el.getBoundingClientRect()
        if (rect.width === 0 || rect.height === 0) return
        if (rect.height < 44 - 0.5) {
          undersized.push({
            selector: describe(el),
            height: Math.round(rect.height * 100) / 100,
            text: (el.textContent || el.value || '').toString().trim().slice(0, 40),
          })
        }
      })

    const clipped = []
    document.querySelectorAll('body *').forEach((el) => {
      if (!isVisible(el)) return
      const rect = el.getBoundingClientRect()
      // Skip near-zero-size elements: this is exactly how .sr-only content is
      // built (1x1px + clip), which is an intentional a11y technique, not a bug.
      if (rect.width <= 4 || rect.height <= 4) return
      const text = (el.textContent || '').trim()
      if (!text) return
      const style = window.getComputedStyle(el)
      const hiddenX = style.overflowX === 'hidden' || style.overflow === 'hidden'
      const hiddenY = style.overflowY === 'hidden' || style.overflow === 'hidden'
      const ellipsis = style.textOverflow === 'ellipsis'
      const overflowsX = el.scrollWidth > el.clientWidth + 1
      const overflowsY = el.scrollHeight > el.clientHeight + 1
      if ((hiddenX && overflowsX) || (ellipsis && overflowsX) || (hiddenY && overflowsY)) {
        clipped.push({ selector: describe(el), text: text.slice(0, 50) })
      }
    })

    return { overflow, undersized, clipped, scrollHeight: de.scrollHeight }
  }

  return new Promise((resolve, reject) => {
    try {
      const btn = Array.from(document.querySelectorAll('.tab')).find(
        (b) => b.textContent.trim() === label,
      )
      if (!btn) {
        reject(new Error(`Tab button not found: "${label}"`))
        return
      }
      btn.click()

      const start = Date.now()
      ;(function poll() {
        const loadingEl = document.querySelector('.empty')
        const stillLoading = !!(loadingEl && /loading/i.test(loadingEl.textContent || ''))
        if (!stillLoading || Date.now() - start > maxWaitMs) {
          // A short extra settle for chart layout/paint after data appears.
          setTimeout(() => {
            try {
              resolve(collect())
            } catch (e) {
              reject(e)
            }
          }, 350)
          return
        }
        setTimeout(poll, 150)
      })()
    } catch (e) {
      reject(e)
    }
  })
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.help) {
    printHelp()
    return
  }

  const state = { preview: null, chrome: null, ws: null, tmpDir: null }
  let exitCode = 0

  const onSigint = async () => {
    console.log('\nInterrupted — cleaning up…')
    await cleanup(state, args)
    process.exit(130)
  }
  process.on('SIGINT', onSigint)

  try {
    if (args.build) {
      console.log('Building app (npm run build)…')
      const build = spawnSync('npm', ['run', 'build'], { cwd: PROJECT_ROOT, stdio: 'inherit' })
      if (build.status !== 0) {
        throw new Error(`Build failed with exit code ${build.status}`)
      }
    } else {
      console.log('Skipping build (--no-build)')
    }

    fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true })

    console.log(`Starting preview server on port ${PREVIEW_PORT}…`)
    state.preview = spawn('npm', ['run', 'preview', '--', '--port', String(PREVIEW_PORT)], {
      cwd: PROJECT_ROOT,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let previewOutput = ''
    state.preview.stdout.on('data', (d) => (previewOutput += d.toString()))
    state.preview.stderr.on('data', (d) => (previewOutput += d.toString()))
    state.preview.on('exit', (code, signal) => {
      if (code !== null && code !== 0) {
        console.error(`Preview server exited early (code ${code}, signal ${signal}).`)
        console.error(previewOutput)
      }
    })

    try {
      await waitForHttp(PREVIEW_URL, 20000, 'preview server')
    } catch (err) {
      console.error(previewOutput)
      throw err
    }
    console.log(`Preview server is up at ${PREVIEW_URL}`)

    const chromeBinary = findChromeBinary()
    state.tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-check-chrome-'))
    console.log(`Launching headless Chrome (${chromeBinary}) with profile ${state.tmpDir}…`)
    state.chrome = spawn(
      chromeBinary,
      [
        '--headless=new',
        `--remote-debugging-port=${DEVTOOLS_PORT}`,
        `--user-data-dir=${state.tmpDir}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-extensions',
        '--disable-gpu',
        '--hide-scrollbars',
        '--force-device-scale-factor=1',
        '--window-size=1280,900',
        'about:blank',
      ],
      { detached: true, stdio: 'ignore' },
    )

    await waitForHttp(`${DEVTOOLS_HTTP}/json/version`, 15000, 'Chrome DevTools endpoint')

    const targets = await (await fetch(`${DEVTOOLS_HTTP}/json/list`)).json()
    const pageTarget = targets.find((t) => t.type === 'page')
    if (!pageTarget) throw new Error('No page target found on the freshly launched Chrome')

    const ws = new MiniWebSocket(pageTarget.webSocketDebuggerUrl)
    state.ws = ws
    await ws.connect()
    const cdp = new CDP(ws)
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')

    console.log(`Navigating to ${PREVIEW_URL}…`)
    await cdp.send('Page.navigate', { url: PREVIEW_URL })
    await callInPage(cdp, waitForTabsInPage, [15000], { awaitPromise: true })

    console.log('Seeding deterministic dataset into IndexedDB…')
    const plan = buildSeedPlan()
    const seedResult = await callInPage(cdp, seedInPage, [plan], { awaitPromise: true })
    console.log(`Seeded ${seedResult.workouts} workouts / ${seedResult.sets} sets.`)

    // Writes went straight through raw IndexedDB, not Dexie, so Dexie's
    // liveQuery machinery never saw them — reload so the app reads fresh data.
    console.log('Reloading so the app picks up the seeded data…')
    await cdp.send('Page.reload', {})
    await callInPage(cdp, waitForTabsInPage, [15000], { awaitPromise: true })

    const results = []
    for (const width of args.widths) {
      const mobile = width < 768
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width,
        height: 1000,
        deviceScaleFactor: 1,
        mobile,
      })

      for (const tab of TABS) {
        process.stdout.write(`  ${width}px / ${tab.label} … `)
        const check = await callInPage(cdp, runTabCheckInPage, [tab.label, 4000], {
          awaitPromise: true,
        })

        const screenshotHeight = Math.max(200, Math.min(check.scrollHeight, 12000))
        await cdp.send('Emulation.setDeviceMetricsOverride', {
          width,
          height: screenshotHeight,
          deviceScaleFactor: 1,
          mobile,
        })
        const shot = await cdp.send('Page.captureScreenshot', { format: 'png' })
        const file = path.join(SCREENSHOTS_DIR, `${width}-${tab.slug}.png`)
        fs.writeFileSync(file, Buffer.from(shot.data, 'base64'))

        // Back to the normal height for the next tab's assertions.
        await cdp.send('Emulation.setDeviceMetricsOverride', {
          width,
          height: 1000,
          deviceScaleFactor: 1,
          mobile,
        })

        const pass = check.overflow.ok && check.undersized.length === 0 && check.clipped.length === 0
        results.push({ width, tab: tab.label, slug: tab.slug, check, pass })
        console.log(pass ? 'PASS' : 'FAIL')
      }
    }

    exitCode = printReport(results)
  } catch (err) {
    console.error(`\nui-check failed: ${err.stack || err.message}`)
    exitCode = 1
  } finally {
    process.off('SIGINT', onSigint)
    await cleanup(state, args)
  }

  process.exitCode = exitCode
}

function printReport(results) {
  console.log('\n=== UI check summary ===\n')

  const tableRows = results.map((r) => ({
    Width: r.width,
    Tab: r.tab,
    Overflow: r.check.overflow.ok ? 'OK' : 'FAIL',
    'Tap targets': r.check.undersized.length === 0 ? 'OK' : `FAIL (${r.check.undersized.length})`,
    'Clipped text': r.check.clipped.length === 0 ? 'OK' : `FAIL (${r.check.clipped.length})`,
    Result: r.pass ? 'PASS' : 'FAIL',
  }))
  console.table(tableRows)

  const failures = results.filter((r) => !r.pass)
  if (failures.length === 0) {
    console.log(`All ${results.length} screens passed at every tested width.`)
    return 0
  }

  console.log(`${failures.length} of ${results.length} screens failed:\n`)
  for (const r of failures) {
    console.log(`--- ${r.width}px / ${r.tab} ---`)
    if (!r.check.overflow.ok) {
      console.log(
        `  Horizontal overflow: document.scrollWidth=${r.check.overflow.scrollWidth} > window.innerWidth=${r.check.overflow.innerWidth}`,
      )
    }
    for (const u of r.check.undersized) {
      console.log(`  Tap target too short: ${u.selector} is ${u.height}px tall (need >= ${MIN_TAP_PX}px) — "${u.text}"`)
    }
    for (const c of r.check.clipped) {
      console.log(`  Clipped text: ${c.selector} — "${c.text}"`)
    }
    console.log('')
  }
  return 1
}

async function cleanup(state, args) {
  if (args?.keepOpen) {
    console.log('\n--keep-open set — leaving Chrome and the preview server running:')
    if (state.chrome) console.log(`  Chrome (pid ${state.chrome.pid}), DevTools at ${DEVTOOLS_HTTP}`)
    if (state.preview) console.log(`  Preview server (pid ${state.preview.pid}) at ${PREVIEW_URL}`)
    if (state.tmpDir) console.log(`  Temp Chrome profile: ${state.tmpDir}`)
    console.log('  Kill both processes and remove the temp profile dir manually when done.')
    return
  }

  if (state.ws) {
    try {
      state.ws.close()
    } catch {
      /* ignore */
    }
  }
  await killTree(state.chrome)
  await killTree(state.preview)
  if (state.tmpDir) {
    try {
      fs.rmSync(state.tmpDir, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  }
}

// Only sweep when run directly — other scripts import the CDP client from here
// rather than re-implementing a WebSocket handshake.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main()
}
