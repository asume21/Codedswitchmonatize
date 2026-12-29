/**
 * Pure view-model logic for Organism Live (Task 3).
 * Zero DOM / Tone.js side effects — 100% unit-testable in isolation.
 */

import { OState } from '../../../organism/state/types'
import { OrganismMode } from '../../../organism/physics/types'
import type { HipHopSubGenre } from '../../../organism/state/MusicalState'
import type { ChordEvent } from '../../../organism/generators/patterns/ChordProgressionBank'
import { getTypeBeat, toTypeBeatId, TYPE_BEATS } from '../../../organism/generators/rap/typeBeats'
import type { RapStyle } from '../../../organism/generators/rap/rapStyles'
import type { PartMix } from '../../../organism/mix/partMix'
import type { PerfNote, PerfRole } from '../../../organism/performance/performanceStream'

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const

export type ScaleKey = 'major' | 'minor' | 'harmonicMinor' | 'dorian' | 'phrygian' | 'lydian' | 'minorPent'

export const SCALES: Record<ScaleKey, number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  harmonicMinor: [0, 2, 3, 5, 7, 8, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  minorPent: [0, 3, 5, 7, 10],
}

export const SCALE_LABELS: Record<ScaleKey, string> = {
  major: 'Major',
  minor: 'Minor',
  harmonicMinor: 'Harmonic minor',
  dorian: 'Dorian',
  phrygian: 'Phrygian',
  lydian: 'Lydian',
  minorPent: 'Minor pent.',
}

export type ModeKey = 'heat' | 'ice' | 'smoke' | 'gravel' | 'glow'

export interface ModeCellSpec {
  id: ModeKey
  organismMode: OrganismMode
  label: string
  bpm: number
  root: number
  scale: ScaleKey
  swing: number
  drive: number
  /** A type beat id. */
  defaultStyle: string
  sub: string
}

export const MODE_CELLS: Record<ModeKey, ModeCellSpec> = {
  heat: {
    id: 'heat',
    organismMode: OrganismMode.Heat,
    label: 'Heat',
    bpm: 142,
    root: 5, // F
    scale: 'minor',
    swing: 0.05,
    drive: 0.25,
    defaultStyle: 'metro-boomin',
    sub: '142 · F Minor',
  },
  ice: {
    id: 'ice',
    organismMode: OrganismMode.Ice,
    label: 'Ice',
    bpm: 88,
    root: 2, // D
    scale: 'dorian',
    swing: 0.12,
    drive: 0.05,
    defaultStyle: 'j-dilla',
    sub: '88 · D Dorian',
  },
  smoke: {
    id: 'smoke',
    organismMode: OrganismMode.Smoke,
    label: 'Smoke',
    bpm: 84,
    root: 9, // A
    scale: 'minorPent',
    swing: 0.28,
    drive: 0.15,
    defaultStyle: 'nas',
    sub: '84 · A Minor pent.',
  },
  gravel: {
    id: 'gravel',
    organismMode: OrganismMode.Gravel,
    label: 'Gravel',
    bpm: 96,
    root: 4, // E
    scale: 'phrygian',
    swing: 0.2,
    drive: 0.6,
    defaultStyle: 'dr-dre',
    sub: '96 · E Phrygian',
  },
  glow: {
    id: 'glow',
    organismMode: OrganismMode.Glow,
    label: 'Glow',
    bpm: 104,
    root: 0, // C
    scale: 'lydian',
    swing: 0.15,
    drive: 0.08,
    defaultStyle: 'snoop-dogg',
    sub: '104 · C Lydian',
  },
}

export const MODE_ORDER: ModeKey[] = ['heat', 'ice', 'smoke', 'gravel', 'glow']

export interface StyleOption {
  /** A type beat id. */
  id: string
  label: string
  defaultBpm: number
  scale: ScaleKey
  swing: number
}

function scaleKeyFromIntervals(intervals: number[]): ScaleKey {
  const sig = intervals.join(',')
  for (const [k, arr] of Object.entries(SCALES) as Array<[ScaleKey, number[]]>) {
    if (arr.join(',') === sig) return k
  }
  return 'minor'
}

