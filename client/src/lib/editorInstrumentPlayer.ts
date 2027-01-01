import * as Tone from 'tone'
import { loadRealInstruments, realInstrumentsReady } from '@/organism/instruments/realInstruments'
import { createMultisampleSampler, type LoadableSampler } from '@/organism/instruments/SamplerUtils'
import { loadOrganismKits, type OrganismKitRole } from '@/organism/instruments/OrganismKitCache'
import { CLAP_LAYER_GAIN, DRUM_FADE_SEC, velocityToGain, VOICE_DURATION, VOICE_TRIM_DB } from '@/organism/generators/SampledDrumKit'
import { readDrumSound, readSlide, tuneRate, type DrumSound, type DrumVoice } from '@/organism/performance/noteSound'
import { findBass808Sample, Real808BassSampler, RELEASE_SEC as RELEASE_808_SEC, type Real808Gesture } from '@/organism/instruments/Real808BassSampler'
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

/** How the editor plays a band multisample; the offline render uses the same. */
const SAMPLER_ENVELOPE = { attack: 0.01, release: 0.6 }
const SAMPLER_DB = -6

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

/** General MIDI names look like violin; the band's recordings like SSO_Violins1 or VSCO2_StringSection. */
const isBandRecording = (id: string) => /^[A-Z][A-Z0-9]*_/.test(id)

async function getSampler(instrumentId: string): Promise<LoadableSampler | null> {
  // Never fetch the catalog for a sound that can't be in it: the first notes would miss their moment.
  if (!isBandRecording(instrumentId) || samplerFailed.has(instrumentId)) return null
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

  const sampler = createMultisampleSampler(notes, SAMPLER_ENVELOPE, SAMPLER_DB)
  sampler.toDestination()
  samplerCache.set(instrumentId, sampler)
  return sampler
}

// ── Drums ──────────────────────────────────────────────────────────────────

const drumBuffers = new Map<string, AudioBuffer>()
let kitLoad: Promise<void> | null = null

type EditorDrum = DrumVoice | 'tom'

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

