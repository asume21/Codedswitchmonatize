/**
 * Does loopScore agree that real beats are good? Reads note sketches taken from
 * the reference beats, scores every 4-bar window, and compares them with loops
 * that are wrong on purpose. If the references do not come out on top, the score
 * is what needs fixing.
 *   npx tsx scripts/score-references.ts <dir with *.json sketches>
 */
import fs from 'node:fs'
import path from 'node:path'
import { scoreLoop, type LoopScore, type LoopSketch } from '../client/src/organism/generators/freeplay/loopScore'

const keys: Array<keyof LoopScore> = ['total', 'bounce', 'pullsHome', 'hummable', 'askAnswer', 'roomForVoice']
const row = (name: string, scores: LoopScore[]) => {
  const mid = (k: keyof LoopScore) => scores.map((s) => s[k]).sort((a, b) => a - b)[Math.floor(scores.length / 2)]
  console.log(name.padEnd(26), keys.map((k) => `${k} ${mid(k).toFixed(2)}`).join('  '), `(${scores.length})`)
}
let seed = 7
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 }
const spoil: Record<string, (s: LoopSketch) => LoopSketch> = {
  'kick only on the 1': (s) => ({ ...s, kicks: [0, 16, 32, 48] }),
  'kick on every 16th': (s) => ({ ...s, kicks: Array.from({ length: 64 }, (_, i) => i) }),
  'lead notes at random': (s) => ({ ...s, lead: s.lead.map((n) => ({ at: Math.floor(rnd() * 64), dur: n.dur, midi: 55 + Math.floor(rnd() * 36) })) }),
  'lead never stops': (s) => ({ ...s, lead: Array.from({ length: 64 }, (_, i) => ({ at: i, dur: 1, midi: 60 + (i * 7) % 24 })) }),
  'one bar copied 4 times': (s) => ({ ...s, kicks: [0, 4], slides: [], bass: [{ at: 0, dur: 16, midi: 36 }], lead: [0, 1, 2, 3].flatMap((b) => s.lead.filter((n) => n.at < 16).map((n) => ({ ...n, at: n.at + b * 16 }))) }),
}
const all: LoopSketch[] = []
for (const f of fs.readdirSync(process.argv[2]).filter((x) => x.endsWith('.json'))) {
  const j = JSON.parse(fs.readFileSync(path.join(process.argv[2], f), 'utf8')) as { name: string; windows: LoopSketch[] }
  const windows = j.windows.filter((w) => w.kicks.length > 2 && w.lead.length > 2)
  if (windows.length) { row(j.name, windows.map(scoreLoop)); all.push(...windows) } else console.log(j.name, 'no usable windows')
}
row('ALL REFERENCES', all.map(scoreLoop))
for (const [name, f] of Object.entries(spoil)) row('spoiled: ' + name, all.map((s) => scoreLoop(f(s))))
