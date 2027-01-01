import { describe, expect, it, vi } from 'vitest'

vi.mock('../audioContext', () => ({ getAudioContext: () => null }))
vi.mock('soundfont-player', () => ({ default: {} }))
import { AVAILABLE_INSTRUMENTS } from '../../components/studio/types/pianoRollTypes'
import { INSTRUMENT_LIBRARY } from '../realisticAudio'

it('every instrument in the MIX list has a sound of its own', () => {
  const names = AVAILABLE_INSTRUMENTS.map((i) => (INSTRUMENT_LIBRARY as Record<string, string>)[i.value])
  expect(names).not.toContain(undefined)
  const shared = AVAILABLE_INSTRUMENTS.filter((_, i) => names.indexOf(names[i]) !== i).map((i) => i.label)
  expect(shared).toEqual([])
})
describe('names that used to fail', () => {
  it('Synth Voice asks for a recording that exists', () => expect(INSTRUMENT_LIBRARY.synth_voice).toBe('synth_choir'))
})
