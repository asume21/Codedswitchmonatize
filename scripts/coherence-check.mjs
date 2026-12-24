/* global __n, __orgDebug */
// Does a beat hold together? Plays each style in a hidden browser and measures
// the notes it really played: do lead and bass agree with the sounding chord,
// is the lead crowding, are the chords always there, does the pad vary.
//   node scripts/coherence-check.mjs trap,drill [seconds] [base]
import { chromium } from '@playwright/test'

const [styles = 'trap', secs = '24', base = 'http://localhost:5055'] = process.argv.slice(2)
if (new URL(base).port === '5001') throw new Error('Run against a test copy, never :5001 (live database)')
const browser = await chromium.launch({ headless: true, args: ['--mute-audio', '--autoplay-policy=no-user-gesture-required'] })
const page = await (await browser.newContext({ viewport: { width: 1100, height: 700 } })).newPage()
await page.goto(`${base}/login`, { waitUntil: 'domcontentloaded' })
await page.evaluate(async () => {
  const id = 'cohere' + Date.now() + Math.floor(Math.random() * 1e6)
  await fetch('/api/auth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: id + '@example.test', username: id, password: 'Aa1!' + crypto.randomUUID() }) })
})
await page.goto(`${base}/studio/make`, { waitUntil: 'domcontentloaded' })
const button = (name) => page.getByRole('button', { name, exact: true }).first()
await button('Wake').waitFor({ timeout: 60000 }); await page.waitForTimeout(2500)
await page.evaluate(async () => {
  const src = performance.getEntriesByType('resource').map((e) => e.name).filter((n) => n.includes('performanceStream')).pop()
  window.__n = []; (await import(src)).subscribe((n) => __n.push(n))
})
const half = (a, b) => [1, 11].includes((((a - b) % 12) + 12) % 12)
for (const style of styles.split(',')) {
  await page.locator('.organism-live select').nth(2).selectOption(style)
  await button('Wake').click(); await page.waitForTimeout(6000)
  await page.evaluate(() => { __n.length = 0 }); await page.waitForTimeout(+secs * 1000)
  const { notes, bpm, who, pad } = await page.evaluate(() => { const o = __orgDebug(); return { notes: [...__n], bpm: o.transport.bpm, who: o.performers, pad: o.gainReport.texture.pad.voice } })
  await button('Sleep').click(); await page.waitForTimeout(1200)
  const q = 60 / bpm, bars = +secs / (q * 4), of = (r) => notes.filter((n) => n.role === r && n.midi != null)
  const chords = of('chord')
  // A chord note 11 above the bass is just a major 7th; 1 above it is a clash.
  const clash = (role, a, b) => role === 'bass' ? (((b - a) % 12) + 12) % 12 === 1 : half(a, b)
  const rub = (role) => {
    const held = of(role).filter((n) => n.dur >= q / 2 - 0.02)
    const bad = held.filter((n) => chords.some((c) => clash(role, n.midi, c.midi) && Math.min(n.time + n.dur, c.time + c.dur) - Math.max(n.time, c.time) > 0.12))
    return `${bad.length}/${held.length}`
  }
  const t0 = Math.min(...notes.map((n) => n.time))
  const barsWithChord = new Set(); for (const c of chords) for (let b = Math.floor((c.time - t0) / (q * 4) + 0.02); b * q * 4 + t0 < c.time + c.dur - 0.05; b++) barsWithChord.add(b)
  const m = of('melody'), top = chords.length ? Math.max(...chords.map((c) => c.midi)) : 0
  console.log(style.padEnd(12), `bpm ${Math.round(bpm)} | lead rubs ${rub('melody')} | bass rubs ${rub('bass')} | lead notes/bar ${(m.length / bars).toFixed(1)} | lead at/below chord top ${m.filter((n) => n.midi <= top).length}/${m.length} | bars with chords ${barsWithChord.size}/${Math.round(bars)} | ${who.lead}/${who.chord} pad ${pad}`)
}
await browser.close()
