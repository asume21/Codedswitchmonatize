// client/src/organism/generators/freeplay/ChordImproviser.ts
// Freeplay comping: WHEN and HOW to hit — never WHAT pitches (the Conductor's
// voicing owns the notes; ChordGenerator maps this plan onto it).

import type { FreeplayContext, CompGesture } from './types'
import { swungTime, mulberry32, getSessionSalt } from './utils'
import { getSongCell } from './songCell'
import { slotsToDur } from './score'
import { compFigures } from '../rap/beatGrowth'
import { BREATH_AT, changeAt, changeComp, type CompChange, isHeld, rapCompHits, type Tones } from './rapComp'
import { COMP_TURNS, compTurns, getBeatSet, getCompTurn, getRapStyle, getStyleTake, getWay, pocketSlot, snareSlots, type RapStyle } from '../rap/rapStyles'

// ── Animator gestures (2026-07-09 reference study) ──────────────────
// Six reference beats shared one architecture — a pad BED plus a keys
// ANIMATOR — and differed almost only in the animator's gesture. This is
// that vocabulary. Gesture reference map:
//   stabs         ref #2: short rhythmic stabs ARE the rhythm (motif path)
//   sustain       ref #1: legato bed holding under a separate hook
//   roll          ref #3: chords flowing/re-attacking mid-bar, voice-led
//   phrase-end    ref #4: quiet bed + stab burst only at the 4-bar turnaround
//   alternate     ref #5: stabs every OTHER bar, pad between
//   call-response ref #6: keys answer in the back half of each bar
//
// Picked from the stable motifSeed (hash of section+subGenre), NOT the
// per-rebuild rng, so a section keeps its comping identity (churn was the
// conductor-part2 lesson); rotation comes from section changes and new
// sessions. Callers may override via ctx.compGesture for explicit control.
// ── Genre-specific gesture weights ───────────────────────────────────
const GENRE_GESTURE_WEIGHTS: Record<string, Partial<Record<CompGesture, number>>> = {
  classical:     { sustain: 0.35, roll: 0.35, stabs: 0.10, 'phrase-end': 0.10, 'call-response': 0.10 },
  jazz:          { roll: 0.30, sustain: 0.25, stabs: 0.15, 'call-response': 0.15, alternate: 0.15 },
  gospel:        { sustain: 0.30, roll: 0.25, stabs: 0.20, 'call-response': 0.15, 'phrase-end': 0.10 },
  funk:          { stabs: 0.40, 'call-response': 0.25, alternate: 0.20, roll: 0.10, sustain: 0.05 },
  house:         { stabs: 0.35, roll: 0.25, sustain: 0.20, alternate: 0.10, 'phrase-end': 0.10 },
  dnb:           { stabs: 0.30, roll: 0.30, sustain: 0.20, 'phrase-end': 0.10, alternate: 0.10 },
  pop:           { alternate: 0.30, sustain: 0.25, stabs: 0.20, roll: 0.15, 'call-response': 0.10 },
  electronic:    { roll: 0.30, stabs: 0.25, sustain: 0.20, alternate: 0.15, 'phrase-end': 0.10 },
}

function pickWeightedGesture(motifSeed: number, weights: Partial<Record<CompGesture, number>>): CompGesture {
  const r = mulberry32(motifSeed + getSessionSalt() * 7)()
  let cumulative = 0
  for (const [gesture, weight] of Object.entries(weights)) {
    cumulative += weight
    if (r < cumulative) return gesture as CompGesture
  }
  return 'stabs'
}

export function pickCompGesture(motifSeed: number, subGenre?: string): CompGesture {
  const weights = getRapStyle(subGenre ?? '')?.compWeights ?? GENRE_GESTURE_WEIGHTS[subGenre ?? '']
  if (weights) return pickWeightedGesture(motifSeed, weights)
  const r = mulberry32(motifSeed + getSessionSalt() * 7)()
  if (r < 0.30) return 'stabs'
  if (r < 0.45) return 'sustain'
  if (r < 0.60) return 'roll'
  if (r < 0.75) return 'phrase-end'
  if (r < 0.875) return 'alternate'
  return 'call-response'
}

export interface CompEvent {
  time: string
  dur: string
  vel: number
  /** Optional per-hit micro-timing offset in seconds (RAP_STYLES pocketMs.keys ± jitterMs). */
  microShift?: number
  useNextVoicing?: boolean
  /** Part of the chord only (see rapComp.ts). Absent = the whole chord, as the comp voices it. */
  tones?: Tones
}

