/**
 * What the player adds to each part's tuned sound in the MIX mixer. All zeros is
 * the band exactly as tuned.
 */
import { DEFAULT_MIX_CONFIG } from '../../../organism/mix/types'
import type { PartMix } from '../../../organism/mix/partMix'
import type { PerfRole } from '../../../organism/performance/performanceStream'
import { sendDb, type TrackMixFields } from '../../../lib/mixStrip'
import { DEFAULT_FX, levelToMultiplier } from './liveModel'
import type { LiveSettings } from './liveSession'

export type BandMix = Record<PerfRole, PartMix>
export const MIX_ROLES: readonly PerfRole[] = ['drum', 'bass', 'chord', 'melody', 'texture']
const FLAT: PartMix = { pan: 0, low: 0, high: 0, hall: 0, echo: 0 }
const RANGE: Record<keyof PartMix, [number, number]> = { pan: [-1, 1], low: [-12, 12], high: [-12, 12], hall: [0, 1], echo: [0, 1] }

/** Anything missing or out of range is left as tuned. */
export function readBandMix(raw: unknown): BandMix {
  const given = (raw && typeof raw === 'object' ? raw : {}) as Record<string, Record<string, unknown> | undefined>
  return Object.fromEntries(MIX_ROLES.map((role) => {
    const part = { ...FLAT }
    for (const key of Object.keys(RANGE) as Array<keyof PartMix>) {
      const value = given[role]?.[key]
      const [min, max] = RANGE[key]
      if (typeof value === 'number' && value >= min && value <= max) part[key] = value
    }
    return [role, part]
  })) as BandMix
}

/**
 * Each part's reverb against its dry sound, as its generator is built: chords
 * send 0.24 beside a 0.72 dry path, the lead 0.08 beside 1, the pad crossfades
 * 40% wet. Drums and bass are dry. The Reverb slider moves chords and lead only.
 */
const OWN_ROOM: Record<PerfRole, (reverb: number) => number> = {
  drum: () => 0, bass: () => 0,
  chord: (r) => Math.min(0.85, 0.24 * r) / 0.72,
  melody: (r) => Math.min(0.6, 0.08 * r),
  texture: () => Math.tan(0.4 * Math.PI / 2),
}
const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v))

/** The band's mix as MIX track settings, so a beat sent there sits the way it did live. */
export function mixForProject({ levels, fx, mix }: LiveSettings): Record<PerfRole, TrackMixFields & { volume: number }> {
  const volume = (role: PerfRole) => 0.8 * levelToMultiplier(role, levels[role])
  // A MIX track stops at 1. Past that, bring every part down together: the balance is what was chosen.
  const fit = Math.min(1, 1 / Math.max(...MIX_ROLES.map(volume)))
  return Object.fromEntries(MIX_ROLES.map((role) => [role, {
    volume: clamp(volume(role) * fit, 0, 1),
    pan: clamp(DEFAULT_MIX_CONFIG.channels[role].pan + mix[role].pan, -1, 1),
    lowEq: mix[role].low,
    highEq: mix[role].high,
    sendA: sendDb(mix[role].hall),
    sendLevels: { room: clamp(OWN_ROOM[role](fx.reverb / DEFAULT_FX.reverb), 0, 1) } as Record<string, number>,
    sendB: sendDb(mix[role].echo),
  }])) as Record<PerfRole, TrackMixFields & { volume: number }>
}