/** Feel of the type beats whose family has no rap rules yet. */
const PLAIN_FEEL: Partial<Record<HipHopSubGenre, { defaultBpm: number; scale: ScaleKey; swing: number }>> = {
  phonk: { defaultBpm: 138, scale: 'phrygian', swing: 0.14 },
  bounce: { defaultBpm: 102, scale: 'minor', swing: 0.21 },
  afrobeat: { defaultBpm: 108, scale: 'minor', swing: 0.18 },
  'jersey-club': { defaultBpm: 138, scale: 'minor', swing: 0.08 },
  reggaeton: { defaultBpm: 94, scale: 'minor', swing: 0.05 },
  chill: { defaultBpm: 82, scale: 'major', swing: 0.19 },
}

export const STYLE_OPTIONS: StyleOption[] = TYPE_BEATS.map(({ id, label, family, style }) => ({
  id,
  label,
  ...(style
    ? { defaultBpm: Math.round((style.bpm[0] + style.bpm[1]) / 2), scale: scaleKeyFromIntervals(style.scale), swing: style.swing }
    : PLAIN_FEEL[family] ?? { defaultBpm: 90, scale: 'minor' as const, swing: 0.15 }),
}))

/** The engine names families; keep the type beat on screen if it is in that family. */
export function styleForFamily(current: string, family: unknown): string | null {
  return getTypeBeat(current)?.family === family ? current : toTypeBeatId(family)
}

export interface StateCellView {
  n: number
  label: string
  tone: 'current' | 'passed' | 'idle'
}

const ORDERED_STATES: Array<{ state: OState; label: string }> = [
  { state: OState.Dormant, label: 'Dormant' },
  { state: OState.Awakening, label: 'Awakening' },
  { state: OState.Breathing, label: 'Breathing' },
  { state: OState.Flow, label: 'Flow' },
]

export function stateCells(current: OState | null | undefined, running: boolean): StateCellView[] {
  const effective = running ? (current ?? OState.Awakening) : OState.Dormant
  const curIdx = Math.max(
    0,
    ORDERED_STATES.findIndex((s) => s.state === effective),
  )
  return ORDERED_STATES.map((entry, idx) => ({
    n: idx + 1,
    label: entry.label,
    tone: idx === curIdx ? 'current' : idx < curIdx && running ? 'passed' : 'idle',
  }))
}

export const SECTION_CELLS = ['Intro', 'Verse', 'Hook', 'Breakdown', 'Drop'] as const

export function sectionIndex(engineSection: string | null | undefined): number {
  if (!engineSection) return -1
  const s = engineSection.toLowerCase().trim()
  if (s === 'none' || s === 'outro' || s === '') return -1
  if (s.includes('intro')) return 0
  if (s.includes('drop')) return 4
  if (s.includes('hook') || s.includes('chorus') || s.includes('build')) return 2
  if (s.includes('break') || s.includes('bridge')) return 3
  if (s.includes('verse')) return 1
  return -1
}

export function voiceLabel(micOn: boolean, voiceActive: boolean): 'Active' | 'Waiting' | 'Mic off' {
  if (!micOn) return 'Mic off'
  return voiceActive ? 'Active' : 'Waiting'
}

export function chordLabel(
  ev: ChordEvent | { label?: string; symbol?: string } | null | undefined,
  keyPitchClass = 0,
): string {
  if (!ev) return '—'
  if ('symbol' in ev && typeof ev.symbol === 'string' && ev.symbol.trim()) {
    return ev.symbol.trim()
  }
  if ('rootOffset' in ev && typeof ev.rootOffset === 'number' && Array.isArray(ev.intervals)) {
    const pc = (((keyPitchClass + ev.rootOffset) % 12) + 12) % 12
    const rootName = NOTE_NAMES[pc]
    const hasMin3 = ev.intervals.includes(3) && !ev.intervals.includes(4)
    const hasMaj3 = ev.intervals.includes(4)
    const hasDim5 = ev.intervals.includes(6) && !ev.intervals.includes(7)
    const qual = hasDim5 ? '°' : hasMin3 ? 'm' : hasMaj3 ? '' : ''
    return `${rootName}${qual}`
  }
  if ('label' in ev && typeof ev.label === 'string' && ev.label.trim()) {
    return ev.label.trim()
  }
  return '—'
}

export function tapTempo(
  taps: readonly number[],
  now: number,
): { taps: number[]; bpm: number | null } {
  const valid = taps.filter((t) => Number.isFinite(t) && now >= t)
  const lastTap = valid[valid.length - 1]
  // Reset sequence if >2.5s elapsed since the previous tap; keep up to last 8 taps
  const chain = lastTap !== undefined && now - lastTap <= 2500
    ? valid.slice(-7)
    : []
  const nextTaps = [...chain, now]
  if (nextTaps.length < 3) {
    return { taps: nextTaps, bpm: null }
  }
  const span = nextTaps[nextTaps.length - 1] - nextTaps[0]
  if (span <= 0) return { taps: nextTaps, bpm: null }
  const avgIntervalMs = span / (nextTaps.length - 1)
  const rawBpm = Math.round(60_000 / avgIntervalMs)
  const clamped = Math.max(60, Math.min(180, rawBpm))
  return { taps: nextTaps, bpm: clamped }
}

