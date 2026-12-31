// client/src/organism/generators/freeplay/DrumImproviser.ts
// Freeplay drums: the sub-genre SKELETON (kick/snare anchors) is authored and
// immutable — boom-bap stays boom-bap. The skeleton IS the groove; additions
// are deliberately small, committed to the phrase, and never allowed to erase
// the genre's kick/snare identity.

import { DrumInstrument, type DrumHit } from '../types'
import type { FreeplayContext } from './types'
import { swungTime, jitterVel, sectionMotifKey, sectionVariantKey } from './utils'
import { getSongCell } from './songCell'
import {
  getBeatSet, getRapStyle, getStyleTake, kickIndex, RAP_STYLES, snaresIn, type RapStyle,
} from '../rap/rapStyles'
import { SET_2_KICKS } from '../rap/beatBooks'
import { toTypeBeatId } from '../rap/typeBeats'

/** Immutable per-genre backbone (16th slots 0..15). Slot 4 = beat 2, 12 = beat 4.
 *  `kicks` is the bar-A pattern; `kicksB` answers it on odd bars — hip-hop kick
 *  programming lives on a 2-bar call/response cycle, and looping a single bar of
 *  kicks ×4 was the strongest remaining "it feels looped" signal. Genres whose
 *  kick pattern IS the genre (jersey club, reggaeton dembow) keep A === B.
 *  Rap styles read directly from RAP_STYLES so there is only ONE source of truth. */
export const SKELETONS: Record<string, { kicks: number[]; kicksB: number[]; snares: number[] }> = {
  'boom-bap':    { kicks: RAP_STYLES['boom-bap'].kicksA,    kicksB: RAP_STYLES['boom-bap'].kicksB,    snares: RAP_STYLES['boom-bap'].snares },
  'aftermath':   { kicks: RAP_STYLES['aftermath'].kicksA,   kicksB: RAP_STYLES['aftermath'].kicksB,   snares: RAP_STYLES['aftermath'].snares },
  'trap':        { kicks: RAP_STYLES['trap'].kicksA,        kicksB: RAP_STYLES['trap'].kicksB,        snares: RAP_STYLES['trap'].snares },
  'drill':       { kicks: RAP_STYLES['drill'].kicksA,       kicksB: RAP_STYLES['drill'].kicksB,       snares: RAP_STYLES['drill'].snares },
  'detroit':     { kicks: RAP_STYLES['detroit'].kicksA,     kicksB: RAP_STYLES['detroit'].kicksB,     snares: RAP_STYLES['detroit'].snares },
  'lo-fi':       { kicks: RAP_STYLES['lo-fi'].kicksA,       kicksB: RAP_STYLES['lo-fi'].kicksB,       snares: RAP_STYLES['lo-fi'].snares },
  'west-coast':  { kicks: RAP_STYLES['west-coast'].kicksA,  kicksB: RAP_STYLES['west-coast'].kicksB,  snares: RAP_STYLES['west-coast'].snares },
  'dirty-south': { kicks: RAP_STYLES['dirty-south'].kicksA, kicksB: RAP_STYLES['dirty-south'].kicksB, snares: RAP_STYLES['dirty-south'].snares },
  'phonk':       { kicks: [0, 7, 11],     kicksB: [0, 7, 14],     snares: [4, 12] },
  'jersey-club': { kicks: [0, 6, 10, 13], kicksB: [0, 6, 10, 13], snares: [4, 12] },
  'bounce':      { kicks: [0, 7, 10],     kicksB: [0, 3, 10],     snares: [4, 12] },
  'reggaeton':   { kicks: [0, 4, 8, 12],  kicksB: [0, 4, 8, 12],  snares: [3, 7, 11, 14] }, // dembow
  'afrobeat':    { kicks: [0, 7],         kicksB: [0, 7, 10],     snares: [4, 12] },
  'chill':       { kicks: [0, 8],         kicksB: [0, 8],         snares: [4, 12] },
  'r&b-soul':    { kicks: [0, 8],         kicksB: [0, 6, 10],     snares: [4, 12] },    // laid-back, ghost kicks on B
  'funk':        { kicks: [0, 6, 10],     kicksB: [0, 7, 10],     snares: [4, 12] },    // tight syncopated pocket
  'house':       { kicks: [0, 4, 8, 12],  kicksB: [0, 4, 8, 12],  snares: [4, 12] },    // four-on-the-floor
  'dnb':         { kicks: [0, 6],         kicksB: [0, 6, 11],     snares: [8] },        // half-time snare, rolling kicks
}

