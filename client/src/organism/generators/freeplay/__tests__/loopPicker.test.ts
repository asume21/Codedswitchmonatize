import { afterEach, describe, expect, it } from 'vitest'
import { pickBestLoop, sketchLoop } from '../loopPicker'
import { scoreLoop } from '../loopScore'
import { RAP_STYLES } from '../../rap/rapStyles'
import { getSessionSalt, setFreeplaySeed, setSessionSalt } from '../utils'

const STYLES = Object.keys(RAP_STYLES)
const totalOf = (style: string, salt: number) => scoreLoop(sketchLoop(style, salt)!).total

describe('pickBestLoop', () => {
  afterEach(() => { setFreeplaySeed(null) })

  it('starts on a loop that scores better than a random one, in every rap style', () => {
    setFreeplaySeed(null)
    for (const style of STYLES) {
      let picked = 0
      let random = 0
      for (let i = 1; i <= 20; i++) {
        setSessionSalt(i * 7919)
        random += totalOf(style, i * 7919)
        picked += totalOf(style, pickBestLoop(style))
      }
      expect(picked, style).toBeGreaterThan(random)
    }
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