/** How much louder than its tuned level a slider is at 100%. */
const TOP_DB: Record<PerfRole, number> = { drum: 6, bass: 6, chord: 9, melody: 9, texture: 9 }
/** 80% is the tuned master. */
export const DEFAULT_MASTER = 0.8
const MASTER_TOP_DB = 9

/** Above the tuned level every step adds the same dB, so the top of a slider is never dead. */
function sliderGain(level01: number, tuned: number, topDb: number): number {
  const v = Number.isFinite(level01) ? Math.max(0, Math.min(1, level01)) : tuned
  return v <= tuned ? v / tuned : 10 ** (((v - tuned) / (1 - tuned)) * topDb / 20)
}

/**
 * Convert UI strip level (0..1) to a volume multiplier. Unity sits at the
 * strip's DEFAULT level, so an untouched mixer IS the ear-tuned mix; a shared
 * 0.5 = unity made applying the defaults push drums up 4.6 dB.
 * NEVER returns 0 ("quiet never means off": 0 would disable the generator).
 * True silence uses MixEngine.setChannelMuted().
 */
export function levelToMultiplier(role: PerfRole, level01: number): number {
  return Math.max(0.01, sliderGain(level01, DEFAULT_LEVELS[role], TOP_DB[role]))
}

export function filterCutoffKhzDisplay(cutoff01: number): string {
  const clamped = Number.isFinite(cutoff01) ? Math.max(0, Math.min(1, cutoff01)) : 1
  const hz = 250 * Math.pow(2, clamped * 6.3)
  return `${(Math.round(hz / 100) / 10).toFixed(1).replace(/\.0$/, '')} kHz`
}

/** Convert dB meter reading (-60..0) to 0..100% bar fill. */
export function meterDbToPercent(db: number | null | undefined): number {
  if (db == null || !Number.isFinite(db) || db <= -60) return 0
  return Math.max(0, Math.min(100, Math.round(((db + 60) / 60) * 100)))
}

/** Past this an off-beat 16th lands on the next one. */
export const MAX_SWING = 0.65

export const LEAD_STEPS = 32

export interface LeadGrid {
  /** The 16th sounding now (0..31), or -1 when nothing plays. */
  step: number
  cells: Array<string | null>
}

/** The lead notes HEARD over the last two bars, each on its own 16th. `stepAt` turns audio time into song 16ths. */
export function leadRiffGrid(
  notes: readonly PerfNote[],
  heard: number,
  stepAt: (time: number) => number,
): LeadGrid {
  const cells: Array<string | null> = Array(LEAD_STEPS).fill(null)
  const now = Math.floor(stepAt(heard))
  if (!Number.isFinite(now) || now < 0) return { step: -1, cells }
  const top: number[] = Array(LEAD_STEPS).fill(-1)
  for (const n of notes) {
    if (n.role !== 'melody' || n.midi === null || n.time > heard) continue
    const step = Math.round(stepAt(n.time))
    if (step < 0 || step <= now - LEAD_STEPS) continue
    const i = step % LEAD_STEPS
    // Octave layers share a 16th: name the top one, the one the ear follows.
    if (n.midi > top[i]) {
      top[i] = n.midi
      cells[i] = NOTE_NAMES[((n.midi % 12) + 12) % 12]
    }
  }
  return { step: now % LEAD_STEPS, cells }
}

// ── Scenes (A–D) with strict user scoping & hostile-storage validation ──

export interface LiveScene {
  name: string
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
  fx: { reverb: number; delay: number; drive: number; cutoff: number }
}

export const DEFAULT_LEVELS: Record<PerfRole, number> = {
  drum: 0.85,
  bass: 0.75,
  chord: 0.5,
  melody: 0.6,
  texture: 0.4,
}

export const DEFAULT_FX = {
  reverb: 0.3,
  delay: 0.2,
  drive: 0.2,
  cutoff: 1,
}