/** The backbone of a beat that plays by the general rules (see RapStyle.since). */
function skeletonFor(subGenre: string): (typeof SKELETONS)[string] {
  const own = SKELETONS[subGenre] ?? SKELETONS['boom-bap']
  const seed = getStyleTake()
  const more = seed === null || getBeatSet() !== 2 ? undefined : SET_2_KICKS[toTypeBeatId(subGenre) ?? '']
  const at = more && seed !== null ? kickIndex(more.length + 1, seed) : 0
  return more && at > 0 ? { ...own, kicks: more[at - 1][0], kicksB: more[at - 1][1] } : own
}

const K = DrumInstrument.Kick
const S = DrumInstrument.Snare
const H = DrumInstrument.Hat
const P = DrumInstrument.Perc

/** Open-hat accents live on the off-beat 8ths ("the and"). Velocity must clear
 *  the kit's open/closed split (>0.55 in SampledDrumKit.resolveVoice). */
const OPEN_HAT_CANDIDATES = [6, 14, 2, 10]
const OPEN_HAT_VELOCITY = 0.68

/** Fill flavours for the last beat of bar 4 — rotating so consecutive phrases
 *  don't all end on the same ascending snare run (the stockest fill there is). */
type FillType = 'snare-run' | 'kick-stutter' | 'cut' | 'perc-run'
const FILL_TYPES: FillType[] = ['snare-run', 'kick-stutter', 'cut', 'perc-run']

function pocketShiftSec(style: RapStyle | null, inst: 'kick' | 'snare' | 'hat', rng: () => number): number | undefined {
  if (!style) return undefined
  const baseMs = style.pocketMs[inst] ?? 0
  const jitMs = style.jitterMs > 0 ? (rng() * 2 - 1) * style.jitterMs : 0
  return (baseMs + jitMs) / 1000
}

function push(
  hits: DrumHit[],
  inst: DrumInstrument,
  bar: number,
  slot: number,
  vel: number,
  swing: number,
  rng: () => number,
  style: RapStyle | null = null,
  pocketRole: 'kick' | 'snare' | 'hat' = inst === K ? 'kick' : inst === S ? 'snare' : 'hat',
): void {
  const microShift = pocketShiftSec(style, pocketRole, rng)
  hits.push({
    instrument: inst,
    time: swungTime(bar, slot, swing),
    velocity: jitterVel(vel, rng),
    ...(microShift !== undefined ? { microShift } : {}),
  })
}

/**
 * Seed key for a section's drum phrase. `occurrence` is how many times the song
 * has ENTERED this named section — it must be counted on section change only,
 * never incremented inside the pattern builder: buildDrumHits is called from six
 * places (sub-genre change, regenerateAll, re-enable, mutation tick...) and a
 * counter that moves on build re-rolls the pocket mid-section, which is the drift
 * that defeated grooveLock before.
 */
export function drumSectionSeedKey(
  section: string,
  subGenre: string,
  occurrence: number,
  pass = 0,
): string {
  return sectionMotifKey('drums', section, sectionVariantKey(occurrence, pass), subGenre)
}

/** The locked phrase every section is built from. Four bars is what the ear
 *  recognises as "the beat"; it must not change inside a section. */
