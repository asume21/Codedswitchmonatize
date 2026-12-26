import * as Tone from 'tone'
import { loadRealInstruments, realInstrumentsReady } from '@/organism/instruments/realInstruments'
import { createMultisampleSampler, type LoadableSampler } from '@/organism/instruments/SamplerUtils'
import { loadOrganismKits, type OrganismKitRole } from '@/organism/instruments/OrganismKitCache'
import { velocityToGain, VOICE_TRIM_DB } from '@/organism/generators/SampledDrumKit'
import { findBass808Sample, Real808BassSampler } from '@/organism/instruments/Real808BassSampler'
import { ORGANISM_808_VOICE } from '@/organism/session/types'
import { getAudioContext } from './audioContext'
import { generalMidiFor, isKitId } from './organismInstruments'
import { realisticAudio } from './realisticAudio'

/**
 * Plays editor notes on the SAME samples the Organism performed them on.
 *
 * The app had two independent instrument systems. The Organism plays real
 * multisamples (Sonatina/VCSL/SK) and a sampled drum kit; the editor played
 * General MIDI soundfonts and a small synth drum set. Identical notes at
 * identical pitches therefore came back sounding like a different band — the
 * standing "it doesn't sound like the generation" complaint.
 *
 * This does not add a third system. It reuses the Organism's own loaders
 * (`realInstruments` + `createMultisampleSampler`, `loadOrganismKits`) behind an
 * editor-shaped API: one-shot, deterministic, no performance state — no modes,
 * no genre targets, no key tracking.
 *
 * Every entry point returns false when it cannot play the sound, so the caller
 * falls back to the GM path rather than going silent.
 */

// ── Melodic voices ─────────────────────────────────────────────────────────

const samplerCache = new Map<string, LoadableSampler>()
const samplerFailed = new Set<string>()

/** Loading took so long the note's moment has passed: drop it, or every waiting
 *  note would sound at once. */
function tooLate(when: number | undefined): boolean {
  const ctx = getAudioContext()
  return when !== undefined && !!ctx && when < ctx.currentTime - 0.05
}

let bass808: Promise<Real808BassSampler | null> | null = null

function get808(): Promise<Real808BassSampler | null> {
  bass808 ??= (async () => {
    const sample = await findBass808Sample()
    if (!sample) return null
    const sampler = new Real808BassSampler(Tone.getDestination())
    await sampler.load(sample)
    return sampler.isLoaded() ? sampler : null
  })().catch(() => null)
  return bass808
}

async function getSampler(instrumentId: string): Promise<LoadableSampler | null> {
  if (samplerFailed.has(instrumentId)) return null
  const cached = samplerCache.get(instrumentId)
  if (cached) return cached

  if (!realInstrumentsReady()) await loadRealInstruments()

  // getRealInstrumentNotes takes a performer profile; the editor only has an id,
  // so ask the catalog for that id directly through the same shape.
  const { getRealInstrumentNotes } = await import('@/organism/instruments/realInstruments')
  const notes = getRealInstrumentNotes({ realInstrument: instrumentId } as any)
  if (!notes || Object.keys(notes).length === 0) {
    samplerFailed.add(instrumentId)   // not a real instrument — GM handles it
    return null
  }

  const sampler = createMultisampleSampler(notes, { attack: 0.01, release: 0.6 }, -6)
  sampler.toDestination()
  samplerCache.set(instrumentId, sampler)
  return sampler
}

// ── Drums ──────────────────────────────────────────────────────────────────

const drumBuffers = new Map<string, AudioBuffer>()
let kitLoad: Promise<void> | null = null

type EditorDrum = 'kick' | 'snare' | 'hat' | 'hatOpen' | 'perc' | 'tom'

const DRUM_ROLE: Record<string, EditorDrum> = {
  kick: 'kick', snare: 'snare', hihat: 'hat', hat: 'hat', openhat: 'hatOpen',
  perc: 'perc', tom: 'tom', clap: 'snare', crash: 'perc',
}

/** What the band plays when no private kit is installed. */
const BUNDLED_KIT: Partial<Record<EditorDrum, string>> = {
  kick: '/assets/drums/cymatics/kick.wav',
  snare: '/assets/drums/cymatics/snare.wav',
  hat: '/assets/drums/cymatics/hat-closed.wav',
  hatOpen: '/assets/drums/cymatics/hat-open.wav',
  perc: '/assets/drums/cymatics/perc.wav',
}