function makeDefaultScene(name: string, mode: ModeKey): LiveScene {
  const m = MODE_CELLS[mode]
  return {
    name,
    mode,
    style: m.defaultStyle,
    bpm: m.bpm,
    root: m.root,
    scale: m.scale,
    swing: m.swing,
    density: 0.6,
    mutation: 0.25,
    levels: { ...DEFAULT_LEVELS },
    master: DEFAULT_MASTER,
    fx: { ...DEFAULT_FX, drive: m.drive },
  }
}

export const DEFAULT_SCENES: readonly LiveScene[] = [
  makeDefaultScene('Cypher', 'heat'),
  makeDefaultScene('Night drive', 'ice'),
  makeDefaultScene('Back room', 'smoke'),
  makeDefaultScene('Sunrise', 'glow'),
]

export function cloneDefaultScenes(): LiveScene[] {
  return DEFAULT_SCENES.map((s) => ({
    ...s,
    levels: { ...s.levels },
    fx: { ...s.fx },
  }))
}

const VALID_MODES = new Set<string>(MODE_ORDER)
const VALID_SCALES = new Set<string>(Object.keys(SCALES))

function isUnitNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1
}

/** A saved scene, or null when any of it is not usable. */
export function readScene(raw: unknown, fallbackName: string): LiveScene | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>
  if (typeof o.mode !== 'string' || !VALID_MODES.has(o.mode)) return null
  if (typeof o.scale !== 'string' || !VALID_SCALES.has(o.scale)) return null
  if (typeof o.bpm !== 'number' || !Number.isFinite(o.bpm) || o.bpm < 60 || o.bpm > 180) return null
  if (typeof o.root !== 'number' || !Number.isInteger(o.root) || o.root < 0 || o.root > 11) return null
  if (!isUnitNumber(o.swing) || !isUnitNumber(o.density) || !isUnitNumber(o.mutation) || !isUnitNumber(o.master)) {
    return null
  }
  const lv = o.levels as Record<string, unknown> | undefined
  if (!lv || typeof lv !== 'object') return null
  if (
    !isUnitNumber(lv.drum) ||
    !isUnitNumber(lv.bass) ||
    !isUnitNumber(lv.chord) ||
    !isUnitNumber(lv.melody) ||
    !isUnitNumber(lv.texture)
  ) {
    return null
  }
  const fx = o.fx as Record<string, unknown> | undefined
  if (!fx || typeof fx !== 'object') return null
  if (!isUnitNumber(fx.reverb) || !isUnitNumber(fx.delay) || !isUnitNumber(fx.drive) || !isUnitNumber(fx.cutoff)) {
    return null
  }
  const mode = o.mode as ModeKey
  const style = toTypeBeatId(o.style) ?? MODE_CELLS[mode].defaultStyle
  const name =
    typeof o.name === 'string' && o.name.trim().length > 0
      ? o.name.trim().slice(0, 32)
      : fallbackName

  return {
    name,
    mode,
    style,
    bpm: Math.round(o.bpm),
    root: o.root,
    scale: o.scale as ScaleKey,
    swing: o.swing,
    density: o.density,
    mutation: o.mutation,
    levels: {
      drum: lv.drum,
      bass: lv.bass,
      chord: lv.chord,
      melody: lv.melody,
      texture: lv.texture,
    },
    master: o.master,
    fx: {
      reverb: fx.reverb,
      delay: fx.delay,
      drive: fx.drive,
      cutoff: fx.cutoff,
    },
  }
}

export function sceneStorageKey(userId: string): string {
  return `organism-live-scenes:${userId}`
}

export function loadScenes(
  userId: string | null | undefined,
  storage?: Pick<Storage, 'getItem'> | null,
): LiveScene[] {
  if (!userId || typeof userId !== 'string' || !userId.trim() || !storage) {
    return cloneDefaultScenes()
  }
  try {
    const raw = storage.getItem(sceneStorageKey(userId))
    if (!raw || raw.length > 16_384) return cloneDefaultScenes()
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed) || parsed.length !== 4) return cloneDefaultScenes()
    const validated: LiveScene[] = []
    for (let i = 0; i < 4; i++) {
      const s = readScene(parsed[i], DEFAULT_SCENES[i].name)
      if (!s) return cloneDefaultScenes()
      validated.push(s)
    }
    return validated
  } catch {
    return cloneDefaultScenes()
  }
}

