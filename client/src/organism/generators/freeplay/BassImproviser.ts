// Freeplay bass: improvise a 4-bar line from the LIVE chord's tones, anchored
// to the kick. The conductor informs (root, intervals, swing); this writes notes.

import type { ScheduledNote } from '../types'
import type { FreeplayContext } from './types'
import { midiToNote, swungTime, jitterVel, sectionKind, SectionKind, mulberry32, getSessionSalt } from './utils'
import { getSongCell } from './songCell'
import { bassVelocityForJob, slotsToDur } from './score'
import { getBassMove, getRapStyle, snareSlots, type RapStyle } from '../rap/rapStyles'

/** Same register rule as BassGenerator.bassRootFromMidi (33..48, pitch class kept). */
function clampToBassRegister(midi: number): number {
  let m = midi
  while (m > 48) m -= 12
  while (m < 33) m += 12
  return m
}

const SUSTAINED_SUBGENRES = new Set(['trap', 'drill', 'phonk', 'dirty-south'])
const WALKING_SUBGENRES = new Set(['jazz', 'classical', 'funk', 'gospel', 'boom-bap', 'lo-fi'])
const HOUSE_SUBGENRES = new Set(['house', 'dnb', 'techno', 'edm'])
const POP_SUBGENRES = new Set(['pop', 'r&b-soul', 'soul', 'k-pop', 'j-pop', 'afrobeat', 'reggaeton'])
// SectionKind + sectionKind now live in ./utils (shared with the other improvisers).

/** Chromatic leading tone into `nextRoot`, approached from the direction of
 *  travel. Falls back to the other side if the preferred tone leaves the bass
 *  register — an octave-displaced approach loses the semitone pull. */
function approachTone(nextRoot: number, ascending: boolean): number {
  const preferred = ascending ? nextRoot - 1 : nextRoot + 1
  if (preferred >= 33 && preferred <= 48) return preferred
  const other = ascending ? nextRoot + 1 : nextRoot - 1
  if (other >= 33 && other <= 48) return other
  return clampToBassRegister(preferred)
}

/**
 * The bass HITS while the harmony holds, and WALKS when it moves.
 *
 * A bassline exists to CONNECT chord changes. When the chord sits still, a
 * walking line has nothing to connect and just sounds busy (the old motif bass
 * walked constantly — WebEar heard "very active plucky bass … Tech House").
 * When the chord moves, the bass earns its motion by leading the ear into the
 * new root. The orchestrator advances the Conductor's chord on the last bar of
 * the phrase, so bars 0..n-2 always hold and only the final bar can move.
 *
 * The two idioms differ by genre:
 *  - sustained (trap/drill/phonk): hold the 808, then GLIDE into the next root.
 *    The mono 808's portamento turns the late onset into the classic trap slide.
 *  - everything else (boom-bap/lo-fi/jazzy): a walking line through the chord's
 *    real tones into a chromatic approach on beat 4.
 */
function bassPocketShiftSec(style: RapStyle, rng: () => number): number {
  const baseMs = style.pocketMs.bass ?? 0
  const jitMs = style.jitterMs > 0 ? (rng() * 2 - 1) * style.jitterMs : 0
  return (baseMs + jitMs) / 1000
}

function kicksInBarForRap(ctx: FreeplayContext, bar: number, style: RapStyle, kind: SectionKind): number[] {
  const fromCtx: number[] = []
  for (const abs of ctx.kickTimes16ths) {
    if (Math.floor(abs / 16) === bar) {
      fromCtx.push(((Math.floor(abs) % 16) + 16) % 16)
    }
  }
  const own = style.bassBars?.[bar % 2]
  const raw = own ? [...own] : fromCtx.length > 0
    ? [...new Set(fromCtx)].sort((a, b) => a - b)
    : [...(bar % 2 === 0 ? style.kicksA : style.kicksB)].sort((a, b) => a - b)

  // Keep intro / breakdown spacious while still 100% kick-locked (subset of kicks)
  if (kind === 'intro' || kind === 'breakdown') {
    return raw.slice(0, 1)
  }
  return raw
}