export const DRUM_CORE_BARS = 4
const CORE_BARS = DRUM_CORE_BARS
/** Longest pattern we will build. Sections scale to 16-24 live bars; past 16 the
 *  Part gets expensive and the ear has stopped tracking phrase position anyway,
 *  so a 24-bar section plays the 16-bar pattern and re-loops. */
const MAX_SECTION_BARS = 16

function shiftBar(hit: DrumHit, offset: number): DrumHit {
  if (offset === 0) return { ...hit }
  const [bar, beat, sub] = hit.time.split(':')
  return { ...hit, time: `${Number(bar) + offset}:${beat}:${sub}` }
}

const barOf = (hit: DrumHit): number => Number(hit.time.split(':')[0])

/**
 * A whole section's drums: the locked CORE_BARS loop tiled across the section,
 * with the final bar replaced by a turnaround.
 *
 * Why tile rather than just build `sectionBars` bars: buildFreeplayDrumHits puts
 * its fill on the LAST bar only (isFillBar = bar === ctx.bars - 1). Asking it for
 * 16 bars would therefore delete the 4-bar fill cadence and leave fifteen plain
 * bars — a worse loop, not a better one. Tiling keeps every cycle byte-identical
 * to the 4-bar phrase the listener locked onto (repetition IS the point), and the
 * ONLY new information is the section's last bar.
 *
 * The turnaround is built at raised energy, which crosses the improviser's own
 * roll (>0.6) and hot-fill (>0.7) thresholds; it also draws the next fill flavour
 * from the same seeded stream, so it is deterministic but not a restatement.
 */
/** Scheduled 8-bar arrangement moves for rap sections (Step 8). */
export type ScheduledMove = 'drum-dropout-end' | '808-dropout-downbeat' | 'full-stop-pre-hook' | 'snare-run-into-hook'
const SCHEDULED_MOVES: ScheduledMove[] = [
  'drum-dropout-end',
  '808-dropout-downbeat',
  'full-stop-pre-hook',
  'snare-run-into-hook',
]

/** Deterministically pick one planned move per 8 bars of a section (>=8 bars). */
export function planSectionScheduledMoves(sectionBars: number, motifSeed: number): Array<{ bar: number; move: ScheduledMove }> {
  const count = Math.floor(sectionBars / 8)
  const moves: Array<{ bar: number; move: ScheduledMove }> = []
  let h = motifSeed >>> 0
  for (let i = 0; i < count; i++) {
    h = (Math.imul(h ^ (i + 1), 0x45d9f3b) >>> 0)
    const move = SCHEDULED_MOVES[h % SCHEDULED_MOVES.length]
    moves.push({ bar: (i + 1) * 8 - 1, move })
  }
  return moves
}

