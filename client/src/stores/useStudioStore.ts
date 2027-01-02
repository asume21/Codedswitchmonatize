/**
 * useStudioStore — Single source of truth for the entire studio.
 *
 * Phase 1: BPM, key, time signature, transport state.
 * Phase 2: Tracks, patterns, generated content.
 * Phase 3: Server sync, persistence.
 *
 * Every feature (Organism, Beat Maker, Piano Roll, Mixer, Astutely)
 * reads from and writes to this store. No more scattered useState copies.
 */
import type { BeatKit, NoteSlide } from '@/organism/performance/noteSound'
import type { TrackMixFields } from '@/lib/mixStrip'
import { STUDIO_STORE_KEY } from '@/lib/accountStorage'
import { create } from 'zustand'
import { subscribeWithSelector, persist } from 'zustand/middleware'
import * as Tone from 'tone'

// ── Types ──────────────────────────────────────────────────────────

export interface TimeSignature {
  numerator: number
  denominator: number
}

export type MusicalKey =
  | 'C' | 'C#' | 'D' | 'Eb' | 'E' | 'F'
  | 'F#' | 'G' | 'Ab' | 'A' | 'Bb' | 'B'

export type KeyMode = 'major' | 'minor'

export interface LoopRegion {
  enabled: boolean
  start: number
  end: number
}

// ── Generated content types (Phase 2) ─────────────────────────────

export interface StudioNote {
  id: string
  note: string           // e.g. 'C', 'F#'
  octave: number
  step: number           // step position in pattern (16th note grid)
  velocity: number       // 0–127
  length: number         // in steps
  drumType?: 'kick' | 'snare' | 'hihat' | 'perc'
  /** How an 808 note slides in from the one before it. */
  slide?: NoteSlide
}

export type GeneratorType = 'drum' | 'bass' | 'melody' | 'texture' | 'chord'

export interface OrganismSnapshot {
  id: string
  timestamp: number
  bpm: number
  key: MusicalKey
  keyMode: KeyMode
  source: 'organism' | 'astutely'
  tracks: Record<GeneratorType, StudioNote[]>
  /**
   * The voice each role actually played through — a realInstrument id, sampler
   * preset, or drum kit source. Lets the editor reproduce the performance's
   * sound instead of guessing a GM instrument from the role name.
   */
  instruments?: Partial<Record<GeneratorType, string>>
  /** The recordings the band's drums played. */
  kit?: BeatKit
  /** Same id = the same beat sent again. */
  runId?: string
  /** What to call it, e.g. the artist whose style it plays. */
  label?: string
  bars?: number
  /** The song's sections, in bars from its first one. Empty with Song Mode off. */
  sections?: Array<{ name: string; startBar: number }>
  /** Where bar 1 sat on the Organism's Transport, in 16ths. */
  originStep?: number
  /** Parts the performer had muted. */
  mutedParts?: GeneratorType[]
  /** Level, pan, tone and effects of each part as it played. */
  mix?: Partial<Record<GeneratorType, TrackMixFields & { volume?: number }>>
}

export type PlayMode = 'current' | 'all'

export interface SectionMarker {
  id: string
  label: string
  beat: number        // position in beats (canonical unit)
  color: string       // hex
  type?: 'section' | 'end'
  /** Came with a beat, so the next beat's sections replace it. */
  fromBeat?: boolean
}

export interface StudioState {
  // ── Musical globals ──
  bpm: number
  key: MusicalKey
  keyMode: KeyMode
  timeSignature: TimeSignature

  // ── Transport ──
  isPlaying: boolean
  position: number          // beats
  loop: LoopRegion
  transportMode: 'pattern' | 'arrangement'
  songEndBeat: number       // where the song ends (auto-computed or manual)
  songEndMode: 'auto' | 'manual'
  sectionMarkers: SectionMarker[]

  // ── Key detection (from Organism / ScaleSnapEngine) ──
  detectedKey: MusicalKey | null
  detectedKeyMode: KeyMode | null
  detectedKeyConfidence: number

  // ── Generated content (Phase 2) ──
  organismSnapshots: OrganismSnapshot[]     // history of generated content
  activeSnapshotId: string | null           // which snapshot is loaded into the workspace
  /** The account project the studio is editing (File → Save writes here). */
  cloudProject: { id: string; name: string } | null

