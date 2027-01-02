/**
 * organismToStudioBridge — converts Organism GeneratorEvent[] into
 * StudioNote[] that the Piano Roll, Beat Maker, and Beat Lab can consume.
 *
 * Called only when the player sends a beat or a take to MIX.
 *
 * The converted notes are pushed into useStudioStore as an OrganismSnapshot,
 * preserving history so earlier generations are never lost.
 */

import { useStudioStore } from './useStudioStore'
import { sendToProject } from '../lib/projectInbox'
import type { GeneratorEvent } from '../organism/session/types'
import { EARLY_STEPS } from '../organism/session/sectionAt'
import type { BeatKit, DrumSound, DrumVoice } from '../organism/performance/noteSound'
import type {
  StudioNote,
  GeneratorType,
  OrganismSnapshot,
} from './useStudioStore'

// ── MIDI note → name/octave ────────────────────────────────────────

// Use sharps exclusively — Piano Roll PIANO_KEYS and pianoRollTypes both use sharps (D#/G#/A#).
// Using flats (Eb/Ab/Bb) causes those notes to be invisible in the Piano Roll.
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const

function midiToNoteName(midi: number): { note: string; octave: number } {
  const octave = Math.floor(midi / 12) - 1
  const noteIndex = midi % 12
  return { note: NOTE_NAMES[noteIndex], octave }
}

const DRUM_MIDI_MAP: Record<number, StudioNote['drumType']> = { 36: 'kick', 38: 'snare', 42: 'hihat', 46: 'hihat' }

const DRUM_VOICE: Record<number, DrumVoice> = { 36: 'kick', 38: 'snare', 42: 'hat', 46: 'hatOpen' }

/** The recording each drum played most; a beat holds one, but a kit can load part-way in. */
function kitOf(notes: PlacedEvent[]): BeatKit | undefined {
  const heard = new Map<DrumVoice, Map<string, { sound: DrumSound; hits: number }>>()
  for (const { generator, pitch, sound } of notes) {
    if (generator !== 'drum' || !sound) continue
    const voice = DRUM_VOICE[pitch] ?? 'perc'
    const sounds = heard.get(voice) ?? new Map()
    heard.set(voice, sounds)
    const key = JSON.stringify(sound)
    sounds.set(key, { sound, hits: (sounds.get(key)?.hits ?? 0) + 1 })
  }
  if (!heard.size) return undefined
  return Object.fromEntries([...heard].map(([voice, sounds]) =>
    [voice, [...sounds.values()].sort((a, b) => b.hits - a.hits)[0].sound]))
}

// ── Which bars to send ─────────────────────────────────────────────

const STEPS_PER_BAR = 16
const PHRASE_BARS = 4
/** A tempo jump this big is a different beat (Five Fingers), not a nudge. */
const NEW_BEAT_TEMPO_RATIO = 0.08

type PlacedEvent = GeneratorEvent & { step: number; pitch: number }

/** The part of the Transport a recording covers, in 16ths. */
export interface TakeSpan { startStep: number; endStep: number }

interface BeatCut { notes: PlacedEvent[]; startStep: number; bars: number; bpm?: number }

const NOTHING: BeatCut = { notes: [], startStep: 0, bars: 0 }
const barOf = (step: number) => Math.floor((step + EARLY_STEPS) / STEPS_PER_BAR)
const isNewTempo = (a: number, b: number) => Math.abs(a - b) / b > NEW_BEAT_TEMPO_RATIO

function cutBars(played: PlacedEvent[], firstBar: number, bars: number): BeatCut {
  const startStep = firstBar * STEPS_PER_BAR
  const endStep = startStep + bars * STEPS_PER_BAR
  return {
    notes: played.filter((e) => e.step >= startStep - EARLY_STEPS && e.step < endStep - EARLY_STEPS),
    startStep, bars, bpm: played[played.length - 1].bpm,
  }
}

