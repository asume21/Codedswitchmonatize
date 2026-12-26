/**
 * Five Fingers of Death: five very different beats back to back, no stopping.
 * The freestyle challenge from the old command center, on the live surface.
 *
 * Rounds are whole phrases, counted on the Transport, so a beat never changes
 * mid-bar. The next beat is lined up one bar early (the engine carries the old
 * one to the downbeat) and the tempo moves exactly on the switch.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import * as Tone from 'tone'
import type { HipHopSubGenre } from '../../../organism/state/MusicalState'
import { TYPE_BEATS } from '../../../organism/generators/rap/typeBeats'
import { STYLE_OPTIONS, type StyleOption } from './liveModel'

/** Slow and fast alternate, so every switch is a real one. */
const FINGER_FAMILIES: readonly HipHopSubGenre[] = ['boom-bap', 'drill', 'lo-fi', 'trap', 'west-coast']
const ROUND_SEC = 24
const PHRASE_BARS = 4

/** One beat per family; which artist is the surprise. */
export function pickFingers(random: () => number = Math.random): StyleOption[] {
  return FINGER_FAMILIES.map((family) => {
    const beats = TYPE_BEATS.filter((t) => t.family === family)
    const { id } = beats[Math.min(beats.length - 1, Math.floor(random() * beats.length))]
    return STYLE_OPTIONS.find((s) => s.id === id)!
  })
}

/** The whole number of phrases closest to 24 seconds. */
export function roundBars(bpm: number): number {
  const barSec = 240 / bpm
  return Math.max(1, Math.round(ROUND_SEC / barSec / PHRASE_BARS)) * PHRASE_BARS
}

export interface FiveFingersView {
  fingers: StyleOption[]
  index: number
  barsLeft: number
}

interface Options {
  isRunning: boolean
  /** Line up a beat without touching the tempo. */
  playStyle: (style: StyleOption) => void
  setTempo: (bpm: number) => void
  /** Wake the band on what the screen says; resolves once it plays. */
  wake: () => Promise<void>
  onFinished: () => void
}

export function useFiveFingers(options: Options) {
  const latest = useRef(options)
  latest.current = options
  const [view, setView] = useState<FiveFingersView | null>(null)
  const eventsRef = useRef<number[]>([])
  const endTickRef = useRef(0)
  /** Goes up on every start and stop, so a slow wake cannot revive a stopped run. */
  const runRef = useRef(0)

  const stop = useCallback(() => {
    runRef.current += 1
    for (const id of eventsRef.current) Tone.getTransport().clear(id)
    eventsRef.current = []
    setView(null)
  }, [])

  const start = useCallback(async () => {
    stop()
    const run = runRef.current
    const fingers = pickFingers()
    const transport = Tone.getTransport()
    const barTicks = transport.PPQ * 4
    const at = (tick: number, fn: () => void) => {
      eventsRef.current.push(transport.scheduleOnce(() => {
        if (runRef.current === run) fn()
      }, `${tick}i`))
    }

    const playRound = (index: number, startTick: number) => {
      const bars = roundBars(fingers[index].defaultBpm)
      const endTick = startTick + bars * barTicks
      endTickRef.current = endTick
      setView({ fingers, index, barsLeft: bars })
      const next = fingers[index + 1]
      if (!next) {
        at(endTick, () => { stop(); latest.current.onFinished() })
        return
      }
      at(endTick - barTicks, () => latest.current.playStyle(next))
      at(endTick, () => {
        latest.current.setTempo(next.defaultBpm)
        playRound(index + 1, endTick)
      })
    }

    if (latest.current.isRunning) {
      // Two bars out: always far enough ahead for the band to hand over on.
      const firstTick = (Math.floor(transport.ticks / barTicks) + 2) * barTicks
      setView({ fingers, index: 0, barsLeft: roundBars(fingers[0].defaultBpm) })
      at(firstTick - barTicks, () => latest.current.playStyle(fingers[0]))
      at(firstTick, () => {
        latest.current.setTempo(fingers[0].defaultBpm)
        playRound(0, firstTick)
      })
      return
    }

    latest.current.playStyle(fingers[0])
    latest.current.setTempo(fingers[0].defaultBpm)
    await latest.current.wake()
    if (runRef.current !== run) return
    playRound(0, Math.floor(transport.ticks / barTicks) * barTicks)
  }, [stop])

  // Sleep ends the challenge. Only a running-to-asleep change counts: starting
  // from cold is asleep too.
  const wasRunning = useRef(options.isRunning)
  useEffect(() => {
    if (wasRunning.current && !options.isRunning) stop()
    wasRunning.current = options.isRunning
  }, [options.isRunning, stop])

  useEffect(() => () => stop(), [stop])

  const active = view !== null
  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => {
      const transport = Tone.getTransport()
      // The Transport runs ahead of the speakers: count what is being heard.
      const heard = transport.getTicksAtTime(Tone.immediate())
      const left = Math.ceil((endTickRef.current - heard) / (transport.PPQ * 4))
      setView((v) => {
        if (!v || !endTickRef.current) return v
        const barsLeft = Math.max(1, Math.min(roundBars(v.fingers[v.index].defaultBpm), left))
        return barsLeft === v.barsLeft ? v : { ...v, barsLeft }
      })
    }, 100)
    return () => clearInterval(timer)
  }, [active])

  return { view, start, stop }
}