export function buildFreeplaySectionDrumHits(ctx: FreeplayContext, sectionBars: number): DrumHit[] {
  const core = buildFreeplayDrumHits({ ...ctx, bars: CORE_BARS })
  const cycles = Math.max(1, Math.min(
    Math.floor(MAX_SECTION_BARS / CORE_BARS),
    Math.floor(sectionBars / CORE_BARS),
  ))
  if (cycles <= 1) return core

  const style = getRapStyle(ctx.subGenre)
  let tiled: DrumHit[] = []
  for (let c = 0; c < cycles; c++) {
    for (const hit of core) tiled.push(shiftBar(hit, c * CORE_BARS))
  }

  if (ctx.density >= 0.55 || ctx.energy >= 0.65) {
    for (let cycle = 1; cycle < cycles; cycle++) {
      const liftBar = cycle * CORE_BARS + 2
      const liftSlot = cycle % 2 === 1 ? 11 : 7
      push(tiled, H, liftBar, liftSlot, 0.27 + ctx.energy * 0.08, ctx.swing, ctx.rng, style)
      if (ctx.energy >= 0.86 && ctx.density >= 0.8) {
        push(tiled, P, liftBar, 14, 0.32 + ctx.energy * 0.08, ctx.swing, ctx.rng, style)
      }
    }
  }

  // Planned 8-bar moves for rap styles (Step 8)
  if (style) {
    const moves = planSectionScheduledMoves(cycles * CORE_BARS, ctx.motifSeed)
    for (const { bar, move } of moves) {
      const slotInBar = (h: DrumHit) => {
        const [, beat, sub] = h.time.split(':').map(parseFloat)
        return beat * 4 + Math.floor(sub)
      }
      if (move === 'drum-dropout-end') {
        // Kick and snare go out on the last beat (slots 12..15), hats stay
        tiled = tiled.filter(h => !(barOf(h) === bar && slotInBar(h) >= 12 && (h.instrument === K || h.instrument === S)))
      } else if (move === 'full-stop-pre-hook') {
        // Everything goes out on slots 12..15
        tiled = tiled.filter(h => !(barOf(h) === bar && slotInBar(h) >= 12))
      } else if (move === 'snare-run-into-hook') {
        tiled = tiled.filter(h => !(barOf(h) === bar && slotInBar(h) >= 12 && h.instrument === S))
        ;[12, 13, 14, 15].forEach((s, idx) => push(tiled, S, bar, s, 0.48 + idx * 0.12, ctx.swing, ctx.rng, style))
      } else if (move === '808-dropout-downbeat') {
        // Mark the bar boundary with a clean kick drop on slot 14-15 leading into the next downbeat
        tiled = tiled.filter(h => !(barOf(h) === bar && slotInBar(h) >= 14 && h.instrument === K))
      }
    }
  }

  // Turnaround: rebuild two bars so the replacement bar keeps the kick A/B
  // parity of the bar it replaces (the section's last bar is always odd), then
  // graft its second bar over the tiled one (unless a scheduled move already shaped that exact final bar).
  const lastBar = cycles * CORE_BARS - 1
  if (style && lastBar >= 7 && (lastBar + 1) % 8 === 0) {
    return tiled
  }
  const turn = buildFreeplayDrumHits({
    ...ctx,
    bars: 2,
    energy: Math.min(1, ctx.energy + 0.3),
  })
  return [
    ...tiled.filter(h => barOf(h) !== lastBar),
    ...turn.filter(h => barOf(h) === 1).map(h => shiftBar(h, lastBar - 1)),
  ]
}