export function saveScenes(
  userId: string | null | undefined,
  scenes: readonly LiveScene[],
  storage?: Pick<Storage, 'setItem'> | null,
): boolean {
  // Guests use defaults only, never write to shared browser storage
  if (!userId || typeof userId !== 'string' || !userId.trim() || !storage) return false
  if (!Array.isArray(scenes) || scenes.length !== 4) return false
  try {
    storage.setItem(sceneStorageKey(userId), JSON.stringify(scenes))
    return true
  } catch {
    return false
  }
}

/**
 * Safe engine control dispatcher (Review Focus 1):
 * before the Organism has been booted for the first time, `orchestrator`,
 * `mixEngine`, and `physicsEngine` can be null. Every control handler built
 * through this helper safely no-ops instead of throwing.
 */
export interface SafeEngineTargets {
  orchestrator: {
    setBpm?: (bpm: number) => void
    setKeyScale?: (root: number, intervals: number[]) => void
    swapSubGenre?: (subGenre: HipHopSubGenre, bpm?: number, typeBeat?: RapStyle | null) => void
    setStylePinned?: (pinned: boolean) => void
    setReverbAmount?: (v: number) => void
    setDelayAmount?: (v: number) => void
    setMelodyEvolveLoops?: (loops: number) => number
    setLiveSwing?: (swing: number | null) => void
    fromTheTop?: () => void
    setDensityAmount?: (amount: number) => void
  } | null | undefined
  mixEngine: {
    setChannelMuted?: (role: PerfRole, muted: boolean) => void
    setPartMix?: (role: PerfRole, mix: PartMix) => void
    soloChannel?: (role: PerfRole | null) => void
    setMasterFaderDb?: (db: number) => void
    setMasterDrive?: (v: number) => void
    setMasterFilter?: (v: number) => void
  } | null | undefined
  physicsEngine: {
    lockMode?: (mode: OrganismMode) => void
  } | null | undefined
}

export function createSafeEngineActions(targets: SafeEngineTargets) {
  return {
    setBpm(bpm: number) {
      const clamped = Math.max(60, Math.min(180, Math.round(bpm)))
      targets.orchestrator?.setBpm?.(clamped)
    },
    setKeyScale(root: number, scale: ScaleKey) {
      targets.orchestrator?.setKeyScale?.(root, SCALES[scale] ?? SCALES.minor)
    },
    setStyle(id: string, bpm?: number) {
      const beat = getTypeBeat(id)
      if (!beat) return
      targets.orchestrator?.setStylePinned?.(true)
      targets.orchestrator?.swapSubGenre?.(beat.family, bpm, beat.style)
    },
    setMode(mode: ModeKey) {
      const spec = MODE_CELLS[mode]
      targets.physicsEngine?.lockMode?.(spec.organismMode)
    },
    setChannelMuted(role: PerfRole, muted: boolean) {
      targets.mixEngine?.setChannelMuted?.(role, muted)
    },
    setPartMix(role: PerfRole, mix: PartMix) {
      targets.mixEngine?.setPartMix?.(role, mix)
    },
    setSolo(role: PerfRole | null) {
      targets.mixEngine?.soloChannel?.(role)
    },
    setMasterLevel(level01: number) {
      const gain = Math.max(0.001, sliderGain(level01, DEFAULT_MASTER, MASTER_TOP_DB))
      targets.mixEngine?.setMasterFaderDb?.(20 * Math.log10(gain))
    },
    setFx(fx: { reverb: number; delay: number; drive: number; cutoff: number }) {
      targets.orchestrator?.setReverbAmount?.(fx.reverb)
      targets.orchestrator?.setDelayAmount?.(fx.delay)
      targets.mixEngine?.setMasterDrive?.(fx.drive)
      targets.mixEngine?.setMasterFilter?.(fx.cutoff)
    },
    setMutationRate(rate01: number) {
      const clamped = Math.max(0, Math.min(1, Number.isFinite(rate01) ? rate01 : 0))
      // 0 = locked; otherwise vary every 1/rate loops, so the 25% default is the engine's own 4.
      const loops = clamped <= 0.02 ? 0 : Math.max(1, Math.min(32, Math.round(1 / clamped)))
      targets.orchestrator?.setMelodyEvolveLoops?.(loops)
    },
    fromTheTop() {
      targets.orchestrator?.fromTheTop?.()
    },
    /** How much the band plays; 0.6 is the beat as written. */
    setDensity(density01: number) {
      targets.orchestrator?.setDensityAmount?.(density01)
    },
    setSwing(swing01: number) {
      targets.orchestrator?.setLiveSwing?.(Math.max(0, Math.min(MAX_SWING, swing01)))
    },
  }
}
