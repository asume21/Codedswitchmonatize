import { describe, expect, it, vi } from 'vitest'
import list from '../../../../../server/data/approved-sounds.json'

vi.mock('tone', () => ({ Sampler: class {} }))
import { neumannBassUrls } from '../NeumannBassSampler'

const PITCH: Record<string, number> = { C: 0, 'C#': 1, D: 2, 'D#': 3, E: 4, F: 5, 'F#': 6, G: 7, 'G#': 8, A: 9, 'A#': 10, B: 11 }

describe('neumannBassUrls', () => {
  it('asks for files that really sound the note they are used for', () => {
    const sounds = list.sounds as Record<string, { midi?: number; verdict: string }>
    const urls = Object.entries(neumannBassUrls())
    expect(urls.length).toBeGreaterThanOrEqual(8)
    for (const [note, url] of urls) {
      const [, name, octave] = note.match(/^([A-G]#?)(\d)$/)!
      const entry = sounds[`server/Assets/neumann-bass/${url.split('/').pop()}`]
      expect(entry.verdict).not.toBe('rejected')
      expect(entry.midi, note).toBe(PITCH[name] + 12 * (Number(octave) + 1))
    }
  })
})