function buildRapHatsForBar(
  hits: DrumHit[],
  style: RapStyle,
  bar: number,
  isFillBar: boolean,
  cutFill: boolean,
  ctx: FreeplayContext,
  committedSwungPickups: number[],
  trapRollPlan: { slotStart: number; subdiv: 3 | 4; burst64: boolean },
): void {
  const baseHat = 0.56
  // A beat's own hats, when it has some: a letter per step (see DrumFeel).
  const written = style.hatBars?.[bar % 2]
  const openSet = new Set(written ? [...written].flatMap((c, i) => (c === 'o' ? [i] : [])) : style.openHatSlots)
  const rests = (step: number) => written?.[step] === '.'
  const snareSet = new Set(snaresIn(style, bar))

  const emitHat = (slotFloat: number, rawVel: number) => {
    const slotFloor = Math.floor(slotFloat)
    if (cutFill && slotFloor >= 12) return
    const beat = Math.floor(slotFloat / 4)
    const sub = slotFloat - beat * 4
    const useSwing = Number.isInteger(slotFloat)
    const time = useSwing
      ? swungTime(bar, slotFloor, ctx.swing)
      : `${bar}:${beat}:${sub.toFixed(2)}`
    const microShift = pocketShiftSec(style, 'hat', ctx.rng)
    hits.push({
      instrument: H,
      time,
      velocity: Math.min(0.95, Math.max(0.12, jitterVel(rawVel, ctx.rng, 0.03))),
      // An accent is not an open hat: only the style's own slots ring.
      open: useSwing && openSet.has(slotFloor),
      ...(microShift !== undefined ? { microShift } : {}),
    })
  }

  switch (style.hats) {
    case 'eighths': {
      for (let slot = 0; slot < 16; slot += written ? 1 : 2) {
        if (rests(slot)) continue
        const vel = openSet.has(slot)
          ? OPEN_HAT_VELOCITY
          : baseHat * style.hatAccent[slot % 4]
        emitHat(slot, vel)
      }
      break
    }
    case 'eighthsSwung16': {
      for (let slot = 0; slot < 16; slot += written ? 1 : 2) {
        if (rests(slot)) continue
        const vel = openSet.has(slot)
          ? OPEN_HAT_VELOCITY
          : baseHat * style.hatAccent[slot % 4]
        emitHat(slot, vel)
      }
      for (const pSlot of committedSwungPickups) {
        if (written && !rests(pSlot)) continue // already there
        emitHat(pSlot, baseHat * style.hatAccent[pSlot % 4] * 0.85)
      }
      break
    }
    case 'sixteenths': {
      for (let slot = 0; slot < 16; slot++) {
        if (rests(slot)) continue
        const vel = openSet.has(slot)
          ? OPEN_HAT_VELOCITY
          : baseHat * style.hatAccent[slot % 4]
        emitHat(slot, vel)
      }
      break
    }
    case 'trapRolls': {
      const isRollBar = bar % 2 === 1 // Bars 2 and 4 of each 4-bar cycle (1-indexed: bar 1 and 3)
      const step = ctx.density < 0.5 ? 2 : 1
      const rollEnd = trapRollPlan.slotStart + (trapRollPlan.slotStart % 2 ? 1 : 2)
      for (let slot = 0; slot < 16; slot += step) {
        if (isRollBar && slot >= trapRollPlan.slotStart && slot < rollEnd) continue
        if (isFillBar && trapRollPlan.burst64 && slot === 15) continue
        if (rests(slot)) continue
        const vel = openSet.has(slot)
          ? OPEN_HAT_VELOCITY
          : (0.72 * style.hatAccent[slot % 4])
        emitHat(slot, vel)
      }
      if (isRollBar && !(cutFill && trapRollPlan.slotStart >= 12)) {
        const spanSlots = rollEnd - trapRollPlan.slotStart
        const count = trapRollPlan.subdiv
        for (let k = 0; k < count; k++) {
          const pos = trapRollPlan.slotStart + (spanSlots * k) / count
          const rampVel = 0.4 + (0.4 * k) / Math.max(1, count - 1)
          emitHat(pos, rampVel)
        }
      }
      if (isFillBar && trapRollPlan.burst64 && !cutFill) {
        for (let k = 0; k < 4; k++) {
          emitHat(15 + k * 0.25, 0.45 + k * 0.11)
        }
      }
      break
    }
    case 'drillSkip': {
      // 12 8th-note triplets per bar (each step = 16/12 = 4/3 of a 16th slot)
      const patternA = [1, 0, 1, 1, 0, 1, 1, 0, 1, 0, 1, 1]
      const patternB = [1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1]
      const pat = written ? [...written].map((c) => (c === '.' ? 0 : 1)) : bar % 2 === 0 ? patternA : patternB
      for (let idx = 0; idx < 12; idx++) {
        if (!pat[idx]) continue
        const slotFloat = (idx * 16) / 12
        const nearest16 = Math.round(slotFloat)
        // Leave the beat-3 snare (slot 8) clear
        if (snareSet.has(nearest16) && Math.abs(slotFloat - nearest16) < 0.35) continue
        const accent = style.hatAccent[idx % 4]
        emitHat(slotFloat, 0.62 * accent)
      }
      break
    }
    case 'sparse': {
      const step = ctx.density < 0.5 ? 4 : written ? 1 : 2
      for (let slot = 0; slot < 16; slot += step) {
        if (rests(slot)) continue
        emitHat(slot, openSet.has(slot) ? OPEN_HAT_VELOCITY : 0.48 * style.hatAccent[slot % 4])
      }
      break
    }
  }
}