/** Shortest written length that covers a gap; the next hit cuts the rest. */
function heldDur(slots: number): string {
  return [[2, '8n'], [3, '8n.'], [4, '4n'], [6, '4n.'], [8, '2n'], [12, '2n.']]
    .find(([size]) => (size as number) >= slots)?.[1] as string ?? '1m'
}

/** The 16th where a held 808 starts sliding home, in every answer bar. */
const HOME_SLIDE_SLOT = 14

/** Where the 808 slides at the end of the answer bar, in semitones from the
 *  root: onto the next chord's root when the harmony moves, otherwise up to the
 *  chord's fifth or the octave and back down on the 1. Always a chord root,
 *  fifth or octave, so always in key. The choice belongs to the section. */
function homeSlide(ctx: FreeplayContext, root: number, nextRoot: number): number {
  const up = ((nextRoot - root) % 12 + 12) % 12
  if (up !== 0) return up > 7 ? up - 12 : up
  const hasFifth = ctx.chordIntervals.includes(7)
  return hasFifth && mulberry32(ctx.motifSeed + getSessionSalt() * 17)() < 0.5 ? 7 : 12
}

/** One note of the bar leaves the root, always for a note of the chord, and always
 *  the same one all beat. Semitones up, or 0 to stay. */
function bassStep(ctx: FreeplayContext, root: number, bar: number, idx: number, count: number): number {
  const answer = bar % 2 === 1 || ctx.bars === 1
  const last = idx === count - 1
  const move = getBassMove()
  if (idx === 0 || move === 0) return 0
  const fifth = ctx.chordIntervals.includes(7) ? 7 : 0
  const third = ctx.chordIntervals.find((i) => i === 3 || i === 4) ?? 0
  const octave = root + 12 <= 52 ? 12 : 0
  if (move === 1) return answer && last ? fifth : 0
  if (move === 2) return answer && idx === 1 ? octave || fifth : 0
  if (move === 3) return last ? (answer ? octave || fifth : fifth) : 0
  if (move === 4) return answer && last ? third : 0
  return idx % 2 === 1 ? octave || fifth : 0
}

