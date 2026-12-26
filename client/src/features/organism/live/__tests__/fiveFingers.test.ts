// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const BAR = 192 * 4
const h = vi.hoisted(() => ({ ticks: 0, id: 0, events: new Map<number, { tick: number; fn: () => void }>() }))
const transport = {
  PPQ: 192,
  get ticks() { return h.ticks },
  getTicksAtTime: () => h.ticks,
  scheduleOnce: (fn: () => void, at: string) => { h.events.set(++h.id, { tick: parseFloat(at), fn }); return h.id },
  clear: (id: number) => { h.events.delete(id) },
}
vi.mock('tone', () => ({ getTransport: () => transport, immediate: () => 0, now: () => 0 }))

import { getTypeBeat } from '../../../../organism/generators/rap/typeBeats'
import { pickFingers, roundBars, useFiveFingers } from '../fiveFingers'

/** Play forward to `tick`, firing what is due in order. */
function playTo(tick: number) {
  for (;;) {
    const due = [...h.events].filter(([, e]) => e.tick <= tick).sort((a, b) => a[1].tick - b[1].tick)[0]
    if (!due) break
    h.events.delete(due[0])
    h.ticks = due[1].tick
    due[1].fn()
  }
  h.ticks = tick
}

function setup(isRunning: boolean) {
  const log: Array<[string, unknown, number]> = []
  const opts = {
    isRunning,
    playStyle: (s: { id: string }) => { log.push(['style', s.id, h.ticks / BAR]) },
    setTempo: (bpm: number) => { log.push(['tempo', bpm, h.ticks / BAR]) },
    wake: vi.fn(async () => {}),
    onFinished: vi.fn(),
  }
  const hook = renderHook((p: typeof opts) => useFiveFingers(p), { initialProps: opts })
  return { log, opts, hook }
}

describe('Five Fingers of Death', () => {
  beforeEach(() => { h.ticks = 0; h.events.clear() })
  afterEach(() => { vi.restoreAllMocks() })

  it('picks five beats from five different families', () => {
    for (const r of [0, 0.5, 0.999, 1]) {
      const families = pickFingers(() => r).map((s) => getTypeBeat(s.id)!.family)
      expect(families).toEqual(['boom-bap', 'drill', 'lo-fi', 'trap', 'west-coast'])
    }
  })

  it('makes each round whole phrases, near 24 seconds', () => {
    expect(roundBars(90)).toBe(8)
    expect(roundBars(144)).toBe(16)
    for (const s of pickFingers(() => 0)) {
      const sec = roundBars(s.defaultBpm) * (240 / s.defaultBpm)
      expect(roundBars(s.defaultBpm) % 4).toBe(0)
      expect(sec).toBeGreaterThan(17)
      expect(sec).toBeLessThan(31)
    }
  })

  it('lines up each beat a bar early and moves the tempo on the downbeat', async () => {
    const { log, opts, hook } = setup(false)
    await act(async () => { await hook.result.current.start() })
    expect(opts.wake).toHaveBeenCalledTimes(1)
    const fingers = hook.result.current.view!.fingers
    act(() => playTo(500 * BAR))

    let bar = 0
    const expected: Array<[string, unknown, number]> = [
      ['style', fingers[0].id, 0], ['tempo', fingers[0].defaultBpm, 0],
    ]
    for (let i = 1; i < 5; i++) {
      bar += roundBars(fingers[i - 1].defaultBpm)
      expected.push(['style', fingers[i].id, bar - 1], ['tempo', fingers[i].defaultBpm, bar])
    }
    expect(log).toEqual(expected)
    expect(opts.onFinished).toHaveBeenCalledTimes(1)
    expect(hook.result.current.view).toBeNull()
  })

  it('joins a playing band on a downbeat without waking it again', async () => {
    h.ticks = 5.4 * BAR
    const { log, opts, hook } = setup(true)
    await act(async () => { await hook.result.current.start() })
    expect(opts.wake).not.toHaveBeenCalled()
    act(() => playTo(7 * BAR))
    expect(log.map(([what, , at]) => [what, at])).toEqual([['style', 6], ['tempo', 7]])
  })

  it('Sleep ends it and nothing changes afterwards', async () => {
    const { log, opts, hook } = setup(true)
    await act(async () => { await hook.result.current.start() })
    hook.rerender({ ...opts, isRunning: false })
    expect(hook.result.current.view).toBeNull()
    act(() => playTo(500 * BAR))
    expect(log).toEqual([])
    expect(opts.onFinished).not.toHaveBeenCalled()
  })

  it('a stop during a slow wake stays stopped', async () => {
    const { opts, hook } = setup(false)
    let awake = () => {}
    opts.wake.mockImplementation(() => new Promise<void>((r) => { awake = r }))
    let started: Promise<void>
    act(() => { started = hook.result.current.start() })
    act(() => hook.result.current.stop())
    await act(async () => { awake(); await started })
    expect(hook.result.current.view).toBeNull()
    expect(h.events.size).toBe(0)
  })
})