export function buildFreeplayDrumHits(ctx: FreeplayContext): DrumHit[] {
  const style = getRapStyle(ctx.subGenre)
  if (style) {
    const hits: DrumHit[] = []
    // Committed 16th pickups for eighthsSwung16 (1-2 from [7, 15, 11])
    const pickupCandidates = [7, 15, 11]
    const pickupCount = ctx.density >= 0.55 ? 2 : 1
    const startIdx = Math.floor(ctx.rng() * pickupCandidates.length)
    const committedSwungPickups: number[] = []
    for (let i = 0; i < pickupCount; i++) {
      committedSwungPickups.push(pickupCandidates[(startIdx + i) % pickupCandidates.length])
    }

    // Committed trap roll plan per section
    const rollStarts = style.rollStarts ?? [6, 14, 11]
    const trapRollPlan = {
      slotStart: rollStarts[Math.floor(ctx.rng() * rollStarts.length)],
      subdiv: (ctx.rng() < 0.5 ? 4 : 3) as 3 | 4,
      burst64: ctx.energy >= 0.65 && ctx.rng() < 0.5,
    }

    // Only snare-run and cut fills suit rap (Step 2)
    const rapFills: Array<'snare-run' | 'cut'> = ['snare-run', 'cut']
    const fillType = rapFills[Math.floor(ctx.rng() * rapFills.length)]

    for (let bar = 0; bar < ctx.bars; bar++) {
      const isFillBar = bar === ctx.bars - 1
      const cutFill = isFillBar && ctx.energy >= 0.3 && fillType === 'cut'
      const barKicks = bar % 2 === 0 ? style.kicksA : style.kicksB
      const barSnares = snaresIn(style, bar)

      // 1) Exact authored kicks & snares (Rule 1: backbone anchors are ALWAYS present!)
      for (const s of barKicks) {
        push(hits, K, bar, s, 0.95, ctx.swing, ctx.rng, style, 'kick')
      }
      for (const s of barSnares) {
        push(hits, S, bar, s, 0.9, ctx.swing, ctx.rng, style, 'snare')
        if (style.clapLayer) {
          // Layer a clap on every snare (~6 dB under snare → ~0.45 velocity on Perc)
          push(hits, P, bar, s, 0.45, ctx.swing, ctx.rng, style, 'snare')
        }
      }

      // 2) Style-specific HatEngine
      buildRapHatsForBar(hits, style, bar, isFillBar, cutFill, ctx, committedSwungPickups, trapRollPlan)

      // 3) Ghost snares ONLY on style.ghostSnares at velocity 0.15–0.25 (suppressed on low-energy intros so intros stay clean)
      if (ctx.energy >= 0.3) {
        for (const gs of style.ghostSnares) {
          if (cutFill && gs >= 12) continue
          if (barKicks.includes(gs) || barSnares.includes(gs)) continue
          if (ctx.rng() < 0.65) {
            const gVel = 0.15 + ctx.rng() * 0.10
            const microShift = pocketShiftSec(style, 'snare', ctx.rng)
            hits.push({
              instrument: S,
              time: swungTime(bar, gs, ctx.swing),
              velocity: Number(gVel.toFixed(3)),
              ...(microShift !== undefined ? { microShift } : {}),
            })
          }
        }
      }

      for (let slot = 0; style.percBar && ctx.energy >= 0.3 && slot < 16; slot++) {
        if (style.percBar[slot] === 'x' && !(cutFill && slot >= 12)) push(hits, P, bar, slot, 0.42, ctx.swing, ctx.rng, style)
      }

      // 4) Rap turnaround fill on bar 4 (snare-run or cut)
      if (isFillBar && ctx.energy >= 0.3) {
        if (fillType === 'snare-run') {
          const fillSlots = [13, 14, 15]
          fillSlots.forEach((s, i) => {
            if (!barSnares.includes(s)) {
              push(hits, S, bar, s, 0.52 + i * 0.14, ctx.swing, ctx.rng, style, 'snare')
            }
          })
        } else {
          // cut fill: hats muted on slots 12..15, one snare pickup on 14
          if (!barSnares.includes(14)) {
            push(hits, S, bar, 14, 0.6, ctx.swing, ctx.rng, style, 'snare')
          }
        }
      }
    }

    return hits
  }

  const skeleton = skeletonFor(ctx.subGenre)
  const hits: DrumHit[] = []

  // Slots forbidden for improvised additions: the backbone (both bar variants)
  // and its neighbours.
  const protectedSlots = new Set<number>()
  for (const s of [...skeleton.kicks, ...skeleton.kicksB, ...skeleton.snares]) {
    protectedSlots.add(s); protectedSlots.add(s - 1); protectedSlots.add(s + 1)
  }

  // The skeleton IS the groove (fire-beats 2026-07-11): random extra kicks,
  // ghost snares and 16th hat infill buried the backbone, so they stay gone.
  //
  // COHESION (2026-07-12): but the drums must still ACCENT the song cell — the
  // one idea the whole band is playing. These are not random extra kicks; they
  // are the drums stating the section's rhythm. Max 2, never on a quarter note
  // (a beat-3 kick turns boom-bap into house), never near the skeleton's own
  // hits. That keeps the pocket locked while making the kick agree with what the
  // bass is landing on and the chords are answering.
  const cell = getSongCell(ctx.sectionName, ctx.subGenre)
  const kickMotif: number[] = cell.accents
    .filter(s => s !== 0 && s % 4 !== 0 && !protectedSlots.has(s))
    .slice(0, 2)
  // A closed-hat infill is a phrase-level decision, not a per-bar coin flip.
  // Start from the shared song cell so hats reinforce the same rhythmic idea as
  // the bass/chords, then fall back to a safe off-grid slot when the cell's
  // accents all coincide with protected kick/snare territory.
  const infillCount = ctx.density >= 0.78 ? 2 : ctx.density >= 0.48 ? 1 : 0
  const hatInfill = new Set<number>(
    cell.slots.filter(s => s % 2 === 1 && !protectedSlots.has(s)).slice(0, infillCount),
  )
  if (hatInfill.size < infillCount) {
    for (const slot of [3, 15, 1, 13, 5, 11, 7, 9]) {
      if (hatInfill.size >= infillCount) break
      if (!protectedSlots.has(slot)) hatInfill.add(slot)
    }
  }

  // 0-2 open-hat accents per bar, drawn once per phrase so the placement is an
  // idea, not noise. Kept off slots where the closed 8th grid would double them.
  const openHatSlots = OPEN_HAT_CANDIDATES
    .filter(() => ctx.rng() < 0.25 + ctx.density * 0.35)
    .slice(0, 2)

  // Pick this phrase's fill flavour up front so the hat loop can honour a
  // "cut" fill (silence IS the fill) by leaving the last beat empty.
  const fillType: FillType = FILL_TYPES[Math.floor(ctx.rng() * FILL_TYPES.length)]

  for (let bar = 0; bar < ctx.bars; bar++) {
    const isFillBar = bar === ctx.bars - 1
    const cutFill = isFillBar && ctx.energy >= 0.3 && fillType === 'cut'
    const barKicks = bar % 2 === 0 ? skeleton.kicks : skeleton.kicksB

    // 1) Skeleton (immutable, loud) — bar A / bar B kick call-and-response
    for (const s of barKicks) push(hits, K, bar, s, 0.95, ctx.swing, ctx.rng)
    for (const s of skeleton.snares) push(hits, S, bar, s, 0.9, ctx.swing, ctx.rng)

    // 2) Improvised extra kicks (quieter than the backbone)
    for (const s of kickMotif) {
      if (ctx.rng() < 0.8) push(hits, K, bar, s, 0.6, ctx.swing, ctx.rng)
    }

    // 3) Hats: 8ths always (open-hat accents on chosen "ands"); 16th infill
    //    from the committed motif; occasional roll replaces the last 8th of
    //    odd bars at high energy.
    for (let slot = 0; slot < 16; slot++) {
      if (cutFill && slot >= 12) continue // fill = silence, let the beat breathe
      const isEighth = slot % 2 === 0
      const rollZone = slot >= 14 && isFillBar && ctx.energy > 0.6
      if (rollZone) continue // handled below
      if (isEighth) {
        if (openHatSlots.includes(slot)) {
          push(hits, H, bar, slot, OPEN_HAT_VELOCITY, ctx.swing, ctx.rng)
        } else {
          const accent = slot % 4 === 0 ? 0.48 : 0.35
          push(hits, H, bar, slot, accent, ctx.swing, ctx.rng)
        }
      } else if (hatInfill.has(slot)) {
        // LOCK (2026-07-11 fire-beats cohesion): the committed infill plays
        // EVERY bar, deterministically — no per-bar coin flip. The AI listen
        // heard "busy, wandering hats that never lock into a groove"; the
        // rng gate made the committed figure flicker bar-to-bar so the pattern
        // never repeated. An instrumental beat's hats are a REPEATING loop.
        // The random off-motif sparkle is dropped for the same reason.
        push(hits, H, bar, slot, 0.24, ctx.swing, ctx.rng)
      }
    }
    // Roll only on the phrase's fill bar now (was every odd bar, 70% of the
    // time) — "too many drums / so fast": the 32nd roll is the fastest element,
    // so it becomes a deliberate once-per-phrase fill instead of constant chatter.
    if (isFillBar && ctx.energy > 0.6 && !cutFill) {
      // 32nd hat roll across the last two 16ths (slots 14-15 as 4 hits)
      for (let i = 0; i < 4; i++) {
        hits.push({
          instrument: H,
          time: `${bar}:3:${(2 + i * 0.5).toFixed(2)}`,
          velocity: jitterVel(0.3 + i * 0.08, ctx.rng),
        })
      }
    }

    // 4) Ghost snares (feel, not backbeat — velocity stays under 0.3)
    for (const s of [3, 7, 11]) {
      if (!protectedSlots.has(s) && ctx.rng() < ctx.density * 0.35) {
        push(hits, S, bar, s, 0.2, ctx.swing, ctx.rng)
      }
    }

    // 5) Fill: last beat of bar 4, flavour rotates per phrase, intensity from energy
    if (isFillBar && ctx.energy >= 0.3) {
      const hot = ctx.energy > 0.7
      switch (fillType) {
        case 'snare-run': {
          const fillSlots = hot ? [12, 13, 14, 15] : [13, 14, 15]
          fillSlots.forEach((s, i) => push(hits, S, bar, s, 0.5 + i * 0.12, ctx.swing, ctx.rng))
          break
        }
        case 'kick-stutter': {
          push(hits, K, bar, 12, 0.75, ctx.swing, ctx.rng)
          push(hits, K, bar, 14, 0.55, ctx.swing, ctx.rng)
          push(hits, S, bar, 15, hot ? 0.7 : 0.55, ctx.swing, ctx.rng)
          break
        }
        case 'cut': {
          // Hats already muted for slots 12-15 above; one lone snare marks the gap.
          push(hits, S, bar, 14, 0.6, ctx.swing, ctx.rng)
          break
        }
        case 'perc-run': {
          const fillSlots = hot ? [12, 13, 14, 15] : [13, 14, 15]
          fillSlots.forEach((s, i) => push(hits, P, bar, s, 0.45 + i * 0.1, ctx.swing, ctx.rng))
          break
        }
      }
    }
  }

  return hits
}
