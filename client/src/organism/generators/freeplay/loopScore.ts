// How good is a loop to rap over, judged from its notes alone?
//
// The rap loop repeats, so it is only as good as four bars of it. This reads
// those four bars the way the brief does (2026-12-23): it bounces, it pulls back
// to the 1, it has a short hummable lead with rests, it asks and answers, and it
// leaves room for a voice. Coherence, not taste: a loop can score high and still
// not be to someone's liking.
//
// Pure, no Tone: the same function scores the engine's loops and the notes read
// off real beats, which is how the thresholds are checked (scripts/score-references.ts).

export interface LoopNote { at: number; dur: number; midi: number }

/** Four bars, times in 16ths from the loop's first downbeat (0..63). */
export interface LoopSketch {
  kicks: number[]
  bass: LoopNote[]
  lead: LoopNote[]
  /** 16ths where the 808 slides or bends. */
  slides?: number[]
}

export interface LoopScore {
  total: number
  bounce: number
  pullsHome: number
  hummable: number
  askAnswer: number
  roomForVoice: number
  /** Lead and bass belong to one key, and do not rub against each other. */
  inTune: number
  /** The lead is an idea that comes back, not a stream of new notes. */
  oneIdea: number
}

const BARS = 4
const LOOP = BARS * 16

/** 1 between `lo` and `hi`, falling to 0 at `min` and `max`. */
function within(x: number, min: number, lo: number, hi: number, max: number): number {
  if (x < min || x > max) return 0
  if (x < lo) return lo === min ? 1 : (x - min) / (lo - min)
  if (x > hi) return max === hi ? 1 : (max - x) / (max - hi)
  return 1
}

const mean = (xs: number[]): number => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0)
const slotsOf = (ats: number[]): number[] => [...new Set(ats.map((t) => ((Math.round(t) % LOOP) + LOOP) % LOOP))].sort((a, b) => a - b)

/** 0..1 overlap of two sets of slots. */
function overlap(a: number[], b: number[]): number {
  if (!a.length && !b.length) return 1
  const inB = new Set(b)
  const both = a.filter((x) => inB.has(x)).length
  return both / (a.length + b.length - both)
}

/** Off-beat hits, but not only off-beat hits: groove peaks at medium
 *  syncopation. Uneven gaps are the "bounce"; hits only on the 1 have none. */
function scoreBounce(kicks: number[]): number {
  if (kicks.length < 2) return 0
  const offBeat = kicks.filter((k) => k % 4 !== 0).length / kicks.length
  const gaps = kicks.map((k, i) => ((kicks[(i + 1) % kicks.length] - k) + LOOP) % LOOP || LOOP)
  const variety = new Set(gaps).size
  return mean([
    within(offBeat, 0, 0.25, 0.7, 1),
    within(kicks.length / BARS, 0.5, 1.25, 4, 6.5),
    within(variety, 1, 3, 12, 40),
    within(Math.max(...gaps), 3, 6, 18, 40),
  ])
}

/** Something in the last beat leans into the 1, and the 1 is there to land on. */
function scorePullsHome(s: LoopSketch, kicks: number[]): number {
  const last = (t: number) => t >= LOOP - 4 && t < LOOP
  const lands = kicks.includes(0) || s.bass.some((n) => Math.round(n.at) % LOOP === 0)
  const bassMoves = (s.slides ?? []).some(last) || s.bass.some((n, i) => last(n.at) && i > 0 && n.midi !== s.bass[i - 1].midi)
  const pickup = bassMoves || kicks.some(last) || s.lead.some((n) => last(n.at))
  return (lands ? 0.4 : 0) + (pickup ? 0.35 : 0) + (bassMoves ? 0.25 : 0)
}

/** Few enough notes, close enough together, with air in it. */
function scoreHummable(lead: LoopNote[]): number {
  if (lead.length < 4) return 0
  const steps = lead.slice(1).map((n, i) => Math.abs(n.midi - lead[i].midi))
  const range = Math.max(...lead.map((n) => n.midi)) - Math.min(...lead.map((n) => n.midi))
  return mean([
    within(lead.length / BARS, 0.75, 1.5, 6, 10),
    within(mean(steps), 0.2, 1, 5, 10),
    within(range, 1, 3, 14, 26),
    within(new Set(lead.map((n) => n.midi % 12)).size, 1, 3, 7, 11),
  ])
}