function buildRapBassNotes(ctx: FreeplayContext, style: RapStyle): ScheduledNote[] {
  const root = clampToBassRegister(ctx.rootMidi)
  const nextRoot = ctx.nextRootMidi === undefined ? root : clampToBassRegister(ctx.nextRootMidi)
  const harmonyMoves = nextRoot !== root
  const ascending = nextRoot > root
  const kind = sectionKind(ctx.sectionName)
  const seventh = ctx.chordIntervals.includes(11) && !ctx.chordIntervals.includes(10) ? 11 : 10
  const slides = style.glideMs > 0 && (style.bass === 'kick808' || style.bass === 'drillSlide')
  const home = slides ? homeSlide(ctx, root, nextRoot) : 0
  const notes: ScheduledNote[] = []

  // Collect per-bar kick slots first so legato durations can look ahead to the next bar's downbeat
  const barKicks: number[][] = []
  for (let bar = 0; bar < ctx.bars; bar++) {
    barKicks.push(kicksInBarForRap(ctx, bar, style, kind))
  }

  for (let bar = 0; bar < ctx.bars; bar++) {
    const isFinalBar = bar === ctx.bars - 1
    const kicks = barKicks[bar]
    const nextBarFirstKick = bar + 1 < ctx.bars ? (barKicks[bar + 1][0] ?? 0) : 0
    const snareSet = snareSlots(style)

    kicks.forEach((slot, idx) => {
      const isLastKickInPhrase = isFinalBar && idx === kicks.length - 1
      const nextSlotAbs = idx + 1 < kicks.length
        ? bar * 16 + kicks[idx + 1]
        : (bar + 1) * 16 + nextBarFirstKick
      const gapSlots = Math.max(1, nextSlotAbs - (bar * 16 + slot))

      // Pitch selection: root by default. On the last kick before a chord change,
      // play nextRoot (808 styles) or an approach tone (boom-bap / aftermath / lo-fi / g-funk).
      let pitchMidi = root
      // Only a late kick may lean into the next chord. A sparse section keeps one
      // kick per bar, and that one would drag the next root across the whole bar.
      let legato = false
      const slidesHome = slides && bar % 2 === 1 && idx === kicks.length - 1
      if (slides) {
        if (slidesHome && slot > HOME_SLIDE_SLOT - 2 && idx > 0) {
          // Too late in the bar to hold and bend: slide INTO this hit instead.
          pitchMidi = root + home
          legato = true
        } else if (style.bass === 'drillSlide' && bar % 2 === 1 && idx === 1 && !slidesHome && ctx.chordIntervals.includes(7)) {
          // Drill's mid-bar move: the first note slides up to the fifth.
          pitchMidi = root + 7
          legato = true
        }
      } else if (isLastKickInPhrase && harmonyMoves && slot >= 10) {
        const is808Style = style.bass === 'kick808' || style.bass === 'drillSlide' || style.bass === 'kickStutter'
        pitchMidi = is808Style ? nextRoot : approachTone(nextRoot, ascending)
      } else if (style.bass === 'kickStutter' && slot !== 0 && idx % 3 === 2) {
        pitchMidi = clampToBassRegister(root + 7)
      } else if (style.bass === 'kick808' && slot >= 10 && bar % 2 === 1 && idx === kicks.length - 1 && ctx.rng() < 0.35) {
        // Optional octave jump on one non-downbeat kick per 2 bars (kept same pitch class!)
        pitchMidi = Math.min(52, root + 12)
      }

      // From set 4 the line has one move of its own; the slides above keep theirs.
      if (pitchMidi === root && !slidesHome) {
        const step = bassStep(ctx, root, bar, idx, kicks.length)
        // A sliding 808 only steps inside the bar, where the next hit brings it back.
        if (step !== 0 && (!slides || idx < kicks.length - 1)) {
          pitchMidi = root + step
          if (slides) legato = true
        }
      }

      let duration = '8n'
      let slideSemitones: number | undefined
      let slideAt16ths: number | undefined
      if (style.bass === 'kickShort') {
        const shortSlots = Math.max(1, Math.min(4, Math.round(gapSlots * 0.7)))
        duration = slotsToDur(shortSlots)
      } else if (slides) {
        duration = heldDur(gapSlots)
        if (slidesHome && !legato) {
          slideSemitones = home
          slideAt16ths = HOME_SLIDE_SLOT - slot
        }
      } else if (style.bass === 'kick808' || style.bass === 'drillSlide') {
        // Legato 808: runs to the next kick, floored at an eighth ('8n') and simplified to standard sustained values ('8n' / '4n' / '2n' / '1m')
        duration = gapSlots >= 12 ? '1m' : gapSlots >= 6 ? '2n' : gapSlots >= 3 ? '4n' : '8n'
      } else if (style.bass === 'gfunkMelodic') {
        duration = slotsToDur(Math.max(1, Math.min(4, Math.round(gapSlots * 0.75))))
      } else if (style.bass === 'kickStutter') {
        duration = gapSlots >= 3 ? '8n' : '16n'
      }

      notes.push({
        pitch: midiToNote(pitchMidi),
        duration,
        velocity: bassVelocityForJob({
          slot,
          bar,
          bars: ctx.bars,
          kickSlots: ctx.kickTimes16ths,
          leadBusy: ctx.leadBusy16ths,
          energy: ctx.energy,
          isResolution: isLastKickInPhrase,
        }),
        time: swungTime(bar, slot, ctx.swing),
        microShift: bassPocketShiftSec(style, ctx.rng),
        ...(style.glideMs > 0 ? { glideMs: style.glideMs } : {}),
        ...(slideSemitones !== undefined ? { slideSemitones, slideAt16ths } : {}),
        ...(legato ? { legato } : {}),
      })
    })

    // G-funk melodic pickups: up to 2 short 16th pops per bar in kick gaps (slots 3, 11, 14, or 15), never on 4 or 12
    if (style.bass === 'gfunkMelodic' && kind !== 'intro' && kind !== 'breakdown') {
      const kickSet = new Set(kicks)
      const pickupPool = [3, 11, 14, 15].filter(s => !kickSet.has(s) && !snareSet.has(s) && s !== 4 && s !== 12)
      const maxPickups = ctx.density >= 0.55 ? 2 : 1
      const chosen = pickupPool.filter(() => ctx.rng() < 0.65).slice(0, maxPickups)
      for (const pSlot of chosen) {
        // Octave pop or chord seventh (stays strictly a chord tone when 7th is in chordIntervals)
        const hasSeventh = ctx.chordIntervals.includes(seventh)
        const popMidi = hasSeventh && ctx.rng() < 0.45
          ? clampToBassRegister(root + seventh)
          : Math.min(52, root + 12)
        notes.push({
          pitch: midiToNote(popMidi),
          duration: '16n',
          velocity: jitterVel(0.58, ctx.rng),
          time: swungTime(bar, pSlot, ctx.swing),
          microShift: bassPocketShiftSec(style, ctx.rng),
          ...(style.glideMs > 0 ? { glideMs: style.glideMs } : {}),
        })
      }
    }
  }

  return notes.sort((a, b) => {
    const [ba, bea, sa] = a.time.split(':').map(parseFloat)
    const [bb, beb, sb] = b.time.split(':').map(parseFloat)
    return (ba * 16 + bea * 4 + sa) - (bb * 16 + beb * 4 + sb)
  })
}