/** The whole beat that was playing at the end: in whole phrases so it loops, or,
 *  when it was ended, up to where its last chord has rung out. */
function wholeBeat(played: PlacedEvent[], rangOut = false): BeatCut {
  if (!played.length) return NOTHING
  const bpm = played[played.length - 1].bpm
  let from = 0
  if (bpm) {
    for (let i = played.length - 1; i >= 0 && !from; i--) {
      if (isNewTempo(played[i].bpm ?? bpm, bpm)) from = i + 1
    }
  }
  const beat = played.slice(from)
  let first = Infinity, last = 0
  for (const e of beat) { first = Math.min(first, e.step); last = Math.max(last, e.step) }
  const firstBar = barOf(first)
  if (rangOut) {
    const silentAt = beat.reduce((end, e) => Math.max(end, e.step + (e.lengthSteps ?? 1)), 0)
    return cutBars(beat, firstBar, Math.max(barOf(last) + 1, Math.round(silentAt / STEPS_PER_BAR)) - firstBar)
  }
  // The bar being played at the end is unfinished, unless it is all there is.
  const whole = Math.max(1, barOf(last) - firstBar)
  return cutBars(beat, firstBar, whole >= PHRASE_BARS ? whole - (whole % PHRASE_BARS) : whole)
}

/** Every bar a recording touches. Nothing if the tempo changed inside it: the
 *  parts play at one tempo and would drift away from the voice. */
function takeBeat(played: PlacedEvent[], take: TakeSpan): BeatCut {
  const firstBar = Math.floor(take.startStep / STEPS_PER_BAR)
  const bars = Math.max(1, Math.ceil(take.endStep / STEPS_PER_BAR) - firstBar)
  const inTake = played.filter((e) => e.step >= take.startStep && e.step <= take.endStep)
  const bpm = inTake[0]?.bpm
  if (!inTake.length || (bpm && inTake.some((e) => isNewTempo(e.bpm ?? bpm, bpm)))) return NOTHING
  const cut = cutBars(played, firstBar, bars)
  return { ...cut, bpm }
}

/** The notes of the bars a recording touches; all of them when that is not known. */
export function takeEvents(events: GeneratorEvent[], take?: TakeSpan): GeneratorEvent[] {
  if (!take) return events
  const from = Math.floor(take.startStep / STEPS_PER_BAR) * STEPS_PER_BAR - EARLY_STEPS
  const to = Math.ceil(take.endStep / STEPS_PER_BAR) * STEPS_PER_BAR
  return events.filter((e) => e.step !== undefined && e.step >= from && e.step < to)
}

type Sections = NonNullable<OrganismSnapshot['sections']>

/** Where each section begins. A form swapped mid-song begins where it was heard, not where it would have. */
function sectionsOf({ notes, startStep }: BeatCut, rangOut = false): Sections {
  const found: Sections = []
  let current: PlacedEvent['section']
  let heardTo = 0
  for (const e of [...notes].sort((a, b) => a.step - b.step)) {
    const bar = Math.max(0, barOf(e.step - startStep))
    const s = e.section
    if (s && (s.name !== current?.name || s.startStep !== current.startStep)) {
      const begins = Math.max(0, (s.startStep - startStep) / STEPS_PER_BAR)
      const onTime = !found.length || begins > heardTo
      if (onTime || s.name !== current?.name) {
        const startBar = onTime ? begins : bar
        if (found.length && found[found.length - 1].startBar >= startBar) found.pop()
        found.push({ name: s.name, startBar })
      }
      current = s
    }
    heardTo = bar
  }
  // The last chord is the end of the song, whatever section would have come next.
  return rangOut && found.length && heardTo > 0
    ? [...found.filter((s) => s.startBar < heardTo), { name: 'ending', startBar: heardTo }]
    : found
}

