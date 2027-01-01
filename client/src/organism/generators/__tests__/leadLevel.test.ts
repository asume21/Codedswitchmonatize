import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createToneMock } from './__mocks__/toneMock'

// The shared mock has no note lengths; held notes need them.
vi.mock('tone', () => {
  const tone = createToneMock() as any
  const names: Record<string, number> = { '1n': 16, '2n': 8, '4n.': 6, '4n': 4, '8n.': 3, '8n': 2, '16n': 1 }
  const sixteenths = (d: unknown) => (/^0:0:/.test(String(d)) ? Number(String(d).slice(4)) : names[String(d)] ?? 2)
  tone.Time = (d: unknown) => ({ toTicks: () => sixteenths(d) * (tone.getTransport().PPQ / 4), toSeconds: () => sixteenths(d) * 0.15 })
  return tone
})

import * as Tone from 'tone'
import { MelodyGenerator } from '../MelodyGenerator'
import { MelodyBehavior } from '../types'
import { deepenLead, harmoniseLead, riffLoopsFor, thinLead } from '../freeplay/leadLevel'
import { LEAD_DEEP, LEAD_FULL, LEAD_OFF, LEAD_RIFF, LEAD_TOUCHES, readLeadLevel } from '../../../../../shared/leadLevel'
import { getConductor, resetConductor } from '../../conductor/Conductor'
import { OState } from '../../state/types'

const len = (d: string) => (d.startsWith('0:0:') ? Number(d.slice(4)) : 2)
const n = (time: string, note: string, dur = '0:0:2') => ({ time, note, dur, vel: 0.8 })
const riff = [n('0:0:0', 'C4'), n('0:1:2', 'D4'), n('0:3:0', 'E4'), n('1:0:2', 'C4'), n('1:2:0', 'G4'), n('1:2:0', 'G5')]

describe('lead levels', () => {
  it('Off is silent, Touches is two moments in two bars with layers kept, the rest is untouched', () => {
    expect(thinLead(riff, LEAD_OFF)).toEqual([])
    expect(thinLead(riff, LEAD_TOUCHES).map((e) => e.note)).toEqual(['C4', 'G4', 'G5'])
    expect(thinLead(riff, LEAD_RIFF)).toEqual(riff)
    expect(thinLead(riff, LEAD_FULL)).toEqual(riff)
  })

  it('Riff never changes, Deep changes most, and a locked riff stays locked', () => {
    expect([LEAD_RIFF, LEAD_FULL, LEAD_DEEP].map((l) => riffLoopsFor(l, 4))).toEqual([0, 4, 2])
    expect(riffLoopsFor(LEAD_DEEP, 0)).toBe(0)
  })

  it('Deep rings into the gaps without overlapping, slides, climbs in the last bar only', () => {
    const deep = deepenLead(riff, len, 2, { slides: true, climb: (p) => `${p}+` })
    expect(deep.map((e) => len(e.dur))).toEqual([5.75, 5.75, 5.75, 5.75, 7.75, 7.75])
    expect(deep.map((e) => e.note)).toEqual(['C4', 'D4', 'E4', 'C4+', 'G4+', 'G5+'])
    expect(deepenLead(riff, len, 2, { slides: false, climb: null }).some((e) => 'art' in e)).toBe(false)
  })

  it('harmony is a quieter voice under held notes only', () => {
    const out = harmoniseLead([n('0:0:0', 'C4', '0:0:6'), n('0:2:0', 'D4')], len, () => 'A3')
    expect(out.map((e) => e.note)).toEqual(['C4', 'A3', 'D4'])
    expect(out[1].vel).toBeLessThan(out[0].vel)
  })

  it('reads hostile values as the lead as written', () => {
    for (const bad of [undefined, null, '<b>', NaN, -1, 5, 2.5]) expect(readLeadLevel(bad)).toBe(LEAD_FULL)
  })
})

describe('the band with the Lead slider', () => {
  beforeEach(() => { vi.clearAllMocks(); resetConductor() })
  const physics = (voiceActive = false) => ({ mode: 'heat', swing: 0.1, pocket: 0, density: 0.6, presence: 0, voiceActive }) as any
  const organism = { current: OState.Flow, flowDepth: 0.3, breathingWarmth: 0.8 } as any

  it('plays the same tune at every level, and going back gives back the same notes', () => {
    getConductor().setSubGenre?.('trap' as any)
    const melody = new MelodyGenerator()
    melody.setEnabled(true)
    melody.onStateTransition(OState.Flow, physics())
    const at = (level: number) => {
      melody.setLeadLevel(level)
      ;(melody as any).lastRebuildTime = -Infinity
      ;(melody as any).currentBehavior = MelodyBehavior.Lead
      ;(melody as any).rebuildPhrase(physics(), organism)
      return (Tone.Part as any).mock.calls.at(-1)[1] as Array<{ time: string; note: string }>
    }
    expect((melody as any).holdsRiff).toBe(true)
    const full = at(LEAD_FULL)
    expect(at(LEAD_OFF)).toEqual([])
    const touches = at(LEAD_TOUCHES)
    const plain = at(LEAD_RIFF)
    expect(touches.length).toBeGreaterThan(0)
    expect(touches.length).toBeLessThan(plain.length)
    for (const t of touches) expect(plain.some((p) => p.time === t.time && p.note === t.note)).toBe(true)
    const deep = at(LEAD_DEEP)
    const midi = (note: string) => ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'].indexOf(note.replace(/\d/, '')) + 12 * Number(note.at(-1))
    const second = deep.filter((e: any) => e.under) as Array<{ note: string; under: string }>
    expect(second.length).toBeGreaterThan(0)
    for (const e of second) expect([3, 4, 5]).toContain(midi(e.under) - midi(e.note))
    // The first bar is still the riff's own first bar.
    expect(deep.filter((e: any) => !e.under && e.time.startsWith('0:')).map((e) => e.note))
      .toEqual(plain.filter((e) => e.time.startsWith('0:')).map((e) => e.note))
    expect(at(LEAD_FULL)).toEqual(full)
  })

  it('backs off for a voice only when asked to', () => {
    const behaviorWith = (room: boolean) => {
      const melody = new MelodyGenerator()
      melody.setEnabled(true)
      melody.setMakesRoom(room)
      melody.onStateTransition(OState.Flow, physics(true))
      for (let i = 0; i < 400; i++) melody.processFrame(physics(true), organism)
      return (melody as any).currentBehavior
    }
    expect(behaviorWith(true)).toBe(MelodyBehavior.Hint)
    expect(behaviorWith(false)).toBe(MelodyBehavior.Lead)
  })
})
