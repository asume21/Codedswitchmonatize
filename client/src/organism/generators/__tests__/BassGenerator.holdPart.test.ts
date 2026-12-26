import { describe, it, expect, beforeEach, vi } from 'vitest'
import { createToneMock, mockPartDispose, mockPartClear, mockPartStart, mockPartStop } from './__mocks__/toneMock'
vi.mock('tone', () => createToneMock())
import { BassGenerator } from '../BassGenerator'
import { OState } from '../../state/types'
import * as Tone from 'tone'

// A physics snapshot dense enough that generateNotes returns notes.
// OState.Flow is a real enum member; OState.Playing does NOT exist. Flow falls
// through onStateTransition's Dormant/Awakening guards to the generic rebuild
// branch and yields a valid computeTargetLevel.
const physics = () => ({ mode: 'flow', pocket: 0.3, density: 0.6, flowDepth: 0.4 } as any)
const organism = () => ({ current: OState.Flow, flowDepth: 0.4 } as any)

describe('BassGenerator holds its Part across rebuilds', () => {
  beforeEach(() => {
    mockPartDispose.mockClear(); mockPartClear.mockClear(); mockPartStart.mockClear()
  })

  it('first build creates+starts a Part; a second rebuild mutates in place (no dispose)', () => {
    const bass = new BassGenerator()
    bass.setEnabled(true)

    // First build — a real start.
    bass.onStateTransition(OState.Flow, physics())
    expect(mockPartStart).toHaveBeenCalledTimes(1)
    const disposesAfterFirst = mockPartDispose.mock.calls.length

    // Force a second rebuild by changing behavior (bypass the throttle).
    ;(bass as any).lastRebuildTime = -Infinity
    ;(bass as any).currentBehavior = 'FORCE_DIFFERENT'
    ;(bass as any).kickAnchors = [0, 6, 16, 22, 32, 38, 48, 54]   // a line that really changed
    bass.processFrame(physics(), organism())

    // The second rebuild must MUTATE, not dispose+recreate.
    expect(mockPartClear).toHaveBeenCalled()
    expect(mockPartDispose.mock.calls.length).toBe(disposesAfterFirst) // no new dispose
    expect(mockPartStart).toHaveBeenCalledTimes(1)                     // no re-start
  })

  it('a chord change waits for the bar line instead of playing a bar early', () => {
    const transport = Tone.getTransport() as unknown as { state: string; ticks: number; PPQ: number; getTicksAtTime?: (t: number) => number }
    const before = { state: transport.state, ticks: transport.ticks, PPQ: transport.PPQ }
    const bass = new BassGenerator()
    bass.setEnabled(true)
    bass.onStateTransition(OState.Flow, physics())
    try {
      Object.assign(transport, { state: 'started', PPQ: 192, ticks: 768 + 10 })   // just inside bar 1
      mockPartClear.mockClear(); mockPartStart.mockClear(); mockPartStop.mockClear()
      ;(bass as any).lastRebuildTime = -Infinity
      ;(bass as any).rootMidi += 5
      ;(bass as any).rebuildPart(physics())
      expect(mockPartClear).not.toHaveBeenCalled()
      // The old Part is never stopped/rescheduled (that discards unfired notes) —
      // it plays up to the hand-over tick and is deaf from there on.
      expect(mockPartStop).not.toHaveBeenCalled()
      const calls = (Tone.Part as unknown as { mock: { calls: Array<[(t: number, e: unknown) => void, unknown[]]> } }).mock.calls
      const [oldLine, events] = calls.at(-2)!
      const heard = vi.spyOn(bass as any, 'getActiveVoice')
      transport.getTicksAtTime = () => 1535 - 48
      oldLine(1, events[0]); expect(heard).toHaveBeenCalledTimes(1)
      transport.getTicksAtTime = () => 1536
      oldLine(2, events[0]); expect(heard).toHaveBeenCalledTimes(1)
      expect(mockPartStart).toHaveBeenCalledWith('1536i', '2:0:0')       // new line enters there, in phase
    } finally { Object.assign(transport, before) }
  })
})
