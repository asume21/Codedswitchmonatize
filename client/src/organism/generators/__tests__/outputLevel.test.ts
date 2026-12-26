import { describe, expect, it, vi } from 'vitest'
import { createToneMock } from './__mocks__/toneMock'

vi.mock('tone', () => createToneMock())

import { BassGenerator } from '../BassGenerator'
import { ChordGenerator } from '../ChordGenerator'
import { DrumGenerator } from '../DrumGenerator'
import { MelodyGenerator } from '../MelodyGenerator'

describe('output level changes', () => {
  // Cancelling before rampTo throws away the earlier ramp, so its level change
  // is lost. Inaudible while Tone runs 0.8 s ahead; a step if it ever does not.
  it.each([
    ['bass', BassGenerator], ['chord', ChordGenerator],
    ['drum', DrumGenerator], ['melody', MelodyGenerator],
  ])('%s carries on from a ramp in progress', (_name, Generator) => {
    const gen = new Generator() as any
    const gain = gen.output.gain
    gain.cancelScheduledValues.mockClear()
    gain.rampTo.mockClear()
    gen.setOutputLevel(0.8)
    gen.setOutputLevel(0.4)
    expect(gain.rampTo).toHaveBeenCalledTimes(2)
    expect(gain.cancelScheduledValues).not.toHaveBeenCalled()
  })
})
