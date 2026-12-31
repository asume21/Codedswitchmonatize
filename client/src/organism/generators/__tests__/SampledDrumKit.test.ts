import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createToneMock } from './__mocks__/toneMock'
import type { OrganismKitSample } from '../../instruments/OrganismKitCache'

vi.mock('tone', () => createToneMock())
vi.mock('../../instruments/OrganismKitCache', () => ({
  loadOrganismKits: vi.fn(),
}))

import * as Tone from 'tone'
import { loadOrganismKits } from '../../instruments/OrganismKitCache'
import { BEAT_BOOKS, bookOf } from '../rap/beatBooks'
import { DrumInstrument } from '../types'
import { buildSampleKitDefinitionFromSamples, pickFromPool, SampledDrumKit, velocityToGain } from '../SampledDrumKit'

const sample = (role: OrganismKitSample['role'], fileName: string): OrganismKitSample => ({
  role,
  fileName,
  relativePath: fileName,
  url: `/api/organism/kits/infinity-real-beat/samples/${encodeURIComponent(fileName)}`,
})

describe('buildSampleKitDefinitionFromSamples', () => {
  it('builds controlled pools for infinity-real-beat using preferred sample pools', () => {
    const definition = buildSampleKitDefinitionFromSamples('infinity-real-beat', [
      sample('perc', 'Clap - Crackle 1.wav'),
      sample('kick', 'Kick - Tight.wav'),
      sample('kick', 'Kick - Hard.wav'),
      sample('kick', 'Kick - Thumpster.wav'),
      sample('snare', 'Snare - Tight.wav'),
      sample('snare', 'Snare - OG.wav'),
      sample('snare', 'Snare - Snapper.wav'),
      sample('hat', 'Hat - Sizzle.wav'),
      sample('hat', 'Hat - Noise.wav'),
      sample('hat', 'Hat - Vinyl.wav'),
      sample('hat', 'Hat - Sweet.wav'),
      sample('perc', 'Perc - Analog 1.wav'),
      sample('perc', 'Perc - Retrostick.wav'),
    ])

    expect(definition).not.toBeNull()
    expect(definition?.kick).toHaveLength(3)
    expect(definition?.snare).toHaveLength(3)
    expect(definition?.hatClosed).toEqual(expect.arrayContaining([
      expect.stringContaining('Hat%20-%20Sizzle.wav'),
      expect.stringContaining('Hat%20-%20Noise.wav'),
    ]))
    expect(definition?.hatOpen).toEqual(expect.arrayContaining([
      expect.stringContaining('Hat%20-%20Vinyl.wav'),
      expect.stringContaining('Hat%20-%20Sweet.wav'),
    ]))
    expect(definition?.perc.every((url) => url.includes('Perc%20-'))).toBe(true)
  })

  it('falls back to role pools for unknown kits', () => {
    const definition = buildSampleKitDefinitionFromSamples('unknown-kit', [
      sample('kick', 'A Kick.wav'),
      sample('snare', 'A Snare.wav'),
      sample('hat', 'Closed Hat.wav'),
      sample('tom', 'Floor Tom.wav'),
    ])

    expect(definition).toMatchObject({
      kick: [expect.stringContaining('A%20Kick.wav')],
      snare: [expect.stringContaining('A%20Snare.wav')],
      hatClosed: [expect.stringContaining('Closed%20Hat.wav')],
      perc: [expect.stringContaining('Floor%20Tom.wav')],
    })
    expect(definition?.hatOpen).toEqual(definition?.hatClosed)
  })

  it('accepts generically named hats by partitioning their role pool', () => {
    const definition = buildSampleKitDefinitionFromSamples('unknown-kit', [
      sample('kick', 'Kick One.wav'),
      sample('snare', 'Snare One.wav'),
      sample('hat', 'Hat A.wav'),
      sample('hat', 'Hat B.wav'),
      sample('perc', 'Perc One.wav'),
    ])

    expect(definition?.hatClosed).toHaveLength(1)
    expect(definition?.hatOpen).toHaveLength(1)
  })

  it('keeps ghost velocities audible while preserving accent contrast', () => {
    expect(velocityToGain(0)).toBe(0)
    expect(velocityToGain(0.2)).toBeGreaterThanOrEqual(0.12)
    expect(velocityToGain(0.2)).toBeLessThan(velocityToGain(0.7))
    expect(velocityToGain(1)).toBe(1)
  })
})

