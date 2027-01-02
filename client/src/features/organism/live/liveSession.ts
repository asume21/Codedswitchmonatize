/**
 * The one copy of what Organism Live is set to.
 *
 * It lives outside the component because the band outlives the screen: leaving
 * MAKE used to reset the controls to defaults while the engine kept playing the
 * old mutes and levels, so the screen lied when you came back.
 */
import { NORMAL_OCTAVES, OCTAVE_PARTS, type PartOctaves } from '@shared/partOctaves'
import { useCallback, useEffect } from 'react'
import { create } from 'zustand'
import type { PerfRole } from '../../../organism/performance/performanceStream'
import { freshOnly, rememberUsed } from '../../../organism/generators/rap/recentBeats'
import { AS_WRITTEN, LENGTH_PARTS, type PartLengths } from '../../../organism/generators/freeplay/noteLength'
import { getPlayingBeat, onPlayingBeat, queueBeat } from '../../../organism/generators/playingBeat'
import { useOrganismSafe } from '../GlobalOrganismWrapper'
import { readBandMix, type BandMix } from './bandMix'
import { beatToReplay, recordBeat, reloadBeatHistory } from './beatHistory'
import { usePlayedBeats } from './playedBeats'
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
  noteLengths: PartLengths
  octaves: PartOctaves
  mutation: number
  levels: Record<PerfRole, number>
  master: number
  muted: Partial<Record<PerfRole, boolean>>
  solo: PerfRole | null
  fx: { reverb: number; delay: number; drive: number; cutoff: number }
  /** Pan, tone and effects set in the MIX mixer. */
  mix: BandMix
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
    noteLengths: { ...AS_WRITTEN },
    octaves: { ...NORMAL_OCTAVES },
    mutation: 0.25,
    levels: { ...DEFAULT_LEVELS },
    master: 0.8,
    muted: { texture: true },
    solo: null,
    fx: { ...DEFAULT_FX, drive: spec.drive },
    mix: readBandMix(null),
    activeScene: null,
  }
}

interface LiveSession {
  /** Whose settings these are: a shared browser must not hand them on. */
  ownerId: string | null
  settings: LiveSettings
  /** Who chose the key. 'player': the Key menu, so it stays. 'once': a mode or a
   *  scene, so the next beat plays in it. null: nobody, every beat gets its own. */
  keyChoice: 'player' | 'once' | null
  /** The band is playing its ending. */
  ending: boolean
}

export const useLiveSession = create<LiveSession>(() => ({
  ownerId: null,
  settings: defaultLiveSettings(),
  keyChoice: null,
  ending: false,
}))

export const getLiveSettings = (): LiveSettings => useLiveSession.getState().settings

export function resetLiveSession(ownerId: string | null = null, startMode?: ModeKey): void {
  useLiveSession.setState({ ownerId, settings: defaultLiveSettings(startMode), keyChoice: null })
  reloadBeatHistory()
}

/** Start over when the account changes (the provider rebuilds its engines then too). */
export function useLiveSessionOwner(userId: string | null, startMode: ModeKey): void {
  useEffect(() => {
    const { ownerId } = useLiveSession.getState()
    if (ownerId === userId) return
    if (ownerId === null) useLiveSession.setState({ ownerId: userId }) // a guest who made an account keeps their beat
    else resetLiveSession(userId, startMode)
  }, [userId, startMode])
}

export function chooseKey(by: 'player' | 'once'): void {
  useLiveSession.setState({ keyChoice: by })
}

/** C up to A, the span the five modes already use: higher roots push the lead shrill. */
const BEAT_KEYS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const