/** The band lets each drum ring this long; a closed hat left to ring sounds open. */
const DRUM_SEC: Record<EditorDrum, number> = {
  kick: VOICE_DURATION.kick, snare: VOICE_DURATION.snare, hat: VOICE_DURATION.hatClosed,
  hatOpen: VOICE_DURATION.hatOpen, perc: VOICE_DURATION.perc, tom: VOICE_DURATION.snare,
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

/** The piano-roll key as a MIDI number. */
export function drumKey(note: string, octave: number): number {
  return (octave + 1) * 12 + Math.max(0, NOTE_NAMES.indexOf(note.toUpperCase()))
}

/** Which drum a piano-roll key plays (General MIDI rows). */
export function drumForNote(note: string, octave: number): string {
  const midi = drumKey(note, octave)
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

const beatRecordings = new Map<string, Promise<AudioBuffer | null>>()

function loadBeatRecording(url: string): Promise<AudioBuffer | null> {
  let load = beatRecordings.get(url)
  if (!load) {
    load = (async () => {
      const response = await fetch(url)
      return response.ok ? await getAudioContext().decodeAudioData(await response.arrayBuffer()) : null
    })().catch(() => null)
    beatRecordings.set(url, load)
    void load.then((buffer) => { if (!buffer) beatRecordings.delete(url) }) // try again next time
  }
  return load
}

/** The recording the band played for this drum on this beat. */
function beatSound(kit: unknown, role: EditorDrum): DrumSound | undefined {
  return readDrumSound((kit as Record<string, unknown> | null | undefined)?.[role])
}

/** A key with a recording of its own (Beat Lab gives each of its rows one). */
function keySound(kit: unknown, key: number | undefined): DrumSound | undefined {
  const keys = (kit as { keys?: Record<string, unknown> } | null | undefined)?.keys
  return key !== undefined && keys && typeof keys === 'object' ? readDrumSound(keys[key]) : undefined
}

/** Fetch the drums these beats were made with, so the first bar has them. */
export async function prepareBeatKits(kits: unknown[]): Promise<void> {
  await Promise.all(kits.flatMap((kit) => [
    ...(Object.keys(DRUM_TRIM_DB) as EditorDrum[]).map((role) => beatSound(kit, role)),
    ...Array.from({ length: 128 }, (_, key) => keySound(kit, key)),
  ].flatMap((sound) => (sound ? [sound.url, sound.clapUrl].filter((u): u is string => !!u).map(loadBeatRecording) : []))))
}

interface DrumHit { buffer: AudioBuffer; gain: number; rate: number; sec: number; pan?: number }

/** What a drum hit plays: the beat's own recordings when it has them, else the kit's. */
async function kitSample(drumType: string, velocity01: number, kit?: unknown, key?: number, tune?: unknown): Promise<DrumHit[] | null> {
  const mine = keySound(kit, key)
  const keyed = mine && await loadBeatRecording(mine.url)
  // As Beat Lab plays it: straight velocity, the row's own level, ringing to its end.
  const tuned = tuneRate(tune)
  if (keyed) {
    const rate = mine.rate * tuned
    return [{ buffer: keyed, gain: velocity01 * (mine.gain ?? 1), rate, sec: keyed.duration / rate, ...(mine.pan ? { pan: mine.pan } : {}) }]
  }
  const role = DRUM_ROLE[String(drumType).toLowerCase()]
  if (!role) return null
  const level = velocityToGain(velocity01) * Tone.dbToGain(DRUM_TRIM_DB[role])
  const sec = DRUM_SEC[role]
  const own = beatSound(kit, role)
  const recording = own && await loadBeatRecording(own.url)
  if (recording) {
    const clap = own.clapUrl ? await loadBeatRecording(own.clapUrl) : null
    return [
      { buffer: recording, gain: level, rate: own.rate * tuned, sec },
      ...(clap ? [{ buffer: clap, gain: level * CLAP_LAYER_GAIN, rate: tuned, sec }] : []),
    ]
  }
  await ensureKit()
  const buffer = drumBuffers.get(role) ?? (role === 'tom' ? drumBuffers.get('perc') : undefined)
  // Same velocity curve the Organism uses, so a captured hit keeps its weight.
  return buffer ? [{ buffer, gain: level, rate: tuned, sec }] : null
}

/** Play one drum hit on the Organism's kit. False when unavailable. */
export async function playEditorDrum(
  drumType: string,
  velocity01: number,
  targetNode?: AudioNode,
  when?: number,
  kit?: unknown,
  key?: number,
  tune?: unknown,
): Promise<boolean> {
  const hits = await kitSample(drumType, velocity01, kit, key, tune)
  if (!hits) return false

  const ctx = getAudioContext()
  if (!ctx) return false
  if (tooLate(when)) return true
  const at = Math.max(ctx.currentTime, when ?? 0)
  for (const hit of hits) {
    const src = ctx.createBufferSource()
    src.buffer = hit.buffer
    src.playbackRate.value = hit.rate
    const gain = ctx.createGain()
    gain.gain.setValueAtTime(hit.gain, at)
    gain.gain.setValueAtTime(hit.gain, at + hit.sec)
    gain.gain.linearRampToValueAtTime(0, at + hit.sec + DRUM_FADE_SEC)
    src.connect(gain)
    const out = targetNode ?? ctx.destination
    if (hit.pan) {
      const panner = ctx.createStereoPanner()
      panner.pan.value = hit.pan
      gain.connect(panner).connect(out)
    } else gain.connect(out)
    src.start(at)
    src.stop(at + hit.sec + DRUM_FADE_SEC)
  }
  return true
}

/** Notes sounding on a track's channel, so Stop can let go of them. */
const heldNotes = new Set<Tone.ToneBufferSource>()

/** One note of a sampler straight into a channel, shaped the way Tone.Sampler shapes it. */
function playRecording(sampler: LoadableSampler, pitch: string, durationSec: number, velocity01: number, targetNode: AudioNode, when?: number): boolean {
  const rec = nearestRecording(sampler, Tone.Frequency(pitch).toMidi())
  if (!rec) return false
  const at = Math.max(Tone.immediate(), when ?? 0)
  const source: Tone.ToneBufferSource = new Tone.ToneBufferSource({
    url: rec.buffer, playbackRate: rec.rate, curve: 'exponential',
    fadeIn: SAMPLER_ENVELOPE.attack, fadeOut: SAMPLER_ENVELOPE.release,
    onended: () => { heldNotes.delete(source); source.dispose() },
  })
  Tone.connect(source, targetNode)
  heldNotes.add(source)
  source.start(at, 0, undefined, Math.max(0.01, Math.min(1, velocity01)) * Tone.dbToGain(SAMPLER_DB))
  source.stop(at + durationSec)
  return true
}

function slideGesture(value: unknown): Real808Gesture {
  const slide = readSlide(value)
  if (!slide) return {}
  return slide.strike ? { portamentoSec: slide.sec } : { legato: true, glideSec: slide.sec }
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
  slideValue?: unknown,
  targetNode?: AudioNode,
): Promise<boolean> {
  if (!instrumentId || isKitId(instrumentId)) return false
  if (instrumentId === ORGANISM_808_VOICE) {
    const sampler = await get808()
    if (!sampler) return false
    if (tooLate(when)) return true
    sampler.setOutput(targetNode ?? Tone.getDestination())
    return sampler.triggerAttackRelease(`${note}${octave}`, durationSec, when ?? Tone.immediate(), velocity01, slideGesture(slideValue))
  }
  const sampler = await getSampler(instrumentId)
  if (!sampler) return false
  try {
    if (!sampler.isLoaded) await sampler.loadedPromise
    if (!sampler.isLoaded) return false // the caller plays the General MIDI version
    if (tooLate(when)) return true
    // The shared sampler has one output; a track's note goes out through the track's own channel.
    if (targetNode) return playRecording(sampler, `${note}${octave}`, durationSec, velocity01, targetNode, when)
    sampler.triggerAttackRelease(`${note}${octave}`, durationSec, when, Math.max(0.01, Math.min(1, velocity01)))
    return true
  } catch {
    return false
  }
}

/** A track's note during playback, on the Organism's own sound when it has one. */
export async function playTrackNote(
  note: { note: string; octave: number; slide?: unknown; tune?: unknown },
  durationSec: number,
  instrument: string,
  level01: number,
  when: number,
  targetNode?: AudioNode,
  /** The drums the beat was made with (track.data.kit). */
  kit?: unknown,
): Promise<void> {
  if (isKitId(instrument)) {
    const drum = drumForNote(note.note, note.octave)
    if (!await playEditorDrum(drum, level01, targetNode, when, kit, drumKey(note.note, note.octave), note.tune)) await realisticAudio.playDrumSound(drum, level01, 'default', targetNode, when)
    return
  }
  if (await playEditorNote(note.note, note.octave, durationSec, instrument, level01, when, note.slide, targetNode)) return
  await realisticAudio.playNote(note.note, note.octave, durationSec, generalMidiFor(instrument), level01, true, targetNode, when)
}

/** One note as a recording: what playTrackNote() would play, for an offline render. */
export interface NoteVoice {
  buffer: AudioBuffer
  rate: number
  gain: number
  fadeIn: number
  fadeOut: number
  /** Rings to its end whatever the note's length (drums). */
  oneShot?: boolean
  /** ...but no longer than this. */
  maxSec?: number
  /** -1 left to 1 right. */
  pan?: number
  /** Sounds together with this one (the clap under a snare). */
  layer?: NoteVoice
  /** A new note cuts the one still ringing (808). */
  mono?: boolean
}

/** Tone.Sampler keeps its recordings private; this one is ours. */
function nearestRecording(sampler: LoadableSampler, midi: number): { buffer: AudioBuffer; rate: number } | null {
  const buffers = (sampler as unknown as { _buffers: { has(m: number): boolean; get(m: number): Tone.ToneAudioBuffer } })._buffers
  for (let away = 0; away < 96; away++) {
    for (const from of [midi + away, midi - away]) {
      const buffer = buffers.has(from) ? buffers.get(from).get() : undefined
      if (buffer) return { buffer, rate: 2 ** ((midi - from) / 12) }
    }
  }
  return null
}

/** Null only when no sound for it could be loaded at all. */
export async function voiceForNote(
  note: { note: string; octave: number; tune?: unknown },
  instrument: string,
  level01: number,
  kit?: unknown,
): Promise<NoteVoice | null> {
  const drums = isKitId(instrument)
  if (drums || instrument.toLowerCase() === 'drums') {
    const drum = drums ? drumForNote(note.note, note.octave) : realisticAudio.drumForPitch(note.note, note.octave)
    const hits = drums ? await kitSample(drum, level01, kit, drumKey(note.note, note.octave), note.tune) : null
    if (hits) {
      const [hit, layer] = hits.map(({ sec, ...h }): NoteVoice => ({ ...h, fadeIn: 0, fadeOut: DRUM_FADE_SEC, oneShot: true, maxSec: sec }))
      return layer ? { ...hit, layer } : hit
    }
    return { buffer: await realisticAudio.renderDrum(drum, level01), gain: 1, rate: 1, fadeIn: 0, fadeOut: 0, oneShot: true }
  }
  const midi = Tone.Frequency(`${note.note}${note.octave}`).toMidi()
  if (instrument === ORGANISM_808_VOICE) {
    const rec = (await get808())?.recording()
    if (rec) {
      return {
        buffer: rec.buffer, rate: 2 ** ((midi - rec.rootMidi) / 12), gain: rec.gain * Math.max(0, Math.min(1, level01)),
        fadeIn: 0.001, fadeOut: RELEASE_808_SEC, mono: true,
      }
    }
  } else {
    const sampler = await getSampler(instrument)
    await sampler?.loadedPromise
    const rec = sampler?.isLoaded ? nearestRecording(sampler, midi) : null
    if (rec) {
      return {
        ...rec, gain: Math.max(0.01, Math.min(1, level01)) * Tone.dbToGain(SAMPLER_DB),
        fadeIn: SAMPLER_ENVELOPE.attack, fadeOut: SAMPLER_ENVELOPE.release,
      }
    }
  }
  const rec = await realisticAudio.recordingFor(note.note, note.octave, generalMidiFor(instrument))
  // soundfont-player's own envelope: 10 ms in, holds at 90 %, 300 ms out.
  return rec && { ...rec, gain: level01 * 0.9, fadeIn: 0.01, fadeOut: 0.3 }
}

/** Fetch these instruments' samples now, so the first bar isn't silent. */
export async function prepareEditorInstruments(ids: string[]): Promise<void> {
  await Promise.all(ids.filter(Boolean).map(async (id) => {
    if (isKitId(id)) return ensureKit()
    if (id === ORGANISM_808_VOICE) return void await get808()
    if (isBandRecording(id)) return void await getSampler(id)
    if (id !== 'drums' && id !== 'audio') await realisticAudio.loadAdditionalInstrument(generalMidiFor(id)).catch(() => {})
  }))
}

/** Transport stopped: let go of whatever is still held. */
export function stopEditorInstruments(): void {
  samplerCache.forEach(s => { try { s.releaseAll() } catch { /* not loaded yet */ } })
  heldNotes.forEach(s => { try { s.stop(Tone.immediate()) } catch { /* already ending */ } })
}

/** Test seam / teardown. */
export function __resetEditorInstruments(): void {
  samplerCache.forEach(s => { try { s.dispose() } catch { /* already gone */ } })
  samplerCache.clear()
  samplerFailed.clear()
  drumBuffers.clear()
  beatRecordings.clear()
  kitLoad = null
  void bass808?.then(s => s?.dispose())
  bass808 = null
}
