import { beforeEach, describe, expect, it, vi } from 'vitest'
const send = vi.hoisted(() => vi.fn())
vi.mock('@/lib/projectInbox', () => ({ sendToProject: send }))
vi.mock('../../../../lib/projectInbox', () => ({ sendToProject: send }))
vi.mock('@/lib/uploadAudio', () => ({ persistAudioUrl: async (_url: string, name: string) => `/objects/${name}` }))
import { sendTakeToMix } from '../sendTakeToMix'
import { takeEvents } from '../../../../stores/organismToStudioBridge'

const note = (step: number, generator = 'drum') => ({ frameIndex: 0, timestamp: 0, generator, eventType: 'note_on', pitch: 36, step, bpm: 120 }) as any
const session = (extra = {}) => ({
  sessionId: 's1', createdAt: 0, durationMs: 4000, midiBlob: null, lyrics: null,
  vocalBlob: new Blob(['v']), beatBlob: new Blob(['b']),
  dna: { generatorEvents: [note(0), note(8), note(17)] }, take: { startStep: 0, endStep: 30 },
  band: { title: 'HEAT', bpm: 120, key: 'F#', keyMode: 'minor', mutedParts: ['bass'], mix: { drum: { volume: 0.33 } } },
  ...extra,
}) as any
const sent = () => {
  const items = send.mock.calls.map(([item]) => item)
  return { parts: items.find((i) => i.kind === 'snapshot')?.snapshot, beat: items.find((i) => /-beat$/.test(i.trackId)), voice: items.find((i) => /-vocal$/.test(i.trackId)) }
}
beforeEach(() => {
  send.mockClear()
  URL.createObjectURL = () => 'blob:x'
  URL.revokeObjectURL = () => {}
})

describe('a take in MIX plays its beat once', () => {
  it('a plain mic: the parts play, the beat recording waits', async () => {
    await sendTakeToMix(session({ beatDelayMs: 500 }))
    const { parts, beat, voice } = sent()
    expect(parts.mutedParts).toEqual(['bass'])
    expect(beat).toMatchObject({ muted: true, startBar: 0.25 })
    expect(voice.muted).toBeFalsy()
    expect(voice.startBar).toBe(0)
  })

  it('a mixer that recorded the beat with the voice: only the voice track plays, and it says so', async () => {
    const said = await sendTakeToMix(session({ voiceHasBeat: true }))
    const { parts, beat, voice } = sent()
    expect(parts.mutedParts).toHaveLength(5)
    expect(beat.muted).toBe(true)
    expect(voice.muted).toBeFalsy()
    expect(said).toMatch(/not doubled/)
  })

  it('the same without editable parts', async () => {
    await sendTakeToMix(session({ voiceHasBeat: true, dna: null }))
    expect(sent().beat.muted).toBe(true)
    send.mockClear()
    await sendTakeToMix(session({ dna: null }))
    expect(sent().beat.muted).toBe(false)
  })

  it('goes with the mix and key it was recorded with, whatever the band does now', async () => {
    await sendTakeToMix(session())
    expect(sent().parts).toMatchObject({ key: 'F#', bpm: 120, mix: { drum: { volume: 0.33 } } })
  })
})

it('a take keeps the notes of its own bars only', () => {
  const steps = (take?: any) => takeEvents([note(3), note(15.9), note(20), note(31.9), note(32)], take).map((e) => e.step)
  expect(steps({ startStep: 18, endStep: 30 })).toEqual([15.9, 20, 31.9])
  expect(steps()).toHaveLength(5)
})