  // ── Studio session content ──
  // These were previously in StudioAudioContext (pages/studio.tsx) but the
  // provider was never mounted — all consumers received empty defaults.
  // Now consolidated here as the single source of truth.
  currentPattern: any                       // beat pattern object
  currentMelody: any[]                      // melody notes
  currentLyrics: string                     // lyrics text
  currentCodeMusic: any                     // code-to-music output
  currentLayers: any[]                      // dynamic layering
  currentTracks: any[]                      // studio tracks for export
  currentUploadedSong: any                  // uploaded song metadata
  playMode: PlayMode                        // 'current' | 'all'
  currentPlaylist: any                      // active playlist
  currentPlaylistIndex: number              // current song in playlist
  pendingBeatGrid: any                      // cross-tab data bridge (AI → Beat Lab)
  pendingMelodyNotes: any[] | null          // cross-tab data bridge (AI → Piano Roll)

  // ── Actions: Musical globals ──
  setBpm: (bpm: number) => void
  setKey: (key: MusicalKey, mode?: KeyMode) => void
  setTimeSignature: (ts: Partial<TimeSignature>) => void

  // ── Actions: Transport ──
  play: () => void
  pause: () => void
  stop: () => void
  seek: (position: number) => void
  setLoop: (config: Partial<LoopRegion>) => void
  /** The shortest the notes repeat over, in 16ths; longer beats stretch it. */
  gridSteps: number
  setGridSteps: (steps: number) => void
  clearLoop: () => void
  toggleRecordArm: (armed?: boolean) => void
  isRecordArmed: boolean
  setTransportMode: (mode: 'pattern' | 'arrangement') => void
  setSongEnd: (beat: number, mode?: 'auto' | 'manual') => void
  setSectionMarkers: (markers: SectionMarker[]) => void

  // ── Actions: Key detection (called by Organism bridge) ──
  setDetectedKey: (key: MusicalKey, mode: KeyMode, confidence: number) => void
  acceptDetectedKey: () => void   // promote detected key to active key

  // ── Actions: Generated content (Phase 2) ──
  pushOrganismSnapshot: (snapshot: OrganismSnapshot) => void
  setActiveSnapshot: (id: string | null) => void
  setCloudProject: (project: { id: string; name: string } | null) => void
  getActiveSnapshot: () => OrganismSnapshot | null
  clearSnapshots: () => void
  /** Drop everything a person made (another account is next). Tempo, key and transport stay. */
  resetUserContent: () => void

  // ── Actions: Studio session content ──
  setCurrentPattern: (pattern: any) => void
  setCurrentMelody: (melody: any[]) => void
  setCurrentLyrics: (lyrics: string) => void
  setCurrentCodeMusic: (music: any) => void
  setCurrentLayers: (layers: any[]) => void
  setCurrentTracks: (tracks: any[]) => void
  setCurrentUploadedSong: (song: any) => void
  setPlayMode: (mode: PlayMode) => void
  setCurrentPlaylist: (playlist: any) => void
  setCurrentPlaylistIndex: (index: number) => void
  setPendingBeatGrid: (grid: any) => void
  setPendingMelodyNotes: (notes: any[] | null) => void
  consumePendingBeatGrid: () => any
  consumePendingMelodyNotes: () => any[] | null
}

// ── Defaults ───────────────────────────────────────────────────────

const DEFAULT_LOOP: LoopRegion = {
  enabled: false,
  start: 0,
  end: 8,
}

const MAX_SNAPSHOTS = 20
/** Kept through a refresh. Beats already in MIX live in its tracks, and all 20 filled the browser's storage. */
const SAVED_SNAPSHOTS = 3

// ── Store ──────────────────────────────────────────────────────────

// HTMLAudioElement can't live in Zustand's persist layer (see the helpers below).
let _uploadedSongAudio: HTMLAudioElement | null = null

