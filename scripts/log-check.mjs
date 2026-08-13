/**
 * End-to-end check of set entry and the rest timer, driven like a thumb.
 *
 * Everything here goes through real controls: the exercise picker, the ± keys,
 * the Add set button. Nothing writes to IndexedDB directly — raw writes bypass
 * Dexie's liveQuery, so the screen wouldn't update and the check would lie.
 *
 *   node scripts/log-check.mjs [backup.json]
 */
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  CDP,
  MiniWebSocket,
  callInPage,
  findChromeBinary,
  killTree,
  sleep,
  waitForHttp,
} from './ui-check.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
// Its own ports, so this never attaches to a browser holding real data.
const PORT = 5185
const DEBUG_PORT = 9231
const URL = `http://localhost:${PORT}/`
/*
 * Defaults to the generated fixture that ships with the repository. Pass a path
 * to run the same checks against your own exported backup — everything asserted
 * below is derived from the file, not hard-coded to one person's history.
 */
const backupPath = path.resolve(process.argv[2] ?? 'sample-history.json')

const state = {}

function check(label, actual, expected) {
  const ok = String(actual) === String(expected)
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}: ${actual}${ok ? '' : ` (expected ${expected})`}`)
  if (!ok) process.exitCode = 1
  return ok
}

function report(label, value) {
  console.log(`      ${label}: ${value}`)
}

async function main() {
  state.preview = spawn('npm', ['run', 'preview', '--', '--port', String(PORT)], {
    cwd: ROOT,
    stdio: 'ignore',
    detached: true,
  })
  await waitForHttp(URL, 30000, 'preview server')

  state.profile = mkdtempSync(path.join(tmpdir(), 'gymapp-log-'))
  state.chrome = spawn(
    findChromeBinary(),
    [
      '--headless=new',
      `--remote-debugging-port=${DEBUG_PORT}`,
      `--user-data-dir=${state.profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--window-size=390,844',
      URL,
    ],
    { stdio: 'ignore', detached: true },
  )

  await waitForHttp(`http://127.0.0.1:${DEBUG_PORT}/json/version`, 15000, 'DevTools endpoint')
  const targets = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`)).json()
  const ws = new MiniWebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl)
  await ws.connect()
  const cdp = new CDP(ws)
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  await cdp.send('DOM.enable')
  await cdp.send('Page.navigate', { url: URL })
  await sleep(2500)

  const openTab = (label) =>
    callInPage(
      cdp,
      (want) => {
        const tab = [...document.querySelectorAll('.tabbar button')].find(
          (b) => b.textContent.trim().toLowerCase() === want,
        )
        if (!tab) return false
        tab.click()
        return true
      },
      [label],
    )

  const clickText = (selector, text) =>
    callInPage(
      cdp,
      ([sel, want]) => {
        const el = [...document.querySelectorAll(sel)].find(
          (b) => b.textContent.trim().toLowerCase() === want.toLowerCase(),
        )
        if (!el) return false
        el.click()
        return true
      },
      [[selector, text]],
    )

  await callInPage(cdp, () => {
    window.confirm = () => true
    // Naming a routine goes through a prompt; a headless page has no one to type.
    window.prompt = () => 'Bench Day'
    return true
  })

  // --- load the real log -------------------------------------------------
  await openTab('more')
  await sleep(600)
  const { root } = await cdp.send('DOM.getDocument')
  const { nodeId } = await cdp.send('DOM.querySelector', {
    nodeId: root.nodeId,
    selector: 'input[type="file"]',
  })
  await cdp.send('DOM.setFileInputFiles', { nodeId, files: [backupPath] })
  await sleep(2000)

  await openTab('log')
  await sleep(900)

  // --- a fresh exercise, never logged today ------------------------------
  // This is the reach-back case: nothing today, so the fields have to come from
  // how the last session opened.
  if (!(await clickText('.secondary.wide', '+ Add exercise'))) {
    console.log('FAIL  no Add exercise button')
    process.exitCode = 1
    return
  }
  await sleep(500)
  const picked = await callInPage(cdp, (want) => {
    const row = [...document.querySelectorAll('.picker-row')].find((r) =>
      r.textContent.includes(want),
    )
    if (!row) return false
    row.click()
    return true
  }, ['Barbell Bench Press'])
  if (!picked) {
    console.log('FAIL  Barbell Bench Press not in the picker')
    process.exitCode = 1
    return
  }
  await sleep(1000)

  const readBlock = () =>
    callInPage(cdp, () => {
      const card = [...document.querySelectorAll('.card')].find((c) =>
        c.querySelector('h2')?.textContent.includes('Barbell Bench Press'),
      )
      if (!card) return null
      const steppers = [...card.querySelectorAll('.stepper')].map((s) => ({
        label: s.querySelector('.stepper-label')?.textContent.trim() ?? '',
        value: s.querySelector('input')?.value ?? '',
        step: s.querySelector('input')?.getAttribute('step') ?? '',
      }))
      const hints = [...card.querySelectorAll('.hint')].map((h) => h.textContent.trim())
      return {
        steppers,
        hints,
        rows: [...card.querySelectorAll('.sets tbody tr')].map((r) =>
          [...r.cells].map((c) => c.textContent.trim()).join(' · '),
        ),
        headers: [...card.querySelectorAll('.sets th')].map((h) => h.textContent.trim()),
        undo: card.querySelector('.undo-set')?.textContent.trim() ?? '',
        submit: card.querySelector('button[type="submit"]')?.className ?? '',
      }
    })

  const fresh = await readBlock()
  console.log('\n--- prefill from last session ---')
  // The newest bench session ramped 60 → 65 → 70 × 5. The fields open with how
  // that session *opened*, not with its top set: you don't start at your heaviest.
  check('reps prefilled', fresh.steppers[0]?.value, '6')
  check('weight prefilled', fresh.steppers[1]?.value, '60')
  check('learned step on the weight key', fresh.steppers[1]?.step, '5')
  report('hints', fresh.hints.join(' | '))
  check('RPE column hidden', fresh.headers.includes('RPE'), 'false')

  // --- the keys ----------------------------------------------------------
  const press = (label, which) =>
    callInPage(
      cdp,
      ([want, sign]) => {
        const card = [...document.querySelectorAll('.card')].find((c) =>
          c.querySelector('h2')?.textContent.includes('Barbell Bench Press'),
        )
        const stepper = [...card.querySelectorAll('.stepper')].find(
          (s) => s.querySelector('.stepper-label').textContent.trim() === want,
        )
        const keys = [...stepper.querySelectorAll('.step-key')]
        ;(sign === '+' ? keys[1] : keys[0]).click()
        return true
      },
      [[label, which]],
    )

  await press('kg', '+')
  await sleep(250)
  const heavier = await readBlock()
  check('one tap of + adds the learned 5 kg', heavier.steppers[1].value, '65')

  await press('Reps', '-')
  await press('Reps', '-')
  await sleep(250)
  const fewer = await readBlock()
  check('two taps of − take two reps off', fewer.steppers[0].value, '4')

  // --- logging it, and the rest timer ------------------------------------
  await clickText('.card button[type="submit"]', 'Add set')
  await sleep(900)

  const logged = await readBlock()
  console.log('\n--- after logging one set ---')
  // Epley on 65 x 4 is 73.7, and the ✕ cell is the per-row delete.
  check('the set landed as typed', logged.rows[0], '1 · 4 · 65 kg · 73.7 kg · ✕')
  check('fields now repeat that set', `${logged.steppers[0].value}x${logged.steppers[1].value}`, '4x65')
  check('undo offered for the set just logged', logged.undo, 'Undo set 1')

  const resting = await callInPage(cdp, () => {
    const bar = document.querySelector('.rest-bar')
    return bar
      ? {
          clock: bar.querySelector('.rest-clock').textContent.trim(),
          what: bar.querySelector('.rest-what').textContent.trim(),
          padded: getComputedStyle(document.querySelector('.app')).paddingBottom,
        }
      : null
  })
  if (!resting) {
    console.log('FAIL  no rest bar after logging a set')
    process.exitCode = 1
  } else {
    console.log('\n--- rest timer ---')
    report('clock', resting.clock)
    check('counting down from the barbell-compound default', /^2:5[0-9]$/.test(resting.clock), 'true')
    check('names the movement', resting.what, 'Rest · Barbell Bench Press')
    report('app bottom padding while resting', resting.padded)
  }

  // Optional: a photograph of the state this check just built, since no
  // assertion can tell you whether the entry row is comfortable to use.
  const shot = process.argv[3]
  if (shot) {
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(shot, Buffer.from(data, 'base64'))
    console.log(`\nwrote ${shot}`)
  }

  // The clock must be a subtraction, not a tally: two seconds of real time have
  // to show up as two seconds gone.
  const before = await callInPage(cdp, () => document.querySelector('.rest-clock').textContent.trim())
  await sleep(2200)
  const after = await callInPage(cdp, () => document.querySelector('.rest-clock').textContent.trim())
  const secs = (t) => Number(t.split(':')[0]) * 60 + Number(t.split(':')[1])
  check('the clock actually runs', secs(before) - secs(after) >= 2, 'true')

  await clickText('.rest-adjust', '+30')
  await sleep(400)
  const extended = await callInPage(cdp, () => document.querySelector('.rest-clock').textContent.trim())
  check('+30 extends it', secs(extended) - secs(after) >= 28, 'true')
  report('after +30', extended)

  // And it is remembered: the next set on this movement should start from 3:20.
  await clickText('.rest-adjust', 'Skip')
  await sleep(400)
  const cleared = await callInPage(cdp, () => !document.querySelector('.rest-bar'))
  check('Skip clears the bar', cleared, 'true')

  await clickText('.card button[type="submit"]', 'Add set')
  await sleep(900)
  const relearned = await callInPage(cdp, () => {
    const bar = document.querySelector('.rest-bar')
    return bar ? bar.querySelector('.rest-clock').textContent.trim() : '(none)'
  })
  // 180 + 30, less however long this step took. A pattern match on the digits was
  // flaky here: it read 3:29 one run and 3:30 the next.
  check(
    'the adjusted length is remembered for this lift',
    secs(relearned) > 195 && secs(relearned) <= 210,
    'true',
  )
  report('next rest', relearned)

  // --- undo --------------------------------------------------------------
  await clickText('.card .undo-set', 'Undo set 2')
  await sleep(800)
  const undone = await readBlock()
  check('undo removed the last set only', undone.rows.length, 1)

  // --- routines ----------------------------------------------------------
  // The replacement for "Repeat last workout", which on a rotation always copies
  // the wrong day. Authoring is pointing at a session you actually did.
  console.log('\n--- routines ---')
  if (!(await clickText('.screen > .link.quiet', 'Save as a routine'))) {
    console.log('FAIL  no "Save as a routine" control on a session with sets')
    process.exitCode = 1
  }
  await sleep(900)

  // Read the name and the badge separately: they are flex children with a gap, so
  // they look spaced on screen but textContent runs them together.
  const readChips = () =>
    callInPage(cdp, () =>
      [...document.querySelectorAll('.routine-chip')].map((c) => ({
        name: c.childNodes[0]?.textContent.trim() ?? '',
        badge: c.querySelector('small')?.textContent.trim() ?? '',
        disabled: c.disabled,
      })),
    )

  const saved = await readChips()
  check('the routine appears as a chip', `${saved[0]?.name} / ${saved[0]?.badge}`, 'Bench Day / loaded')
  check('and is inert while its movements are already open', saved[0]?.disabled, 'true')

  // A day with nothing logged: 9 August sits between two real sessions.
  await callInPage(cdp, (day) => {
    const input = document.querySelector('.date-row input[type="date"]')
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    setter.call(input, day)
    input.dispatchEvent(new Event('change', { bubbles: true }))
    return true
  }, ['2026-08-09'])
  await sleep(1200)

  const emptyState = await callInPage(cdp, () => !!document.querySelector('.empty-state'))
  const free = await readChips()
  check('a free day starts empty', emptyState, 'true')
  check('the routine offers its movements', `${free[0]?.name} / ${free[0]?.badge}`, 'Bench Day / +1')
  check('and is tappable', free[0]?.disabled, 'false')

  await callInPage(cdp, () => {
    document.querySelector('.routine-chip').click()
    return true
  })
  await sleep(1200)
  const started = await callInPage(cdp, () => {
    const cards = [...document.querySelectorAll('.card')].filter((c) => c.querySelector('.add-set'))
    return {
      opened: cards.map((c) => c.querySelector('h2')?.textContent.trim()),
      prefilled: cards[0]
        ? [...cards[0].querySelectorAll('.stepper input')].map((i) => i.value).join('x')
        : '',
    }
  })
  check('tapping it opens the day', started.opened.join(', '), 'Barbell Bench Press')
  // 6 Aug is still the last bench session before 9 Aug, so it opens the same way.
  check('with the movement ready to log', started.prefilled, '6x60')

  // --- the body map, on a real session ----------------------------------
  await openTab('stats')
  await sleep(1500)
  const map = await callInPage(cdp, () => {
    const svgs = [...document.querySelectorAll('svg.body')]
    const lit = (svg) =>
      [...svg.querySelectorAll('.body-muscle')]
        .filter((p) => !p.classList.contains('heat-0'))
        .map((p) => p.querySelector('title')?.textContent.split('—')[0].trim())
    return {
      views: svgs.length,
      labels: svgs.map((s) => s.getAttribute('aria-label')),
      frontLit: [...new Set(lit(svgs[0]))].sort(),
      backLit: [...new Set(lit(svgs[1]))].sort(),
      detailLines: svgs.map((s) => s.querySelectorAll('.body-line').length),
      plates: svgs.map((s) => s.querySelectorAll('.body-muscle').length),
    }
  })
  console.log('\n--- body map ---')
  check('two views', map.views, 2)
  report('labels', map.labels.join(' | '))
  report('plates per view', map.plates.join(' / '))
  check('front and back are drawn differently', map.plates[0] !== map.plates[1], 'true')
  check('each view has its own anatomy lines', map.detailLines.every((n) => n >= 3), 'true')
  report('front lit', map.frontLit.join(', '))
  report('back lit', map.backLit.join(', '))
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(async () => {
    if (state.chrome) await killTree(state.chrome)
    if (state.preview) await killTree(state.preview)
    if (state.profile) rmSync(state.profile, { recursive: true, force: true })
    console.log('\nleftover processes:')
    spawn('pgrep', ['-af', `gymapp-log|--remote-debugging-port=${DEBUG_PORT}`], { stdio: 'inherit' })
  })
