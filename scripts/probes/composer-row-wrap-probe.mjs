// The composer's control row must wrap when its controls no longer fit, instead of squeezing the
// send key out of the card (owner report 2026-11-26: 「不管有多少按钮/胶囊都挤在一行，导致输入确认
// 的按钮在手机上都无法点击了」).
//
// What is being asserted is the CONTRACT, not a fixed geometry, because how many chips a profile
// renders is not this repo's business: the marker written by effects/composer-row-wrap.ts must be
// present exactly when the row cannot hold its controls, and while it is present the row must wrap
// and the primary key must stay inside the card and be hittable. To exercise the defect without
// installing chips, the probe squeezes the card itself (inline max-width on the host card): that is
// the same "width not enough" condition the owner hit, minus the third-party variables.
//
// The A/B that keeps this probe from being a no-op: with the card squeezed and the OLD bundle
// installed (git stash the source change, pnpm build, reload), `2.primary-inside-card` and
// `2.primary-hit-test` go red while `2.marker-appears-when-squeezed` also fails — measured on the
// 390px scene.
//
// Env: DSH_PROBE_URL (default http://127.0.0.1:3080/), DSH_PROBE_SESSION_ID (opens a real session),
// DSH_PROBE_COOKIE (name=value, for an authenticated instance), DSH_PROBE_CHROME (Termux: the real
// chromium ELF).
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