export const useStudioStore = create<StudioState>()(
  persist(
  subscribeWithSelector((set, get) => ({
    // Musical globals
    bpm: 120,
    key: 'C',
    keyMode: 'major',
    timeSignature: { numerator: 4, denominator: 4 },

    // Transport
    isPlaying: false,
    isRecordArmed: false,
    position: 0,
    loop: { ...DEFAULT_LOOP },
    gridSteps: 64,
    setGridSteps: (steps: number) => set({ gridSteps: Math.max(16, Math.min(16 * 512, Math.round(steps / 16) * 16)) }),
    transportMode: 'pattern',
    songEndBeat: 64,      // default: 16 bars in 4/4 = 64 beats
    songEndMode: 'auto',
    sectionMarkers: [],

    // Key detection
    detectedKey: null,
    detectedKeyMode: null,
    detectedKeyConfidence: 0,

    // Generated content (Phase 2)
    organismSnapshots: [],
    activeSnapshotId: null,
    cloudProject: null,

    // Studio session content (migrated from orphaned StudioAudioContext)
    currentPattern: {},
    currentMelody: [],
    currentLyrics: '',
    currentCodeMusic: {},
    currentLayers: [],
    currentTracks: [],
    currentUploadedSong: null,
    playMode: 'current' as PlayMode,
    currentPlaylist: null,
    currentPlaylistIndex: 0,
    pendingBeatGrid: null,
    pendingMelodyNotes: null,

    // ── Musical global actions ──

    setBpm: (bpm: number) => {
      const clamped = Math.max(20, Math.min(300, bpm))
      // Single source of truth: this is the ONLY place that writes Tone.Transport's
      // tempo. Every other caller (TransportContext, GeneratorOrchestrator, count-in,
      // pack synth, use-audio) routes through here so the store and the audio clock
      // can never disagree. See project_audio_clock_ownership memory.
      Tone.getTransport().bpm.value = clamped
      set({ bpm: clamped })
    },

    setKey: (key: MusicalKey, mode?: KeyMode) => {
      set({ key, ...(mode !== undefined ? { keyMode: mode } : {}) })
    },

    setTimeSignature: (ts: Partial<TimeSignature>) => {
      set((state) => ({
        timeSignature: {
          numerator:
            ts.numerator && ts.numerator > 0
              ? ts.numerator
              : state.timeSignature.numerator,
          denominator:
            ts.denominator && ts.denominator > 0
              ? ts.denominator
              : state.timeSignature.denominator,
        },
      }))
    },

    // ── Transport actions ──

    play: () => {
      if (!get().isPlaying) set({ isPlaying: true })
    },

    pause: () => {
      set({ isPlaying: false })
    },

    stop: () => {
      const { loop } = get()
      set({
        isPlaying: false,
        position: loop.enabled ? loop.start : 0,
      })
    },

    seek: (position: number) => {
      set({ position: Math.max(0, position) })
    },

    setLoop: (config: Partial<LoopRegion>) => {
      set((state) => ({
        loop: {
          enabled: config.enabled ?? state.loop.enabled,
          start: config.start ?? state.loop.start,
          end: config.end ?? state.loop.end,
        },
      }))
    },

    clearLoop: () => {
      set({ loop: { ...DEFAULT_LOOP } })
    },
    
    toggleRecordArm: (armed?: boolean) => {
      set((state) => ({ isRecordArmed: armed ?? !state.isRecordArmed }))
    },
    setTransportMode: (mode) => {
      set({ transportMode: mode })
    },
    setSongEnd: (beat, mode) => {
      set({ songEndBeat: Math.max(1, beat), songEndMode: mode ?? 'manual' })
    },
    setSectionMarkers: (markers) => {
      set({ sectionMarkers: markers })
    },

    // ── Key detection actions ──

    setDetectedKey: (key: MusicalKey, mode: KeyMode, confidence: number) => {
      set({
        detectedKey: key,
        detectedKeyMode: mode,
        detectedKeyConfidence: confidence,
      })
    },

    acceptDetectedKey: () => {
      const { detectedKey, detectedKeyMode } = get()
      if (detectedKey) {
        set({
          key: detectedKey,
          keyMode: detectedKeyMode ?? 'major',
        })
      }
    },

    // ── Generated content actions (Phase 2) ──

    pushOrganismSnapshot: (snapshot: OrganismSnapshot) => {
      set((state) => ({
        organismSnapshots: [snapshot, ...state.organismSnapshots].slice(0, MAX_SNAPSHOTS),
        activeSnapshotId: snapshot.id,
      }))
    },

    setCloudProject: (project) => {
      set({ cloudProject: project })
    },

    setActiveSnapshot: (id: string | null) => {
      set({ activeSnapshotId: id })
    },

    getActiveSnapshot: () => {
      const { organismSnapshots, activeSnapshotId } = get()
      if (!activeSnapshotId) return null
      return organismSnapshots.find(s => s.id === activeSnapshotId) ?? null
    },

    clearSnapshots: () => {
      set({ organismSnapshots: [], activeSnapshotId: null })
    },

    resetUserContent: () => {
      _uploadedSongAudio?.pause()
      _uploadedSongAudio = null
      set({
        organismSnapshots: [],
        activeSnapshotId: null,
        cloudProject: null,
        sectionMarkers: [],
        currentPattern: {},
        currentMelody: [],
        currentLyrics: '',
        currentCodeMusic: {},
        currentLayers: [],
        currentTracks: [],
        currentUploadedSong: null,
        currentPlaylist: null,
        currentPlaylistIndex: 0,
        pendingBeatGrid: null,
        pendingMelodyNotes: null,
      })
    },

    // ── Studio session content actions ──

    setCurrentPattern: (pattern: any) => set({ currentPattern: pattern }),
    setCurrentMelody: (melody: any[]) => set({ currentMelody: melody }),
    setCurrentLyrics: (lyrics: string) => set({ currentLyrics: lyrics }),
    setCurrentCodeMusic: (music: any) => set({ currentCodeMusic: music }),
    setCurrentLayers: (layers: any[]) => set({ currentLayers: layers }),
    setCurrentTracks: (tracks: any[]) => set({ currentTracks: tracks }),
    setCurrentUploadedSong: (song: any) => set({ currentUploadedSong: song }),
    setPlayMode: (mode: PlayMode) => set({ playMode: mode }),
    setCurrentPlaylist: (playlist: any) => set({ currentPlaylist: playlist }),
    setCurrentPlaylistIndex: (index: number) => set({ currentPlaylistIndex: index }),
    setPendingBeatGrid: (grid: any) => set({ pendingBeatGrid: grid }),
    setPendingMelodyNotes: (notes: any[] | null) => set({ pendingMelodyNotes: notes }),

    consumePendingBeatGrid: () => {
      const grid = get().pendingBeatGrid
      if (grid) set({ pendingBeatGrid: null })
      return grid
    },

    consumePendingMelodyNotes: () => {
      const notes = get().pendingMelodyNotes
      if (notes) set({ pendingMelodyNotes: null })
      return notes
    },
  })),
  {
    name: STUDIO_STORE_KEY,
    version: 1,
    partialize: (state) => ({
      // Only persist musical state — NOT transport (isPlaying/position are ephemeral)
      bpm: state.bpm,
      key: state.key,
      keyMode: state.keyMode,
      timeSignature: state.timeSignature,
      detectedKey: state.detectedKey,
      detectedKeyMode: state.detectedKeyMode,
      detectedKeyConfidence: state.detectedKeyConfidence,
      organismSnapshots: state.organismSnapshots.slice(0, SAVED_SNAPSHOTS),
      activeSnapshotId: state.activeSnapshotId,
      cloudProject: state.cloudProject,
    }),
    merge: (persisted, current) => ({
      ...current,
      ...(persisted as Partial<StudioState>),
    }),
  },
  )
)

