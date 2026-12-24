import { describe, it, expect } from 'vitest'
import { MultisampleInstrumentLibrary, multisampleInstruments } from '../multisampleInstruments'
import type { ApprovedSounds, SoundEntry } from '../approvedSounds'

const library = (entries: Array<[string, SoundEntry]>) =>
  new MultisampleInstrumentLibrary(() => ({ under: () => entries }) as unknown as ApprovedSounds)
const note = (instrument: string, label: string, midi: number): [string, SoundEntry] =>
  [`audio/loops/${instrument}/${instrument}_${label}.ogg`, { verdict: 'passed', kind: 'note', instrument, midi, file: 'x', sha: 'f00' }]

describe('multisampleInstruments', () => {
  it('names notes by what they sound, not by their file name', () => {
    const [piano] = library([note('SK_ElPiano01', 'A1', 45), note('SK_ElPiano01', 'C2', 48), note('SK_ElPiano01', 'D#3', 63), note('SK_ElPiano01', 'F4', 77)]).scan()
    expect(piano).toMatchObject({ id: 'SK_ElPiano01', family: 'keys', noteCount: 4 })
    expect(Object.keys(piano.notes).sort()).toEqual(['A2', 'C3', 'D#4', 'F5'])
    expect(piano.notes['A2']).toBe('/api/loops/file?p=SK_ElPiano01%2FSK_ElPiano01_A1.ogg&v=f00')
  })

  it('leaves out loops, uncompressed masters and instruments too thin to play', () => {
    expect(library([
      ...['A1', 'C2', 'D#2', 'F#2'].map((n, i) => note('SK_Organ01 (wav)', n, 33 + i * 3)),
      note('SSO_Harp', 'A2', 45),
      ['audio/loops/x/120_Em_Cello.wav', { verdict: 'passed', kind: 'loop', file: 'x' }],
    ]).scan()).toEqual([])
  })

  it('still offers every instrument the band asks for by name', () => {
    const ids = multisampleInstruments.scan().map((i) => i.id)
    expect(ids).toEqual(expect.arrayContaining(['VCSL_Piano', 'SK_ElPiano01', 'SSO_Harp', 'SSO_Flute', 'SSO_Oboe', 'SSO_Violins1', 'VCSL_TenorSax', 'VSCO2_StringSection']))
  }, 30_000)
})