const URL_ = process.env.DSH_PROBE_URL || 'http://127.0.0.1:3080/'
const COOKIE = process.env.DSH_PROBE_COOKIE || ''
const CHROME = process.env.DSH_PROBE_CHROME || 'chromium'
const SESSION_ID = process.env.DSH_PROBE_SESSION_ID || ''
const PORT = 9364
const MOBILE_QUERY = '(max-width: 1023px) and (pointer: coarse)'
const MARKER_VALUE = 'composer-row-wrap'
const SQUEEZE_PX = 220

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const failures = []
const record = (ok, name, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`)
  if (!ok) failures.push(name)
}
async function waitFor(fn, label, timeoutMs) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) { const v = await fn(); if (v) return v; await sleep(200) }
  throw new Error(label + ' timeout')
}

// One reading of the real composer. The card is picked by the host's own unique marker; the row is
// the one that owns a trailing lane. `[class*="_card"]` is NOT unique (message cards share the
// fragment), so it is never used here.
const MEASURE = `(() => {
  const mobileQuery = matchMedia(${JSON.stringify(MOBILE_QUERY)}).matches
  const fallback = document.querySelector('[data-chain-overlay-fallback="conversation.composer"]')
  const replacedBy = (() => {
    if (fallback === null || getComputedStyle(fallback).display !== 'none') return null
    const elected = fallback.nextElementSibling
    return {
      slot: fallback.getAttribute('data-chain-overlay-fallback'),
      elected: elected === null ? null : (elected.getAttribute('class') || elected.tagName).slice(0, 40),
    }
  })()
  const card = [...document.querySelectorAll('[data-composer-card]')].find((c) => c.getBoundingClientRect().width > 0) || null
  if (card === null) return JSON.stringify({ card: false, mobileQuery, overlay: replacedBy })
  let row = null
  for (const candidate of card.querySelectorAll('[class*="_row"]')) {
    if (candidate.querySelector(':scope > [class*="_trailing"]') !== null) { row = candidate; break }
  }
  if (row === null) return JSON.stringify({ card: true, row: false, mobileQuery, overlay: replacedBy })
  const trailing = row.querySelector(':scope > [class*="_trailing"]')
  const primary = trailing === null ? null : trailing.querySelector('[class*="_primary"]')
  const r = (el) => { const b = el.getBoundingClientRect(); return { x: +b.x.toFixed(2), y: +b.y.toFixed(2), w: +b.width.toFixed(2), h: +b.height.toFixed(2), right: +b.right.toFixed(2) } }
  const key = primary === null ? null : r(primary)
  const hit = key === null ? 'none' : (() => {
    const el = document.elementFromPoint(key.x + key.w / 2, key.y + key.h / 2)
    if (el === null) return 'none'
    if (primary.contains(el)) return 'primary'
    return 'other'
  })()
  return JSON.stringify({
    card: true, row: true, mobileQuery, overlay: replacedBy,
    marked: card.getAttribute('data-mobile-nav') === ${JSON.stringify(MARKER_VALUE)},
    markerRaw: card.getAttribute('data-mobile-nav'),
    rowStyle: { wrap: getComputedStyle(row).flexWrap, gap: getComputedStyle(row).rowGap },
    trailingStyle: trailing === null ? null : { grow: getComputedStyle(trailing).flexGrow, wrap: getComputedStyle(trailing).flexWrap },
    rowBox: r(row), cardBox: r(card), key,
    rowOverflow: row.scrollWidth - row.clientWidth,
    docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    hit,
  })
})()`

async function main() {
  const dir = await mkdtemp(join(homedir(), 'tmp', 'cdp-row-wrap-'))
  const chrome = spawn(CHROME, [
    '--headless=new', '--no-sandbox', '--disable-dev-shm-usage',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${dir}`, 'about:blank',
  ], { env: { ...process.env, TMPDIR: dir, XDG_RUNTIME_DIR: dir }, stdio: 'ignore' })

  try {
    let wsUrl
    await waitFor(async () => {
      try {
        const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()
        wsUrl = list.find((t) => t.type === 'page')?.webSocketDebuggerUrl
        return wsUrl
      } catch { return null }
    }, 'chrome boot', 30000)

    const ws = new WebSocket(wsUrl)
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej })
    let id = 0
    const pending = new Map()
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data)
      if (m.id !== undefined && pending.has(m.id)) {
        const p = pending.get(m.id); pending.delete(m.id)
        m.error ? p.rej(new Error(m.error.message)) : p.res(m.result)
      }
    }
    const send = (method, params = {}) => new Promise((res, rej) => {
      const mid = ++id; pending.set(mid, { res, rej })
      ws.send(JSON.stringify({ id: mid, method, params }))
    })
    const evaluate = async (e) => (await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true })).result?.value

    await send('Page.enable')
    await send('Runtime.enable')
    if (COOKIE) {
      const eq = COOKIE.indexOf('=')
      await send('Network.setCookie', { name: COOKIE.slice(0, eq), value: COOKIE.slice(eq + 1), url: URL_ })
    }
    if (SESSION_ID) {
      await send('Page.addScriptToEvaluateOnNewDocument', {
        source: `localStorage.setItem('dsh.sessions.current', ${JSON.stringify(JSON.stringify({ sessionId: SESSION_ID }))})`,
      })
    }

    const read = async () => {
      const value = await evaluate(MEASURE)
      return value === undefined ? null : JSON.parse(value)
    }

    const boot = async (label, mobile) => {
      // Touch emulation is load-bearing: (pointer: coarse) is what arms the mobile branch.
      await send('Emulation.setTouchEmulationEnabled', mobile ? { enabled: true, maxTouchPoints: 5 } : { enabled: false })
      await send('Emulation.setDeviceMetricsOverride', mobile
        ? { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }
        : { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false })
      await send('Page.navigate', { url: URL_ })
      await waitFor(async () => await evaluate(`document.querySelector('[data-composer-card]') !== null`), label + ' composer shell', 60000)
      await evaluate(`(() => {
        const root = document.querySelector('[class*="_root_15u5s"]')
        if (root !== null && root.parentElement === document.body) root.remove()
        for (const m of document.querySelectorAll('[aria-modal="true"]')) m.remove()
      })()`)
      return JSON.parse(await waitFor(async () => {
        const parsed = await read()
        return parsed !== null && parsed.row === true ? JSON.stringify(parsed) : null
      }, label + ' laid-out composer row', 40000))
    }

    const squeeze = (px) => evaluate(`(() => {
      const card = [...document.querySelectorAll('[data-composer-card]')].find((c) => c.getBoundingClientRect().width > 0)
      if (card === undefined) return false
      card.style.maxWidth = ${JSON.stringify(px)}
      return true
    })()`)
    const release = () => evaluate(`(() => {
      for (const card of document.querySelectorAll('[data-composer-card]')) card.style.removeProperty('max-width')
      return true
    })()`)

    // ---- phone scene ----
    const p = await boot('phone', true)
    const replaced = p.card !== true && p.overlay !== null && p.overlay !== undefined
    if (replaced) {
      console.log('SKIP phone scene: composer replaced by chain overlay "' + p.overlay.slot + '"' +
        ' (elected ' + p.overlay.elected + ') — the host hides the fallback, so there is no row to measure')
    } else {
      record(p.card === true && p.row === true, '0.composer-row-present', '')
      record(p.mobileQuery === true, '0.mobile-branch-active', `mobileQuery=${p.mobileQuery}`)

      const initialMarked = p.marked
      console.log(`INFO phone initial: marker=${p.markerRaw} wrap=${p.rowStyle.wrap} key=${p.key === null ? 'none' : JSON.stringify(p.key)} row=${JSON.stringify(p.rowBox)}`)

      // Squeeze the card: the row can no longer hold its lanes, so the marker must appear.
      await squeeze(SQUEEZE_PX + 'px')
      const q = JSON.parse(await waitFor(async () => {
        const parsed = await read()
        return parsed !== null && parsed.marked === true ? JSON.stringify(parsed) : null
      }, 'phone marker after squeeze', 8000).catch(async () => JSON.stringify((await read()) ?? {})))

      record(q.marked === true, '1.marker-appears-when-squeezed', `marker=${q.markerRaw} card=${JSON.stringify(q.cardBox)}`)
      record(q.rowStyle?.wrap === 'wrap', '1.row-wraps', `flex-wrap=${q.rowStyle?.wrap}`)
      record(q.trailingStyle?.grow === '0', '1.trailing-stops-growing',
        `flex-grow=${q.trailingStyle?.grow} (host value is 0; the plugin growth is what squeezes the key out)`)
      record(q.key !== null && q.key.right <= q.cardBox.right + 0.5 && q.key.left >= q.cardBox.left - 0.5,
        '2.primary-key-inside-the-card',
        `key=${JSON.stringify(q.key)} card=${JSON.stringify(q.cardBox)}`)
      record(q.hit === 'primary', '2.primary-key-hit-testable', `elementFromPoint=${q.hit}`)
      record(q.rowOverflow <= 1, '2.row-does-not-overflow', `scrollWidth-clientWidth=${q.rowOverflow}`)
      record(q.docOverflow <= 0, '2.no-horizontal-page-overflow', `doc overflow=${q.docOverflow}`)

      // Release: the verdict must follow the geometry back, not stay latched.
      await release()
      const back = JSON.parse(await waitFor(async () => {
        const parsed = await read()
        return parsed !== null && parsed.marked === initialMarked ? JSON.stringify(parsed) : null
      }, 'phone marker back to initial', 8000).catch(async () => JSON.stringify((await read()) ?? {})))
      record(back.marked === initialMarked, '3.marker-follows-the-geometry-back',
        `initial=${initialMarked} now=${back.markerRaw}`)
      record(back.rowStyle?.wrap === (initialMarked ? 'wrap' : 'nowrap'), '3.row-wrap-matches-marker',
        `marker=${back.markerRaw} flex-wrap=${back.rowStyle?.wrap}`)
    }

    // ---- desktop scene: the mobile branch must stay inert at every width ----
    const d = await boot('desktop', false)
    record(d.mobileQuery === false, '4.desktop-keeps-mobile-branch-off', `mobileQuery=${d.mobileQuery}`)
    if (d.row === true) {
      await squeeze(SQUEEZE_PX + 'px')
      await sleep(600)
      const dd = (await read()) ?? {}
      record(dd.marked !== true, '4.desktop-never-marks-the-row', `marker=${dd.markerRaw}`)
      record(dd.rowStyle?.wrap === 'nowrap', '4.desktop-row-keeps-official-single-line', `flex-wrap=${dd.rowStyle?.wrap}`)
      await release()
    } else {
      console.log('SKIP desktop row not rendered')
    }
  } finally {
    chrome.kill()
    await sleep(300)
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }

  if (failures.length > 0) { console.log(`FAILED: ${failures.join(', ')}`); process.exitCode = 1 } else { console.log('ALL PASS') }
}
main().catch((e) => { console.error('ERR', e); process.exitCode = 1 })