/** The second half replies: same idea, not a copy and not a stranger. */
function scoreAskAnswer(lead: LoopNote[]): number {
  const pair = (from: number, len: number) => {
    const half = (a: number) => lead.filter((n) => n.at >= a && n.at < a + len)
    const ask = half(from), answer = half(from + len)
    if (!ask.length || !answer.length) return 0
    const rhythm = overlap(ask.map((n) => Math.round(n.at - from)), answer.map((n) => Math.round(n.at - from - len)))
    const same = rhythm === 1 && ask.every((n, i) => n.midi === answer[i]?.midi)
    const endsApart = ask[ask.length - 1].midi !== answer[answer.length - 1].midi
    return (same ? 0.3 : within(rhythm, 0, 0.3, 1, 1.01) * 0.7) + (endsApart ? 0.3 : 0)
  }
  // Either size of question works: one bar answered by the next, or two by two.
  return Math.max(pair(0, 32), mean([pair(0, 16), pair(32, 16)]))
}

/** A voice needs silence in the lead to land in, and a real gap to breathe. */
function scoreRoom(lead: LoopNote[]): number {
  const busy = new Array(LOOP).fill(false)
  for (const n of lead) for (let t = Math.floor(n.at); t < Math.min(LOOP, n.at + Math.max(1, n.dur)); t++) busy[t] = true
  const rest = busy.filter((b) => !b).length / LOOP
  let longest = 0, run = 0
  for (const b of [...busy, ...busy]) { run = b ? 0 : run + 1; longest = Math.max(longest, run) }
  return mean([within(rest, 0.05, 0.3, 0.85, 1), within(Math.min(longest, LOOP), 1, 4, 40, 65)])
}

const KEY_SHAPES = [[0, 2, 3, 5, 7, 8, 10], [0, 2, 3, 5, 7, 8, 11]]  // natural (= its relative major) and harmonic minor

/** Share of the notes the best-fitting key explains. Twelve random notes still
 *  land in some key about two times in three, so only the top of the range counts. */
function scoreInTune(s: LoopSketch): number {
  const notes = [...s.lead, ...s.bass]
  if (!notes.length) return 0
  const fit = Math.max(...KEY_SHAPES.flatMap((shape) => Array.from({ length: 12 }, (_, root) =>
    notes.filter((n) => shape.includes((((n.midi - root) % 12) + 12) % 12)).length / notes.length)))
  const held = s.lead.filter((n) => n.dur >= 1.5)
  const rubs = held.filter((n) => s.bass.some((b) =>
    (((n.midi - b.midi) % 12) + 12) % 12 === 1 && Math.min(n.at + n.dur, b.at + b.dur) - Math.max(n.at, b.at) > 1)).length
  return within(fit, 0.7, 0.95, 1, 1) * (held.length ? 1 - rubs / held.length : 1)
}

/** How much of the lead comes back at the same place one or two bars later. */
function scoreOneIdea(lead: LoopNote[]): number {
  if (lead.length < 4) return 0
  const returns = (lag: number) => lead.filter((n) => lead.some((m) => {
    const gap = Math.abs((((m.at - n.at - lag) % LOOP) + LOOP + LOOP / 2) % LOOP - LOOP / 2)
    return m !== n && gap <= 0.75 && m.midi % 12 === n.midi % 12
  })).length / lead.length
  return within(Math.max(returns(16), returns(32)), 0.1, 0.5, 1, 1)
}

export function scoreLoop(s: LoopSketch): LoopScore {
  const kicks = slotsOf(s.kicks)
  const lead = [...s.lead].sort((a, b) => a.at - b.at)
  const bass = [...s.bass].sort((a, b) => a.at - b.at)
  const parts = {
    bounce: scoreBounce(kicks),
    pullsHome: scorePullsHome({ ...s, bass, lead }, kicks),
    hummable: scoreHummable(lead),
    askAnswer: scoreAskAnswer(lead),
    roomForVoice: scoreRoom(lead),
    inTune: scoreInTune({ ...s, bass, lead }),
    oneIdea: scoreOneIdea(lead),
  }
  // One dead quality spoils a loop, so the weakest counts as well as the average.
  // Only these four may spoil it: every real beat we measured has them, while the
  // room and the pickup depend on how cleanly the lead could be read.
  const weakest = Math.min(parts.bounce, parts.hummable, parts.inTune, parts.oneIdea)
  return { total: 0.6 * mean(Object.values(parts)) + 0.4 * weakest, ...parts }
}
