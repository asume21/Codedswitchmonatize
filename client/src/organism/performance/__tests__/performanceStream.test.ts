import { describe, it, expect, beforeEach, vi } from 'vitest'
import { emitNote, subscribe, recentNotes, clearStream, type PerfNote } from '../performanceStream'

describe('performanceStream', () => {
  beforeEach(() => {
    clearStream()
  })

  it('recentNotes returns only notes with time >= sinceTime', () => {
    emitNote({ role: 'drum', time: 1.0, dur: 0.08, midi: null, vel: 0.9, drum: 'kick' })
    emitNote({ role: 'bass', time: 2.5, dur: 0.4, midi: 36, vel: 0.8 })
    emitNote({ role: 'melody', time: 4.0, dur: 0.25, midi: 60, vel: 0.7 })

    const recent = recentNotes(2.0)
    expect(recent).toHaveLength(2)
    expect(recent.map((n) => n.role)).toEqual(['bass', 'melody'])
  })

  it('ring buffer never exceeds 2048 entries after 10,000 emits', () => {
    for (let i = 0; i < 10_000; i++) {
      emitNote({ role: 'melody', time: 100 + i * 0.0001, dur: 0.1, midi: 60 + (i % 12), vel: 0.7 })
    }
    expect(recentNotes(0).length).toBeLessThanOrEqual(2048)
  })

  it('delivers emitted notes to subscribers and stops after unsubscribe', () => {
    const seen: PerfNote[] = []
    const unsub = subscribe((n) => seen.push(n))

    emitNote({ role: 'chord', time: 1.0, dur: 0.5, midi: 60, vel: 0.6 })
    expect(seen).toHaveLength(1)

    unsub()
    emitNote({ role: 'chord', time: 2.0, dur: 0.5, midi: 64, vel: 0.6 })
    expect(seen).toHaveLength(1)
  })

  it('isolates a throwing subscriber so other subscribers and the scheduler continue', () => {
    const good = vi.fn()
    const unsubBad = subscribe(() => {
      throw new Error('boom')
    })
    const unsubGood = subscribe(good)

    expect(() =>
      emitNote({ role: 'drum', time: 3.0, dur: 0.05, midi: null, vel: 0.8, drum: 'snare' }),
    ).not.toThrow()
    expect(good).toHaveBeenCalledTimes(1)

    unsubBad()
    unsubGood()
  })
})