function keysPocketShiftSec(style: RapStyle | null, rng: () => number): number | undefined {
  if (!style) return undefined
  const baseMs = style.pocketMs.keys ?? 0
  const jitMs = style.jitterMs > 0 ? (rng() * 2 - 1) * style.jitterMs : 0
  return (baseMs + jitMs) / 1000
}

// Per-section call counter → legacy 1-bar mode repeats A-A-A'-A across
// successive rebuilds. Multi-bar plans now develop INSIDE the phrase.
const compCounters = new Map<string, number>()

const BACKBEAT = new Set([4, 12])

/**
 * §14 — COMP FIGURES. A comp is a positive statement, not what's left over.
 *
 * The stab path used to build its rhythm by subtraction (!BACKBEAT && !collides
 * && leadRoom, filling cell.gaps), so the part was whatever the kick, backbeat
 * and melody didn't take. Measured for a boom-bap verse: b0:[0,3,14] b1:[0,3]
 * b2:[0,3,5,14] b3:[0,3,5] — it plays the downbeat and then NEVER a beat again,
 * landing on the sixteenths flanking beat 2. The user heard exactly that:
 * "those notes almost seem to just randomly play whenever."
 *
 * Every figure here sits on the 8th-note grid (even slots) — felt positions a
 * listener can lock onto — and still leaves 4 and 12 to the snare.
 */
const COMP_FIGURES: Record<string, number[][]> = {
  'boom-bap':    [[0, 6, 14], [0, 6, 10], [0, 10, 14]],   // Rhodes on the "and"s
  'aftermath':   [[0, 6, 10], [0, 2, 6, 14], [0, 10, 14]],
  'lo-fi':       [[0, 6, 14], [0, 10], [2, 6, 10, 14]],
  'r&b-soul':    [[0, 6, 10, 14], [0, 6, 14], [2, 10]],
  'west-coast':  [[0, 6, 10], [0, 14], [0, 6, 10, 14]],
  'dirty-south': [[0, 6, 14], [0, 10], [0, 2, 10]],
  'trap':        [[0, 14], [0, 6], [0, 10, 14]],          // sparse, pushes the change
  'drill':       [[0, 14], [0, 6], [0, 10, 14]],          // avoids slot 8 half-time snare via snareSlots
  'detroit':     [[0, 6, 14], [0, 2, 14], [0, 10, 14]],   // avoids slot 8 half-time snare via snareSlots
  'phonk':       [[0, 14], [0, 6, 14], [0, 10]],
  'house':       [[2, 6, 10, 14], [0, 6, 10, 14]],        // offbeat stabs
  'funk':        [[2, 6, 10, 14], [0, 6, 14], [0, 2, 10]],
  'default':     [[0, 6, 14], [0, 10], [0, 6, 10, 14]],
}

// Three figures picked by the style's NAME meant every beat in a style had the
// same chord rhythm (the user, 2026-12-26: "definitely the chords, notes and
// patterns"). Each beat now moves on by its own turn. Same grid as above.
const MORE_FIGURES = [[0, 2, 6], [0, 6, 8], [0, 8, 14], [2, 6, 10], [0, 10], [0, 6], [0, 2, 10, 14], [6, 14], [0, 2, 8]]
const MORE_HALF_TIME_FIGURES = [[0, 6, 12], [0, 4, 10], [0, 12], [0, 2, 6], [0, 4, 14], [2, 10], [0, 6, 14], [0, 2, 12]]
const HALF_TIME = new Set(['trap', 'drill', 'detroit'])

function figuresFor(subGenre: string): number[][] {
  const own = COMP_FIGURES[subGenre] ?? COMP_FIGURES['default']
  const all = [...own, ...(HALF_TIME.has(subGenre) ? MORE_HALF_TIME_FIGURES : MORE_FIGURES)]
  const named = [...new Map(all.map((f) => [f.join(), f])).values()].slice(0, COMP_TURNS)
  const style = getBeatSet() < 4 ? null : getRapStyle(subGenre)
  if (!style) return named
  const more = compFigures([...snareSlots(style)]).filter((f) => !named.some((n) => n.join() === f.join()))
  return [...named, ...more].slice(0, compTurns())
}

/** The section's committed comp figure. Deterministic per style+seed+beat, like the
 *  drum lock — it must NOT change bar to bar or the ear never locks on. */
