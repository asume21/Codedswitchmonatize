// @ts-ignore — midi-writer-js types exist but package.json "exports" prevents resolution
import MidiWriter from 'midi-writer-js'
import type { GeneratorEvent } from './types'

/** 128 ticks per quarter note. */
const TICKS_PER_STEP = 32
/** A note this close before a barline is an early downbeat, not the old bar. */
const EARLY_STEPS = 0.25

export interface MidiExportResult {
  blob:     Blob
  filename: string
}

export function exportToMidi(
  generatorEvents: GeneratorEvent[],
  sessionId:       string,
  bpm:             number
): MidiExportResult {
  const tracks = {
    drum:    new MidiWriter.Track(),
    bass:    new MidiWriter.Track(),
    melody:  new MidiWriter.Track(),
    texture: new MidiWriter.Track(),
    chord:   new MidiWriter.Track(),
  }

  tracks.drum.addTrackName('Drum')
  tracks.bass.addTrackName('Bass')
  tracks.melody.addTrackName('Melody')
  tracks.texture.addTrackName('Texture')
  tracks.chord.addTrackName('Chords')

  // On its own track: the writer ignores note positions on a track with a tempo.
  const tempo = new MidiWriter.Track()
  tempo.addEvent(new MidiWriter.TempoEvent({ bpm }))

  const byGenerator = {
    drum:    generatorEvents.filter(e => e.generator === 'drum'),
    bass:    generatorEvents.filter(e => e.generator === 'bass'),
    melody:  generatorEvents.filter(e => e.generator === 'melody'),
    texture: generatorEvents.filter(e => e.generator === 'texture'),
    chord:   generatorEvents.filter(e => e.generator === 'chord'),
  }

  for (const [gen, events] of Object.entries(byGenerator)) {
    const track = tracks[gen as keyof typeof tracks]
    const noteOns = events.filter(e => e.eventType === 'note_on' && e.pitch !== undefined)

    const firstBar = Math.floor((generatorEvents.reduce((least, e) => Math.min(least, e.step ?? 0), Infinity) + EARLY_STEPS) / 16)

    for (const event of noteOns) {
      const lengthTicks = Math.max(1, Math.round((event.lengthSteps ?? ((event.durationMs ?? 100) * bpm) / 15000) * TICKS_PER_STEP))
      track.addEvent(new MidiWriter.NoteEvent({
        pitch:    [event.pitch!],
        // The writer takes 1-100.
        velocity: Math.max(1, Math.round(((event.velocity ?? 80) / 127) * 100)),
        duration: `T${lengthTicks}`,
        channel:  gen === 'drum' ? 10 : 1,
        // Without a position every note is written after the last one ends.
        ...(event.step === undefined ? {} : { tick: Math.max(0, Math.round((event.step - firstBar * 16) * TICKS_PER_STEP)) }),
      }))
    }
  }

  const writer = new MidiWriter.Writer([
    tempo,
    tracks.drum,
    tracks.bass,
    tracks.melody,
    tracks.texture,
    tracks.chord,
  ])

  const base64 = writer.base64()
  const binary  = atob(base64)
  const bytes   = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }

  return {
    blob:     new Blob([bytes], { type: 'audio/midi' }),
    filename: `organism-session-${sessionId}.mid`,
  }
}
