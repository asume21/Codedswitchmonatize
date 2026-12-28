/**
 * The mic monitor fed the microphone back into the speakers.
 *
 * User: "when i try and use the mic for leading with my voice everything starts
 * sounding distorted", and confirmed the monitor toggle was ON.
 *
 * FloatingAudioMonitor connected mic -> gain(0.8) -> shared context destination,
 * having opened its OWN getUserMedia with echoCancellation/noiseSuppression/
 * autoGainControl all FALSE. Two separate faults in one path:
 *
 *   1. A second, COMPETING mic stream. AudioAnalysisEngine.getStream() exists
 *      precisely so callers can avoid this — its docstring says so in as many
 *      words — and this caller ignored it. Two opens with OPPOSITE processing
 *      constraints force the device to reconcile them, which on Windows means
 *      renegotiating the shared WASAPI session that output is also using.
 *   2. Echo cancellation off on a path that goes to the speakers. That is the one
 *      browser feature whose entire job is stopping this loop.
 *
 * Reusing the analyser's stream fixes both: one device open, and it already has
 * echo cancellation on.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

const player = { volume: 1, srcObject: null as MediaStream | null, play: vi.fn(async () => {}), pause: vi.fn() }
vi.stubGlobal('Audio', vi.fn(function () { return player }))

let leaks = false
let tell: (state: string) => void = () => {}
vi.mock('../audioContext', () => ({ getAudioContext: () => ({}), resumeAudioContext: async () => {} }))
vi.mock('../micLeak', async () => {
  const { openMic, RAW_VOICE } = await import('../micChoice')
  return {
    openLiveMic: vi.fn(() => openMic(RAW_VOICE)),
    watchForLeak: (_s: unknown, _c: unknown, on: (state: string) => void) => {
      tell = on
      const leaking = leaks
      leaks = false // the next one is opened cleaned
      on(leaking ? 'leaks' : 'clean')
      return () => {}
    },
  }
})
import { startMicMonitor, stopMicMonitor, isMonitorUsingSharedStream } from '../micMonitor'

function fakeStream(label: string) {
  const track = { stop: vi.fn(), label }
  return { getTracks: () => [track], getAudioTracks: () => [track], __track: track } as unknown as
    MediaStream & { __track: { stop: ReturnType<typeof vi.fn> } }
}

describe('micMonitor', () => {
  beforeEach(() => {
    stopMicMonitor()
    vi.clearAllMocks()
  })

  it('reuses the analyser stream instead of opening a competing one', async () => {
    const shared = fakeStream('shared')
    const gum = vi.fn()
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: gum } })

    await startMicMonitor(0.8, shared)

    expect(gum).not.toHaveBeenCalled()
    expect(isMonitorUsingSharedStream()).toBe(true)
  })

  it('does NOT stop a stream it does not own — that would kill the Organism input', async () => {
    const shared = fakeStream('shared')
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn() } })

    await startMicMonitor(0.8, shared)
    stopMicMonitor()

    expect(shared.__track.stop).not.toHaveBeenCalled()
  })

  it('opens its own stream when none is shared, and stops that one', async () => {
    const own = fakeStream('own')
    const gum = vi.fn(async () => own)
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: gum } })

    await startMicMonitor(0.8, null)
    expect(gum).toHaveBeenCalled()
    expect(isMonitorUsingSharedStream()).toBe(false)

    stopMicMonitor()
    expect(own.__track.stop).toHaveBeenCalled()
  })

  it('opens the mic raw: call processing warbles a voice you are hearing back', async () => {
    const gum = vi.fn(async () => fakeStream('own'))
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: gum } })

    await startMicMonitor(0.8, null)

    const constraints = gum.mock.calls[0][0] as { audio: Record<string, unknown> }
    expect(constraints.audio).toMatchObject({ echoCancellation: false, noiseSuppression: false, autoGainControl: false })
  })

  it('plays the mic straight to the output, never loud enough to push the beat into clipping', async () => {
    const shared = fakeStream('shared')
    await startMicMonitor(5, shared)
    expect(player.srcObject).toBe(shared)
    expect(player.play).toHaveBeenCalledTimes(1)
    expect(player.volume).toBe(0.6)
    stopMicMonitor()
    expect(player.pause).toHaveBeenCalled()
    expect(player.srcObject).toBeNull()
  })

  it('a headset that leaks the beat is never played raw', async () => {
    const gum = vi.fn(async () => fakeStream('own'))
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: gum } })
    leaks = true
    await startMicMonitor(0.8, fakeStream('shared')) // its owner reopens it
    expect(player.play).not.toHaveBeenCalled()
    stopMicMonitor()
    leaks = true
    await startMicMonitor(0.8, null) // its own: reopened, then played
    expect(gum).toHaveBeenCalledTimes(2)
    expect(player.play).toHaveBeenCalledTimes(1)
  })

  it('goes quiet while a beat that just started is checked', async () => {
    await startMicMonitor(0.8, fakeStream('shared'))
    player.pause.mockClear()
    tell('checking')
    expect(player.pause).toHaveBeenCalledTimes(1)
    tell('clean')
    expect(player.play).toHaveBeenCalledTimes(2)
  })

  it('turned off while the mic is still opening: the mic is let go', async () => {
    const own = fakeStream('own')
    let open: (s: MediaStream) => void = () => {}
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: () => new Promise<MediaStream>((r) => { open = r }) } })
    const starting = startMicMonitor(0.8, null)
    stopMicMonitor()
    open(own)
    await starting
    expect(own.__track.stop).toHaveBeenCalled()
    expect(player.play).not.toHaveBeenCalled()
  })
})
