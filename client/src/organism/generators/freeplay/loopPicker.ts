// Make several loops, keep the best one (loop brief, 2026-12-23).
//
// A rap beat is a pure function of the session salt, so choosing a beat is
// choosing a number: write the four bars each candidate would play, score them
// (loopScore.ts), and start the band on the winner. Notes only, no audio, so
// it runs before the first sound. The salt is still drawn at random, so every
// start is a new beat; it is just never the weakest of the bunch. Kicks and
// chords have only a handful of versions each, so those skip the last few used.
import { buildFreeplayBassNotes } from './BassImproviser'
import { buildFreeplayMelodyNotes } from './MelodyImproviser'
import { scoreLoop, type LoopNote, type LoopSketch } from './loopScore'
import { durationToSixteenths, getSessionSalt, hashString, isSeedPinned, mulberry32, setSessionSalt } from './utils'
import { settleOnChord } from '../melody/chordFit'
import {
  chordIndex, chordsFor, chordsForTake, compTurnFor, feelIndex, feelsFor, getBeatSet, getRapStyle, getStyleTake, kickIndex, kicksFor,
  kicksForTake, setStyleTake, tuneShapeFor, tuneShapes, WAYS, wayFor,
} from '../rap/rapStyles'
import { rapCompHits } from './rapComp'
import { freshOnly, lastUsed, rememberUsed } from '../rap/recentBeats'
import type { ScheduledNote } from '../types'

/** Enough to skip the weak loops, few enough to stay unnoticeable at Wake. */
export const LOOP_CANDIDATES = 24
/** Any tune this close to the best is good enough: the score rules out weak
 *  loops, it does not get to have a favourite. */
const GOOD_ENOUGH = 0.06

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

