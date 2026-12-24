/**
 * The Organism's analysis mic was opened like a video call.
 *
 * Symptom (2026-10-10, SM58 -> XLR interface, wired headphones): turning on
 * "React to Voice" made the live mic sound terrible and the music sound like
 * blown speakers. React to Voice switches input to Mic, which runs this open.
 *
 * It asked getUserMedia for echoCancellation, noiseSuppression AND
 * autoGainControl. On Windows, Chrome's AGC works by moving the SYSTEM mic level
 * -- on a USB interface that is the input gain, so the interface's own direct
 * monitor clips. Echo cancellation puts the device into Windows call processing,
 * the same device-session renegotiation that already bit this path once (see
 * AudioAnalysisEngine.sampleRate.test.ts). AGC also silently invalidates the
 * adaptive VAD threshold, which measures beat bleed once at mic start and
 * assumes the gain stays put afterwards.
 *
 * Beat bleed -- the reason anyone would want this processing on an ANALYSIS
 * path -- is already handled by that adaptive threshold. So the analysis mic
 * opens raw, like every recording path in the codebase.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { AudioAnalysisEngine } from '../AudioAnalysisEngine'

afterEach(() => vi.unstubAllGlobals())

describe('AudioAnalysisEngine mic open', () => {
  it('asks for a raw mic: no echo cancellation, noise suppression or auto gain', async () => {
    // Capture the request, then refuse it so start() stops before touching
    // the AudioContext (which jsdom does not have).
    const gum = vi.fn().mockRejectedValue(new Error('stop here'))
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: gum } })

    await expect(new AudioAnalysisEngine().start()).rejects.toThrow('stop here')

    expect(gum).toHaveBeenCalledTimes(1)
    const audio = gum.mock.calls[0][0].audio
    expect(audio.echoCancellation).toBe(false)
    expect(audio.noiseSuppression).toBe(false)
    expect(audio.autoGainControl).toBe(false)
    // And still no pinned rate -- the earlier fix must not regress.
    expect(audio.sampleRate).toBeUndefined()
  })
})
