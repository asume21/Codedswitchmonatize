/* global __log, __user, __recStop */
// Acts like a performer: a real, visible Chrome window, a throwaway account, AI
// steering on, and recordings played in as the microphone.
//
//   node scripts/live-user-test.mjs <plan.json> <outDir>
//
// Plan: { "base": "http://localhost:5055", "style": "trap",
//         "steps": [ {"do":"wake"}, {"do":"listen"}, {"do":"wait","sec":4},
//                    {"do":"clip","file":"a.wav","expect":"voice"|"ignore","gainDb":0,"mic":"good"|"phone"|"laptop","noiseDb":-50,"leakDb":-30},
//                    {"do":"leak","db":-30}, {"do":"style","id":"drill"}, {"do":"leave"}, {"do":"return"}, {"do":"sleep"} ] }
//
// Refuses to run against the live-database dev server: base must not be :5001.
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from '@playwright/test'

const [planFile, outDir] = process.argv.slice(2)
const plan = JSON.parse(fs.readFileSync(planFile, 'utf8'))
const base = new URL(plan.base ?? 'http://localhost:5055')
if (base.hostname !== 'localhost' || base.port === '5001') throw new Error('Run against a test copy on localhost, never :5001 (live database)')
fs.mkdirSync(outDir, { recursive: true })

function installFakeUser() {
  // Everything the app sends to the speakers, for recording and for "leak".
  const connect = AudioNode.prototype.connect
  const taps = new Map()
  AudioNode.prototype.connect = function (to, ...rest) {
    if (to instanceof AudioDestinationNode && this.context instanceof AudioContext && !this.context.__virtualMic) {
      let tap = taps.get(this.context)
      if (!tap) { tap = this.context.createMediaStreamDestination(); taps.set(this.context, tap) }
      connect.call(this, tap)
    }
    return connect.call(this, to, ...rest)
  }
  const mic = { ctx: null, out: null, leak: null, leakFrom: null, marks: [], opens: 0 }
  const ensure = () => {
    if (mic.ctx) return
    mic.ctx = new AudioContext(); mic.ctx.__virtualMic = true
    mic.out = mic.ctx.createMediaStreamDestination()
    mic.leak = mic.ctx.createGain(); mic.leak.gain.value = 0; mic.leak.connect(mic.out)
    // A real mic is never digitally silent.
    addNoise(-72)
  }
  const db = (v) => Math.pow(10, v / 20)
  const addNoise = (level, until) => {
    const len = mic.ctx.sampleRate * 2, buf = mic.ctx.createBuffer(1, len, mic.ctx.sampleRate), d = buf.getChannelData(0)
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * db(level) * 1.7
    const src = mic.ctx.createBufferSource(); src.buffer = buf; src.loop = true; src.connect(mic.out); src.start()
    if (until) src.stop(until)
  }
  navigator.mediaDevices.getUserMedia = async (want) => {
    if (!want?.audio) throw new DOMException('no camera in this test', 'NotFoundError')
    ensure(); await mic.ctx.resume(); mic.opens++
    return new MediaStream(mic.out.stream.getAudioTracks().map((t) => t.clone()))
  }
  window.__user = {
    mic, taps,
    async clip(url, o) {
      ensure()
      const buf = await mic.ctx.decodeAudioData(await (await fetch(url)).arrayBuffer())
      const src = mic.ctx.createBufferSource(); src.buffer = buf
      const gain = mic.ctx.createGain(); gain.gain.value = db(o.gainDb ?? 0)
      let node = src
      const band = { phone: [300, 3400], laptop: [180, 9000] }[o.mic]
      if (band) for (const [type, f] of [['highpass', band[0]], ['lowpass', band[1]]]) {
        const q = mic.ctx.createBiquadFilter(); q.type = type; q.frequency.value = f; node.connect(q); node = q
      }
      node.connect(gain); gain.connect(mic.out)
      if (o.noiseDb != null) addNoise(o.noiseDb, mic.ctx.currentTime + buf.duration)
      // Where the voice really is, 50 ms steps, relative to the clip's own peak.
      const x = buf.getChannelData(0), n = Math.round(buf.sampleRate * 0.05), env = []
      for (let i = 0; i < x.length; i += n) { let s = 0; for (let k = i; k < Math.min(x.length, i + n); k++) s += x[k] * x[k]; env.push(Math.sqrt(s / n)) }
      const peak = Math.max(...env, 1e-9)
      const t0 = performance.now(); src.start()
      await new Promise((r) => { src.onended = r })
      return { t0, t1: performance.now(), env: env.map((v) => +(v / peak).toFixed(3)), peakRms: +(peak * db(o.gainDb ?? 0)).toFixed(4) }
    },
    leak(level) {
      ensure()
      const live = [...taps.entries()].find(([c]) => c.state === 'running')
      if (live && mic.leakFrom !== live[1]) { mic.ctx.createMediaStreamSource(live[1].stream).connect(mic.leak); mic.leakFrom = live[1] }
      mic.leak.gain.value = level == null ? 0 : db(level)
    },
    record() {
      const live = [...taps.entries()].find(([c]) => c.state === 'running'); if (!live) return false
      const rec = new MediaRecorder(live[1].stream, { mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 256000 }), parts = []
      rec.ondataavailable = (e) => parts.push(e.data); rec.start(1000)
      window.__recStart = performance.now()
      window.__recStop = () => new Promise((r) => { rec.onstop = async () => {
        const u = new Uint8Array(await new Blob(parts).arrayBuffer()); let s = ''
        for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); r(btoa(s))
      }; rec.stop() })
      return true
    },
  }
}

