import { describe, expect, it, vi } from 'vitest'

vi.mock('tone', () => ({ getTransport: () => ({ PPQ: 192 }) }))

import { livePartStartOffset, quantizeGridTime } from '../CompositionClock'

describe('entering a loop partway through', () => {
  // Tone rounds "6144i" and "8:0:0" differently at some tempos; when the offset
  // came out a hair later than the note, the first beat was skipped.
  it('writes the offset exactly like the time of the note it starts on', () => {
    for (let bar = 1; bar < 16; bar++) {
      expect(livePartStartOffset(`${bar * 768}i`, 16)).toBe(quantizeGridTime(`${bar}:0:0`, 16))
    }
    expect(livePartStartOffset(`${16 * 768}i`, 16)).toBe(0)
  })
})