/** The band's own per-drum balance; without it the hats bury the kick. */
const DRUM_TRIM_DB: Record<EditorDrum, number> = {
  kick: VOICE_TRIM_DB.kick, snare: VOICE_TRIM_DB.snare, hat: VOICE_TRIM_DB.hatClosed,
  hatOpen: VOICE_TRIM_DB.hatOpen, perc: VOICE_TRIM_DB.perc, tom: VOICE_TRIM_DB.perc,
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

/** Which drum a piano-roll key plays (General MIDI rows). */
export function drumForNote(note: string, octave: number): string {
  const midi = (octave + 1) * 12 + Math.max(0, NOTE_NAMES.indexOf(note.toUpperCase()))
  if (midi <= 36) return 'kick'
  if (midi <= 40) return 'snare'
  if (midi === 46) return 'openhat'
  if (midi <= 45) return 'hihat'
  return midi <= 49 ? 'tom' : 'perc'
}

async function ensureKit(): Promise<void> {
  kitLoad ??= (async () => {
    const ctx = getAudioContext()
    if (!ctx) return
    const res = await loadOrganismKits().catch(() => null)
    const kit = res?.kits?.find(k => k.id === res.bestKitId) ?? res?.kits?.[0]
    const urls: Partial<Record<EditorDrum, string>> = {}
    // One sample per role is enough for editor playback; the Organism's
    // round-robin voice pools are a performance feature.
    for (const s of kit?.samples ?? []) {
      const role: OrganismKitRole | 'hatOpen' = s.role === 'hat' && /open|\boh\b/i.test(s.fileName) ? 'hatOpen' : s.role
      if (role !== 'bass808' && role !== 'loop') urls[role] ??= s.url
    }
    await Promise.all(Object.entries({ ...BUNDLED_KIT, ...urls }).map(async ([role, url]) => {
      try {
        const r = await fetch(url)
        if (!r.ok) return
        drumBuffers.set(role, await ctx.decodeAudioData(await r.arrayBuffer()))
      } catch { /* one missing sample must not fail the kit */ }
    }))
  })()
  return kitLoad
}

/** Play one drum hit on the Organism's kit. False when unavailable. */
export async function playEditorDrum(
  drumType: string,
  velocity01: number,
  targetNode?: AudioNode,
  when?: number,
): Promise<boolean> {
  const role = DRUM_ROLE[String(drumType).toLowerCase()]
  if (!role) return false
  await ensureKit()
  const buffer = drumBuffers.get(role) ?? (role === 'tom' ? drumBuffers.get('perc') : undefined)
  if (!buffer) return false

  const ctx = getAudioContext()
  if (!ctx) return false
  if (tooLate(when)) return true
  const src = ctx.createBufferSource()
  src.buffer = buffer
  const gain = ctx.createGain()
  // Same velocity curve the Organism uses, so a captured hit keeps its weight.
  gain.gain.value = velocityToGain(velocity01) * Tone.dbToGain(DRUM_TRIM_DB[role])
  src.connect(gain)
  gain.connect(targetNode ?? ctx.destination)
  src.start(when === undefined ? 0 : Math.max(ctx.currentTime, when))
  return true
}

/**
 * Play one melodic note on the instrument the Organism used.
 * False when there is no real multisample for it — caller falls back to GM.
 */
export async function playEditorNote(
  note: string,
  octave: number,
  durationSec: number,
  instrumentId: string | undefined,
  velocity01: number,
  when?: number,
): Promise<boolean> {
  if (!instrumentId || isKitId(instrumentId)) return false
  if (instrumentId === ORGANISM_808_VOICE) {
    const sampler = await get808()
    if (!sampler) return false
    return tooLate(when) || sampler.triggerAttackRelease(`${note}${octave}`, durationSec, when ?? Tone.immediate(), velocity01)
  }
  const sampler = await getSampler(instrumentId)
  if (!sampler) return false
  try {
    if (!sampler.isLoaded) await Tone.loaded()
    if (tooLate(when)) return true
    sampler.triggerAttackRelease(`${note}${octave}`, durationSec, when, Math.max(0.01, Math.min(1, velocity01)))
    return true
  } catch {
    return false
  }
}

/** A track's note during playback, on the Organism's own sound when it has one. */
export async function playTrackNote(
  note: { note: string; octave: number },
  durationSec: number,
  instrument: string,
  level01: number,
  when: number,
  targetNode?: AudioNode,
): Promise<void> {
  if (isKitId(instrument)) {
    const drum = drumForNote(note.note, note.octave)
    if (!await playEditorDrum(drum, level01, targetNode, when)) await realisticAudio.playDrumSound(drum, level01, 'default', targetNode)
    return
  }
  if (await playEditorNote(note.note, note.octave, durationSec, instrument, level01, when)) return
  await realisticAudio.playNote(note.note, note.octave, durationSec, generalMidiFor(instrument), level01, true, targetNode, when)
}

/** Fetch these instruments' samples now, so the first bar isn't silent. */
export async function prepareEditorInstruments(ids: string[]): Promise<void> {
  await Promise.all(ids.filter(Boolean).map(async (id) => {
    if (isKitId(id)) return ensureKit()
    if (id === ORGANISM_808_VOICE) return void await get808()
    // General MIDI names look like violin; the band's recordings like SSO_Violins1.
    if (/^[A-Z]+_/.test(id)) await getSampler(id)
  }))
}

/** Transport stopped: let go of whatever is still held. */
export function stopEditorInstruments(): void {
  samplerCache.forEach(s => { try { s.releaseAll() } catch { /* not loaded yet */ } })
}

/** Test seam / teardown. */
export function __resetEditorInstruments(): void {
  samplerCache.forEach(s => { try { s.dispose() } catch { /* already gone */ } })
  samplerCache.clear()
  samplerFailed.clear()
  drumBuffers.clear()
  kitLoad = null
  void bass808?.then(s => s?.dispose())
  bass808 = null
}
