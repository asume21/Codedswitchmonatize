// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { pickBestLoop, rememberBeat, sketchLoop } from '../loopPicker'
import { scoreLoop } from '../loopScore'
import { rapCompBars } from '../rapComp'
import { getCompTurn, getRapStyle, RAP_STYLES, setStyleTake } from '../../rap/rapStyles'
import { freshOnly, RECENT_BEATS_KEY, rememberUsed } from '../../rap/recentBeats'
import { getSessionSalt, setFreeplaySeed, setSessionSalt } from '../utils'

const STYLES = Object.keys(RAP_STYLES)
const totalOf = (style: string, salt: number) => scoreLoop(sketchLoop(style, salt)!).total

describe('pickBestLoop', () => {
  beforeEach(() => { localStorage.clear() })
  afterEach(() => { setFreeplaySeed(null); setStyleTake(null) })

  it.each(STYLES)('starts on a loop that scores better than a random one: %s', (style) => {
    setFreeplaySeed(null)
    let picked = 0
    let random = 0
    for (let i = 1; i <= 20; i++) {
      setSessionSalt(i * 7919)
      random += totalOf(style, i * 7919)
      picked += totalOf(style, pickBestLoop(style))
    }
    expect(picked).toBeGreaterThan(random)
  })

  it('never opens on the kicks, the chords or the chord rhythm of the beat before', () => {
    setFreeplaySeed(null)
    for (const style of STYLES) {
      const kicks: string[] = []
      const chords: string[] = []
      const comps: string[] = []
      for (let i = 1; i <= 12; i++) {
        setSessionSalt(i * 7919)
        pickBestLoop(style)
        rememberBeat(style)
        const { kicksA, kicksB, progressions } = getRapStyle(style)!
        kicks.push(JSON.stringify([kicksA, kicksB]))
        chords.push(JSON.stringify(progressions))
        comps.push(rapCompBars({ style: getRapStyle(style)!, gesture: 'stabs', turn: getCompTurn(), seed: 0 })[0].join())
      }
      for (let i = 1; i < 12; i++) {
        expect(kicks[i], style).not.toBe(kicks[i - 1])
        expect(chords[i], style).not.toBe(chords[i - 1])
        expect(comps[i], style).not.toBe(comps[i - 1])
      }
      expect(new Set(kicks).size, style).toBeGreaterThanOrEqual(4)
    }
  }, 20_000) // every style, twelve beats each

  it('shrugs off a tampered memory', () => {
    for (const bad of ['{', '{}', 'null', '[1,null,{"a":1}]', JSON.stringify(['kicks:x=' + 'y'.repeat(9999)]), '"<img src=x onerror=alert(1)>"']) {
      localStorage.setItem(RECENT_BEATS_KEY, bad)
      expect(freshOnly('key', [1, 2, 3])).toEqual([1, 2, 3])
    }
    for (let i = 0; i < 500; i++) rememberUsed('key', 'z'.repeat(500))
    expect(localStorage.getItem(RECENT_BEATS_KEY)!.length).toBeLessThan(30_000)
  })

  it('leaves a pinned beat alone', () => {
    setFreeplaySeed(404)
    expect(pickBestLoop('trap')).toBe(404)
    expect(getSessionSalt()).toBe(404)
  })

  it('leaves the salt alone for styles it cannot sketch', () => {
    setFreeplaySeed(null)
    setSessionSalt(123)
    expect(pickBestLoop('not-a-rap-style')).toBe(123)
  })

  it('sketching a candidate does not move the session', () => {
    setFreeplaySeed(null)
    setSessionSalt(55)
    sketchLoop('trap', 999)
    expect(getSessionSalt()).toBe(55)
  })

  it('does not always hand back the same tune', () => {
    setFreeplaySeed(null)
    const tunes = new Set<string>()
    for (let i = 1; i <= 20; i++) {
      setSessionSalt(i * 104729)
      tunes.add(JSON.stringify(sketchLoop('boom-bap', pickBestLoop('boom-bap'))!.lead))
    }
    expect(tunes.size).toBeGreaterThan(4)
  })
})