const profile = fs.mkdtempSync(path.join(outDir, 'chrome-'))
const ctx = await chromium.launchPersistentContext(profile, {
  channel: 'chrome', headless: !!plan.hidden, viewport: null,
  args: ['--autoplay-policy=no-user-gesture-required', '--window-size=1300,850', ...(plan.audible ? [] : ['--mute-audio'])],
})
await ctx.addInitScript(installFakeUser)
const log = { plan, events: [], ai: [], errors: [], samples: [], notes: [], fps: [], console: [], screen: [] }
const page = ctx.pages()[0] ?? await ctx.newPage()
page.on('console', (m) => { if (['error', 'warning'].includes(m.type()) || /organism|wake|mic/i.test(m.text())) log.console.push([Date.now(), m.type(), m.text().slice(0, 300)]) })
page.on('pageerror', (e) => log.errors.push(String(e).slice(0, 300)))
page.on('response', async (r) => {
  if (!r.url().includes('/api/ai/')) return
  log.ai.push({ url: new URL(r.url()).pathname, status: r.status(), at: Date.now() })
})
await page.route('**/__clip/*', (route) => {
  const name = decodeURIComponent(new URL(route.request().url()).pathname.split('/').pop())
  route.fulfill({ contentType: 'audio/wav', body: fs.readFileSync(path.join(plan.clips ?? path.dirname(planFile), path.basename(name))) })
})

const press = (name) => page.getByRole('button', { name, exact: true }).first().click({ timeout: 15000 })
let recording = false
const at = () => page.evaluate(() => performance.now())
const note = async (what, more = {}) => log.events.push({ what, t: await at(), ...more })

