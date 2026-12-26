// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'

vi.mock('../realisticAudio', () => ({ realisticAudio: { stopAllSounds: vi.fn() } }))
vi.mock('../professionalAudio', () => ({ professionalAudio: {} }))

import { globalAudioKillSwitch } from '../globalAudioKillSwitch'

describe('killAllAudio', () => {
  it('stops sources but leaves their wiring to Tone, whose dispose() throws otherwise', () => {
    const osc = { stop: vi.fn(), disconnect: vi.fn(), addEventListener: vi.fn() }
    const source = { stop: vi.fn(), disconnect: vi.fn(), addEventListener: vi.fn() }
    globalAudioKillSwitch.registerOscillator(osc as unknown as OscillatorNode)
    globalAudioKillSwitch.registerAudioSource(source as unknown as AudioBufferSourceNode)

    globalAudioKillSwitch.killAllAudio()

    expect(osc.stop).toHaveBeenCalledOnce()
    expect(source.stop).toHaveBeenCalledOnce()
    expect(osc.disconnect).not.toHaveBeenCalled()
    expect(source.disconnect).not.toHaveBeenCalled()
  })

  it('lets go of a source once it has finished playing', () => {
    const finished = Object.assign(new EventTarget(), { stop: vi.fn() })
    const playing = Object.assign(new EventTarget(), { stop: vi.fn() })
    globalAudioKillSwitch.registerAudioSource(finished as unknown as AudioBufferSourceNode)
    globalAudioKillSwitch.registerAudioSource(playing as unknown as AudioBufferSourceNode)
    finished.dispatchEvent(new Event('ended'))

    globalAudioKillSwitch.killAllAudio()

    expect(finished.stop).not.toHaveBeenCalled()
    expect(playing.stop).toHaveBeenCalledOnce()
  })
})