// ── Uploaded song audio element (non-serializable, module-level) ──
// HTMLAudioElement can't live in Zustand's persist layer, so we store it
// as a module-level singleton with get/set helpers.
export function getUploadedSongAudio(): HTMLAudioElement | null {
  return _uploadedSongAudio
}

export function setUploadedSongAudio(audio: HTMLAudioElement | null): void {
  _uploadedSongAudio = audio
}

// ── Debounced server sync ─────────────────────────────────────────
// When musical globals change, mark the project dirty so the existing
// projectManager auto-save (30s interval) picks it up.

let serverSyncTimer: ReturnType<typeof setTimeout> | null = null
const SERVER_SYNC_DEBOUNCE_MS = 2000

useStudioStore.subscribe(
  (state) => ({ bpm: state.bpm, key: state.key, keyMode: state.keyMode, timeSignature: state.timeSignature }),
  () => {
    if (serverSyncTimer) clearTimeout(serverSyncTimer)
    serverSyncTimer = setTimeout(() => {
      try {
        // Dynamic import to avoid circular deps — projectManager is a standalone module
        import('../lib/projectManager').then(({ markDirty, getCurrentProject }) => {
          const project = getCurrentProject()
          if (project) {
            const store = useStudioStore.getState()
            project.bpm = store.bpm
            project.key = store.key
            project.timeSignature = [store.timeSignature.numerator, store.timeSignature.denominator]
            markDirty()
          }
        }).catch(() => { /* projectManager not available — ok */ })
      } catch { /* ignore */ }
    }, SERVER_SYNC_DEBOUNCE_MS)
  },
  { equalityFn: (a, b) => a.bpm === b.bpm && a.key === b.key && a.keyMode === b.keyMode && a.timeSignature === b.timeSignature }
)