export function pickCompFigure(subGenre: string, seed: number): number[] {
  const own = (COMP_FIGURES[subGenre] ?? COMP_FIGURES['default']).length
  const bank = figuresFor(subGenre)
  return bank[(Math.abs(Math.floor(seed)) % own + getCompTurn()) % bank.length]
}

// The mid-bar push slot — "and of 2" (slot 6). A syncopated stab there is the
// keys-player push that makes comping feel intentional, and it is SAFE with the
// current voicing (unlike a next-chord anticipation, it never lands on a
// harmony boundary).
const PUSH_SLOT = 6

const clampVel = (v: number) => Math.min(0.7, Math.max(0.3, v))

// Hook mode (chords-as-the-hook flip, 2026-07-17): when the chord role is
// 'lead' the comp IS the hook, so velocities get presence instead of the
// support ceiling. Same shape, higher floor and ceiling.
const clampHookVel = (v: number) => Math.min(0.85, Math.max(0.4, v + 0.12))

// Bed-like gestures can't carry a hook. When the chords lead, remap them to a
// foreground gesture — deterministically from the motifSeed so the section
// keeps ONE identity (no churn).
const HOOK_GESTURES: CompGesture[] = ['stabs', 'roll', 'call-response']
function toHookGesture(gesture: CompGesture, motifSeed: number): CompGesture {
  if (gesture === 'sustain' || gesture === 'phrase-end') {
    return HOOK_GESTURES[(Math.floor(mulberry32(motifSeed + 13)() * HOOK_GESTURES.length) + getCompTurn()) % HOOK_GESTURES.length]
  }
  return gesture
}

/** Set 5: the beat's own two bars, over and over (see rapComp.ts). */
function buildRapComp(ctx: FreeplayContext, style: RapStyle, bars: number): CompEvent[] {
  const hook = ctx.hookMode === true
  const quiet = ctx.energy < (hook ? 0.25 : 0.4)
  const picked = ctx.compGesture ?? pickCompGesture(ctx.motifSeed, ctx.subGenre)
  const gesture = quiet ? 'sustain' : hook ? toHookGesture(picked, ctx.motifSeed) : picked
  // Repeated chords are too much for a quiet section: there they hold.
  const way = quiet && getWay(style) === 'pulse' ? 'riff' : getWay(style)
  const steady = way === 'broken' || way === 'pulse'
  const held = way === 'loop' || (way === 'riff' && isHeld(gesture))
  const two = rapCompHits({ style, way, gesture, turn: getCompTurn(), seed: ctx.motifSeed })
  const leadBusy = new Set((ctx.leadBusy16ths ?? []).map((s) => Math.floor(s)))

  // A quiet section is already a change: there the chords only hold.
  const changes = Array.from({ length: bars }, (_, bar): CompChange =>
    (quiet || getBeatSet() < 7 || !ctx.sectionBars ? 'none' : changeAt(ctx.sectionBars[bar] ?? 0)))

  const hits = Array.from({ length: bars }, (_, bar) => {
    // A count stays even: one hit of it pulled onto a kick would be the stumble.
    const played = changeComp(two[bar % 2], changes[bar], { style, way, turn: getCompTurn() })
    const inPocket = new Map(played.map((h) => [steady ? h.slot : pocketSlot(style, h.slot), h.tones]))
    const slots = [...inPocket.keys()].sort((a, b) => a - b)
    // Behind a lead, short hits leave the lead's own moments to it. A count or a broken
    // chord goes on: with holes in it, it is neither.
    const clear = hook || held || steady ? slots : slots.filter((s) => s === 0 || !leadBusy.has(bar * 16 + s))
    return (clear.length ? clear : slots).map((slot) => ({ bar, slot, first: slot === slots[0], tones: inPocket.get(slot)! }))
  }).flat()

  return hits.map(({ bar, slot, first, tones }, i) => {
    const next = hits[i + 1]
    const stops = changes[bar] === 'breathe' ? BREATH_AT : Infinity
    const gap = Math.min(stops - slot, (next ? next.bar * 16 + next.slot : bars * 16) - (bar * 16 + slot))
    const level = (held ? (first ? 0.55 : 0.48) : first ? 0.58 : 0.48) - (quiet ? 0.05 : 0) - (bar % 2 ? 0.03 : 0)
    const microShift = keysPocketShiftSec(style, ctx.rng)
    return {
      time: swungTime(bar, slot, ctx.swing),
      // A broken chord rings on under its next notes; a count is short.
      dur: slotsToDur(way === 'broken' ? Math.max(4, Math.min(8, gap)) : way === 'pulse' ? Math.min(3, gap) : Math.max(2, Math.min(16, gap))),
      vel: hook ? clampHookVel(level) : clampVel(level),
      ...(microShift === undefined ? {} : { microShift }),
      ...(tones === 'all' ? {} : { tones }),
    }
  })
}

