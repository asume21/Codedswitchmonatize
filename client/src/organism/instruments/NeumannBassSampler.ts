import * as Tone from 'tone'
import { warnSoundFailed } from '@/lib/soundWarnings'

// Neumann bass pack: a bass guitar from its low E, one file per semitone.
// 0000.wav is E1 (measured 2026-12-23). It was assumed to be C1, which played
// every note a major third sharp of the band, and the top octave three octaves low.
// Files past 0039 are a second run and then slides and noises.
const LOWEST_MIDI = 28  // E1
const HIGHEST_MIDI = 67 // G4

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

function midiToNoteName(midi: number): string {
  const pc = ((midi % 12) + 12) % 12
  const octave = Math.floor(midi / 12) - 1
  return `${NOTE_NAMES[pc]}${octave}`
}

function fileId(midiNote: number): string {
  return `${String(midiNote - LOWEST_MIDI).padStart(4, '0')}.wav`
}

// Every fourth semitone: close enough that no note is stretched far.
export const REFERENCE_MIDI_NOTES = Array.from(
  { length: Math.floor((HIGHEST_MIDI - LOWEST_MIDI) / 4) + 1 },
  (_, i) => LOWEST_MIDI + i * 4,
)

export function neumannBassUrls(): Record<string, string> {
  return Object.fromEntries(REFERENCE_MIDI_NOTES.map((midi) => [midiToNoteName(midi), `/api/neumann-bass/${fileId(midi)}`]))
}

export function createNeumannBassSampler(
  onLoad?: () => void,
): Tone.Sampler {
  return new Tone.Sampler({
    urls: neumannBassUrls(),
    release: 1.2,
    attack: 0.01,
    onload: onLoad,
    onerror: () => warnSoundFailed('The bass'),
  })
}
