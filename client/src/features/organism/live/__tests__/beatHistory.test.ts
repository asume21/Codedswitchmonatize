// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { bindClientStateToUser } from '@/lib/clientStateOwner'
import { getPlayingBeat, setPlayingBeat } from '../../../../organism/generators/playingBeat'
import { BEAT_HISTORY_KEY, beatToReplay, recordBeat, reloadBeatHistory } from '../beatHistory'
import { defaultLiveSettings, resetLiveSession } from '../liveSession'
import { usePlayedBeats } from '../playedBeats'

const recipe = (seed: number) => ({ seed, cast: 7, rolls: { drums: 1, bass: 2 }, band: { lead: 'violin' } })
const play = (seed: number, change = {}) => recordBeat(recipe(seed), { ...defaultLiveSettings(), ...change })
const next = (isRunning: boolean) => beatToReplay(usePlayedBeats.getState(), isRunning)?.beat.seed

describe('playing a beat again', () => {
  beforeEach(() => { localStorage.clear(); reloadBeatHistory() })

  it('after a refresh, offers the last beat with its settings', () => {
    play(1); play(2, { bpm: 91, root: 5, muted: { bass: true } })
    reloadBeatHistory()
    const last = beatToReplay(usePlayedBeats.getState(), false)!
    expect(last.beat).toEqual(recipe(2))
    expect(last.settings).toMatchObject({ bpm: 91, root: 5, muted: { bass: true } })
  })

  it('remembers which set of patterns a beat came from, and accepts no other value', () => {
    const kept = (set: unknown) => {
      recordBeat({ ...recipe(5), set } as never, defaultLiveSettings())
      reloadBeatHistory()
      return beatToReplay(usePlayedBeats.getState(), false)!.beat.set
    }
    expect([kept(2), kept(3), kept(4)]).toEqual([2, 3, 4])
    for (const other of [undefined, 1, 99, '2', '<img>', {}]) expect(kept(other)).toBeUndefined()
  })

  it('while playing, steps back one beat at a time and then stops offering', () => {
    play(1); play(2); play(3)
    expect(next(true)).toBe(2)
    play(2)
    expect(next(true)).toBe(1)
    expect(next(false)).toBe(2) // asleep: the one just heard
    play(1)
    expect(next(true)).toBeUndefined()
  })

  it('a changed setting updates the beat instead of adding one', () => {
    play(1); play(1, { bpm: 77 })
    expect(usePlayedBeats.getState().beats.map((b) => b.settings.bpm)).toEqual([77])
  })

  it('a beat kept while the chords and melody shared one note length plays back with it on both', () => {
    play(1)
    const [kept] = JSON.parse(localStorage.getItem(BEAT_HISTORY_KEY)!)
    const reopened = (change: object) => {
      localStorage.setItem(BEAT_HISTORY_KEY, JSON.stringify([{ ...kept, settings: { ...kept.settings, ...change } }]))
      reloadBeatHistory()
      return beatToReplay(usePlayedBeats.getState(), false)!.settings.noteLengths
    }
    expect(reopened({ noteLengths: undefined, noteLength: 0.9 })).toEqual({ chord: 0.9, melody: 0.9 })
    expect(reopened({ noteLengths: { chord: 0.2, melody: 0.8 } })).toEqual({ chord: 0.2, melody: 0.8 })
    for (const bad of ['<img>', null, 7, { chord: 1e9, melody: 'x' }]) expect(reopened({ noteLengths: bad })).toEqual({ chord: 0.5, melody: 0.5 })
  })

  it('keeps 20', () => {
    for (let i = 0; i < 30; i++) play(i)
    expect(usePlayedBeats.getState().beats).toHaveLength(20)
    expect(next(false)).toBe(29)
  })

  it('ignores anything in storage that is not a usable beat', () => {
    play(1)
    const [good] = JSON.parse(localStorage.getItem(BEAT_HISTORY_KEY)!)
    const bad = [null, 5, {}, { ...good, beat: { seed: 'x', cast: 1 } }, { ...good, beat: { seed: 1e99, cast: 1 } },
      { ...good, settings: { ...good.settings, bpm: 1e9 } }, { ...good, settings: { ...good.settings, mode: '<img onerror=1>' } },
      { ...good, beat: { ...good.beat, band: { lead: '<img>', bass: 5, evil: 'piano' } }, settings: { ...good.settings, muted: { __proto__: null, evil: true, drum: 'yes' } } }]
    localStorage.setItem(BEAT_HISTORY_KEY, JSON.stringify(bad))
    reloadBeatHistory()
    const { beats } = usePlayedBeats.getState()
    expect(beats).toHaveLength(1)
    expect(beats[0].settings.muted).toEqual({})
    expect(beats[0].beat.band).toEqual({})
    for (const junk of ['{', '"x"', 'x'.repeat(70_000)]) {
      localStorage.setItem(BEAT_HISTORY_KEY, junk)
      reloadBeatHistory()
      expect(usePlayedBeats.getState().beats).toEqual([])
    }
  })

  it("never offers one account's beats to the next", () => {
    bindClientStateToUser('ann')
    play(1); setPlayingBeat(() => recipe(1))
    bindClientStateToUser('bob')
    resetLiveSession('bob')
    expect(getPlayingBeat()).toBeNull()
    expect(next(false)).toBeUndefined()
    expect(localStorage.getItem(BEAT_HISTORY_KEY)).toBeNull()
  })
})

describe('a beat built on recorded loops', () => {
  it('remembers which loops, and trusts only ids and parts it knows', () => {
    localStorage.clear(); reloadBeatHistory()
    const save = (loops: unknown) => { recordBeat({ ...recipe(1), loops } as never, defaultLiveSettings()); reloadBeatHistory(); return beatToReplay(usePlayedBeats.getState(), false)!.beat.loops }
    expect(save({ pack: 'cymatics-trap-150', rows: ['texture', 'drums'] })).toEqual({ pack: 'cymatics-trap-150', rows: ['drums', 'texture'] })
    for (const bad of [{ pack: '../../evil', rows: ['drums'] }, { pack: 'a?x=1', rows: ['drums'] }, { pack: 'ok', rows: ['<img>'] }, { pack: 'ok', rows: 'drums' }, 'x', null]) {
      expect(save(bad)).toBeUndefined()
    }
  })
})