/**
 * Multi-bar comp plan (ctx.bars, aligned to the part loop):
 * - 1 bar: legacy A / A / A' / A across rebuilds
 * - 2 bars: statement -> development
 * - 4 bars: statement -> echo -> development -> answer
 */
export function buildFreeplayCompPlan(ctx: FreeplayContext): CompEvent[] {
  const bars = Math.max(1, Math.floor(ctx.bars) || 1)
  const hook = ctx.hookMode === true
  const vel = hook ? clampHookVel : clampVel
  const rapStyle = getRapStyle(ctx.subGenre)
  if (rapStyle && getStyleTake() !== null && getBeatSet() >= 5) return buildRapComp(ctx, rapStyle, bars)
  const snares: ReadonlySet<number> = rapStyle ? snareSlots(rapStyle) : BACKBEAT
  const withShift = (ev: CompEvent): CompEvent => {
    const ms = keysPocketShiftSec(rapStyle, ctx.rng)
    return ms !== undefined ? { ...ev, microShift: ms } : ev
  }

  if (ctx.energy < (hook ? 0.25 : 0.4)) {
    return Array.from({ length: bars }, (_, bar) => withShift({
      time: swungTime(bar, 0, ctx.swing),
      dur: '1m',
      vel: bar === 0 ? 0.5 : 0.44,
    }))
  }

  const rawGesture = ctx.compGesture ?? pickCompGesture(ctx.motifSeed, ctx.subGenre)
  const gesture = hook ? toHookGesture(rawGesture, ctx.motifSeed) : rawGesture

  const kickSet = new Set(ctx.kickTimes16ths.map(s => ((Math.floor(s) % 16) + 16) % 16))
  const collides = (slot: number) => slot !== 0 && kickSet.has(slot)
  const isSnare = (slot: number) => snares.has(slot)

  const leadBusy = new Set((ctx.leadBusy16ths ?? []).map(s => Math.floor(s)))
  const leadRoom = (bar: number, slot: number) =>
    hook || slot === 0 || !leadBusy.has(bar * 16 + slot)

  if (gesture === 'sustain') {
    return Array.from({ length: bars }, (_, bar) => withShift({
      time: swungTime(bar, 0, ctx.swing),
      dur: '1m',
      vel: bar % 2 === 0 ? 0.55 : 0.48,
    }))
  }

  if (gesture === 'roll') {
    const events: CompEvent[] = []
    // Where the second hit rolls in belongs to the beat, like the figures below.
    const rollIn = [isSnare(8) ? 10 : 8, 6, 10, 14][getCompTurn() % 4]
    for (let bar = 0; bar < bars; bar++) {
      events.push(withShift({ time: swungTime(bar, 0, ctx.swing), dur: '2n', vel: vel(bar === 0 ? 0.56 : 0.5) }))
      const midSlot = pocketSlot(rapStyle, rollIn)
      events.push(withShift({ time: swungTime(bar, midSlot, ctx.swing), dur: '2n', vel: vel(0.46) }))
    }
    return events
  }

  if (gesture === 'phrase-end') {
    const events: CompEvent[] = Array.from({ length: bars }, (_, bar) => withShift({
      time: swungTime(bar, 0, ctx.swing),
      dur: '1m',
      vel: 0.45,
    }))
    const finalBar = bars - 1
    const burstCandidates = rapStyle ? [10, 14, 6] : [9, 10, 11, 13, 14, 15]
    const burstSlots = burstCandidates
      .filter(s => !isSnare(s) && !collides(s) && leadRoom(finalBar, s))
      .slice(0, 3)
      .map(s => pocketSlot(rapStyle, s))
      .sort((a, b) => a - b)
    let burstVel = 0.48
    for (const s of burstSlots) {
      events.push(withShift({ time: swungTime(finalBar, s, ctx.swing), dur: '8n', vel: clampVel(burstVel) }))
      burstVel += 0.04
    }
    return events
  }

  const key = `chord:${ctx.sectionName}:${ctx.subGenre}`
  const count = (compCounters.get(key) ?? 0) + 1
  compCounters.set(key, count)

  // The section's committed comp figure. One per style+seed, identical in every
  // bar — this is the loop the listener locks onto.
  const figure = pickCompFigure(ctx.subGenre, ctx.motifSeed)

  const events: CompEvent[] = []
  for (let bar = 0; bar < bars; bar++) {
    if (gesture === 'alternate' && bar % 2 === 1) {
      events.push(withShift({ time: swungTime(bar, 0, ctx.swing), dur: '1m', vel: 0.46 }))
      continue
    }

    const role = bars <= 1
      ? (count % 3 === 0 ? 'develop' : 'statement')
      : bars === 2
        ? (bar === 0 ? 'statement' : 'develop')
        : ((bar % 4) === 0 ? 'statement'
          : (bar % 4) === 1 ? 'echo'
          : (bar % 4) === 2 ? 'develop'
          : 'answer')

    const taken = new Set<number>()
    const nudged: number[] = []
    for (const slot of figure) {
      let placed = -1
      if (!collides(slot) && !isSnare(slot) && !taken.has(slot)) {
        placed = slot
      } else {
        for (const alt of [slot + 2, slot - 2]) {
          const wrapped = ((alt % 16) + 16) % 16
          if (!collides(wrapped) && !isSnare(wrapped) && !taken.has(wrapped)) { placed = wrapped; break }
        }
      }
      if (placed >= 0) { taken.add(placed); nudged.push(placed) }
    }

    const roomy = nudged.filter(s => leadRoom(bar, s))
    let pool = roomy.length > 0 ? roomy : nudged

    if (gesture === 'call-response') {
      const anchor = pool.includes(0) ? [0] : []
      const backHalf = pool.filter(s => s >= 8 && !isSnare(s))
      if (backHalf.length > 0) {
        pool = [...anchor, ...backHalf]
      } else {
        const answerPool = rapStyle ? [10, 14] : [10, 8, 14, 9, 11, 13]
        const answer = answerPool.find(s => !collides(s) && !isSnare(s) && leadRoom(bar, s))
        pool = [...anchor, ...(answer !== undefined ? [answer] : [])]
      }
    }
    const classicalMult = ctx.subGenre === 'classical' || ctx.subGenre === 'jazz' ? 1.5 : 1.0
    const houseMult = ctx.subGenre === 'house' || ctx.subGenre === 'dnb' || ctx.subGenre === 'electronic' ? 1.3 : 1.0
    const baseLimit = Math.round((ctx.energy > 0.7 ? 4 : 3) * Math.max(classicalMult, houseMult))
    const limit = role === 'echo' ? Math.max(1, baseLimit - 1)
      : role === 'answer' ? Math.max(2, baseLimit - 1)
      : baseLimit
    const isTurnaround = bars >= 4 && (bar % 4) === 3
    const base = pool.slice(0, Math.max(limit, pool.length))
    let slots = base
    if (isTurnaround) {
      const push = [14, 10, 6, 2].find(s => !base.includes(s) && !collides(s) && !isSnare(s))
      slots = push !== undefined
        ? [...base, push]
        : base.length > 1 ? base.slice(0, -1) : base
    }
    slots = [...new Set(slots.map(s => pocketSlot(rapStyle, s)))].sort((a, b) => a - b)

    slots.forEach((slot, i) => {
      const isDevBar = role === 'develop'
      const isAnswerBar = role === 'answer'
      const nextSlot = i + 1 < slots.length ? slots[i + 1] : 16
      const gap16ths = Math.max(2, Math.min(16, nextSlot - slot))
      events.push(withShift({
        time: swungTime(bar, slot, ctx.swing),
        dur: slotsToDur(gap16ths),
        vel: vel(
          (slot === 0 ? 0.6 : 0.48)
          - i * 0.02
          + (isDevBar ? 0.04 : 0)
          - (role === 'echo' ? 0.03 : 0)
          - (isAnswerBar ? 0.02 : 0),
        ),
      }))
    })
  }

  if (events.length === 0) {
    events.push(withShift({ time: swungTime(0, 0, ctx.swing), dur: '2n', vel: 0.55 }))
  }

  return events
}

/** Reset the A-A-A' counters (orchestrator cold start). */
export function clearCompCounters(): void {
  compCounters.clear()
}
