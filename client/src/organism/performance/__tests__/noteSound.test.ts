import { describe, expect, it } from 'vitest'
import { readDrumSound, readSlide } from '../noteSound'

describe('drum recordings named in a project', () => {
  it('keeps the band\'s own, tuning included', () => {
    const own = { url: '/api/organism/kits/a/samples/Kick%20-%20Tight.wav?v=1', rate: 1.05, clapUrl: '/assets/drums/clap.wav' }
    expect(readDrumSound(own)).toEqual(own)
    const ringing = { url: '/api/samples/hihat_opentight.wav', rate: 1 }
    expect(readDrumSound(ringing)).toEqual(ringing)
  })

  it.each([
    'https://evil.example/assets/drums/x.wav', '//evil.example/assets/drums/x.wav', '/\\evil.example/assets/drums/x.wav',
    '/assets/drums/../../api/auth/logout', '/api/organism/kits/%2e%2e/%2e%2e/auth/logout', '/api/projects/1', '/api/samples/../auth/logout',
    'javascript:alert(1)', 'data:audio/wav;base64,AA', '', null, 7, '/assets/drums/' + 'x'.repeat(600),
  ])('refuses to fetch %s', (url) => {
    expect(readDrumSound({ url, rate: 1 })).toBeUndefined()
  })

  it('bounds speeds and slides', () => {
    expect(readDrumSound({ url: '/assets/drums/k.wav', rate: 1e9 })!.rate).toBe(1)
    expect(readSlide({ sec: 1e9 })).toEqual({ sec: 2 })
    expect([readSlide({ sec: 'x' }), readSlide(null), readSlide({ sec: -1 })]).toEqual([undefined, undefined, undefined])
  })
})
