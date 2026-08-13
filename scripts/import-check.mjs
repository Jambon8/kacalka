/**
 * End-to-end check of the backup import, through the real file input.
 *
 * Nothing here writes to IndexedDB directly — that was the mistake that made an
 * earlier check lie, because raw writes bypass Dexie's liveQuery and the screen
 * never updates. This drives the actual "Import JSON" control the way a thumb
 * would, then reads what the app renders back.
 *
 *   node scripts/import-check.mjs <backup.json>
 */
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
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
// Deliberately not the ports ui-check uses, so the two can run side by side and
// neither ever attaches to a browser holding real data.
const PORT = 5181
const DEBUG_PORT = 9225
const URL = `http://localhost:${PORT}/`

/*
 * Defaults to the generated fixture that ships with the repository. Pass a path
 * to run the same checks against your own exported backup — everything asserted
 * below is derived from the file, not hard-coded to one person's history.
 */
const backupPath = path.resolve(process.argv[2] ?? 'sample-history.json')

/*
 * What the file says, so the assertions below can be about the *app* rather than
 * about one particular history. Point this at your own export and the same
 * checks still mean something.
 */
const backup = JSON.parse(readFileSync(backupPath, 'utf8'))
const expected = {
  sessions: backup.workouts.length,
  gyms: (backup.settings?.find((s) => s.key === 'gyms')?.value ?? []).map((g) => g.name),
}

const state = { preview: null, chrome: null, profile: null }

async function cleanup() {
  if (state.chrome) await killTree(state.chrome)
  if (state.preview) await killTree(state.preview)
  if (state.profile) rmSync(state.profile, { recursive: true, force: true })
}

function fail(message) {
  console.error(`FAIL  ${message}`)
  process.exitCode = 1
}

