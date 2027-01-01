/**
 * The last beats the band played, newest first, so one can be played again
 * after a refresh or after New take replaced it.
 *
 * Kept in the browser per account (accountStorage.ts). Anything read back is
 * checked before the band is given it.
 */
import type { PerfRole } from '../../../organism/performance/performanceStream'
import { BAND_ROLES, LOOP_ROWS, type BeatRecipe } from '../../../organism/generators/playingBeat'
import { BEAT_SET } from '../../../organism/generators/rap/rapStyles'
import { readBandMix } from './bandMix'
import { readScene, type LiveScene } from './liveModel'
import type { LiveSettings } from './liveSession'
import { usePlayedBeats, type PlayedBeats } from './playedBeats'

export const BEAT_HISTORY_KEY = 'organism:beatHistory'
const KEEP = 20
const MAX_CHARS = 64_000
const ROLES: readonly PerfRole[] = ['drum', 'bass', 'chord', 'melody', 'texture']
const SEATS = ['drums', 'bass', 'chord', 'melody', 'texture'] as const

export type BeatSettings = Omit<LiveScene, 'name'> & Pick<LiveSettings, 'muted' | 'mix'>
export interface PlayedBeat { beat: BeatRecipe; settings: BeatSettings }

const isCount = (n: unknown, max: number): n is number => Number.isInteger(n) && (n as number) >= 0 && (n as number) <= max

function read(raw: unknown): PlayedBeat | null {
  const { beat, settings } = (raw ?? {}) as { beat?: Partial<BeatRecipe>; settings?: Record<string, unknown> }
  const scene = readScene(settings, 'beat')
  if (!scene || !beat || !isCount(beat.seed, 0x7fffffff) || !isCount(beat.cast, 0x7fffffff)) return null
  const rolls: Record<string, number> = {}
  for (const seat of SEATS) {
    const roll = beat.rolls?.[seat]
    if (isCount(roll, 1e6)) rolls[seat] = roll
  }
  const band: BeatRecipe['band'] = {}
  for (const role of BAND_ROLES) {
    const id: unknown = beat.band?.[role] // looked up by name in the band's own list, never used otherwise
    if (typeof id === 'string' && /^[a-z0-9-]{1,40}$/.test(id)) band[role] = id
  }
  const saved = beat.loops as { pack?: unknown; rows?: unknown } | undefined
  const rows = LOOP_ROWS.filter((r) => Array.isArray(saved?.rows) && saved.rows.includes(r))
  // The id goes into a web address: only the shape the server accepts.
  const loops = typeof saved?.pack === 'string' && /^[a-z0-9_-]{1,60}$/i.test(saved.pack) && rows.length
    ? { loops: { pack: saved.pack, rows } } : {}
  const { name: _name, ...rest } = scene
  const given = (settings?.muted ?? {}) as Record<string, unknown>
  const muted: LiveSettings['muted'] = {}
  for (const role of ROLES) if (given[role] === true) muted[role] = true
  return { beat: { seed: beat.seed, cast: beat.cast, rolls, band, ...loops, ...(isCount(beat.set, BEAT_SET) && beat.set >= 2 ? { set: beat.set } : {}) }, settings: { ...rest, muted, mix: readBandMix(settings?.mix) } }
}

function load(): PlayedBeat[] {
  try {
    const raw = localStorage.getItem(BEAT_HISTORY_KEY)
    if (!raw || raw.length > MAX_CHARS) return []
    const list: unknown = JSON.parse(raw)
    return Array.isArray(list) ? list.slice(0, KEEP).map(read).filter((b): b is PlayedBeat => b !== null) : []
  } catch {
    return []
  }
}

export function recordBeat(beat: BeatRecipe, settings: LiveSettings): void {
  const { mode, style, bpm, root, scale, swing, density, noteLengths, octaves, mutation, levels, master, fx, muted, mix } = settings
  const played: PlayedBeat = { beat, settings: { mode, style, bpm, root, scale, swing, density, noteLengths, octaves, mutation, levels, master, fx, muted, mix } }
  const beats = load() // another tab may have added some
  const at = beats.findIndex((b) => b.beat.seed === beat.seed)
  if (at === -1) beats.unshift(played)
  else beats[at] = played
  const kept = beats.slice(0, KEEP)
  try { localStorage.setItem(BEAT_HISTORY_KEY, JSON.stringify(kept)) } catch { /* full: this page still has them */ }
  usePlayedBeats.setState({ beats: kept, current: beat.seed })
}

/** What the button would play: asleep, the last beat; awake, the one before this. */
export function beatToReplay({ beats, current }: PlayedBeats, isRunning: boolean): PlayedBeat | null {
  const at = beats.findIndex((b) => b.beat.seed === current)
  return beats[isRunning ? at + 1 : Math.max(0, at)] ?? null
}

/** Read them again: on loading the page, and when the account changes. */
export function reloadBeatHistory(): void {
  usePlayedBeats.setState({ beats: load(), current: null })
}
reloadBeatHistory()