/** The key for a new beat, put on the screen: a different one from the last few. */
export function keyForNewBeat(random: () => number = Math.random): number {
  const { keyChoice, settings } = useLiveSession.getState()
  let { root } = settings
  if (keyChoice === null) {
    const fresh = freshOnly('key', BEAT_KEYS)
    root = fresh[Math.min(fresh.length - 1, Math.floor(random() * fresh.length))]
  }
  useLiveSession.setState({
    settings: { ...settings, root, activeScene: root === settings.root ? settings.activeScene : null },
    keyChoice: keyChoice === 'player' ? 'player' : null,
  })
  rememberUsed('key', String(root))
  return root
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

/** Move the band's master on the screen and in the engine together. */
export function setLiveMaster(organism: LiveOrganism, master: number): void {
  const { settings } = useLiveSession.getState()
  useLiveSession.setState({ settings: { ...settings, master, activeScene: null } })
  createSafeEngineActions(organism).setMasterLevel(master)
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

/** Change a part's pan, tone or effects on the screen and in the engine together. */
export function setLivePartMix(organism: LiveOrganism, role: PerfRole, change: Partial<BandMix[PerfRole]>): void {
  const { settings } = useLiveSession.getState()
  const mix = readBandMix({ ...settings.mix, [role]: { ...settings.mix[role], ...change } })
  useLiveSession.setState({ settings: { ...settings, mix } })
  createSafeEngineActions(organism).setPartMix(role, mix[role])
}

type LiveChange = Partial<Pick<LiveSettings, 'bpm' | 'root' | 'scale' | 'style' | 'density' | 'swing' | 'mutation'>> & { fx?: Partial<LiveSettings['fx']> }

/** Change settings on the screen and in the engine together, in the order the Style menu does. */
export function changeLive(organism: LiveOrganism, { fx, ...change }: LiveChange): void {
  const before = useLiveSession.getState().settings
  const s: LiveSettings = { ...before, ...change, fx: { ...before.fx, ...fx }, activeScene: null }
  useLiveSession.setState({ settings: s })
  const engine = createSafeEngineActions(organism)
  if (change.root !== undefined || change.scale) engine.setKeyScale(s.root, s.scale)
  if (change.swing !== undefined) engine.setSwing(s.swing)
  if (change.style) {
    engine.setStyle(s.style, s.bpm)
    engine.fromTheTop()
  }
  else if (change.bpm !== undefined) engine.setBpm(s.bpm)
  if (change.density !== undefined) engine.setDensity(s.density)
  if (change.mutation !== undefined) engine.setMutationRate(s.mutation)
  if (fx) engine.setFx(s.fx)
}

/** Replace the beat that is playing, from its intro. The one before stays on Last beat. */
export function startNewTake(organism: LiveOrganism): void {
  if (organism.orchestrator?.isClosing?.()) return
  keepPlayingBeat()
  // Loops are recorded in a key, so the band stays in theirs. Asleep, Wake rolls the key.
  if (organism.isRunning && !organism.orchestrator?.playsLoops?.()) {
    const root = keyForNewBeat()
    createSafeEngineActions(organism).setKeyScale(root, getLiveSettings().scale)
  }
  organism.reimagine?.()
  createSafeEngineActions(organism).fromTheTop()
}

/** Finish the riff, land on the last chord and sleep once it has rung out. */
export function endBeat(organism: LiveOrganism): void {
  const ending = organism.orchestrator?.endBeat?.((rangOut) => {
    useLiveSession.setState({ ending: false })
    if (!rangOut) return
    organism.captureEngine?.beatRangOut()
    organism.stop()
  })
  if (ending) useLiveSession.setState({ ending: true })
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
  for (const part of LENGTH_PARTS) engine.setNoteLength(part, s.noteLengths[part])
  for (const part of OCTAVE_PARTS) engine.setOctave(part, s.octaves[part])
  engine.setMutationRate(s.mutation)
  for (const role of Object.keys(s.levels) as PerfRole[]) {
    applyStripLevel(organism, role, s.levels[role])
    engine.setChannelMuted(role, Boolean(s.muted[role]))
    engine.setPartMix(role, s.mix[role])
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
    keyForNewBeat()
    const settings = getLiveSettings()
    applyLiveSettings(organism, settings)
    await organism.start({ bpm: settings.bpm })
  }, [organism])
}

// ── Keeping the beat ─────────────────────────────────────────────────

const KEEP_AFTER_MS = 300
/** A part can settle on its instrument after the beat starts, and a phone can
 *  close a page without saying so. */
const KEEP_EVERY_MS = 5000
let keepTimer: ReturnType<typeof setTimeout> | undefined

/** Also call this right before replacing the beat. */
export function keepPlayingBeat(): void {
  clearTimeout(keepTimer)
  const beat = getPlayingBeat()
  if (beat) recordBeat(beat, getLiveSettings())
}

/** Save the beat that is playing whenever it, or a setting on it, changes. */
export function useKeepPlayingBeat(): void {
  useEffect(() => {
    // A style change moves several things at once: save them when they settle.
    const soon = () => { clearTimeout(keepTimer); keepTimer = setTimeout(keepPlayingBeat, KEEP_AFTER_MS) }
    const stops = [onPlayingBeat(soon), useLiveSession.subscribe(soon)]
    const again = setInterval(keepPlayingBeat, KEEP_EVERY_MS)
    window.addEventListener('pagehide', keepPlayingBeat)
    return () => {
      clearTimeout(keepTimer)
      clearInterval(again)
      stops.forEach((stop) => stop())
      window.removeEventListener('pagehide', keepPlayingBeat)
    }
  }, [])
}

/** Play the last beat again, or while one plays, the one before it. `ready` is false when there is none. */
export function useReplayBeat(): { ready: boolean; replay: () => Promise<void> } {
  const organism = useOrganismSafe()
  const isRunning = Boolean(organism?.isRunning)
  const ready = usePlayedBeats((h) => beatToReplay(h, isRunning) !== null)
  const replay = useCallback(async () => {
    keepPlayingBeat()
    const played = beatToReplay(usePlayedBeats.getState(), isRunning)
    if (!organism || organism.isStarting || !played || organism.orchestrator?.isClosing?.()) return
    const settings: LiveSettings = { ...getLiveSettings(), ...played.settings, solo: null, activeScene: null }
    useLiveSession.setState({ settings })
    if (!isRunning) queueBeat(played.beat) // before the settings: they build its first bar
    applyLiveSettings(organism, settings)
    if (isRunning) {
      organism.orchestrator?.playBeat?.(played.beat)
      organism.playPackLoops?.(played.beat.loops ?? null)
      return
    }
    try {
      await organism.start({ bpm: settings.bpm })
      organism.playPackLoops?.(played.beat.loops ?? null)
    } finally {
      queueBeat(null) // a start that failed must not surprise the next Wake
    }
  }, [organism, isRunning])
  return { ready, replay }
}