export function buildFreeplayBassNotes(ctx: FreeplayContext): ScheduledNote[] {
  const rapStyle = getRapStyle(ctx.subGenre)
  if (rapStyle) {
    return buildRapBassNotes(ctx, rapStyle)
  }
  const root = clampToBassRegister(ctx.rootMidi)
  const kind = sectionKind(ctx.sectionName)
  const sustained = SUSTAINED_SUBGENRES.has(ctx.subGenre)
  const walking = WALKING_SUBGENRES.has(ctx.subGenre)
  const house = HOUSE_SUBGENRES.has(ctx.subGenre)
  const pop = POP_SUBGENRES.has(ctx.subGenre)
  const notes: ScheduledNote[] = []

  const nextRoot = ctx.nextRootMidi === undefined ? root : clampToBassRegister(ctx.nextRootMidi)
  const harmonyMoves = nextRoot !== root
  const ascending = nextRoot > root

  // A walking genre only WALKS when there is somewhere to walk to. This is the
  // contract stated on FreeplayContext.nextRootMidi: "Same as rootMidi (or absent)
  // = the harmony is holding, so there is nothing for a bassline to connect — the
  // bass hits instead of walking."
  //
  // Without this, boom-bap/jazz/funk/gospel/lo-fi took the walking pattern
  // ([0,4,8,12], four notes a bar, root-fifth-third-fifth) even over a static
  // chord: busy movement going nowhere, sitting in the low end where it crowds
  // the vocal. Falling back to the simple pattern makes a held chord read as an
  // anchor instead of an unresolved run.
  //
  // House is deliberately NOT included — four-on-the-floor pumping is the point of
  // house bass and should keep pumping whether the harmony moves or not.
  const walkingActive = walking && harmonyMoves

  // ── Genre-specific hit patterns ───────────────────────────────────
  const hitPatterns: Record<SectionKind, number[]> = house ? {
    intro:      [0, 8],
    // Build = the section's pattern, kept steady. House already pumps every beat;
    // the lift comes from the rest of the band, not from a busier bass.
    build:      [0, 4, 8, 12],
    verse:      [0, 4, 8, 12],     // four-on-the-floor pumping
    hook:       [0, 4, 8, 12],
    drop:       [0, 4, 8, 12],
    breakdown:  [0, 8],
    bridge:     [0, 4, 8, 12],
  } : walkingActive ? {
    intro:      [0],
    build:      [0, 4, 8, 12],     // keep walking into the drop
    verse:      [0, 4, 8, 12],     // walking — every beat
    hook:       [0, 4, 8, 12],
    drop:       [0, 4, 8, 12],
    breakdown:  [0, 8],
    bridge:     [0, 4, 8, 12],
  } : pop ? {
    intro:      [0],
    build:      [0, 6, 12],        // denser than the verse, short of the hook
    verse:      [0, 8],            // simple root-fifth
    hook:       [0, 6, 12],
    drop:       [0, 8],
    breakdown:  [0],
    bridge:     [0, 8],
  } : {
    intro:      [0],
    build:      [0, 6, 12],        // denser than the verse, short of the hook
    verse:      [0, 8],
    hook:       [0, 6, 12],
    drop:       [0, 8],
    breakdown:  [0],
    bridge:     [0, 8],
  }

  // Real chord quality — the setBassChordQuality lesson: never assume minor.
  // Declared BEFORE hitContour on purpose: it used to live below, so the walking
  // contour couldn't reach it and hardcoded 5 instead (see below).
  const third = ctx.chordIntervals.includes(4) && !ctx.chordIntervals.includes(3) ? 4 : 3

  const hitContour: number[] = house
    ? [0, 12, 0, 12]               // root, octave, root, octave — pumping
    : walkingActive
      // root, fifth, THIRD, fifth. This was hardcoded [0, 7, 5, 7] — but 5
      // semitones is a FOURTH, not a third (minor 3rd = 3, major 3rd = 4), so
      // every walking line put an F over a C chord: a non-chord tone that only
      // makes sense as a passing note and just clashes when held. Use the chord's
      // real third, same as the walk below already does.
      ? [0, 7, third, 7]
      : kind === 'hook'
        ? [0, 7, 0]
        : kind === 'drop'
          ? [0, 12]
          : [0, 0]

  // COHESION — land on the SONG CELL, not on a pattern of our own invention.
  // The fixed patterns above ignored what every other player was doing, which is
  // a large part of why the band had no cohesion. Keep the downbeat (the bass
  // must anchor), then take the rest of this section's onsets FROM the shared
  // idea, capped at the section's onset budget so the bass still breathes.
  const cell = getSongCell(ctx.sectionName, ctx.subGenre)
  const budget = hitPatterns[kind].length
  const fromCell = cell.slots.filter(s => s !== 0).slice(0, Math.max(0, budget - 1))
  const hitSlots = [0, ...fromCell].sort((a, b) => a - b)

  for (let bar = 0; bar < ctx.bars; bar++) {
    const isFinalBar = bar === ctx.bars - 1

    // ── LINE: the chord changes at this bar's end — walk into it ────
    if (isFinalBar && harmonyMoves) {
      if (sustained) {
        notes.push({
          pitch: midiToNote(root),
          duration: '2n',
          velocity: jitterVel(0.9, ctx.rng),
          time: swungTime(bar, 0, ctx.swing),
        })
        notes.push({
          pitch: midiToNote(nextRoot),
          duration: '8n',
          velocity: jitterVel(0.7, ctx.rng),
          time: swungTime(bar, 14, ctx.swing),
        })
      } else if (walking) {
        // Classical/jazz walking: stepwise approach with passing tones
        const stepDir = ascending ? 2 : -2
        const steps = [
          { slot: 0,  midi: root },
          { slot: 4,  midi: clampToBassRegister(root + stepDir) },
          { slot: 8,  midi: clampToBassRegister(root + stepDir * 2) },
          { slot: 12, midi: approachTone(nextRoot, ascending) },
        ]
        for (const { slot, midi } of steps) {
          notes.push({
            pitch: midiToNote(midi),
            duration: '4n',
            velocity: jitterVel(slot === 0 ? 0.85 : 0.65, ctx.rng),
            time: swungTime(bar, slot, ctx.swing),
          })
        }
      } else if (house) {
        // House/DnB: octave pump into the change
        notes.push({
          pitch: midiToNote(root),
          duration: '8n',
          velocity: jitterVel(0.9, ctx.rng),
          time: swungTime(bar, 0, ctx.swing),
        })
        notes.push({
          pitch: midiToNote(clampToBassRegister(root + 12)),
          duration: '8n',
          velocity: jitterVel(0.8, ctx.rng),
          time: swungTime(bar, 4, ctx.swing),
        })
        notes.push({
          pitch: midiToNote(root),
          duration: '8n',
          velocity: jitterVel(0.85, ctx.rng),
          time: swungTime(bar, 8, ctx.swing),
        })
        notes.push({
          pitch: midiToNote(nextRoot),
          duration: '8n',
          velocity: jitterVel(0.75, ctx.rng),
          time: swungTime(bar, 12, ctx.swing),
        })
      } else {
        const steps = [
          { slot: 0,  midi: root },
          { slot: 4,  midi: clampToBassRegister(root + 7) },
          { slot: 8,  midi: clampToBassRegister(root + third) },
          { slot: 12, midi: approachTone(nextRoot, ascending) },
        ]
        for (const { slot, midi } of steps) {
          notes.push({
            pitch: midiToNote(midi),
            duration: '4n',
            velocity: jitterVel(slot === 0 ? 0.9 : 0.7, ctx.rng),
            time: swungTime(bar, slot, ctx.swing),
          })
        }
      }
      continue
    }

    // Harmony holding. On the final bar of a static phrase, drop the last beat
    // so the loop turnaround breathes and the return downbeat lands harder.
    const barSlots = isFinalBar ? hitSlots.filter(s => s < 12) : hitSlots

    barSlots.forEach((slot, i) => {
      const isDownbeat = slot === 0
      const pitchMidi = clampToBassRegister(root + (hitContour[i] ?? 0))

      // Duration: sustain through to the next onset (or the end of the bar).
      const gap = (barSlots[i + 1] ?? 16) - slot
      const dur = sustained
        ? (gap >= 8 ? '2n' : gap >= 4 ? '4n' : '8n')
        : (gap >= 4 ? '4n' : gap >= 2 ? '8n' : '16n')

      // Velocity is DERIVED from the note's job, not rolled. bassVelocityForJob
      // weighs the downbeat anchor, whether it lands with the kick, whether the
      // lead is busy in this slot (so the bass makes room without any live
      // ducking), the section energy, and how far into the phrase we are. Same
      // position always gives the same weight, so a locked section still repeats
      // byte-identically — the variety comes from POSITION, not from dice.
      notes.push({
        pitch: midiToNote(pitchMidi),
        duration: dur,
        velocity: bassVelocityForJob({
          slot, bar, bars: ctx.bars,
          kickSlots: ctx.kickTimes16ths,
          leadBusy: ctx.leadBusy16ths,
          energy: ctx.energy,
          isResolution: isFinalBar && i === barSlots.length - 1,
        }),
        time: swungTime(bar, slot, ctx.swing),
      })
    })

    // ── TURNAROUND PICKUP: make the loop turn OVER instead of restarting ──
    // The filter above already clears slots 12-15 of the final bar so the
    // turnaround breathes. On 808 genres, fill the last 16th of that gap with the
    // fifth BELOW the root. Two things follow from one note:
    //   * portamento is live on these behaviours (Slide808 0.12 / Phonk 0.08), so
    //     the synth GLIDES from it up into the returning downbeat — the "hits and
    //     holds and then something slides" move, now caused by the phrase turning
    //     over rather than only by a chord change.
    //   * with portamento off it is still just a tasteful pickup, so this cannot
    //     sound broken on a voice that does not glide.
    // Deliberately the fifth (root - 5 is the same pitch class as root + 7), NOT a
    // chromatic approach tone: a leading tone resolves into a NEW root, and here we
    // are returning to the SAME one — it would clash, and it would break the
    // chord-tone invariant.
    // Two guards, both learned from tests that caught this addition:
    //   * barSlots.length < 3 — the bass has a hard onset cap so it LEAVES ROOM
    //     (that space is where the vocal sits). A turnaround flourish must never be
    //     the note that crowds the bar.
    //   * not on a drop — there the 808 is meant to SUSTAIN, and a short 16th
    //     pickup is the opposite gesture. A drop lands by holding, not by fidgeting.
    if (isFinalBar && sustained && kind !== 'drop' && barSlots.length < 3) {
      notes.push({
        pitch: midiToNote(clampToBassRegister(root - 5)),
        duration: '16n',
        velocity: jitterVel(0.55, ctx.rng),   // under the downbeat it feeds
        time: swungTime(bar, 15, ctx.swing),
      })
    }
  }

  return notes
}
