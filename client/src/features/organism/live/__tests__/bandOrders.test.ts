// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { wantsRender } from '../../../../lib/astutelyIntent'
import { bandBriefing, describeOrder, ordersFromText, readReply } from '../bandOrders'
import { defaultLiveSettings } from '../liveSession'

const now = { ...defaultLiveSettings(), bpm: 90, density: 0.6 }
const ask = (text: string) => ordersFromText(text, now)

describe('telling the band what to do in plain words', () => {
  it.each([
    ['mute the drums', [{ do: 'mute', part: 'drum', on: true }]],
    ['bring the bass back in', [{ do: 'mute', part: 'bass', on: false }]],
    ['yo turn the 808s up', [{ do: 'level', part: 'bass', value: 0.9 }]],
    ['can you make the chords quieter?', [{ do: 'level', part: 'chord', value: 0.35 }]],
    ['solo the lead', [{ do: 'solo', part: 'melody' }]],
    ['make it busier', [{ do: 'density', value: 0.8 }]],
    ['slower', [{ do: 'bpm', value: 84 }]],
    ['set bpm to 120', [{ do: 'bpm', value: 120 }]],
    ['change the key to F# minor', [{ do: 'key', root: 6, scale: 'minor' }]],
    ['new beat', [{ do: 'new_take' }]],
    ['end the beat', [{ do: 'end' }]],
    ['ok wrap it up', [{ do: 'end' }]],
    ['stop the beat', [{ do: 'stop' }]],
    ['bring back the last beat', [{ do: 'last_beat' }]],
    ['make me a drill beat 144 bpm', [{ do: 'style', id: 'pop-smoke' }, { do: 'bpm', value: 144 }, { do: 'new_take' }]],
    ['make a beat with violin', [{ do: 'instrument', part: 'melody', id: 'violin' }, { do: 'new_take' }]],
    ['give me a mobb deep type beat', [{ do: 'style', id: 'mobb-deep' }, { do: 'new_take' }]],
  ])('%s', (text, orders) => expect(ask(text).map((o) => ('value' in o ? { ...o, value: Math.round(o.value * 100) / 100 } : o))).toEqual(orders))

  it.each([
    'why are the drums so loud', 'how do I mute the bass?', 'write me lyrics about the drums', 'what key goes up from F minor', 'the lead melody is nice',
  ])('leaves the beat alone: %s', (text) => expect(ask(text)).toEqual([]))
})

describe('an AI reply', () => {
  it('can run the band, and its orders are not shown as text', () => {
    expect(readReply('Drums out.\n<band>[{"do":"mute","part":"drum","on":true}]</band>'))
      .toEqual({ say: 'Drums out.', orders: [{ do: 'mute', part: 'drum', on: true }] })
  })
  it('can never do anything that is not on the list', () => {
    const hostile = [
      { do: 'render' }, { do: 'constructor', value: 1 }, { do: '__proto__', value: 1 }, { do: 'mute', part: 'constructor', on: true },
      { do: 'style', id: '<img onerror=1>' }, { do: 'bpm', value: 1e9 }, { do: 'level', part: 'bass', value: 'loud' }, { do: 'key', note: 'H' }, { do: 'instrument', part: 'chord', id: 'flute' }, { do: 'instrument', part: 'melody', id: 'x' }, null, 7,
    ]
    expect(readReply(`<band>${JSON.stringify(hostile)}</band>`).orders).toEqual([{ do: 'bpm', value: 180 }])
    expect(readReply('<band>{"do":"stop"').orders).toEqual([])
    expect(readReply(`<band>${JSON.stringify(Array(50).fill({ do: 'stop' }))}</band>`).orders).toHaveLength(12)
  })
  it('is told every order it may use', () => {
    const text = bandBriefing(now, true)
    for (const word of ['new_take', 'mobb-deep', 'harmonicMinor', '90 BPM']) expect(text).toContain(word)
    expect(text.length).toBeLessThan(4000) // the server cuts a message there
    expect(describeOrder({ do: 'level', part: 'bass', value: 0.9 })).toBe('bass at 90%')
  })
})

it('only a clear order starts a paid render', () => {
  for (const t of ['render this with ACE', 'please render the beat', 'final render of this track']) expect(wantsRender(t)).toBe(true)
  for (const t of ['replace the bass on this track', 'the final beat needs more space', 'why does this track bounce', 'how do I render a song?']) expect(wantsRender(t)).toBe(false)
})