describe('hat naming', () => {
  it('trusts the sound checkpoint over the title, and borrows a ringing hat', () => {
    const definition = buildSampleKitDefinitionFromSamples('unknown-kit', [
      sample('kick', 'Kick One.wav'), sample('snare', 'Snare One.wav'), sample('perc', 'Perc One.wav'),
      { ...sample('hat', 'Hat - Open Road.wav'), hat: 'closed' as const },
    ])
    expect(definition?.hatClosed).toEqual([expect.stringContaining('Open%20Road.wav')])
    expect(definition?.hatOpen).toEqual(expect.arrayContaining(['/assets/drums/cymatics/hat-open.wav']))
  })

  it('never takes an open hat for a closed one because of its title', () => {
    const definition = buildSampleKitDefinitionFromSamples('unknown-kit', [
      sample('kick', 'Kick One.wav'), sample('snare', 'Snare One.wav'), sample('perc', 'Perc One.wav'),
      sample('hat', 'Open Hat - Closed Party.wav'), sample('hat', 'Hi Hat - Baby.wav'),
    ])
    expect(definition?.hatClosed).toEqual([expect.stringContaining('Hi%20Hat%20-%20Baby.wav')])
    expect(definition?.hatOpen).toEqual([expect.stringContaining('Closed%20Party.wav')])
  })
})

describe('an artist\'s own drums', () => {
  const approved = JSON.parse(readFileSync('server/data/approved-sounds.json', 'utf8')).sounds as Record<string, { verdict: string }>
  const KIT = 'server/Assets/organism-kits/infinity-real-beat/'
  const files = Object.keys(approved).filter((f) => f.startsWith(KIT) && approved[f].verdict !== 'rejected').map((f) => f.slice(KIT.length))
  const kitSamples = files.map((f) => sample(f.startsWith('Kick') ? 'kick' : f.startsWith('Snare') ? 'snare' : f.startsWith('Hat') ? 'hat' : 'perc', f))
  const load = async () => {
    vi.mocked(loadOrganismKits).mockResolvedValue({
      success: true, bestKitId: 'infinity-real-beat', count: 1,
      kits: [{ id: 'infinity-real-beat', name: '', licenseNote: '', root: '', priority: 0, samples: kitSamples }],
    })
    const kit = new SampledDrumKit(new Tone.Gain(0))
    await vi.waitFor(() => expect(kit.getKitSource()).toBe('private:infinity-real-beat'))
    return kit
  }
  const heard = (kit: SampledDrumKit) =>
    [DrumInstrument.Kick, DrumInstrument.Snare, DrumInstrument.Hat, DrumInstrument.Perc]
      .map((d) => decodeURIComponent(kit.soundOf(d, 0.9, false)?.url.split('/').pop() ?? ''))
  beforeEach(() => vi.spyOn(console, 'info').mockImplementation(() => {}))

  it('only names recordings that are on the approved list', () => {
    for (const [id, { drums }] of Object.entries(BEAT_BOOKS)) {
      for (const name of Object.values(drums).flat()) {
        const file = name.startsWith('/api/samples/') ? name.replace('/api/samples/', 'audio/samples/')
          : name.startsWith('/') ? name.replace('/assets/', 'server/Assets/') : KIT + name
        expect(approved[file]?.verdict, `${id}: ${file}`).toMatch(/passed|fixed/)
      }
    }
  })

  it('keeps the approved trap beat (seed 404) on the drums it was heard on', async () => {
    const kit = await load()
    kit.castForNewBeat(404, 'metro-boomin')
    expect(heard(kit)).toEqual(['Kick - Hard.wav', 'Snare - OG.wav', 'Hat - Micro.wav', 'Perc - Analog 1.wav'])
  })

  it('gives another artist other drums, and a saved beat the ones it had', async () => {
    const kit = await load()
    kit.castForNewBeat(7)
    const before = heard(kit)
    kit.castForNewBeat(7, 'metro-boomin')
    const metro = heard(kit)
    kit.castForNewBeat(7, 'southside')
    const southside = heard(kit)
    southside.forEach((file, i) => expect(file).not.toBe(metro[i]))
    for (const id of ['nas', 'eminem', 'ti', 'madlib']) kit.preload(id) // shelves come and go
    expect(heard(kit)).toEqual(southside)
    kit.castForNewBeat(7)
    expect(heard(kit)).toEqual(before)
  })

  it('plays the drum it reports, once, and never a clap by name on top', async () => {
    const kit = await load()
    const pool = bookOf('dr-dre')!.drums
    const salt = Array.from({ length: 200 }, (_, i) => i).find((i) => pickFromPool(pool, 'snare', i).includes('Clappers'))!
    kit.castForNewBeat(salt, 'dr-dre')
    const { start } = vi.mocked(Tone.Player).mock.results[0].value as { start: ReturnType<typeof vi.fn> } // one for all players here
    start.mockClear()
    kit.trigger(DrumInstrument.Snare, 1, 0.9)
    expect(start).toHaveBeenCalledTimes(1)
    expect(kit.soundOf(DrumInstrument.Snare, 0.9, false)?.clapUrl).toBeUndefined()
  })

  it('picks each drum on its own', () => {
    const pool = bookOf('zaytoven')!.drums
    const kits = new Set(Array.from({ length: 4000 }, (_, i) =>
      (['kick', 'snare', 'hatClosed', 'perc'] as const).map((v) => pickFromPool(pool, v, i)).join()))
    expect(kits.size).toBe(4 * 4 * 4 * 3)
  })
})
