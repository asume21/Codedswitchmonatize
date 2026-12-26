/**
 * The one copy of what Organism Live is set to.
 *
 * It lives outside the component because the band outlives the screen: leaving
 * MAKE used to reset the controls to defaults while the engine kept playing the
 * old mutes and levels, so the screen lied when you came back.
 */
import { useCallback, useEffect } from 'react'
import { create } from 'zustand'
import type { PerfRole } from '../../../organism/performance/performanceStream'
import { useOrganismSafe } from '../GlobalOrganismWrapper'
import {
  DEFAULT_FX,
  DEFAULT_LEVELS,
  MODE_CELLS,
  createSafeEngineActions,
  levelToMultiplier,
  type ModeKey,
  type ScaleKey,
} from './liveModel'

export interface LiveSettings {
  mode: ModeKey
  /** A type beat id. */
  style: string
  bpm: number
  root: number
  scale: ScaleKey
  swing: number
  density: number
  mutation: number
  levels: Record<PerfRole, number>
  master: number
  muted: Partial<Record<PerfRole, boolean>>
  solo: PerfRole | null
  fx: { reverb: number; delay: number; drive: number; cutoff: number }
  activeScene: number | null
}

export function defaultLiveSettings(startMode: ModeKey = 'heat'): LiveSettings {
  const spec = MODE_CELLS[startMode] ?? MODE_CELLS.heat
  return {
    mode: spec.id,
    style: spec.defaultStyle,
    bpm: spec.bpm,
    root: spec.root,
    scale: spec.scale,
    swing: spec.swing,
    density: 0.6,
    mutation: 0.25,
    levels: { ...DEFAULT_LEVELS },
    master: 0.8,
    muted: { texture: true },
    solo: null,
    fx: { ...DEFAULT_FX, drive: spec.drive },
    activeScene: null,
  }
}

interface LiveSession {
  /** Whose settings these are: a shared browser must not hand them on. */
  ownerId: string | null
  settings: LiveSettings
}

export const useLiveSession = create<LiveSession>(() => ({
  ownerId: null,
  settings: defaultLiveSettings(),
}))

export const getLiveSettings = (): LiveSettings => useLiveSession.getState().settings

export function resetLiveSession(ownerId: string | null = null, startMode?: ModeKey): void {
  useLiveSession.setState({ ownerId, settings: defaultLiveSettings(startMode) })
}

/** Start over when the account changes (the provider rebuilds its engines then too). */
export function useLiveSessionOwner(userId: string | null, startMode: ModeKey): void {
  useEffect(() => {
    if (useLiveSession.getState().ownerId !== userId) resetLiveSession(userId, startMode)
  }, [userId, startMode])
}

type Update<T> = T | ((prev: T) => T)

/** `useState`, backed by the session instead of the component. */
export function useLiveSetting<K extends keyof LiveSettings>(
  key: K,
): [LiveSettings[K], (next: Update<LiveSettings[K]>) => void] {
  const value = useLiveSession((s) => s.settings[key])
  const setValue = useCallback(
    (next: Update<LiveSettings[K]>) => {
      const { settings } = useLiveSession.getState()
      const resolved =
        typeof next === 'function' ? (next as (prev: LiveSettings[K]) => LiveSettings[K])(settings[key]) : next
      if (Object.is(resolved, settings[key])) return
      useLiveSession.setState({ settings: { ...settings, [key]: resolved } })
    },
    [key],
  )
  return [value, setValue]
}

type LiveOrganism = NonNullable<ReturnType<typeof useOrganismSafe>>

export function applyStripLevel(organism: LiveOrganism, role: PerfRole, level01: number): void {
  const mult = levelToMultiplier(role, level01)
  switch (role) {
    case 'drum':
      organism.setDrumsVolume(mult)
      break
    case 'bass':
      organism.setBassVolume(mult)
      break
    case 'chord':
      organism.setChordVolume(mult)
      break
    case 'melody':
      organism.setMelodyVolume(mult)
      break
    case 'texture':
      if (!organism.textureEnabled && level01 > 0) organism.setTextureEnabled(true)
      organism.setTextureVolume(mult)
      break
  }
}

/** Move a part's fader on every screen that shows it and in the engine together. */
export function setLiveLevel(organism: LiveOrganism, role: PerfRole, level01: number): void {
  const { settings } = useLiveSession.getState()
  useLiveSession.setState({
    settings: { ...settings, levels: { ...settings.levels, [role]: level01 }, activeScene: null },
  })
  applyStripLevel(organism, role, level01)
}

/** Play one part alone, or everything again with null. */
export function setLiveSolo(organism: LiveOrganism, role: PerfRole | null): void {
  const { settings } = useLiveSession.getState()
  useLiveSession.setState({ settings: { ...settings, solo: role } })
  createSafeEngineActions(organism).setSolo(role)
}

/** Mute or unmute a part on the screen and in the engine together. */
export function setLiveMute(organism: LiveOrganism, role: PerfRole, muted: boolean): void {
  const { settings } = useLiveSession.getState()
  useLiveSession.setState({ settings: { ...settings, muted: { ...settings.muted, [role]: muted } } })
  createSafeEngineActions(organism).setChannelMuted(role, muted)
}

/** Push every setting on the screen into the engine. */
export function applyLiveSettings(organism: LiveOrganism, s: LiveSettings): void {
  const engine = createSafeEngineActions(organism)
  engine.setMode(s.mode)
  engine.setKeyScale(s.root, s.scale)
  engine.setSwing(s.swing)
  engine.setStyle(s.style, s.bpm)
  engine.setBpm(s.bpm)
  engine.setDensity(s.density)
  engine.setMutationRate(s.mutation)
  for (const role of Object.keys(s.levels) as PerfRole[]) {
    applyStripLevel(organism, role, s.levels[role])
    engine.setChannelMuted(role, Boolean(s.muted[role]))
  }
  engine.setSolo(s.solo)
  engine.setMasterLevel(s.master)
  engine.setFx(s.fx)
}

/** Wake the band playing what the screen says. Every start on this surface goes through here. */
export function useLiveWake(): () => Promise<void> {
  const organism = useOrganismSafe()
  return useCallback(async () => {
    if (!organism || organism.isRunning || organism.isStarting) return
    // Every beat starts without texture; the player brings it in.
    setLiveMute(organism, 'texture', true)
    const settings = getLiveSettings()
    applyLiveSettings(organism, settings)
    await organism.start({ bpm: settings.bpm })
  }, [organism])
}