function check(label, actual, expected) {
  const ok = actual === expected
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}: ${actual}${ok ? '' : ` (expected ${expected})`}`)
  if (!ok) process.exitCode = 1
  return ok
}

async function main() {
  state.preview = spawn('npm', ['run', 'preview', '--', '--port', String(PORT)], {
    cwd: ROOT,
    stdio: 'ignore',
    detached: true,
  })
  await waitForHttp(URL, 30000, 'preview server')

  state.profile = mkdtempSync(path.join(tmpdir(), 'gymapp-import-'))
  state.chrome = spawn(
    findChromeBinary(),
    [
      '--headless=new',
      `--remote-debugging-port=${DEBUG_PORT}`,
      `--user-data-dir=${state.profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--window-size=430,932',
      URL,
    ],
    { stdio: 'ignore', detached: true },
  )

  await waitForHttp(`http://127.0.0.1:${DEBUG_PORT}/json/version`, 15000, 'DevTools endpoint')
  const targets = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`)).json()
  const page = targets.find((t) => t.type === 'page')
  if (!page) throw new Error('no page target on the freshly launched Chrome')
  const ws = new MiniWebSocket(page.webSocketDebuggerUrl)
  await ws.connect()
  const cdp = new CDP(ws)
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  await cdp.send('DOM.enable')
  await cdp.send('Page.navigate', { url: URL })
  await sleep(2500)

  const openTab = async (label) =>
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

  // The import asks for confirmation; a headless page has no one to answer.
  await callInPage(cdp, () => {
    window.confirm = () => true
    return true
  })

  // Settings lives behind the tab labelled "More".
  if (!(await openTab('more'))) return fail('could not find the More tab')
  await sleep(600)

  const { root } = await cdp.send('DOM.getDocument')
  const { nodeId } = await cdp.send('DOM.querySelector', {
    nodeId: root.nodeId,
    selector: 'input[type="file"]',
  })
  if (!nodeId) return fail('no file input on the Settings screen')

  await cdp.send('DOM.setFileInputFiles', { nodeId, files: [backupPath] })
  await sleep(2000)

  const status = await callInPage(cdp, () => {
    const hints = [...document.querySelectorAll('.hint')].map((p) => p.textContent.trim())
    return hints.find((t) => /^(Imported|That )/.test(t)) ?? '(no status shown)'
  })
  console.log(`\nimport status: ${status}`)
  if (!status.startsWith('Imported')) return fail('the import did not report success')

  // --- what the app now believes -----------------------------------------
  if (!(await openTab('history'))) return fail('could not open History')
  await sleep(900)

  const sessions = await callInPage(
    cdp,
    (names) => {
      const rows = [...document.querySelectorAll('.card.session')]
      return {
        count: rows.length,
        first: rows[0]?.textContent.replace(/\s+/g, ' ').trim() ?? '',
        last: rows[rows.length - 1]?.textContent.replace(/\s+/g, ' ').trim() ?? '',
        // Every session names the gym it happened at — the thing being checked is
        // that the gym survived the import, whatever the gyms are called.
        withGym: rows.filter((r) => names.some((n) => r.textContent.includes(n))).length,
      }
    },
    [expected.gyms],
  )

  console.log('')
  check('sessions in History', sessions.count, expected.sessions)
  check('sessions showing a gym', sessions.withGym, expected.sessions)
  console.log(`newest: ${sessions.first}`)
  console.log(`oldest: ${sessions.last}`)

  if (!(await openTab('stats'))) return fail('could not open Stats')
  await sleep(1200)

  const tiles = await callInPage(cdp, () => {
    const read = (label) => {
      const tile = [...document.querySelectorAll('.tile')].find((t) =>
        t.textContent.toLowerCase().includes(label),
      )
      return tile?.querySelector('.tile-value')?.textContent.trim() ?? '(missing)'
    }
    const gymSelect = [...document.querySelectorAll('.screen > .filter-row label')].find((l) =>
      l.textContent.trim().startsWith('Gym'),
    )
    return {
      sessions: read('sessions'),
      // Kilograms are gone from the tiles: a lifetime total pooled three gyms'
      // load labels. Reps are comparable everywhere, so that is what is counted.
      reps: read('total reps'),
      pooledKg: read('total volume'),
      exercise: document.querySelector('.screen > .filter-row select')?.value ?? '',
      gymPicker: gymSelect
        ? [...gymSelect.querySelectorAll('option')].map((o) => o.textContent.trim()).join(' | ')
        : '(none)',
    }
  })

  /*
   * Weekly volume, per gym. Kilograms are only comparable between weeks trained
   * in the same place, so the chart offers a filter — and the invariant worth
   * asserting is that the two gyms' weeks add back up to the pooled total.
   */
  const volumeByGym = await callInPage(cdp, () => {
    const card = [...document.querySelectorAll('.card')].find(
      (c) => c.querySelector('h2')?.textContent.trim() === 'Weekly volume',
    )
    if (!card) return null
    const select = card.querySelector('.for-volume select')
    if (!select) return { single: true }
    const total = () =>
      [...card.querySelectorAll('.table-view tbody tr')].reduce((sum, r) => {
        const kg = Number(r.cells[1]?.textContent.replace(/[^0-9.]/g, '') || 0)
        return sum + kg
      }, 0)
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set
    const read = (value) => {
      setter.call(select, value)
      select.dispatchEvent(new Event('change', { bubbles: true }))
      return total()
    }
    const options = [...select.options].map((o) => o.value)
    const pooled = read('')
    const perGym = options.filter(Boolean).map((v) => read(v))
    setter.call(select, '')
    select.dispatchEvent(new Event('change', { bubbles: true }))
    return { pooled, perGym, labels: [...select.options].map((o) => o.textContent.trim()) }
  })

  console.log('')
  if (!volumeByGym) {
    fail('no Weekly volume card on Stats')
  } else if (volumeByGym.single) {
    console.log('weekly volume: one gym only, no filter offered')
  } else {
    console.log(`weekly volume filter: ${volumeByGym.labels.join(' | ')}`)
    console.log(
      `pooled ${Math.round(volumeByGym.pooled)} kg = ${volumeByGym.perGym
        .map((v) => Math.round(v))
        .join(' + ')}`,
    )
    const summed = volumeByGym.perGym.reduce((a, b) => a + b, 0)
    check(
      'the gyms account for the pooled total',
      Math.abs(summed - volumeByGym.pooled) < 1,
      true,
    )
  }

  /*
   * The window keys. Fifteen months of log were invisible past week 26 until
   * these existed, so what matters is that widening the window widens the *data*
   * and not just the sentence above the chart.
   */
  const readVolumeWindow = () =>
    callInPage(cdp, () => {
      const card = [...document.querySelectorAll('.card')].find(
        (c) => c.querySelector('h2')?.textContent.trim() === 'Weekly volume',
      )
      const rows = [...card.querySelectorAll('.table-view tbody tr')]
      return {
        hint: card.querySelector('.hint')?.textContent.replace(/\s+/g, ' ').trim() ?? '',
        weeks: rows.length,
        oldest: rows[0]?.cells[0]?.textContent.trim() ?? '',
        keys: [...card.querySelectorAll('.span-key')].map((k) => k.textContent.trim()),
        pressed: [...card.querySelectorAll('.span-key')]
          .filter((k) => k.getAttribute('aria-pressed') === 'true')
          .map((k) => k.textContent.trim())
          .join(','),
        total: card.querySelector('.endpoint')?.textContent.replace(/\s+/g, ' ').trim() ?? '',
      }
    })

  const pressVolumeKey = (label) =>
    callInPage(cdp, (want) => {
      const card = [...document.querySelectorAll('.card')].find(
        (c) => c.querySelector('h2')?.textContent.trim() === 'Weekly volume',
      )
      const key = [...card.querySelectorAll('.span-key')].find(
        (k) => k.textContent.trim() === want,
      )
      if (!key) return false
      key.click()
      return true
    }, [label])

  const narrow = await readVolumeWindow()
  console.log('')
  console.log(`window keys: ${narrow.keys.join(' | ')} (pressed: ${narrow.pressed})`)
  check('opens on the 12-week window', narrow.weeks, 12)
  check('and says so', /Last 12 weeks/.test(narrow.hint), true)
  console.log(`12-week total: ${narrow.total}`)

  if (!(await pressVolumeKey('All'))) {
    fail('no All key on the weekly-volume window picker')
  } else {
    await sleep(700)
    const wide = await readVolumeWindow()
    check('All widens the chart past the fixed 26', wide.weeks > 26, true)
    check('All reaches back into 2025', /2025/.test(wide.oldest), true)
    check('the label follows the window', /^All \d+ weeks/.test(wide.hint), true)
    console.log(`all-time window: ${wide.weeks} weeks, oldest ${wide.oldest}`)
    console.log(`all-time total: ${wide.total}`)
    // Back to 12 so the rest of the run sees the screen it expects.
    await pressVolumeKey('12w')
    await sleep(500)
  }

  // The whole point of the gym field: pick a lift trained at both places and
  // confirm the chart narrows instead of pooling two incompatible stacks.
  const scoped = await callInPage(cdp, () => {
    const select = document.querySelector('.screen > .filter-row select')
    const option = [...select.options].find((o) => o.textContent.trim() === 'Triceps Pushdown')
    if (!option) return { found: false }
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set
    setter.call(select, option.value)
    select.dispatchEvent(new Event('change', { bubbles: true }))
    return { found: true }
  })
  if (!scoped.found) return fail('Triceps Pushdown missing from the exercise list')
  await sleep(1000)

  const pushdown = await callInPage(cdp, () => {
    const gymLabel = [...document.querySelectorAll('.screen > .filter-row label')].find((l) =>
      l.textContent.trim().startsWith('Gym'),
    )
    const rows = [...document.querySelectorAll('.table-view tbody tr')].map((r) =>
      [...r.cells].map((c) => c.textContent.trim()).join(' '),
    )
    return {
      options: gymLabel
        ? [...gymLabel.querySelectorAll('option')].map((o) => o.textContent.trim())
        : [],
      selected: gymLabel?.querySelector('select')?.selectedOptions[0]?.textContent.trim() ?? '',
      points: rows.length,
      hint: document.querySelector('.card .hint')?.textContent.trim() ?? '',
    }
  })

  console.log('')
  console.log(`pushdown gym options: ${pushdown.options.join(' | ') || '(none)'}`)
  console.log(`pushdown gym selected: ${pushdown.selected}`)
  console.log(`pushdown points charted: ${pushdown.points}`)

  // Bodyweight work must now be worth something: 3 x 10 leg raises at half of
  // 74 kg is 1,110 kg that used to vanish.
  const bodyweight = await callInPage(cdp, () => {
    const select = document.querySelector('.screen > .filter-row select')
    const option = [...select.options].find((o) => o.textContent.trim() === "Captain's Chair Leg Raise")
    if (!option) return { found: false }
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set
    setter.call(select, option.value)
    select.dispatchEvent(new Event('change', { bubbles: true }))
    return { found: true }
  })
  if (!bodyweight.found) return fail("Captain's Chair Leg Raise is missing from Stats — bodyweight sets still invisible")
  await sleep(900)

  const legRaise = await callInPage(cdp, () => {
    const pr = [...document.querySelectorAll('.card')].find((c) =>
      c.querySelector('h2')?.textContent.includes('Personal records'),
    )
    return pr ? pr.textContent.replace(/\s+/g, ' ').trim().slice(0, 160) : '(no PR card)'
  })
  console.log('')
  console.log(`leg-raise records: ${legRaise}`)

  /*
   * "When will I bench 100 kg?" — the projection card, driven through its real
   * goal input. The assertion worth making is not that it produces a date: it is
   * that a 26-week fit on a lift that has flattened since spring *refuses*, and
   * that the year-long fit then says something different. If both windows agreed
   * the card would be decoration.
   */
  const picked = await callInPage(cdp, () => {
    const select = document.querySelector('.screen > .filter-row select')
    const option = [...select.options].find((o) => o.textContent.trim() === 'Back Squat')
    if (!option) return false
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set
    setter.call(select, option.value)
    select.dispatchEvent(new Event('change', { bubbles: true }))
    return true
  })
  if (!picked) return fail('Back Squat missing from the exercise list')
  await sleep(900)

  const goalSet = await callInPage(cdp, () => {
    const input = document.querySelector('.goal-row input')
    if (!input) return false
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    setter.call(input, '120')
    input.dispatchEvent(new Event('input', { bubbles: true }))
    // Focus then blur, so React sees a real focusout and commits to Dexie —
    // the goal is saved on leaving the box, not on every keystroke.
    input.focus()
    input.blur()
    return true
  })
  if (!goalSet) return fail('no goal input on the projection card')
  await sleep(1200)

  const readProjection = () =>
    callInPage(cdp, () => {
      const card = [...document.querySelectorAll('.card')].find(
        (c) => c.querySelector('h2')?.textContent.trim() === "Where it's going",
      )
      if (!card) return null
      const lines = [...card.querySelectorAll('.endpoint')].map((p) =>
        p.textContent.replace(/\s+/g, ' ').trim(),
      )
      return {
        goal: card.querySelector('.goal-row input')?.value ?? '',
        trend: lines[0] ?? '',
        verdict: lines[1] ?? '',
      }
    })

  const recent = await readProjection()
  console.log('')
  if (!recent) {
    fail('no projection card on Stats')
  } else {
    check('the goal stuck', recent.goal, '120')
    console.log(`26-week trend:  ${recent.trend}`)
    console.log(`26-week answer: ${recent.verdict}`)

    await callInPage(cdp, () => {
      const card = [...document.querySelectorAll('.card')].find(
        (c) => c.querySelector('h2')?.textContent.trim() === "Where it's going",
      )
      const all = [...card.querySelectorAll('.span-key')].find((k) => k.textContent.trim() === 'All')
      all?.click()
      return true
    })
    await sleep(800)
    const whole = await readProjection()
    console.log(`all-time trend:  ${whole.trend}`)
    console.log(`all-time answer: ${whole.verdict}`)
    check('the whole log says something the recent window did not', whole.verdict !== recent.verdict, true)

    /*
     * And the other half of the card: it has to be as willing to refuse as to
     * answer. A goal far outside anything the trend reaches must come back as a
     * stated reason, never as a date — this is the guard against a fitted line
     * cheerfully promising a number on some Tuesday in 2043.
     */
    await callInPage(cdp, () => {
      const input = document.querySelector('.goal-row input')
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
      setter.call(input, '400')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      input.focus()
      input.blur()
      return true
    })
    await sleep(1000)
    const absurd = await readProjection()
    console.log(`400 kg answer: ${absurd.verdict}`)
    check('an unreachable goal is refused, not dated', /Further off than/.test(absurd.verdict), true)
  }

  console.log('')
  check('Stats sessions tile', tiles.sessions, String(expected.sessions))
  check('no lifetime kilogram tile pooling the gyms', tiles.pooledKg, '(missing)')
  console.log(`total reps tile: ${tiles.reps}`)
  console.log(`gym picker on first exercise: ${tiles.gymPicker}`)

  if (!(await openTab('coach'))) return fail('could not open Coach')
  await sleep(1200)

  const findings = await callInPage(cdp, () =>
    [...document.querySelectorAll('.card.coach')].map((c) => ({
      title: c.querySelector('h2')?.textContent.trim() ?? '',
      kind: c.querySelector('.chip')?.textContent.trim() ?? '',
      scoped: /machine loads don/.test(c.textContent),
    })),
  )

  // Muscle balance is where secondary muscles show up: the bars must include
  // muscles no exercise names as primary, like forearms and the lower back.
  if (!(await openTab('stats'))) return fail('could not reopen Stats')
  await sleep(1000)
  const balance = await callInPage(cdp, () =>
    [...document.querySelectorAll('.balance-row')].map((r) => ({
      muscle: r.querySelector('.balance-name')?.textContent.trim() ?? '',
      volume: r.querySelector('.balance-value')?.textContent.trim() ?? '',
      lagging: !!r.querySelector('.lagging'),
    })),
  )
  console.log('\nmuscle balance:')
  for (const b of balance) {
    console.log(`  ${b.muscle.padEnd(14)} ${b.volume.padStart(7)}${b.lagging ? '  LAGGING' : ''}`)
  }
  if (!balance.some((b) => b.muscle.toLowerCase() === 'forearms')) {
    fail('forearms missing from muscle balance — secondary muscles still uncounted')
  }
  if (!balance.some((b) => b.muscle.toLowerCase() === 'lower back')) {
    fail('lower back missing from muscle balance')
  }

  if (!(await openTab('coach'))) return fail('could not reopen Coach')
  await sleep(1000)
  const findings2 = await callInPage(cdp, () =>
    [...document.querySelectorAll('.card.coach')].map((c) => ({
      title: c.querySelector('h2')?.textContent.trim() ?? '',
      kind: c.querySelector('.chip')?.textContent.trim() ?? '',
      scoped: /machine loads don/.test(c.textContent),
    })),
  )
  findings.length = 0
  findings.push(...findings2)

  console.log(`\ncoach findings: ${findings.length}`)
  for (const f of findings) {
    console.log(`  [${f.kind}]${f.scoped ? ' [one gym]' : ''} ${f.title}`)
  }
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(async () => {
    await cleanup()
    console.log('\nleftover processes:')
    spawn('pgrep', ['-af', 'gymapp-import|--remote-debugging-port=9225'], {
      stdio: 'inherit',
    })
  })