/** An early downbeat goes on the beat where a section begins, or cutting there would leave it behind. */
function ontoSections(cut: BeatCut, sections: Sections): PlacedEvent[] {
  const starts = new Set(sections.map((s) => cut.startStep + s.startBar * STEPS_PER_BAR))
  return cut.notes.map((e) => {
    const barStart = barOf(e.step) * STEPS_PER_BAR
    return e.step < barStart && starts.has(barStart) ? { ...e, step: barStart } : e
  })
}

const tidy = (steps: number) => Math.round(steps * 1000) / 1000

function toStudioNote(event: PlacedEvent, index: number, startStep: number, bars: number): StudioNote {
  const { note, octave } = midiToNoteName(event.pitch)
  const step = tidy(Math.max(0, event.step - startStep))
  return {
    id: `org-${event.generator}-${index}-${Date.now().toString(36)}`,
    note,
    octave,
    step,
    velocity: event.velocity ?? 80,
    length: tidy(Math.max(0.25, Math.min(event.lengthSteps ?? 1, bars * STEPS_PER_BAR - step))),
    ...(event.generator === 'drum' ? { drumType: DRUM_MIDI_MAP[event.pitch] ?? 'perc' } : {}),
    ...(event.slide ? { slide: event.slide } : {}),
  }
}

// ── Public API ─────────────────────────────────────────────────────

/**
 * Send the beat the Organism was playing, or the part of it a take covers, to
 * MIX as editable parts. Null when there is nothing to send.
 */
export function bridgeOrganismToStore(
  generatorEvents: GeneratorEvent[],
  { rangOut, ...beat }: Partial<Pick<OrganismSnapshot, 'runId' | 'label' | 'mutedParts' | 'mix' | 'key' | 'keyMode'>> & { rangOut?: boolean } = {},
  take?: TakeSpan,
): OrganismSnapshot | null {
  const played = generatorEvents.filter((e): e is PlacedEvent =>
    e.eventType === 'note_on' && e.pitch !== undefined && e.step !== undefined)
  const cut = take ? takeBeat(played, take) : wholeBeat(played, rangOut)
  if (!cut.notes.length) return null
  const { startStep, bars, bpm } = cut
  const sections = sectionsOf(cut, rangOut)
  const notes = ontoSections(cut, sections)

  const store = useStudioStore.getState()
  const tracks: Record<GeneratorType, StudioNote[]> = { drum: [], bass: [], melody: [], texture: [], chord: [] }
  const voices: Partial<Record<GeneratorType, Map<string, number>>> = {}
  notes.forEach((event, i) => {
    tracks[event.generator].push(toStudioNote(event, i, startStep, bars))
    if (!event.instrument) return
    const counts = (voices[event.generator] ??= new Map())
    counts.set(event.instrument, (counts.get(event.instrument) ?? 0) + 1)
  })

  // A role can change voice mid-beat; a track carries one, so the one it played most.
  const instruments: Partial<Record<GeneratorType, string>> = {}
  for (const [role, counts] of Object.entries(voices)) {
    instruments[role as GeneratorType] = [...counts].sort((a, b) => b[1] - a[1])[0][0]
  }

  const kit = kitOf(notes)
  const snapshot: OrganismSnapshot = {
    id: `snap-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    timestamp: Date.now(),
    bpm: bpm ?? store.bpm,
    key: store.key,
    keyMode: store.keyMode,
    source: 'organism',
    tracks,
    instruments,
    ...(kit ? { kit } : {}),
    bars,
    ...(sections.length ? { sections } : {}),
    originStep: startStep,
    ...beat,
  }

  // Via the inbox: MIX is usually not the open surface.
  sendToProject({ kind: 'snapshot', snapshot })
  return snapshot
}

/**
 * Convenience: get total note count across all generators in a snapshot.
 */
export function snapshotNoteCount(snapshot: OrganismSnapshot): number {
  return (
    snapshot.tracks.drum.length +
    snapshot.tracks.bass.length +
    snapshot.tracks.melody.length +
    snapshot.tracks.texture.length +
    snapshot.tracks.chord.length
  )
}
