import { describe, expect, it } from 'vitest'
import { PerformerPresence } from '../performerPresence'

describe('PerformerPresence', () => {
  it('room noise never counts; a voice does, through a breath, and then it ends', () => {
    const p = new PerformerPresence()
    for (let t = 0; t < 10_000; t += 23) expect(p.hears({ voiceActive: false, timestamp: t })).toBe(false)
    expect(p.hears({ voiceActive: true, timestamp: 10_000 })).toBe(true)
    expect(p.hears({ voiceActive: false, timestamp: 12_000 })).toBe(true)
    expect(p.hears({ voiceActive: false, timestamp: 14_001 })).toBe(false)
  })
})