function toLoopNote(n: ScheduledNote, atBar: number): LoopNote {
  const [bar, beat, sub] = n.time.split(':').map(Number)
  const [, name, octave] = /^([A-G]#?)(-?\d+)$/.exec(n.pitch) ?? ['', 'C', '4']
  return {
    at: (atBar + bar) * 16 + beat * 4 + Math.floor(sub),
    dur: durationToSixteenths(n.duration),
    midi: (Number(octave) + 1) * 12 + NAMES.indexOf(name),
  }
}

/** The four bars this salt would play in the verse, or null outside rap styles. */
export function sketchLoop(subGenre: string, salt: number, userScale?: readonly number[] | null): LoopSketch | null {
  const before = getSessionSalt()
  const takeBefore = getStyleTake()
  const setBefore = getBeatSet()
  setSessionSalt(salt)
  setStyleTake(salt)
  try {
    const style = getRapStyle(subGenre)
    if (!style) return null
    const scale = userScale?.length ? [...userScale] : style.scale
    // The same two-bar riff MelodyGenerator holds (see holdsRiff there).
    const riff = buildFreeplayMelodyNotes({
      rootMidi: 36, chordIntervals: [0, 3, 7], bars: 2, swing: 0, subGenre, energy: 0.7, density: 0.7,
      sectionName: 'verse', motifSeed: 0, kickTimes16ths: [], scaleIntervals: scale, keyPitchClass: 0,
      chordDegrees: [], preferredDegrees: [], octave: 5, length16ths: 32, behavior: 'lead',
      rng: mulberry32(hashString(`riff:${subGenre}`) + salt),
    })
    // Harmony as the Conductor picks it: a 7-note scale voices the chords.
    const chordScale = scale.length === 7 ? scale : style.scale
    const [degrees] = style.progressions
    const rootAt = (i: number) => 36 + chordScale[degrees[i % degrees.length] % 7]
    const bass: LoopNote[] = []
    const slides: number[] = []
    for (let bar = 0, i = 0; bar < 4; bar += style.barsPerChord, i++) {
      const seed = hashString(`bass:verse:0:${subGenre}`)
      for (const n of buildFreeplayBassNotes({
        rootMidi: rootAt(i), nextRootMidi: rootAt(i + 1), chordIntervals: [0, 3, 7], bars: style.barsPerChord, swing: 0,
        subGenre, energy: 0.7, density: 0.7, sectionName: 'verse', motifSeed: seed, kickTimes16ths: [], rng: mulberry32(seed + salt),
      })) {
        const note = toLoopNote(n, bar)
        bass.push(note)
        if (n.slideSemitones) slides.push(note.at + (n.slideAt16ths ?? 0))
      }
    }
    return {
      kicks: [0, 1, 2, 3].flatMap((b) => (b % 2 ? style.kicksB : style.kicksA).map((k) => b * 16 + k)),
      bass,
      // Notes that sit on a chord settle onto it, as MelodyGenerator.fitToChord does.
      lead: [0, 2].flatMap((b) => riff.map((n) => toLoopNote(n, b))).map((n) => {
        if (n.at % 4 !== 0 && n.dur < 2) return n
        const deg = degrees[Math.floor(n.at / 16 / style.barsPerChord) % degrees.length]
        return { ...n, midi: settleOnChord(n.midi, new Set([0, 2, 4].map((t) => chordScale[(deg + t) % 7]))) }
      }),
      slides,
    }
  } finally {
    setSessionSalt(before)
    setStyleTake(takeBefore, setBefore)
  }
}

/** The style as written, before this beat's kicks and chords are picked. */
function plainStyle(subGenre: string) {
  const before = getStyleTake()
  const setBefore = getBeatSet()
  setStyleTake(null)
  const style = getRapStyle(subGenre)
  setStyleTake(before, setBefore)
  return style
}

const text = (x: unknown) => JSON.stringify(x)

/** The chord rhythm a beat is built on. Two turns can come out as one rhythm, so
 *  new beats stay away from the rhythm, not the number. */
function compRhythm(subGenre: string, seed: number): string {
  const before = getStyleTake()
  const setBefore = getBeatSet()
  setStyleTake(seed)
  const style = getRapStyle(subGenre)
  setStyleTake(before, setBefore)
  if (!style) return ''
  return String(hashString(text(rapCompHits({ style, way: wayFor(seed, style), gesture: 'stabs', turn: compTurnFor(seed), seed: 0 })[0])))
}

const leadRhythm = (loop: LoopSketch): string => loop.lead.filter((n) => n.at < 32).map((n) => n.at).join()
/** 0 = no hit in common, 1 = the same rhythm. */
function alike(a: string, b: string): number {
  const [x, y] = [new Set(a.split(',')), new Set(b.split(','))]
  const both = [...x].filter((t) => y.has(t)).length
  return both / (x.size + y.size - both)
}

/** The band is playing this beat now: the next ones stay away from it. */
export function rememberBeat(subGenre: string): void {
  const style = plainStyle(subGenre)
  const seed = getStyleTake()
  if (!style || seed === null) return
  rememberUsed(`kicks:${style.label}`, text(kicksForTake(style, seed)))
  rememberUsed(`chords:${style.label}`, text(chordsForTake(style, seed)))
  rememberUsed(`comp:${style.label}`, compRhythm(subGenre, seed))
  rememberUsed(`tune:${style.label}`, tuneShapeFor(seed))
  rememberUsed('way', wayFor(seed, style))
  // For every artist together: going from one to the next should not bring the same lead.
  const loop = sketchLoop(subGenre, seed)
  if (loop?.lead.length) rememberUsed('lead', leadRhythm(loop))
  const feels = feelsFor(style)
  if (feels.length > 1) rememberUsed(`feel:${style.label}`, String(feelIndex(feels.length, seed)))
}

/** Move the session onto one of the best of several loops. A pinned seed stays put. */
export function pickBestLoop(subGenre: string, userScale?: readonly number[] | null, candidates = LOOP_CANDIDATES): number {
  const start = getSessionSalt()
  const style = plainStyle(subGenre)
  setStyleTake(start)
  if (isSeedPinned() || !style) return start
  const rng = mulberry32(start)
  const fresh = <T>(part: string, options: T[], avoid?: number) => {
    const ok = new Set(freshOnly(`${part}:${style.label}`, options, text, avoid))
    return options.map((o) => ok.has(o))
  }
  const kicks = fresh('kicks', kicksFor(style))
  const chords = fresh('chords', chordsFor(style))
  const feels = fresh('feel', feelsFor(style).map((_, i) => i), 2)
  // The phrasing is drawn first and the loops compete inside it. Scored against each
  // other, the shape the score likes best would win nearly every time.
  const shapes = freshOnly(`tune:${style.label}`, tuneShapes(), String, 5)
  const shape = shapes[Math.floor(rng() * shapes.length)]
  // Nor should the way it is played come straight back. Only ways this style has.
  const played = WAYS.filter((way) => Array.from({ length: 60 }, (_, i) => wayFor(i, style)).includes(way))
  const ways = new Set(freshOnly('way', played, String, 2))
  const draws = Array.from({ length: 40 }, () => wayFor(Math.floor(rng() * 0x7fffffff), style)).filter((w) => ways.has(w))
  const way = draws[0] ?? played[0]
  const lastComps = lastUsed(`comp:${style.label}`, 6)
  // A salt decides the whole beat, so skip the ones that land on something just played.
  const nextSalt = () => {
    for (let tries = 0; tries < 2000; tries++) {
      const salt = Math.floor(rng() * 0x7fffffff)
      if (kicks[kickIndex(kicks.length, salt)] && chords[chordIndex(chords.length, salt)]
        && wayFor(salt, style) === way && tuneShapeFor(salt) === shape
        && feels[feelIndex(feels.length, salt)]
        && !lastComps.includes(compRhythm(subGenre, salt))) return salt
    }
    return start
  }
  const lastLeads = lastUsed('lead', 4)
  const scored = Array.from({ length: candidates }, () => {
    const salt = nextSalt()
    const loop = sketchLoop(subGenre, salt, userScale)!
    const rhythm = leadRhythm(loop)
    return { salt, known: Math.max(0, ...lastLeads.map((l) => alike(rhythm, l))), tune: loop.lead.map((n) => `${n.at}:${n.midi}`).join(), total: scoreLoop(loop).total }
  })
  const best = Math.max(...scored.map((s) => s.total))
  // One entry per tune, so a riff that many salts share is not picked more often.
  const good = [...new Map(scored.filter((s) => s.total >= best - GOOD_ENOUGH).map((s) => [s.tune, s])).values()]
  // Of the good ones, those least like the leads just heard.
  const newest = Math.min(...good.map((s) => s.known)) + 0.1
  const unlike = good.filter((s) => s.known <= newest)
  const { salt } = unlike[Math.floor(rng() * unlike.length)]
  setStyleTake(salt)
  return setSessionSalt(salt)
}