try {
  await page.goto(`${base.origin}/login`, { waitUntil: 'domcontentloaded' })
  await page.evaluate(async () => {
    const id = 'livetest' + Date.now()
    const r = await fetch('/api/auth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: id + '@example.test', username: id, password: 'Aa1!' + crypto.randomUUID() }) })
    if (!r.ok) throw new Error('test account: ' + r.status)
  })
  await page.goto(`${base.origin}/studio/make`, { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'Wake', exact: true }).waitFor({ timeout: 60000 })
  await page.waitForTimeout(3000)
  await page.evaluate(async () => {
    const src = performance.getEntriesByType('resource').map((e) => e.name).filter((n) => n.includes('performanceStream')).pop()
    window.__log = { notes: [], samples: [], fps: [], screen: [] };
    (await import(src ?? '/src/organism/performance/performanceStream.ts')).subscribe((n) => __log.notes.push({ ...n, seen: performance.now() }))
    // What the performer sees: run button, listen button, state, voice.
    let last = ''
    setInterval(() => {
      const root = document.querySelector('.organism-live'); if (!root) { if (last !== 'gone') { last = 'gone'; __log.screen.push([Math.round(performance.now()), 'gone']) } return }
      const b = [...root.querySelectorAll('button')].map((x) => x.textContent.trim())
      const text = root.innerText.replace(/\n+/g, ' ')
      const now = [b.find((x) => x === 'Wake' || x === 'Sleep'), b.find((x) => x === 'Listen' || x === 'Listening'), /STATE (\S+)/i.exec(text)?.[1], /VOICE (\S+)/i.exec(text)?.[1]].join(' | ')
      if (now !== last) { last = now; __log.screen.push([Math.round(performance.now()), now]) }
    }, 50)
    setInterval(() => {
      const o = window.__orgDebug?.(); if (!o) return
      const v = o.physics?.voiceActive ?? o.voiceActive
      __log.samples.push([Math.round(performance.now()), v ? 1 : 0, o.section ?? null, o.subGenre ?? null, o.transport?.bpm ?? null, o.transport?.seconds ?? null])
    }, 50)
    let frames = 0; const tick = () => { frames++; requestAnimationFrame(tick) }; tick()
    setInterval(() => { __log.fps.push([Math.round(performance.now()), frames]); frames = 0 }, 1000)
  })
  const style = (id) => page.locator('.organism-live select').nth(2).selectOption(id)
  if (plan.style) await style(plan.style)
  for (const s of plan.steps) {
    await note(s.do, { ...s })
    if (s.do === 'wake') { await press('Wake'); await page.waitForTimeout(1500); if (!recording) recording = await page.evaluate(() => __user.record()) }
    else if (s.do === 'sleep') await press('Sleep')
    else if (s.do === 'listen') await press('Listen')
    else if (s.do === 'unlisten') await press('Listening')
    else if (s.do === 'wait') await page.waitForTimeout(s.sec * 1000)
    else if (s.do === 'style') await style(s.id)
    else if (s.do === 'leak') await page.evaluate((v) => __user.leak(v), s.db ?? null)
    else if (s.do === 'leave') await page.evaluate(() => { history.pushState(null, '', '/dashboard'); dispatchEvent(new PopStateEvent('popstate')) })
    else if (s.do === 'return') await page.evaluate(() => { history.pushState(null, '', '/studio/make'); dispatchEvent(new PopStateEvent('popstate')) })
    else if (s.do === 'clip') Object.assign(log.events.at(-1), await page.evaluate(([u, o]) => __user.clip(u, o), ['/__clip/' + encodeURIComponent(path.basename(s.file)), s]))
    else throw new Error('unknown step ' + s.do)
  }
} catch (e) {
  log.failed = String(e); await page.screenshot({ path: path.join(outDir, 'failed.png') }).catch(() => {})
} finally {
  try {
    Object.assign(log, await page.evaluate(() => ({ ...__log, recStart: window.__recStart, partLog: window.__partLog?.(), debug: window.__orgDebug?.(), micOpens: __user.mic.opens })))
    if (recording) fs.writeFileSync(path.join(outDir, 'beat.webm'), Buffer.from(await page.evaluate(() => __recStop()), 'base64'))
  } catch (e) { log.collectError = String(e) }
  fs.writeFileSync(path.join(outDir, 'log.json'), JSON.stringify(log))
  await ctx.close()
  if (path.basename(profile).startsWith('chrome-')) fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
}
console.log(log.failed ? 'FAILED ' + log.failed : 'ok', '| notes', log.notes.length, '| samples', log.samples.length, '| ai', log.ai.map((a) => a.status).join(','), '| fps', log.fps.map((f) => f[1]).join(' '), '| errors', log.errors.length)
