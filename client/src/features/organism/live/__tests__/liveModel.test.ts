import { describe, it, expect, vi } from 'vitest'
import { OState } from '../../../../organism/state/types'
import {
  leadRiffGrid,
  stateCells,
  sectionIndex,
  voiceLabel,
  chordLabel,
  tapTempo,
  levelToMultiplier,
  DEFAULT_LEVELS,
  loadScenes,
  saveScenes,
  cloneDefaultScenes,
  createSafeEngineActions,
  sceneStorageKey,
} from '../liveModel'

function makeFakeStorage(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial))
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v)
    },
  }
}

describe('liveModel (Task 3)', () => {
  it('computes stateCells tones accurately for dormant and active states', () => {
    const dormant = stateCells(OState.Dormant, false)
    expect(dormant.map((c) => c.tone)).toEqual(['current', 'idle', 'idle', 'idle'])

    const flow = stateCells(OState.Flow, true)
    expect(flow.map((c) => c.tone)).toEqual(['passed', 'passed', 'passed', 'current'])
  })

  it('maps engine section names onto the 5 section strip indices', () => {
    expect(sectionIndex('intro')).toBe(0)
    expect(sectionIndex('verse')).toBe(1)
    expect(sectionIndex('build')).toBe(2)
    expect(sectionIndex('hook')).toBe(2)
    expect(sectionIndex('breakdown')).toBe(3)
    expect(sectionIndex('drop')).toBe(4)
    expect(sectionIndex('drop2')).toBe(4)
    expect(sectionIndex('outro')).toBe(-1)
    expect(sectionIndex('none')).toBe(-1)
  })

  it('formats voiceLabel and chordLabel cleanly', () => {
    expect(voiceLabel(false, true)).toBe('Mic off')
    expect(voiceLabel(true, false)).toBe('Waiting')
    expect(voiceLabel(true, true)).toBe('Active')

    expect(chordLabel(null)).toBe('—')
    expect(chordLabel({ rootOffset: 0, intervals: [0, 3, 7], label: 'i' }, 5)).toBe('Fm')
    expect(chordLabel({ symbol: 'Cm7' })).toBe('Cm7')
  })

  it('levelToMultiplier never returns 0 (quiet never means off)', () => {
    for (const role of Object.keys(DEFAULT_LEVELS) as Array<keyof typeof DEFAULT_LEVELS>) {
      expect(levelToMultiplier(role, 0)).toBeGreaterThan(0)
      // Untouched slider = the tuned mix, so Wake doesn't re-balance the band
      expect(levelToMultiplier(role, DEFAULT_LEVELS[role])).toBeCloseTo(1, 5)
      expect(levelToMultiplier(role, 1)).toBeGreaterThan(1)
    }
  })

  it('every slider keeps getting louder all the way to 100%', () => {
    const db = (gain: number) => 20 * Math.log10(gain)
    for (const role of Object.keys(DEFAULT_LEVELS) as Array<keyof typeof DEFAULT_LEVELS>) {
      const at = [0.7, 0.8, 0.9, 1].map((v) => db(levelToMultiplier(role, v)))
      for (let i = 1; i < at.length; i++) expect(at[i] - at[i - 1]).toBeGreaterThan(1)
      expect(at[3]).toBeGreaterThanOrEqual(6 - 1e-9)
    }
    const setMasterFaderDb = vi.fn()
    const actions = createSafeEngineActions({ orchestrator: null, physicsEngine: null, mixEngine: { setMasterFaderDb } })
    for (const v of [0.4, 0.8, 0.9, 1, NaN]) actions.setMasterLevel(v)
    const heard = setMasterFaderDb.mock.calls.map(([v]) => v)
    ;[-6.02, 0, 4.5, 9, 0].forEach((want, i) => expect(heard[i]).toBeCloseTo(want, 1))
  })

  it('Review Focus 5: tapTempo requires >=3 taps within 2.5s and clamps to 60–180 BPM', () => {
    let state = tapTempo([], 1000)
    expect(state.bpm).toBeNull()
    state = tapTempo(state.taps, 1500)
    expect(state.bpm).toBeNull() // only 2 taps -> no BPM change
    state = tapTempo(state.taps, 2000)
    expect(state.bpm).toBe(120)

    // Fast taps (100 ms apart = 600 BPM) clamp to 180
    let fast = tapTempo([], 0)
    fast = tapTempo(fast.taps, 100)
    fast = tapTempo(fast.taps, 200)
    expect(fast.bpm).toBe(180)

    // Slow taps (2000 ms apart = 30 BPM) clamp to 60
    let slow = tapTempo([], 0)
    slow = tapTempo(slow.taps, 2000)
    slow = tapTempo(slow.taps, 4000)
    expect(slow.bpm).toBe(60)

    // Gap > 2500 ms resets tap window
    const reset = tapTempo(slow.taps, 7000)
    expect(reset.taps).toEqual([7000])
    expect(reset.bpm).toBeNull()
  })

  it('Review Focus 4: loadScenes ignores another user key, malformed JSON, out-of-range numbers, and guests never write', () => {
    const scenesA = cloneDefaultScenes()
    scenesA[0].name = 'User A Custom'
    scenesA[0].bpm = 155

    const storage = makeFakeStorage()
    expect(saveScenes('user-a', scenesA, storage)).toBe(true)

    // Guest cannot write and always gets defaults
    expect(saveScenes(null, scenesA, storage)).toBe(false)
    expect(loadScenes(null, storage)[0].name).toBe('Cypher')

    // User B does NOT read User A's scenes
    expect(loadScenes('user-b', storage)[0].name).toBe('Cypher')
    expect(loadScenes('user-a', storage)[0].name).toBe('User A Custom')

    // Malformed JSON -> defaults
    const badJson = makeFakeStorage({ [sceneStorageKey('user-a')]: '{bad json' })
    expect(loadScenes('user-a', badJson)[0].bpm).toBe(142)

    // Out-of-range numbers (bpm: 9999) -> defaults
    const outOfRange = cloneDefaultScenes()
    ;(outOfRange[0] as any).bpm = 9999
    const hostileBpm = makeFakeStorage({ [sceneStorageKey('user-a')]: JSON.stringify(outOfRange) })
    expect(loadScenes('user-a', hostileBpm)[0].bpm).toBe(142)
  })

  it('Review Focus 1: safe engine actions no-op cleanly when engines are null before first Wake', () => {
    const actions = createSafeEngineActions({
      orchestrator: null,
      mixEngine: null,
      physicsEngine: null,
    })

    expect(() => {
      actions.setBpm(140)
      actions.setKeyScale(5, 'minor')
      actions.setStyle('trap', 140)
      actions.setMode('heat')
      actions.setChannelMuted('drum', true)
      actions.setSolo('bass')
      actions.setMasterLevel(0.8)
      actions.setFx({ reverb: 0.3, delay: 0.2, drive: 0.2, cutoff: 1 })
      actions.setMutationRate(0.5)
      actions.setSwing(0.15)
    }).not.toThrow()
  })
})

describe('leadRiffGrid', () => {
  const note = (time: number, midi: number) => ({ role: 'melody' as const, time, midi, dur: 0.1, vel: 0.7 })
  const stepAt = (time: number) => time * 10 // ten 16ths a second

  it('puts each heard note on its own 16th, top octave named, and hides notes not heard yet', () => {
    const grid = leadRiffGrid([note(0.4, 60), note(0.79, 65), note(0.8, 80), note(1.2, 62)], 1.0, stepAt)
    expect(grid.step).toBe(10)
    expect(grid.cells.map((c, i) => (c ? `${i}:${c}` : '')).filter(Boolean)).toEqual(['4:C', '8:G#'])
  })

  it('wraps every two bars and drops what is older', () => {
    const grid = leadRiffGrid([note(0.4, 60), note(3.6, 67)], 3.7, stepAt)
    expect(grid.step).toBe(5)
    expect(grid.cells[4]).toBe('G')
    expect(grid.cells.filter(Boolean)).toHaveLength(1)
  })

  it('is empty before the song starts', () => {
    expect(leadRiffGrid([], 0, () => NaN)).toEqual({ step: -1, cells: Array(32).fill(null) })
  })
})
