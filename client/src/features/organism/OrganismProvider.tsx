import React, {
  useState, useEffect, useRef, useCallback, useMemo, useSyncExternalStore
} from 'react'
import { OrganismContext, OrganismPhysicsContext } from './OrganismContext'
import { useKeepPlayingBeat } from './live/liveSession'
import { keepLastTake, readLastTake } from './lastTake'
import { onTakeOwner, takeOwner, takeTicket, ticketIsMine } from '../../lib/takeVault'
import { openLiveMic } from '../../lib/micLeak'
import type {
  OrganismContextValue,
  OrganismInstrumentAssignments,
  OrganismInstrumentRole,
  OrganismPhysicsContextValue,
  SavedSession,
  WowMomentState,
} from './OrganismContext'

import { restoreOutputLevel } from '../../lib/outputLevel'
import { micErrorMessage, recorderFormat, recordingExtension } from '../../lib/micRecording'
import { AudioAnalysisEngine }    from '../../organism/analysis/AudioAnalysisEngine'
import { PhysicsEngine }          from '../../organism/physics/PhysicsEngine'
import { StateMachine }           from '../../organism/state/StateMachine'
import { GeneratorOrchestrator }  from '../../organism/generators/GeneratorOrchestrator'
import { ReactiveBehaviorEngine } from '../../organism/reactive/ReactiveBehaviorEngine'
import { MixEngine }              from '../../organism/mix/MixEngine'
import { CaptureEngine }          from '../../organism/session/CaptureEngine'
import { AIDirector }             from '../../organism/AIDirector'

import { MidiInputSource }       from '../../organism/input/MidiInputSource'
import { AudioFileSource }       from '../../organism/input/AudioFileSource'
import { AutoGenerateSource }    from '../../organism/input/AutoGenerateSource'
import type { InputSource, InputSourceType } from '../../organism/input/types'

import { OrganismMode, type PhysicsState } from '../../organism/physics/types'
import type { HipHopSubGenre } from '../../organism/state/MusicalState'
import type { OrganismState }   from '../../organism/state/types'
import type { MixMeterReading } from '../../organism/mix/types'
import { DEFAULT_MIX_CONFIG } from '../../organism/mix/types'

// A fader at 1.0 must land on the channel's CONFIGURED gain. Derive it from the
// config — a retyped constant here silently overrides DEFAULT_MIX_CONFIG at
// runtime (setChannelGainDb writes the Tone node, not the config object), which
// is how the chords ended up ~22 dB below the band with nobody able to see it.
const MELODY_BASE_DB = DEFAULT_MIX_CONFIG.channels.melody.gainDb
const CHORD_BASE_DB  = DEFAULT_MIX_CONFIG.channels.chord.gainDb
const DRUM_BASE_DB   = DEFAULT_MIX_CONFIG.channels.drum.gainDb
import type { SessionDNA }      from '../../organism/session/types'
import type { TranscriptionState } from './FreestyleTranscriber'
import { LiveFreestyleTranscriber } from './LiveFreestyleTranscriber'
import { useProfile }             from '../../organism/evolution/useProfile'
import { QUICK_START_PRESETS, getQuickStartPreset } from './QuickStartPresets'
import type { QuickStartPreset } from './QuickStartPresets'
import { composeForPreset } from './ComposeArrangement'
import { useWowMoments } from './hooks/useWowMoments'
import { CountInEngine }         from './CountInEngine'
import { TriggerWordDetector }   from './TriggerWordDetector'
import { VoiceCommandRouter }    from './VoiceCommandRouter'
import { CadenceLock }           from './CadenceLock'
import type { CadenceSnapshot }  from './CadenceLock'
import { CallResponseEngine }    from './CallResponseEngine'
import type { CallResponsePhase } from './CallResponseEngine'
import { DropDetector }          from './DropDetector'
import { VibeMatcher }           from './VibeMatcher'
import type { VibeClassification } from './VibeMatcher'
import { FreestyleReportCard }   from './FreestyleReportCard'
import type { FreestyleReport }  from './FreestyleReportCard'
import type { AnalysisFrame }    from '../../organism/analysis/types'
import { ScaleSnapEngine }       from '../../organism/scale/ScaleSnapEngine'
import { PerformerPresence } from '../../organism/audio/performerPresence'
import { PerformerAnalyzer }    from '../../organism/audio/PerformerAnalyzer'
import { SelfListenAnalyzer }   from '../../organism/audio/SelfListenAnalyzer'
import type { PerformerState }  from '../../organism/audio/types'
import type { SelfListenReport } from '../../organism/audio/types'
import type { InstrumentPerformerId } from '../../organism/performers'
import { DrumInstrument, type DrumHit } from '../../organism/generators/types'
import { humanize } from '../../organism/generators/groove'
import { OState }                from '../../organism/state/types'
import * as Tone from 'tone'
import { useStudioStore } from '../../stores/useStudioStore'
import type { MusicalKey, KeyMode } from '../../stores/useStudioStore'
import { bridgeOrganismToStore } from '../../stores/organismToStudioBridge'
import { subscribe as subscribePerformance } from '../../organism/performance/performanceStream'
import { toGeneratorEvents } from '../../organism/session/performanceEvents'
import { orgLog, orgPhase, startOrgHeartbeat } from '../../lib/perf/organismLog'
import { interpretVibeRuleBased, type VibeParams } from './ArtistReferenceBank'
import { registerAudioDebugSource } from '../../lib/audioDebugBridge'
import { getSessionSalt, mulberry32 } from '../../organism/generators/freeplay/utils'
import type { OrganismV2Status } from './OrganismContext'
import { MelodicLoopPlayer } from '../../organism/loops/MelodicLoopPlayer'
import { getConductor } from '../../organism/conductor/Conductor'
import { requestAceStems } from './requestAceStems'
import { mixForProject } from './live/bandMix'
import { getLiveSettings } from './live/liveSession'
import { AceStemLayer } from '../../organism/loops/AceStemLayer'
import { AceHybridController } from './AceHybridController'
import { getProducerArrangementTotalBars, getActiveProducerSlots } from '../../organism/state/ProducerArrangement'

interface Props {
  children:  React.ReactNode
  userId:    string
  isGuest?:  boolean
}

/**
 * Creates the appropriate InputSource based on the selected type.
 * AudioAnalysisEngine (mic) also implements the same subscribe/start/stop/getLastFrame contract.
 */
function createInputSource(
  type: InputSourceType,
  audioFile: File | null,
  autoEnergy: 'chill' | 'medium' | 'intense',
): InputSource {
  switch (type) {
    case 'midi':
      return new MidiInputSource()
    case 'audioFile':
      return new AudioFileSource(audioFile ?? '')
    case 'autoGenerate':
      return new AutoGenerateSource({ energy: autoEnergy })
    case 'mic':
    default:
      return new AudioAnalysisEngine() as unknown as InputSource
  }
}

function isInputSourceType(input: InputSource, type: InputSourceType): boolean {
  switch (type) {
    case 'mic': return input instanceof AudioAnalysisEngine
    case 'autoGenerate': return input instanceof AutoGenerateSource
    case 'midi': return input instanceof MidiInputSource
    case 'audioFile': return input instanceof AudioFileSource
  }
}

const ORGANISM_V2_INITIAL_STATUS: OrganismV2Status = {
  active:       false,
  presetId:     null,
  kitBpm:       null,
  targetBpm:    null,
  playbackRate: 1,
  section:      null,
  bar:          0,
  cycleBars:    32,
  stems:        [],
}

// ── Playable multisample instruments (real keys, etc.) ────────────────────────
// Cached fetch of the /api/loops/instruments catalog so keys-leaning styles can
// comp their chords on a REAL recorded instrument (e.g. a Soulful Keys e-piano)
// instead of a synth. See server/services/multisampleInstruments.ts.
interface CatalogInstrument { id: string; family: string; notes: Record<string, string>; noteCount: number }
let _instrumentCatalogPromise: Promise<CatalogInstrument[]> | null = null
function loadInstrumentCatalog(): Promise<CatalogInstrument[]> {
  if (!_instrumentCatalogPromise) {
    _instrumentCatalogPromise = fetch('/api/loops/instruments')
      .then(r => (r.ok ? r.json() : { instruments: [] }))
      .then(d => (Array.isArray(d.instruments) ? d.instruments : []))
      .catch(() => [])
  }
  return _instrumentCatalogPromise
}
async function pickInstrumentNotes(family: string): Promise<Record<string, string> | null> {
  const cat = await loadInstrumentCatalog()
  const matches = cat.filter(i => i.family === family && i.notes && Object.keys(i.notes).length >= 4)
  if (matches.length === 0) return null
  const pick = matches[Math.floor(Math.random() * matches.length)]
  return pick.notes
}

/**
 * Apply a preset's explicit band members + mood. A preset NAMED after an
 * instrument ("Violin Trap" 🎻) must audibly produce that instrument — before
 * this, presets only set mode/sub-genre and the performer router re-rolled the
 * lead every start, so the violin appeared maybe half the time.
 *
 * Precedence per role: USER pick (dropdown / vibe text) > preset > router.
 * The user's choice survives preset starts — violin can totally be in
 * boom-bap if the user says so. Roles with neither a user pick nor a preset
 * pin are CLEARED (null → router keeps its per-start variety) so a previous
 * preset's default can't stick across preset changes.
 * Runs on both cold quickStart and hot swapPreset, BEFORE orchestr.start().
 */
function applyPresetBand(
  orchestr: NonNullable<React.MutableRefObject<GeneratorOrchestrator | null>['current']>,
  preset: QuickStartPreset,
  userPicks: OrganismInstrumentAssignments,
): void {
  orchestr.setInstrumentPerformer('lead',  userPicks.lead  ?? preset.performers?.lead  ?? null)
  orchestr.setInstrumentPerformer('chord', userPicks.chord ?? preset.performers?.chord ?? null)
  orchestr.setInstrumentPerformer('bass',  userPicks.bass  ?? preset.performers?.bass  ?? null)
  orchestr.setInstrumentPerformer('texture', userPicks.texture ?? null)
  orchestr.setMelodyEmotionalIntent(preset.emotionalIntent ?? null)

  // WHO CARRIES THE HOOK. Each preset states its own rules — the same shape as
  // allowedTemplateIds — and if it permits more than one seat, the take picks
  // from them. So two runs of the same preset can be keys-led or bass-led
  // without becoming a different preset, and a preset that only makes sense one
  // way simply lists one seat.
  //
  // Salt-seeded, so a take opens the same way throughout and differently next
  // time, and Reimagine (which rerolls the salt) can hand the hook to another
  // seat. Absent = chords, the engine's long-standing default.
  const seats = preset.allowedHookSeats?.length ? preset.allowedHookSeats : ['chord' as const]
  orchestr.setHookSeat(seats[Math.floor(mulberry32(getSessionSalt())() * seats.length) % seats.length])
}

export function OrganismProvider({ children, userId, isGuest = false }: Props) {
  // Load persisted user profile (weighted average of past sessions)
  const { profile, recompute: recomputeProfile } = useProfile(isGuest ? '' : userId, null)

  // Input source state — default to autoGenerate so mic is never opened automatically.
  // Opening the mic on iOS causes a second AudioContext + audio session conflict that
  // produces wind/distortion artifacts in Tone.js output. Users can switch to 'mic'
  // explicitly if they want reactive-to-voice mode.
  const [inputSource,  setInputSourceType] = useState<InputSourceType>('autoGenerate')
  const [autoEnergy,   setAutoEnergy]      = useState<'chill' | 'medium' | 'intense'>('medium')
  const [micMonitoringEnabled, setMicMonitoringEnabled] = useState(false)
  const [inputSourceRevision, setInputSourceRevision] = useState(0)
  const audioFileRef = useRef<File | null>(null)

  // Stable refs for values used in callbacks but not needed as deps
  const userIdRef = useRef(userId)
  const recomputeProfileRef = useRef(recomputeProfile)
  userIdRef.current = userId
  recomputeProfileRef.current = recomputeProfile

  // Engine refs — created once, never recreated
  const inputRef       = useRef<InputSource              | null>(null)
  const physicsRef     = useRef<PhysicsEngine            | null>(null)
  const stateMachRef   = useRef<StateMachine             | null>(null)
  const orchestrRef    = useRef<GeneratorOrchestrator    | null>(null)
  const reactiveRef    = useRef<ReactiveBehaviorEngine   | null>(null)
  const mixRef         = useRef<MixEngine                | null>(null)
  const captureRef     = useRef<CaptureEngine            | null>(null)

  // Live state
  const [physicsState,   setPhysicsState]   = useState<PhysicsState    | null>(null)
  const [organismState,  setOrganismState]  = useState<OrganismState   | null>(null)
  const [meterReading,   setMeterReading]   = useState<MixMeterReading | null>(null)
  const [lastSessionDNA, setLastSessionDNA] = useState<SessionDNA      | null>(null)
  const [isRunning,      setIsRunning]      = useState(false)
  const [isStarting,     setIsStarting]     = useState(false)
  const [isCapturing,    setIsCapturing]    = useState(false)
  const [error,          setError]          = useState<string | null>(null)
  // Wow-Moment system extracted into a self-contained hook (was ~250 inline
  // lines). Owns all wow state/refs internally; we feed it transcript words +
  // analysis frames and read back wowMoment for the UI.
  const { wowMoment, processWowFrame, clearWowMomentLog, ingestTranscriptWord, resetWow } = useWowMoments({
    orchestrRef, physicsRef, inputSource,
  })

  // Session sharing state
  const [isSharingSession,  setIsSharingSession]  = useState(false)
  const [lastSharedPostUrl, setLastSharedPostUrl]  = useState<string | null>(null)

  // Transcription state
  const transcriberRef = useRef<LiveFreestyleTranscriber | null>(null)
  const [transcription,         setTranscription]         = useState<TranscriptionState | null>(null)
  // Words are read by a paid, signed-in service; a guest's mic still drives the band.
  const [transcriptionEnabled,  setTranscriptionEnabled]  = useState(!isGuest)
  useEffect(() => { setTranscriptionEnabled(!isGuest) }, [isGuest])

  // Quick Start state
  const [activePresetId, setActivePresetId] = useState<string | null>(null)
  // Ref mirror so setLoopsModeEnabled can read the live preset without a closure over state
  const currentPresetRef = useRef<QuickStartPreset | null>(null)
  const [v2Status, setV2Status] = useState<OrganismV2Status>(ORGANISM_V2_INITIAL_STATUS)
  const startTokenRef = useRef(0)
  const startInFlightRef = useRef<Promise<void> | null>(null)
  // The user set tempo/key themselves: the mic must not override them, and a
  // pause between bars must not drop the beat out of Flow.
  const holdSettingsRef = useRef(false)
  // Set while a running band changes input, so the input effect knows not to
  // report it as stopped.
  const hotSwapRef = useRef(false)
  const inputSwapInFlightRef = useRef(false)
  const swapPresetTokenRef = useRef(0)
  const vibeInterpretTokenRef = useRef(0)

  // Count-In state
  const [countInBeat, setCountInBeat] = useState<number | null>(null)
  const countInRef = useRef<CountInEngine | null>(null)

  // Sound Trigger state — when armed, any loud mic sound triggers the beat
  const [soundTriggerArmed, setSoundTriggerArmed] = useState(false)
  const soundTriggerPresetRef = useRef<string | null>(null)
  const soundTriggerCleanupRef = useRef<(() => void) | null>(null)

  // Voice command engine refs
  const triggerDetectorRef = useRef<TriggerWordDetector | null>(null)
  const voiceRouterRef = useRef<VoiceCommandRouter | null>(null)

  // Cadence Lock state
  const [cadenceLockEnabled, setCadenceLockEnabled] = useState(false)
  const [cadenceSnapshot, setCadenceSnapshot] = useState<CadenceSnapshot | null>(null)
  const cadenceLockRef = useRef<CadenceLock | null>(null)

  // Call & Response state
  const [callResponseEnabled, setCallResponseEnabled] = useState(false)
  const [callResponsePhase, setCallResponsePhase] = useState<CallResponsePhase>('idle')
  const callResponseRef = useRef<CallResponseEngine | null>(null)

  // Drop Detector state
  const [dropDetectorEnabled, setDropDetectorEnabled] = useState(true)
  const [lastDropIntensity, setLastDropIntensity] = useState<number | null>(null)
  const dropDetectorRef = useRef<DropDetector | null>(null)

  // Vibe Matcher state
  const [vibeMatchEnabled, setVibeMatchEnabled] = useState(true)
  const [currentVibe, setCurrentVibe] = useState<VibeClassification | null>(null)
  const vibeMatcherRef = useRef<VibeMatcher | null>(null)

  // Freestyle Report Card state
  const [lastReport, setLastReport] = useState<FreestyleReport | null>(null)
  const reportCardRef = useRef<FreestyleReportCard | null>(null)

  // Scale Snap Engine — detects musical key from pitch and locks melody to it
  const scaleSnapRef = useRef<ScaleSnapEngine | null>(null)

  // Ears system — performer analysis + self-listen
  const performerRef      = useRef<PerformerAnalyzer | null>(null)
  const selfListenRef     = useRef<SelfListenAnalyzer | null>(null)
  const [performerState,   setPerformerState]   = useState<PerformerState   | null>(null)
  const [selfListenReport, setSelfListenReport]  = useState<SelfListenReport | null>(null)

  // BPM sync: track last synced performer BPM to avoid rapid Transport changes
  const lastSyncedBpmRef = useRef<number>(0)

  // Latch + pattern lock state
  const [latchMode,        setLatchModeState]   = useState(false)
  const [isPatternLocked,  setIsPatternLocked]  = useState(false)
  const [hatDensity,       setHatDensityState]  = useState(0.55)
  const [kickVelocity,     setKickVelocityState]= useState(0.82)
  const [drumsVolume,      setDrumsVolumeState] = useState(1.0)
  const [bassVolume,       setBassVolumeState]  = useState(1.25)
  const [melodyVolume,     setMelodyVolumeState]= useState(1.55)
  const [chordVolume,      setChordVolumeState] = useState(1.0)
  const [textureVolume,    setTextureVolumeState] = useState(1.0)
  const textureVolumeRef = useRef(1.0)
  const [melodyFocusEnabled, setMelodyFocusEnabledState] = useState(false)
  const [textureEnabled,   setTextureEnabledState] = useState(true)
  const textureEnabledRef = useRef(true)
  // Switches-not-modes: the Organism is a steady beat machine by default.
  // Everything "smart" is an explicit opt-in toggle.
  const [reactToVoiceEnabled, setReactToVoiceEnabledState] = useState(false)
  // Song Mode on by default — structured arrangement: intro→verse→build→drop.
  // Jam mode (no section arc) is the explicit opt-out via the toggle.
  const [songModeEnabled,     setSongModeEnabledState]     = useState(true)
  // Ref mirror so quickStart/swapPreset closures read the LIVE value.
  const songModeEnabledRef = useRef(true)
  const [beatModeEnabled, setBeatModeEnabledState] = useState(false)
  /** The CSBL line currently auditioning on the drums, for button highlighting. */
  const [csblActive, setCsblActive] = useState<string | null>(null)
  const beatModeEnabledRef = useRef(false)
  // Needed by applyStablePlaybackDefaults (empty deps — it can only read refs).
  // Without it a preset swap would silently reset the band to steady, which is the
  // same shape as the texture-volume bug fixed in 801af915.
  const reactToVoiceEnabledRef = useRef(false)
  /** The band plays as produced until someone is heard; an open mic alone changes nothing. */
  const someoneHeardRef = useRef(false)
  // Loops Mode — play back loop packs instead of generating audio.
  const [loopsModeEnabled, setLoopsModeEnabledState] = useState(false)
  const loopsModeEnabledRef = useRef(false)
  const [isLoopsLoading, setIsLoopsLoading] = useState(false)
  const loopsLoadGenerationRef = useRef(0)

  // Hybrid (switches, not modes): which source each row plays — 'band' (live
  // generator) or 'loop' (pack clip). Mirrors GeneratorOrchestrator.rowSources.
  const [loopRowSources, setLoopRowSourcesState] = useState<Record<string, 'band' | 'loop'>>({
    drums: 'band', bass: 'band', melody: 'band', chords: 'band', texture: 'band',
  })
  // Sample Leads: which loop row (if any) the band is building the beat around.
  const [sampleLeadRow, setSampleLeadRowState] = useState<string | null>(null)
  const syncLoopRowSources = useCallback(() => {
    const o = orchestrRef.current
    if (o) {
      setLoopRowSourcesState({ ...o.getRowSources() })
      setSampleLeadRowState(o.getSampleLeadRow())
    }
  }, [])

  const loadLoops = useCallback(async (
    enabled: boolean,
    preset: Pick<QuickStartPreset, 'loopPackId'> & { id?: string } | null,
    loopRows?: Array<'drums' | 'bass' | 'melody' | 'chords' | 'texture'>,
  ) => {
    setLoopsModeEnabledState(enabled)
    loopsModeEnabledRef.current = enabled
    const orchestr = orchestrRef.current
    if (!orchestr) return

    // Increment load generation to cancel any active previous loads
    loopsLoadGenerationRef.current++
    const gen = loopsLoadGenerationRef.current

    if (enabled) {
      const packId = preset?.loopPackId
      if (!packId) {
        console.warn('[loops] No loopPackId for preset', preset?.id, '— staying in generate mode')
        setLoopsModeEnabledState(false)
        loopsModeEnabledRef.current = false
        orchestr.clearLoopPack()
        return
      }
      setIsLoopsLoading(true)
      try {
        const res = await fetch(`/api/loops/packs/${packId}`)
        if (!res.ok) throw new Error(`Pack fetch failed: ${res.status}`)
        const { pack } = await res.json()
        
        // Check if this load task has been cancelled/staled
        if (gen !== loopsLoadGenerationRef.current) return

        await orchestr.loadLoopPack(pack, loopRows)
        syncLoopRowSources()

        // Ask the AI music mind (loopMind) to arrange the loops across the
        // song's sections, then install the per-section scene plan so the band
        // swaps loops on each section change. Falls back silently to the
        // default first-clip scene if there's no plan or the call fails.
        const plan = orchestr.getArrangementPlan()
        const activeSlots = plan?.sections ?? getActiveProducerSlots()
        const sections = (activeSlots ?? []).map((s: any) => ({
          name: s.name,
          energy: typeof s.energy === 'number' ? s.energy : 0.5,
          density: typeof s.density === 'number' ? s.density : (typeof s.energy === 'number' ? s.energy : 0.5),
        }))
        if (sections.length && gen === loopsLoadGenerationRef.current) {
          try {
            const ares = await fetch('/api/loops/arrange', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ packId, sections }),
            })
            if (ares.ok && gen === loopsLoadGenerationRef.current) {
              const { arrangement } = await ares.json()
              if (arrangement?.sections?.length) {
                await orchestr.setLoopArrangement(pack, arrangement)
              }
            }
          } catch (e) {
            console.warn('[loops] arrange failed — using default scene', e)
          }
        }
      } catch (err) {
        console.warn('[loops] Failed to load pack:', err)
        if (gen === loopsLoadGenerationRef.current) {
          setLoopsModeEnabledState(false)
          loopsModeEnabledRef.current = false
        }
      } finally {
        if (gen === loopsLoadGenerationRef.current) {
          setIsLoopsLoading(false)
        }
      }
    } else {
      setIsLoopsLoading(false)
      orchestr.clearLoopPack()
      syncLoopRowSources()
    }
  }, [syncLoopRowSources])
  useKeepPlayingBeat()
  const [instrumentAssignments, setInstrumentAssignments] = useState<OrganismInstrumentAssignments>({
    lead: null,
    bass: null,
    chord: null,
    texture: null,
  })
  // Ref mirror so preset start/swap closures read the LIVE user picks —
  // a user-chosen instrument (dropdown or vibe text) outranks the preset's
  // default band: violin can totally be in boom-bap if the user says so.
  const instrumentAssignmentsRef = useRef(instrumentAssignments)
  instrumentAssignmentsRef.current = instrumentAssignments
  const [featuredPerformance, setFeaturedPerformanceState] = useState<import('../../organism/generators/featuredPerformance').FeaturedPerformance>('none')
  const featuredPerformanceRef = useRef(featuredPerformance)
  featuredPerformanceRef.current = featuredPerformance
  const [vibeInterpretation, setVibeInterpretation] = useState<{ text: string; result: string; confidence: number } | null>(null)

  // ACE Hybrid Stems Mode state
  const [aceHybridMode, setAceHybridModeState] = useState<import('./AceHybridController').AceHybridMode>('live')
  const [aceStemsLoading, setAceStemsLoading] = useState(false)

  const stemLayerRef  = useRef<AceStemLayer | null>(null)
  const controllerRef = useRef<AceHybridController | null>(null)

  // Multi-take producer state
  const [isProgressionLocked,   setIsProgressionLocked]   = useState(false)
  const [recordingBarsTotal,     setRecordingBarsTotal]    = useState<number | null>(null)
  const [recordingBarsElapsed,   setRecordingBarsElapsed]  = useState(0)
  const recordingBarTimerRef    = useRef<ReturnType<typeof setInterval> | null>(null)
  const recordingAutoStopRef    = useRef<ReturnType<typeof setTimeout>  | null>(null)
  const recordingAutoStopResolveRef = useRef<((s: SavedSession | null) => void) | null>(null)

  // Recording state — captures beat audio + vocal audio + MIDI + lyrics
  const [isRecording,      setIsRecording]      = useState(false)
  // Ref kept in sync every render so async callbacks (stopRecording, stop) always
  // see the latest value without stale-closure issues from useCallback([]) deps.
  const isRecordingLiveRef = useRef(false)
  isRecordingLiveRef.current = isRecording
  const [lastSavedSession, setLastSavedSession] = useState<SavedSession | null>(null)
  const [savedSessions,    setSavedSessions]    = useState<SavedSession[]>(() => {
    try {
      const stored = localStorage.getItem('organism:savedSessions:meta')
      return stored ? JSON.parse(stored) : []
    } catch { return [] }
  })
  const recordingStartRef  = useRef<number>(0)
  const vocalRecorderRef   = useRef<MediaRecorder | null>(null)
  const vocalChunksRef     = useRef<Blob[]>([])
  const vocalStreamRef     = useRef<MediaStream | null>(null)
  const beatRecorderRef    = useRef<MediaRecorder | null>(null)
  const beatChunksRef      = useRef<Blob[]>([])
  const beatDestRef        = useRef<MediaStreamAudioDestinationNode | null>(null)

  // Boot engines on mount — wiring order is critical.
  // Engines live for the lifetime of this provider (per userId). The input
  // source is created + subscribed in a separate effect below so switching
  // between Mic / Auto / Audio File does NOT tear down the orchestrator,
  // which is the expensive, audible-latency-causing part of the teardown.
  useEffect(() => {
    // 1. Create engine instances (input is handled by a separate effect)
    const physics     = new PhysicsEngine()
    const machine     = new StateMachine(
      inputSource === 'autoGenerate' ? { autoBreathingToFlowBars: 1 } : {}
    )
    const orchestr    = new GeneratorOrchestrator()
    const reactive    = new ReactiveBehaviorEngine()
    const mix         = new MixEngine()
    const capture     = new CaptureEngine({ saveToServer: !isGuest })

    const stemLayer  = new AceStemLayer(mix.master.input)
    orchestr.setAceStemLayer(stemLayer)
    const controller = new AceHybridController({
      stemLayer,
      setBandSilenced: (silenced) => {
        mix.setBandSilenced(silenced)
      },
      fetchStems: async (req) => {
        setAceStemsLoading(true)
        try {
          const stems = await requestAceStems(req)
          return stems
        } finally {
          setAceStemsLoading(false)
        }
      }
    })

    stemLayerRef.current = stemLayer
    controllerRef.current = controller

    // 2. Store refs
    physicsRef.current   = physics

    // Seed physics with user's historical groove profile so the organism
    // starts in the user's natural pocket rather than from neutral defaults
    if (profile) physics.setProfile(profile)
    stateMachRef.current = machine
    orchestrRef.current  = orchestr
    reactiveRef.current  = reactive
    mixRef.current       = mix
    captureRef.current   = capture

    // Dev-only: expose channel isolation for the fire-beats capture bench and
    // console tuning. Mirrors window.setFreeplaySeed (freeplay/utils.ts). Lets
    // `window.soloChannel('drum')` record one role at a time on the master tap.
    if (import.meta.env.DEV) {
      const w = window as unknown as Record<string, unknown>
      w.soloChannel   = (role: string | null) => mix.soloChannel(role as never)
      w.__organismMix = mix
      // Fire-beats A/B: grooveLock(true) commits+loops the core groove;
      // grooveLock(false) restores the old constant re-roll. Toggle while
      // playing to hear the difference.
      w.grooveLock = (on: boolean) => orchestr.setGrooveLock(on)
      // Composition A/B bench: use the existing featured-performance switch
      // without inventing a second melody/chord path. Dev-only, so seeded
      // captures can compare existing modes under identical transport state.
      w.__orgSetFeature = (feature: string) => orchestr.setFeaturedPerformance(feature as any)
      w.__orgApplyCsblRecipe = () => orchestr.auditionCsblRecipe()
      // Level tuning MUST be done with the arrangement off, or every capture
      // lands in a different SECTION with different per-part gains and the
      // measurement is meaningless (this produced a "+11 dB" melody reading
      // after its gain was LOWERED). The bench pins this false.
      w.songMode = (on: boolean) => orchestr.setArrangementEnabled(on)
      // Which seat carries the repeating hook: __hookSeat('chord') (default) or
      // __hookSeat('melody'). A by-ear A/B, so it must be flippable while the
      // beat is playing rather than needing a restart.
      // Bars each chord holds in jam mode — 1, 2 or 4. Reference loops sit at
      // 1-2; the engine shipped at 4. By ear, live, no restart.
      w.__barsPerChord = (bars: number) => orchestr.setBarsPerChord(bars)
      // Does the melody repeat, or keep moving? Reference loops say repeat;
      // the user's instinct said let it move. His ear settles it.
      w.__melodyLoops = (loops: boolean) => orchestr.setMelodyLoops(loops)
      // Loops a melody phrase holds before it varies (A A A A'). Lower = it
      // moves more; higher = it settles harder. By ear.
      w.__melodyEvolve = (loops: number) => orchestr.setMelodyEvolveLoops(loops)
      // Don't like this take? Roll another. Returns the seed so a keeper can be
      // pinned with setFreeplaySeed(seed).
      w.__reimagine = () => orchestr.reimagine()
      // Reroll one seat: __reimagineSeat('melody' | 'chord' | 'bass' | 'drums' | 'texture')
      w.__reimagineSeat = (seat: 'drums' | 'bass' | 'melody' | 'chord' | 'texture') =>
        orchestr.reimagineSeat(seat)
      w.__hookSeat = (seat: 'chord' | 'melody') => {
        orchestr.setHookSeat(seat)
        return orchestr.getHookSeat()
      }
      // Quality-audit helper: restart through the Provider's existing lifecycle
      // owner so repeated stem captures begin on the same Transport timeline.
      w.__orgRestartForAudit = async () => {
        // Keep the Conductor's active progression fixed while the capture bench
        // restarts each stem; GeneratorOrchestrator.start() normally rolls a
        // fresh progression on every start.
        orchestr.lockChordProgression()
        stop()
        await new Promise((resolve) => setTimeout(resolve, 350))
        await start()
        return true
      }
    }

    // 3. Wire in correct order:
    //    input → physics → state machine
    //    physics + state machine → generators
    //    generators → reactive behaviors
    //    generators → mix engine
    //    physics + state machine → capture engine

    // physics → state machine (always) + throttled UI state + broadcast.
    // The audio/physics engine receives every frame, but React does not. The
    // command center subscribes to this context, so frequent updates make hover
    // states blink and steal time from the audio thread.
    //
    // DevTools profiling (2026-07-09) traced the crackle/cutout to THIS update:
    // each one re-renders the ~2.7k-line OrganismCommandCenter tree at ~120ms.
    // At 500ms that's ~2×/sec × 120ms ≈ 24% of the main thread, which starves
    // the Tone.js note scheduler → channels drop to silence → crackle+cutout
    // (worst when the tab is focused; unmounting the tree by leaving the tab
    // clears it). 1000ms drops to ~12% — the UI updates once per second which
    // is still responsive for meters and state badges while giving the audio
    // scheduler the headroom it needs.
    let lastPhysicsUIUpdate = 0
    // 2000 (was 1000). Each of these pushes re-renders the ~2.7k-line
    // OrganismCommandCenter at ~120ms; at 1Hz that is ~12% of the main thread
    // spent competing with Tone's note scheduler. Meters and state badges are
    // still perfectly readable at 0.5Hz, and the audio gets that time back.
    // The real fix is splitting that tree so a physics tick re-renders a small
    // leaf instead of the whole surface; this is the cheap half.
    const ORGANISM_UI_INTERVAL_MS = 2000
    const unsubPhysicsState = physics.subscribe((state) => {
      machine.processFrame(state)

      const now = performance.now()
      if (now - lastPhysicsUIUpdate >= ORGANISM_UI_INTERVAL_MS) {
        lastPhysicsUIUpdate = now
        setPhysicsState(state)

        setV2Status(prev => {
          if (!prev.active) return prev
          const transport = Tone.getTransport()
          const currentBpm = Math.round(useStudioStore.getState().bpm)
          const pos = transport.position as string
          const currentBar = parseInt(pos.split(':')[0], 10) || 0
          
          const activePlan = orchestrRef.current?.getArrangementPlan()
          const totalBars = activePlan ? getProducerArrangementTotalBars() : 32
          
          const currentSection = orchestrRef.current?.getCurrentSection() || 'none'
          
          const stemNames = stemLayerRef.current ? stemLayerRef.current.getStemNames() : []
          const mappedStems = stemNames.map(name => ({
            id: name,
            label: name.charAt(0).toUpperCase() + name.slice(1),
            url: '',
            gain: stemLayerRef.current && !stemLayerRef.current.isStemMuted(name) ? 1.0 : 0.0
          }))

          return {
            ...prev,
            kitBpm: currentBpm,
            targetBpm: currentBpm,
            section: currentSection,
            bar: currentBar,
            cycleBars: totalBars,
            stems: mappedStems,
          }
        })

        window.dispatchEvent(new CustomEvent('organism:physics-update', {
          detail: {
            bounce:   state.bounce,
            swing:    state.swing,
            presence: state.presence,
            pocket:   state.pocket,
            density:  state.density,
            mode:     state.mode,
          },
        }))
      }
    })

    // state machine → UI state + broadcast
    let prevOrganismState: OrganismState | null = null
    let lastOrganismUIUpdate = 0
    const unsubOrganism = machine.subscribe((state) => {
      // Throttle React state updates to match physics UI updates.
      const now = performance.now()
      if (now - lastOrganismUIUpdate >= ORGANISM_UI_INTERVAL_MS) {
        lastOrganismUIUpdate = now
        setOrganismState(state)
      }

      // Broadcast state changes to external listeners
      if (!prevOrganismState || state.current !== prevOrganismState.current) {
        window.dispatchEvent(new CustomEvent('organism:state-change', {
          detail: {
            current:  state.current,
            previous: prevOrganismState?.current ?? null,
            flowDepth:        state.flowDepth,
            breathingWarmth:  state.breathingWarmth,
            cadenceLockBars:  state.cadenceLockBars,
          },
        }))
      }
      prevOrganismState = state
    })

    // Wire generators, reactive, mix
    orchestr.wire(physics, machine)
    reactive.wire(orchestr)
    mix.wire(orchestr)

    // Wire AI Director — pre-generates next section directive while current plays
    const aiDirector = new AIDirector(orchestr)
    const unregisterAudioDebugSource = registerAudioDebugSource({
      connect: (destination) => {
        mix.connectMasterOutput(destination)
      },
      disconnect: (destination) => {
        mix.disconnectMasterOutput(destination)
      },
    })

    // Bridge chord changes to external listeners (Astutely, UI)
    const unsubChord = orchestr.onChordChange((chord, rootPitchClass) => {
      window.dispatchEvent(new CustomEvent('organism:chord-change', {
        detail: {
          currentChord: chord,
          rootPitchClass,
          label: chord.label,
          intervals: chord.intervals,
          rootOffset: chord.rootOffset,
        },
      }))
    })

    // ── Ears system: performer analysis ──────────────────────────────────────
    // The input → performer subscription is wired in the input-source effect
    // below, since it depends on the current InputSource instance.
    const performer   = new PerformerAnalyzer()
    const selfListen  = new SelfListenAnalyzer()
    performerRef.current   = performer
    selfListenRef.current  = selfListen

    // ── Ears system: self-listen ─────────────────────────────────────────────
    const unsubSelfListen = selfListen.onReport((report) => {
      setSelfListenReport({ ...report })
      orchestr.applySelfListenReport(report)
      selfListen.setTransportBpm(orchestr.getBpm())

      // Broadcast to Astutely — gives the AI brain ears
      window.dispatchEvent(new CustomEvent('organism:self-listen-report', {
        detail: report,
      }))
    })

    // Wire capture
    capture.setUserId(userId)
    capture.startSession()

    const unsubCapturePhysics = physics.subscribe((state) => {
      capture.recordFrame(state, machine.getCurrentState())
    })
    const unsubCaptureTransition = machine.onTransition((event) => {
      if (event.to === OState.Flow && holdSettingsRef.current) machine.setStateFloor(OState.Flow)
      capture.recordTransition(event)
    })
    const unsubCaptureNotes = subscribePerformance((note) => {
      const transport = Tone.getTransport()
      const ticksPerStep = transport.PPQ / 4
      toGeneratorEvents(note, {
        stepAt: (t) => transport.getTicksAtTime(t) / ticksPerStep,
        bpm: transport.bpm.value,
        heardSec: Tone.immediate(),
        nowMs: performance.now(),
      }).forEach((event) => capture.recordGeneratorEvent(event))
    })
    const unsubCaptureEvent = capture.onCapture((dna) => {
      setLastSessionDNA(dna)
      setIsCapturing(false)
    })

    // Wire metering
    mix.startMetering()
    let lastMeterUIUpdate = 0
    const unsubMeter = mix.onMeter((reading) => {
      const now = performance.now()
      if (now - lastMeterUIUpdate < ORGANISM_UI_INTERVAL_MS) return
      lastMeterUIUpdate = now
      setMeterReading(reading)
    })

    // Subscribe to reactive behavior engine. Reads the live input via ref so
    // it tracks whichever input source is currently active (swapped without
    // requiring this effect to re-run).
    const unsubReactive = physics.subscribe((pState) => {
      // Reactive behaviors only matter with a live mic. Running this per physics
      // frame during preset/auto playback is pure CPU waste (a cause of the
      // crackle/cutout on busy machines), so skip it unless the mic is active.
      if (!(inputRef.current instanceof AudioAnalysisEngine)) return
      const oState = machine.getCurrentState()
      const lastFrame = inputRef.current?.getLastFrame()
      if (lastFrame) {
        reactive.processFrame(lastFrame, pState, oState)
      }
    })

    // Create live transcriber from the Organism-owned mic stream. This avoids
    // Web Speech opening a second microphone path while Tone.js is playing.
    const transcriber = new LiveFreestyleTranscriber(() => {
      const source = inputRef.current
      if (!source || !('getStream' in source)) return null
      return (source as unknown as { getStream: () => MediaStream | null }).getStream()
    })
    transcriberRef.current = transcriber
    const unsubTranscription = transcriber.subscribe((state) => {
      setTranscription(state)
      const latestText = (state.currentInterim || state.lines[state.lines.length - 1]?.text || '').trim()
      const latestToken = latestText.split(/\s+/).filter(Boolean).pop()
      if (latestToken) ingestTranscriptWord(latestToken)
    })

    // Gap 2 — Generative patterns: when the arrangement enters a musically
    // interesting section, request a novel AI-generated drum pattern so the
    // organism's vocabulary expands beyond the hardcoded library.
    // Cooldown: only generate a new pattern at most once every 30 seconds
    // to avoid toast/pattern spam from rapid section changes.
    // Fire on every musically interesting section — not just drops.
    // Cooldown prevents spamming; each section has its own last-gen timestamp.
    const ENABLE_GENERATIVE_DRUM_PATTERNS = false
    const GENERATIVE_SECTIONS = new Set(['intro', 'verse', 'verse2', 'build', 'drop', 'drop2', 'breakdown'])
    const PATTERN_GEN_COOLDOWN_MS = 16_000   // ~1 full 4-bar loop at 90 BPM
    const lastPatternGenBySection: Record<string, number> = {}
    let patternGenInFlight = false
    const handleSectionChange = async (e: Event) => {
      if (!ENABLE_GENERATIVE_DRUM_PATTERNS) return
      const { section, physics: sectionPhysics, bpm } = (e as CustomEvent).detail ?? {}
      if (!GENERATIVE_SECTIONS.has(section)) return

      const now = performance.now()
      const lastGen = lastPatternGenBySection[section] ?? 0
      if (now - lastGen < PATTERN_GEN_COOLDOWN_MS) return
      if (patternGenInFlight) return

      patternGenInFlight = true
      lastPatternGenBySection[section] = now
      patternGenAbort = new AbortController()

      // Snapshot the last few words of live transcription for lyrical context
      const tState = transcriberRef.current?.getState()
      const lyricsSnippet = tState?.lines
        .map(l => l.text).join(' ').slice(-120) ?? ''

      try {
        const res = await fetch('/api/organism/generate-pattern', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ section, physics: sectionPhysics, bpm, lyrics: lyricsSnippet }),
          signal: patternGenAbort.signal,
        })
        if (!res.ok) return
        const data = await res.json()
        if (data.hits?.length && orchestr) {
          orchestr.loadGeneratedDrumPattern(data.hits)
        }
      } catch { /* non-blocking — hardcoded patterns remain as fallback */ }
      finally { patternGenInFlight = false }
    }
    window.addEventListener('organism:section-change', handleSectionChange)

    // Reset running state when input source changes
    setIsRunning(false)
    setError(null)

    let patternGenAbort: AbortController | null = null

    return () => {
      setV2Status(ORGANISM_V2_INITIAL_STATUS)
      patternGenAbort?.abort()
      unsubPhysicsState()
      unsubOrganism()
      unsubCapturePhysics()
      unsubCaptureTransition()
      unsubCaptureEvent()
      unsubMeter()
      unsubReactive()
      unsubSelfListen()
      unsubChord()
      unregisterAudioDebugSource()

      aiDirector.dispose()
      controller.dispose()
      stemLayerRef.current = null
      controllerRef.current = null
      orchestr.dispose()   // dispose() frees all generator audio nodes; reset() only stops them
      if (import.meta.env.DEV) {
        const w = window as unknown as Record<string, unknown>
        delete w.soloChannel
        delete w.__organismMix
        delete w.grooveLock
        delete w.__orgRestartForAudit
        delete w.__orgSetFeature
        delete w.__orgApplyCsblRecipe
      }
      mix.dispose()
      capture.reset()
      transcriber.reset()
      unsubTranscription()
      performer.reset()
      selfListen.dispose()
      window.removeEventListener('organism:section-change', handleSectionChange)
    }
  // Input-source changes do NOT tear down engines — a separate effect below
  // swaps just the InputSource instance. Profile is applied via another
  // effect above to avoid engine teardown during async profile fetch.
   
  }, [userId])

  // Input-source effect — swap the InputSource without touching the
  // orchestrator, mix, capture, or any Tone.js audio nodes. This is the
  // path that fires when the user clicks Mic / Auto / Audio File / MIDI.
  // Previously this triggered a full engine teardown (~500ms) because input
  // was created inside the engine-init effect. Now it's a sub-100ms swap.
  useEffect(() => {
    const physics   = physicsRef.current
    const performer = performerRef.current
    const orchestr  = orchestrRef.current
    if (!physics || !performer) return // engines not ready yet

    // Reuse an existing input if handleSetInputSource already created one for
    // this source type (avoids a child-effect race where start() runs before
    // this parent effect fires and would otherwise use the stale input).
    const existing = inputRef.current
    if (!existing || !isInputSourceType(existing, inputSource)) {
      existing?.stop()
      inputRef.current = createInputSource(inputSource, audioFileRef.current, autoEnergy)
    }
    const input = inputRef.current!
    setInputSourceRevision((revision) => revision + 1)

    // input → physics (every frame must reach physics for accurate transitions)
    const unsubPhysics = input.subscribe((frame) => {
      physics.processFrame(frame)
    })

    // input → performer analysis + optional Transport BPM sync. React state
    // updates stay slow; audio reactions still run from refs/engines.
    let lastPerformerUIUpdate = 0
    const presence = new PerformerPresence()
    let following = false
    const unsubPerformer = input.subscribe((frame) => {
      // Performer analysis (pitch/onset/energy) is only meaningful for a live mic.
      // Skip it for auto/preset playback — it's per-frame CPU that contributes to
      // the crackle/cutout on busy machines.
      if (inputSource !== 'mic') return
      const pState = performer.processFrame(frame)
      // Room noise is not a performance: until someone is heard, the beat plays as written.
      if (!presence.hears(frame)) {
        if (following) {
          orchestr?.clearPerformerState()
          orchestr?.setVoiceReactive(false)
        }
        following = false
        someoneHeardRef.current = false
        return
      }
      if (!following) orchestr?.setVoiceReactive(reactToVoiceEnabledRef.current)
      following = true
      someoneHeardRef.current = true
      processWowFrame(frame, pState)
      const now = performance.now()
      if (now - lastPerformerUIUpdate < 250) return
      lastPerformerUIUpdate = now
      setPerformerState({ ...pState })

      if (
        inputSource === 'mic' &&
        !holdSettingsRef.current &&
        pState.bpmConfidence > 0.55 &&
        pState.isInPhrase &&
        Math.abs(pState.bpm - lastSyncedBpmRef.current) > 4 &&
        orchestr
      ) {
        orchestr.setBpm(pState.bpm)
        useStudioStore.getState().setBpm(pState.bpm)
        lastSyncedBpmRef.current = pState.bpm
        window.dispatchEvent(new CustomEvent('organism:bpm-locked', {
          detail: { bpm: pState.bpm, confidence: pState.bpmConfidence },
        }))
      }

      orchestr?.applyPerformerState(pState)
    })

    if (hotSwapRef.current) hotSwapRef.current = false
    else setIsRunning(false)
    setError(null)

    // A reopened mic is a new stream; the lyrics were being taken from the old one.
    const unsubReopened = input instanceof AudioAnalysisEngine ? input.onReopened(() => {
      if (!transcriberRef.current?.getState().isActive) return
      transcriberRef.current.stop()
      transcriberRef.current.start()
    }) : undefined

    return () => {
      someoneHeardRef.current = false
      unsubReopened?.()
      unsubPhysics()
      unsubPerformer()
      input.stop()
      lastSyncedBpmRef.current = 0
    }
  }, [userId, inputSource, autoEnergy, processWowFrame])

  // Capture Monitor preflight: when the user enables monitoring before starting
  // the Organism, open the same mic input source so the monitor can prove the
  // mic is live. start() later reuses this source instead of opening another mic.
  useEffect(() => {
    if (!micMonitoringEnabled || inputSource !== 'mic' || isRunning || isStarting) return
    const input = inputRef.current
    if (!input) return

    let disposed = false
    input.start().catch((err) => {
      if (disposed) return
      setError(err instanceof Error ? err.message : 'Failed to start mic monitor')
    })

    return () => {
      disposed = true
      if (!startInFlightRef.current && !isRunningRef.current && inputRef.current === input) {
        input.stop()
      }
    }
  }, [inputSource, inputSourceRevision, isRunning, isStarting, micMonitoringEnabled])

  // Apply profile updates to the live physics engine without recreating engines.
  // This prevents the async profile fetch (~2-8s network) from tearing down
  // an already-running organism session.
  useEffect(() => {
    if (physicsRef.current && profile) {
      physicsRef.current.setProfile(profile)
    }
  }, [profile])

  // Pre-warm Tone's AudioContext on the first user gesture inside the Organism
  // page. Browsers require a user gesture to resume AudioContext, and calling
  // Tone.start() cold inside orchestr.start() can cost 50–400ms on the click
  // that actually starts the beat. By priming on any earlier click (input-
  // source tile, preset hover, toggle), the real Start click is a no-op.
  useEffect(() => {
    let warmed = false
    const prewarm = async () => {
      if (warmed) return
      warmed = true
      try {
        await Tone.start()
      } catch {
        // If this fails (e.g. no gesture yet), the real start() will retry.
      }
      window.removeEventListener('pointerdown', prewarm, true)
      window.removeEventListener('keydown', prewarm, true)
    }
    window.addEventListener('pointerdown', prewarm, true)
    window.addEventListener('keydown', prewarm, true)
    return () => {
      window.removeEventListener('pointerdown', prewarm, true)
      window.removeEventListener('keydown', prewarm, true)
    }
  }, [])

  // Re-resume AudioContext when the tab becomes visible again — browsers
  // can suspend the context when the tab is backgrounded, and without this
  // the Organism stays silent even though Tone.Transport is still running.
  useEffect(() => {
    const handleVisible = () => {
      if (!document.hidden) {
        Tone.start().catch(() => { /* ignore if already running */ })
      }
    }
    document.addEventListener('visibilitychange', handleVisible)
    return () => document.removeEventListener('visibilitychange', handleVisible)
  }, [])

  // Diagnostic — exposes a live snapshot of generator/transport/conductor
  // state on window.__orgDebug() so the user can paste runtime data from the
  // dev console while symptoms occur. Read-only — does not affect playback.
  useEffect(() => {
    if (typeof window === 'undefined') return
    ;(window as any).__orgDebug = () => {
      const transport = Tone.getTransport()
      const orchestr  = orchestrRef.current
      const output    = orchestr?.getOutput() ?? null
      const musical   = orchestr?.getMusicalState() ?? null
      const stateNow  = stateMachRef.current?.getCurrentState()?.current ?? null
      const dest      = Tone.getDestination()
      const mix       = mixRef.current
      // Master meter reads dB level at the MasterBus output, AFTER all processing
      // (channel strips, master EQ, comp, limiter). If activity is high but
      // master meter is silent (-Infinity / -75 dB), audio is being killed
      // somewhere between generators and the speakers.
      const masterMeter = mix?.getMasterMeter() ?? null
      // TEMP DIAG: same-instant per-channel meters tapped from the SAME mix
      // instance as the master meter. This localizes the broken edge:
      //   channels alive + master dead → break is channel.output→master.input
      //   channels dead + generators active → break is generator→channel (upstream)
      const fmt = (m: { rmsDb: number; peakDb: number } | undefined) =>
        m ? (Number.isFinite(m.rmsDb) ? m.rmsDb.toFixed(1) : '-inf') : 'n/a'
      const channelDb = mix ? {
        drum:    fmt(mix.drumChannel.getMeter()),
        bass:    fmt(mix.bassChannel.getMeter()),
        melody:  fmt(mix.melodyChannel.getMeter()),
        chord:   fmt(mix.chordChannel.getMeter()),
        texture: fmt(mix.textureChannel.getMeter()),
      } : null
      return {
        transport: {
          state:    transport.state,
          position: transport.position,
          bpm:      transport.bpm.value,
        },
        running:  isRunningRef.current,
        state:    stateNow,
        featuredPerformance: orchestr?.getFeaturedPerformance() ?? null,
        solo:     mix?.getSoloedRole() ?? null,
        section:  musical?.section ?? null,
        chord:    musical?.currentChordLabel ?? null,
        performers: orchestr?.getLivePerformers?.() ?? null,
        activity: output ? {
          drum:    output.drum.activityLevel,
          bass:    output.bass.activityLevel,
          melody:  output.melody.activityLevel,
          chord:   output.chord.activityLevel,
          texture: output.texture.activityLevel,
        } : null,
        channelDb,
        // DIAGNOSTIC: raw generator output-node gain + arrangement multiplier.
        // gain≈0 → silence is inside the generator; gain>0 with channelDb −inf
        // → silence is the channel strip / wiring downstream of the generator.
        gainReport: orchestr?.getGainReport() ?? null,
        masterDb: masterMeter ? {
          rms:  Number.isFinite(masterMeter.rmsDb)  ? masterMeter.rmsDb.toFixed(1)  : '-inf',
          peak: Number.isFinite(masterMeter.peakDb) ? masterMeter.peakDb.toFixed(1) : '-inf',
        } : null,
        destDb:   dest.volume.value,
        ctxState: Tone.getContext().state,
      }
    }
    // CSBL audition hook. A music language you cannot hear cannot be judged, so
    // the language gets an ear before it gets more grammar:
    //
    //   __csbl('trap.hats("2-step") >> "t---t---t---t---"')   // hear it now
    //   __csbl.clear()                                        // improviser takes over
    //
    // Returns the compile result, so a bad line reports WHY instead of silently
    // playing nothing.
    const csbl = (source: string) => {
      const orchestr = orchestrRef.current
      if (!orchestr) return { ok: false, hits: [], error: 'Organism not started' }
      const result = orchestr.auditionCsbl(source)
      if (!result.ok) console.warn('[CSBL]', result.error)
      else {
        const count = result.kind === 'drums' ? result.hits.length
          : result.kind === 'bass' ? result.steps.length
          : result.degrees.length
        const unit = result.kind === 'drums' ? 'hits'
          : result.kind === 'bass' ? 'bass steps'
          : 'chord degrees'
        console.info('[CSBL] playing', count, unit, '—', `${result.genre}.${result.role}`, `"${result.vibe}"`)
      }
      return result
    }
    csbl.clear = () => { orchestrRef.current?.clearCsbl(); return 'back to the improvisers' }
    ;(window as any).__csbl = csbl

    // Drum shaping knobs, for the blind A/B renderer. These exist as generator
    // methods but had no runtime reach, so "is our timing too stiff?" could only be
    // argued about — the reference beats measure 8.6ms of onset spread against our
    // 6.0ms, and there was no way to hear the difference.
    ;(window as any).__drums = {
      humanize: (amount: number) => { orchestrRef.current?.setDrumHumanize(amount); return amount },
      hatDensity: (m: number) => { orchestrRef.current?.setHatDensityMultiplier(m); return m },
      kickVelocity: (m: number) => { orchestrRef.current?.setKickVelocityMultiplier(m); return m },
    }

    return () => { delete (window as any).__orgDebug; delete (window as any).__csbl; delete (window as any).__drums }
  }, [])

  // ── Melodic loop layer ─────────────────────────────────────────────
  // Plays a REAL recorded melodic loop (strings/keys) that matches the song's
  // key + tempo, locked to the same Tone.Transport as the generative drums/808.
  // This is the "real instrument" melody — the jump from synth demo to real beat.
  // For melodic presets (trap/orchestral/melodic) we: pick a matching loop, lock
  // the Conductor key to it so bass/808 stay in tune, and silence the synth melody
  // so the strings are the lead. Gated to melodic presets for now.
  const melodicLoopRef = useRef<MelodicLoopPlayer | null>(null)
  const PITCH_CLASS_MAP: Record<string, number> = useMemo(() => ({
    C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5,
    'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11,
  }), [])
  useEffect(() => {
    const onStarted = (e: Event) => {
      const presetId = (e as CustomEvent).detail?.presetId as string | undefined
      const preset = presetId ? getQuickStartPreset(presetId) : null
      if (!preset) return

      if (!melodicLoopRef.current) {
        // Route the loop through the MELODY channel strip (NOT straight to master)
        // so the real-instrument loop inherits the channel's +8 dB presence gain +
        // EQ and obeys the melody fader — fixes "real-instrument melody is weak /
        // fader does nothing". melodyChannel.output still feeds master.input, so the
        // master limiter keeps catching peaks. Falls back to master if the mix
        // engine's channel isn't up yet.
        melodicLoopRef.current = new MelodicLoopPlayer(
          mixRef.current?.melodyChannel?.input ?? mixRef.current?.master?.input,
        )
        orchestrRef.current?.setMelodicLoopPlayer(melodicLoopRef.current)
      }
      const player = melodicLoopRef.current
      // Map the selected STYLE to its melodic voice so EVERY style — not just
      // trap — pulls an appropriate real loop. '|' = ordered preferences; the
      // player falls back to any usable loop if none of these are in the library.
      const styleKey = `${preset.subGenre ?? ''} ${preset.genre}`.toLowerCase()
      const isKeysStyle = /lofi|lo-fi|chill|soul|boom-?bap|jazz|rnb|r&b|story|narrative|funk|west-coast|cypher/.test(styleKey)
      const isBrightStyle = /happy|bright|afro|funk|disco|pop|bounce|west-coast/.test(styleKey)
      const startPc = (() => { try { return getConductor().getKeyPitchClass() } catch { return 0 } })()
      const startRoot = Object.keys(PITCH_CLASS_MAP).find(k => PITCH_CLASS_MAP[k] === startPc) ?? 'C'

      // PARKED (keep, do not delete): the loop-chop texture layer. Disabled until
      // (a) selectChops filters by KEY compatibility with the Conductor (today it
      // matches bpm/instrument only and repitches via playbackRate, so it layers
      // out-of-key phrases over the beat), and (b) it routes through a mix CHANNEL
      // strip instead of the master input (today solo/volume can't silence it).
      const USE_CHOP_LAYER = false

      if (isKeysStyle) {
        // Keys-comp mode: a REAL recorded e-piano comps the chords (no strings
        // loop over a lo-fi/soul beat). Falls back to the synth chord if no keys
        // instrument is present. The melody stays ENABLED — it plays real
        // multisamples now, and most presets are keys styles, so hard-disabling
        // it here left "melody off" across most of the catalog.
        try { player.stop() } catch { /* */ }
        void pickInstrumentNotes('keys').then((notes) => {
          if (notes) {
            try { orchestrRef.current?.setChordMultisample(notes) } catch { /* */ }
            try { orchestrRef.current?.setChordEnabled(true) } catch { /* */ }
            try { orchestrRef.current?.setMelodyEnabled(true) } catch { /* */ }
            orgLog('real-keys:comp', { notes: Object.keys(notes).length })
          }
        })
        if (USE_CHOP_LAYER) {
          player.setLevel(0.22)
          void player.playChopped({
            root: startRoot,
            mode: isBrightStyle ? 'major' : 'minor',
            bpm: preset.bpm,
            instrument: 'strings|keys|guitar',
          }).then((chops) => {
            if (chops.length > 0) {
              orgLog('loop-chops:playing', {
                count: chops.length,
                source: chops.map(chop => chop.fileName),
                instrument: chops[0]?.instrument,
              })
            }
          })
        }
        return
      }

      // Real-instrument lead (trap/orchestral/pop): the melody + chord generators
      // now play REAL recorded multisamples (Sonatina strings, VCSL piano/sax,
      // SK e-pianos, …) through the performer system, so they carry the lead and
      // harmony themselves — following the actual progression in any key. We no
      // longer substitute a fixed recorded phrase loop for the melody.
      try { orchestrRef.current?.setChordMultisample(null) } catch { /* */ }
      try { orchestrRef.current?.setMelodyEnabled(true) } catch { /* */ }
      try { orchestrRef.current?.setChordEnabled(true) } catch { /* */ }
      if (USE_CHOP_LAYER) {
        player.setLevel(0.28)
        void player.playChopped({
          root: startRoot,
          mode: isBrightStyle ? 'major' : 'minor',
          bpm: preset.bpm,
          instrument: /guitar|afro|funk/.test(styleKey) ? 'guitar|keys|strings' : 'strings|keys|guitar',
        }).then((chops) => {
          if (chops.length > 0) {
            orgLog('loop-chops:playing', {
              count: chops.length,
              source: chops.map(chop => chop.fileName),
              instrument: chops[0]?.instrument,
            })
          }
        })
      }

      // PARKED (kept intentionally — do not delete): the old "loop-lead" mode that
      // played a canned phrase loop in place of the melody and silenced the
      // generators. Flip USE_LOOP_LEAD to true to restore that behavior.
      const USE_LOOP_LEAD = false
      if (USE_LOOP_LEAD) {
        const instrument = /pop|afro|bounce|electro/.test(styleKey) ? 'keys|strings' : 'strings|keys'
        try { orchestrRef.current?.setMelodyEnabled(false) } catch { /* */ }
        try { orchestrRef.current?.setChordEnabled(false) } catch { /* */ }
        void player.play({ root: startRoot, mode: 'minor', bpm: preset.bpm, instrument }).then((loop) => {
          if (!loop) {
            try { orchestrRef.current?.setMelodyEnabled(true) } catch { /* */ }
            try { orchestrRef.current?.setChordEnabled(true) } catch { /* */ }
            return
          }
          try { getConductor().setKeyByPitchClass(PITCH_CLASS_MAP[loop.root] ?? 0) } catch { /* */ }
          orgLog('melodic-loop:playing', { file: loop.fileName, key: loop.key, bpm: loop.bpm, instrument: loop.instrument })
        })
      }
    }
    const onStopped = () => {
      melodicLoopRef.current?.stop()
      try { orchestrRef.current?.setChordMultisample(null) } catch { /* */ }
      try { orchestrRef.current?.setMelodyEnabled(true) } catch { /* */ }
      try { orchestrRef.current?.setChordEnabled(true) } catch { /* */ }
    }
    window.addEventListener('organism:started', onStarted)
    window.addEventListener('organism:stopped', onStopped)
    return () => {
      window.removeEventListener('organism:started', onStarted)
      window.removeEventListener('organism:stopped', onStopped)
      melodicLoopRef.current?.dispose()
      melodicLoopRef.current = null
    }
  }, [PITCH_CLASS_MAP])

  // ── Actions ───────────────────────────────────────────────────────

  const scheduleSilentStartRecovery = useCallback((token: number) => {
    const recoverDelays = [500, 1200, 2600]
    for (const delay of recoverDelays) {
      window.setTimeout(async () => {
        if (startTokenRef.current !== token || !isRunningRef.current) return
        const transportState = Tone.getTransport().state
        const ctxState = Tone.getContext().state
        const needsClockRecovery = transportState !== 'started' || ctxState !== 'running'
        const masterMeter = mixRef.current?.getMasterMeter()
        const meterIsSilent = !masterMeter
          || !Number.isFinite(masterMeter.rmsDb)
          || masterMeter.rmsDb < -75
        if (!needsClockRecovery && !meterIsSilent) return

        orgLog('provider:silent-start-recovery', {
          delay,
          transportState,
          ctxState,
          meterRmsDb: masterMeter?.rmsDb ?? null,
        }, 'warn')

        try {
          await Tone.start()
          restoreOutputLevel()
          await orchestrRef.current?.start(undefined, true)
          if (meterIsSilent) {
            applyStablePlaybackDefaults()
          }
        } catch (err) {
          orgLog('provider:silent-start-recovery-error', {
            error: err instanceof Error ? err.message : String(err),
          }, 'error')
        }
      }, delay)
    }
  }, [])

  const applyStablePlaybackDefaults = useCallback(() => {
    const orchestr = orchestrRef.current
    if (!orchestr) return

    // Lock groove for playback stability. Arrangement (sections/builds/drops)
    // follows the user's Song Mode switch — forcing it on here silently
    // re-enabled song structure on every start/swap.
    orchestr.setArrangementEnabled(songModeEnabledRef.current)
    orchestr.setBeatModeEnabled(beatModeEnabledRef.current)
    orchestr.setFeaturedPerformance(featuredPerformanceRef.current)
    orchestr.setGrooveLocked(true)
    // Respect the texture VOLUME, not just the enabled flag. Hardcoding 1 here
    // meant there were two independent answers to "should texture be heard":
    // textureEnabled (the on/off toggle) and textureVolume (what Solo zeroes,
    // since solo is implemented as volume writes in OrganismCommandCenter). This
    // runs at the end of every preset swap (line ~1800), so soloing Bass and then
    // changing preset resurrected the pad at full level while the UI still showed
    // Bass soloed — audible as a phantom second instrument under the solo.
    orchestr.setTextureVolumeMultiplier(textureEnabledRef.current ? textureVolumeRef.current : 0)
    orchestr.setTextureEnabled(textureEnabledRef.current)
    // Re-assert the voice mode: this runs after every preset swap and on
    // silent-start recovery, and a fresh orchestrator defaults to steady.
    orchestr.setVoiceReactive(reactToVoiceEnabledRef.current && someoneHeardRef.current)
  }, [])

  const seedSongRamp = useCallback((seedPhysics: PhysicsState) => {
    const stateMachine = stateMachRef.current
    const orchestr = orchestrRef.current
    if (!stateMachine || !orchestr) return

    stateMachine.forceState(OState.Awakening, seedPhysics)
    stateMachine.forceState(OState.Breathing, seedPhysics)
    stateMachine.setStateFloor(OState.Breathing)
    orchestr.primeFrame(seedPhysics, stateMachine.getCurrentState())
  }, [])

  const waitForStartupParts = useCallback(
    () => new Promise<void>(resolve => window.setTimeout(resolve, 240)),
    [],
  )

  const start = useCallback(async (options?: { bpm?: number }) => {
    if (!inputRef.current || !orchestrRef.current) return
    const input = inputRef.current
    const orchestr = orchestrRef.current
    if (isRunningRef.current) return
    if (startInFlightRef.current) return startInFlightRef.current

    const requestedBpm = Number.isFinite(options?.bpm) ? options?.bpm : undefined
    holdSettingsRef.current = requestedBpm !== undefined

    const token = ++startTokenRef.current
    const run = (async () => {
      setIsStarting(true)
      // Resume AudioContext NOW, while we are still inside the user-gesture window.
    // Browsers only allow AudioContext.resume() shortly after a click/keydown (~1s).
    // inputRef.current.start() below can consume that window, so we must call
    // Tone.start() first — before any other awaits — to guarantee audio unlocks.
    try { await Tone.start() } catch { /* already running is fine */ }
    const endPhase = orgPhase('provider:start', 400)
    try {
      setError(null)
      cadenceLastLineIndexRef.current   = -1
      reportCardLastLineIndexRef.current = -1
      await input.start()
      if (startTokenRef.current !== token) {
        input.stop()
        return
      }
      await orchestr.start(undefined, false)
      if (startTokenRef.current !== token) {
        orchestr.stop()
        input.stop()
        return
      }
      const didPrimeAutoGenerate = primeAutoGenerateStart()

      // Fast-boot: skip the Dormant wait, start playing immediately from bar 1.
      // Set a floor of Breathing so a quiet mic can't regress to Dormant mid-session.
      if (!didPrimeAutoGenerate && stateMachRef.current && physicsRef.current) {
        const stateMachine = stateMachRef.current
        const physicsEngine = physicsRef.current
        const fallbackPulse = 90
        const fallbackBeatMs = 60000 / fallbackPulse
        const fallbackSixteenthMs = fallbackBeatMs / 4
        const fallbackPhysics: PhysicsState = {
          mode: OrganismMode.Smoke,
          pulse: fallbackPulse,
          bounce: 0.5,
          swing: 0.3,
          pocket: 0.5,
          presence: 0.1,
          density: 0.1,
          beatDurationMs: fallbackBeatMs,
          sixteenthDurationMs: fallbackSixteenthMs,
          swungSixteenthMs: fallbackSixteenthMs,
          timestamp: Date.now(),
          frameIndex: 0,
          voiceActive: false,
        }
        const seedPhysics = physicsEngine.getLastState() ?? fallbackPhysics
        seedSongRamp(seedPhysics)
      }

      // A re-wake can already be in Flow, where no transition fires to set this.
      if (holdSettingsRef.current && stateMachRef.current?.getCurrentState().current === OState.Flow) {
        stateMachRef.current.setStateFloor(OState.Flow)
      }

      await waitForStartupParts()

      await orchestr.start(requestedBpm)
      if (startTokenRef.current !== token) {
        orchestr.stop()
        input.stop()
        return
      }
      setIsRunning(true)
      isRunningRef.current = true
      applyStablePlaybackDefaults()
      scheduleSilentStartRecovery(token)

      // Start self-listen only with a live mic — it runs a continuous FFT on the
      // output and is wasted CPU for preset/auto playback (crackle contributor).
      if (inputSource === 'mic') {
        selfListenRef.current?.start()
        // Re-calibrate the adaptive VAD threshold now that the beat is playing.
        // The 1.4s calibration window measures beat bleed + room noise so that
        // voiceActive only fires when the user's voice exceeds that floor.
        if (inputRef.current instanceof AudioAnalysisEngine) {
          inputRef.current.recalibrate()
        }
      }
      if (inputSource === 'mic' && transcriptionEnabled && transcriberRef.current) {
        transcriberRef.current.start()
      }
      endPhase({ inputSource, bpm: orchestr.getBpm() })
      orgLog('provider:started', { inputSource, bpm: orchestr.getBpm() })
      window.dispatchEvent(new CustomEvent('organism:started'))
    } catch (err) {
      // TEMP DIAGNOSTIC — prints the full stack so we can find the exact Tone
      // call that throws "[0, Infinity]". Remove after root cause is fixed.
      console.error('[organism] START THREW →', err, '\nSTACK:\n', (err as any)?.stack)
      endPhase({ error: err instanceof Error ? err.message : String(err) })
      orgLog('provider:start-error', { error: err instanceof Error ? err.message : String(err) }, 'error')
      setError(err instanceof Error ? err.message : 'Failed to start organism')
    }
    })()

    startInFlightRef.current = run
    try {
      await run
    } finally {
      if (startInFlightRef.current === run) {
        startInFlightRef.current = null
        setIsStarting(false)
      }
    }
  }, [inputSource, transcriptionEnabled, scheduleSilentStartRecovery, applyStablePlaybackDefaults, seedSongRamp, waitForStartupParts])

  /** The beat playing now, or the last one, into MIX as editable parts. Only when asked. */
  const bridgeBeat = useCallback((dna: SessionDNA) => bridgeOrganismToStore(dna.generatorEvents ?? [], {
    runId: dna.runId,
    label: orchestrRef.current?.getBeatName(),
    mutedParts: mixRef.current?.getMutedRoles(),
    mix: mixForProject(getLiveSettings()),
  }) !== null, [])

  const sendBeatToMix = useCallback(async (): Promise<boolean> => {
    const dna = await captureRef.current?.capture()
    return dna ? bridgeBeat(dna) : false
  }, [bridgeBeat])

  const stop = useCallback(() => {
    startTokenRef.current += 1
    swapPresetTokenRef.current += 1
    vibeInterpretTokenRef.current += 1
    startInFlightRef.current = null
    setIsStarting(false)
    // If any recording is in progress, clean it up before stopping generators.
    if (isRecordingLiveRef.current) {
      if (recordingAutoStopRef.current) {
        clearTimeout(recordingAutoStopRef.current)
        recordingAutoStopRef.current = null
      }
      const resolve = recordingAutoStopResolveRef.current
      recordingAutoStopResolveRef.current = null
      if (recordingBarTimerRef.current) {
        clearInterval(recordingBarTimerRef.current)
        recordingBarTimerRef.current = null
      }
      setRecordingBarsTotal(null)
      setRecordingBarsElapsed(0)
      // Stop the MediaRecorder so the recording finalises before generators die.
      // Fire-and-forget — stop() is synchronous, we can't await here.
      void stopRecording().then(s => resolve?.(s))
    }
    const bpm = orchestrRef.current?.getBpm()
    inputRef.current?.stop()
    setV2Status(ORGANISM_V2_INITIAL_STATUS)
    stemLayerRef.current?.stop()
    // Both loop layers must stop here. The ACE stem layer was already covered,
    // but the melodic/texture loop player was not — so a hybrid row looping a
    // melodic/texture layer kept ringing after Stop and only "Kill All" silenced
    // it. Stop it alongside the stem layer so the two loop layers tear down together.
    melodicLoopRef.current?.stop()
    mixRef.current?.setBandSilenced(false)
    orchestrRef.current?.setGrooveLocked(false)
    orchestrRef.current?.clearAIDirectives()
    orchestrRef.current?.stop()
    transcriberRef.current?.stop()
    resetWow()
    // Clear state floor so the machine fully resets on the next start()
    stateMachRef.current?.setStateFloor(null)
    holdSettingsRef.current = false
    setIsRunning(false)
    isRunningRef.current = false
    orgLog('provider:stopped', { inputSource, bpm })

    // Keep the beat, for MIDI export and "Beat to MIX". Stopping never sends it.
    if (captureRef.current) {
      captureRef.current.capture().catch(() => { /* capture failed — no-op */ })
      captureRef.current.endRun()
    }

    window.dispatchEvent(new CustomEvent('organism:stopped'))
  }, [inputSource])

  const captureSession = useCallback(async (): Promise<SessionDNA | null> => {
    if (!captureRef.current) return null
    setIsCapturing(true)
    const dna = await captureRef.current.capture()
    if (dna) {
      window.dispatchEvent(new CustomEvent('organism:session-captured', { detail: dna }))

      bridgeBeat(dna)
    }
    return dna
  }, [])

  const downloadMidi = useCallback(() => {
    captureRef.current?.downloadMidi()
  }, [])

  function primeAutoGenerateStart(): boolean {
    if (inputSource !== 'autoGenerate') return false
    if (!physicsRef.current || !stateMachRef.current || !orchestrRef.current) return false

    const now = performance.now()
    const baseRms = autoEnergy === 'chill' ? 0.30 : autoEnergy === 'intense' ? 0.56 : 0.42
    const baseCentroid = autoEnergy === 'chill' ? 900 : autoEnergy === 'intense' ? 2400 : 1500

    const startupFrame: AnalysisFrame = {
      timestamp: now,
      frameIndex: 0,
      sampleRate: 44100,
      rms: baseRms,
      rmsRaw: baseRms,
      pitch: autoEnergy === 'intense' ? 260 : 220,
      pitchConfidence: 0.85,
      pitchMidi: 57,
      pitchCents: 0,
      spectralCentroid: baseCentroid,
      hnr: autoEnergy === 'chill' ? 12 : 8,
      spectralFlux: 0.25,
      onsetDetected: true,
      onsetStrength: 0.75,
      onsetTimestamp: now,
        voiceActive: false,
        voiceConfidence: 0,
    }

    physicsRef.current.processFrame(startupFrame)
    const seededPhysics = physicsRef.current.getLastState()
    if (!seededPhysics) return false

    seedSongRamp(seededPhysics)
    return true
  }

  /**
   * Quick Start — skip the cold start entirely.
   *
   * 1. Start the input source + Transport at the preset BPM
   * 2. Force the state machine straight to Breathing (skipping Dormant → Awakening)
   * 3. Feed the synthetic physics snapshot so generators build patterns immediately
   * 4. Beat is playing in <500ms. Reactive behaviors still work from bar 1.
   */
  const quickStart = useCallback(async (presetId: string) => {
    const preset = getQuickStartPreset(presetId)
    if (!preset) {
      setError(`Unknown quick start preset: ${presetId}`)
      return
    }
    currentPresetRef.current = preset
    if (!inputRef.current || !orchestrRef.current || !stateMachRef.current || !physicsRef.current) {
      console.error('[quickStart] Engines not initialized — aborting')
      setError('Engines not initialized')
      return
    }
    const input = inputRef.current
    const orchestr = orchestrRef.current
    const stateMachine = stateMachRef.current
    const physicsEngine = physicsRef.current
    // Robust re-entry guard against the "double-start → total silence" bug.
    // isRunningRef is derived from React state (see the isRunningRef.current =
    // isRunning line) and can be transiently clobbered to false by an unrelated
    // re-render — the provider re-renders constantly from physics/meter updates.
    // So we ALSO trust the orchestrator's own `running` flag (set imperatively in
    // start()/stop(), never lies). Without this, a 2nd quickStart fired right
    // after the 1st (e.g. the Astutely bridge after a UI click) would fall
    // through to the orchestr.stop() below and tear down the just-started
    // session, leaving generators alive-but-silenced.
    if (startInFlightRef.current) {
      console.warn('[quickStart] ignored — a start is already in flight')
      return startInFlightRef.current
    }
    if (isRunningRef.current || orchestr.isRunning()) {
      console.warn('[quickStart] ignored — organism already running (use swapPreset for a live change)')
      return
    }

    // Force-reset orchestrator running flag in case a prior session left it stuck
    // (e.g. globalAudioKillSwitch fired, page navigation, or a crashed start attempt).
    // Safe here: the guard above already returned if a session is actually running,
    // so this only clears a stale flag on a genuine cold start.
    if (orchestrRef.current) {
      orchestrRef.current.stop()
    }

    const token = ++startTokenRef.current

    const run = (async () => {
      setIsStarting(true)
      const endPhase = orgPhase('quickstart', 500)
    try {
      setError(null)
      setActivePresetId(presetId)
      cadenceLastLineIndexRef.current   = -1
      reportCardLastLineIndexRef.current = -1
      try { await Tone.start() } catch { /* already running is fine */ }

      // 1. Lock physics mode to the preset's genre — prevents ModeClassifier drift
      physicsEngine.lockMode(preset.mode)
      orchestr.setStylePinned(false)

      // 2. Start the input source (mic, auto, etc.)
      await input.start()
      if (startTokenRef.current !== token) {
        input.stop()
        return
      }

      // 3. Set tempo — v1 generators are the audible engine (proper hip-hop samples + patterns).
      orchestr.setBpm(preset.bpm)
      useStudioStore.getState().setBpm(preset.bpm)
      orgLog('quickstart:audio-check', {
        ctxState:       Tone.getContext().state,
        transportState: Tone.getTransport().state,
        destVol:        Number(Tone.getDestination().volume.value.toFixed(1)),
        bpm:            Number(Tone.getTransport().bpm.value.toFixed(1)),
      })

      // 3. Stamp the synthetic physics with a fresh timestamp
      const syntheticPhysics = {
        ...preset.physics,
        timestamp:  performance.now(),
        frameIndex: 0,
      }

      // 4. Feed the physics engine one synthetic AnalysisFrame so all subscribers
      //    (state machine, generators, reactive behaviors) get seeded
      physicsEngine.processFrame({
        rms:              syntheticPhysics.presence * 0.5,
        rmsRaw:           syntheticPhysics.presence * 0.5,
        pitch:            220,
        pitchConfidence:  0.8,
        pitchMidi:        57,
        pitchCents:       0,
        spectralCentroid: preset.mode === 'heat' || preset.mode === 'gravel' ? 3500 : 1800,
        spectralFlux:     syntheticPhysics.bounce * 0.3,
        hnr:              preset.mode === 'glow' || preset.mode === 'ice' ? 12 : 5,
        onsetDetected:    true,
        onsetStrength:    0.7,
        onsetTimestamp:   performance.now(),
        voiceActive:      false,
        voiceConfidence:  0,
        sampleRate:       44100,
        timestamp:        performance.now(),
        frameIndex:       0,
      })

      // 5. Single jump to Flow — avoids the 3-transition cascade that causes
      //    generator rebuild throttles to suppress bass/melody/chord.
      //    Floor stays at Breathing so silence gaps don't regress to Dormant.
      const stateMachine = stateMachRef.current!
      stateMachine.forceState(OState.Flow, syntheticPhysics)
      stateMachine.setStateFloor(OState.Breathing)
      orchestr.primeFrame(syntheticPhysics, stateMachine.getCurrentState())
      if (preset.subGenre) {
        orchestr.swapSubGenre(preset.subGenre, preset.bpm)
      }
      applyPresetBand(orchestr, preset, instrumentAssignmentsRef.current)
      await waitForStartupParts()

      // Start v1 generators — real hip-hop drum samples + patterns from DrumPatternLibrary
      await orchestr.start(preset.bpm, true)
      if (startTokenRef.current !== token) {
        orchestr.stop()
        input.stop()
        return
      }

      // Fire-and-forget composer — Song Mode only. With Song Mode off the
      // Organism is a steady beat machine: the Conductor's jam-mode bank pick
      // still gives every start a fresh progression/key, but no section
      // structure (intro/build/drop) is imposed on the loop.
      if (songModeEnabledRef.current) void composeForPreset(preset).then(plan => {
        if (startTokenRef.current !== token) return
        if (!plan) return
        orchestr.loadArrangementPlan(plan)

        // Trigger stems render/fetch on the hybrid controller
        if (controllerRef.current) {
          const req = {
            prompt: plan.acePrompt || `A ${plan.subGenre} track in ${plan.key} at ${plan.bpm} bpm. Mood: ${plan.mood}`,
            bpm: plan.bpm,
            key: plan.key
          }
          controllerRef.current.setRequest(req)
        }

        orgLog('compose:loaded', {
          presetId,
          planId: plan.id,
          templateId: plan.templateId,
          sections: plan.sections.length,
          bpm: plan.bpm,
          key: plan.key,
        })
      }).catch(err => orgLog('compose:failed-jam-fallback', { presetId, err: String(err) }))

      setV2Status({
        active:       true,
        presetId:     preset.id,
        kitBpm:       preset.bpm,
        targetBpm:    preset.bpm,
        playbackRate: 1,
        section:      'intro',
        bar:          0,
        cycleBars:    32,
        stems:        [],
      })
      setIsRunning(true)
      isRunningRef.current = true
      applyStablePlaybackDefaults()

      // 6. Start transcription if enabled
      if (inputSource === 'mic' && transcriptionEnabled && transcriberRef.current) {
        transcriberRef.current.start()
      }

      window.dispatchEvent(new CustomEvent('organism:started', {
        detail: { quickStart: true, presetId, preset: preset.label },
      }))

      // Reference-first presets deliberately start from the recorded pack. This
      // gives Violin Trap a stable musical foundation instead of immediately
      // asking five live generators to compete. Existing Loops/Hybrid choices
      // still retain their selected row switches when the user made one.
      const useReferenceFoundation = preset.startWithReferenceLoops === true
      // Reload loops if loops mode is enabled, otherwise ensure loop playback is cleared.
      // PRESERVE the user's hybrid row switches: a bare reload defaulted to ALL
      // rows looping, which is how "I turned on Hybrid (texture only) and later
      // every row was on loop" happened — Hybrid piggybacks loopsModeEnabled,
      // so any preset apply re-loaded the pack with loopRows=undefined.
      if (loopsModeEnabledRef.current || useReferenceFoundation) {
        const src = orchestr.getRowSources()
        const rows = (Object.keys(src) as Array<'drums' | 'bass' | 'melody' | 'chords' | 'texture'>)
          .filter(r => src[r] === 'loop')
        await loadLoops(true, preset, rows.length > 0 ? rows : undefined)
      } else {
        orchestr.clearLoopPack()
      }

      endPhase({
        presetId,
        bpm: preset.bpm,
        mode: preset.mode,
        state: stateMachine.getCurrentState().current,
      })
      orgLog('quickstart:applied', { presetId, bpm: preset.bpm, mode: preset.mode })
    } catch (err) {
      // TEMP DIAGNOSTIC — prints the stack so we can find the exact Tone call
      // that throws "[0, Infinity]". Remove after root cause is fixed.
      console.error('[organism] QUICKSTART THREW →', err, '\nSTACK:\n', (err as any)?.stack)
      setV2Status(ORGANISM_V2_INITIAL_STATUS)
      endPhase({ presetId, error: err instanceof Error ? err.message : String(err) })
      orgLog('quickstart:error', {
        presetId,
        error: err instanceof Error ? err.message : String(err),
      }, 'error')
      setError(err instanceof Error ? err.message : 'Quick start failed')
      setActivePresetId(null)
    }
    })()

    startInFlightRef.current = run
    try {
      await run
    } finally {
      if (startInFlightRef.current === run) {
        startInFlightRef.current = null
        setIsStarting(false)
      }
    }
  }, [inputSource, transcriptionEnabled, scheduleSilentStartRecovery, applyStablePlaybackDefaults, seedSongRamp, waitForStartupParts, loadLoops])

  /**
   * Live preset swap — change the beat's genre + BPM without restarting.
   * If the organism isn't running yet, delegates to quickStart (cold path).
   * If already running, just relocks the physics mode, ramps BPM, and
   * regenerates patterns immediately. The beat never stops.
   */
  const swapPreset = useCallback(async (presetId: string) => {
    const swapToken = ++swapPresetTokenRef.current
    const preset = getQuickStartPreset(presetId)
    if (!preset) {
      setError(`Unknown preset: ${presetId}`)
      return
    }
    currentPresetRef.current = preset

    // Cold path — not running yet, full quickStart. Trust the orchestrator's
    // running flag too: isRunningRef can be momentarily clobbered to false by a
    // re-render, which would otherwise route a LIVE swap down the cold quickStart
    // path and tear the beat down (the double-start silence). If the orchestrator
    // is actually running, fall through to the hot swap instead.
    if (!isRunningRef.current && !orchestrRef.current?.isRunning()) {
      await quickStart(presetId)
      return
    }

    // Hot path — live swap, no teardown
    const physics = physicsRef.current
    const orchestr = orchestrRef.current
    const stateMachine = stateMachRef.current
    if (!physics || !orchestr || !stateMachine) return

    const endSwap = orgPhase('swapPreset', 100)
    try {
      await Tone.start()
      if (swapPresetTokenRef.current !== swapToken) return
      physics.lockMode(preset.mode)
      orchestr.setStylePinned(false)
      orchestr.setBpm(preset.bpm)
      useStudioStore.getState().setBpm(preset.bpm)

      const syntheticPhysics = {
        ...preset.physics,
        timestamp: performance.now(),
        frameIndex: 0,
      }

      physics.processFrame({
        rms:              syntheticPhysics.presence * 0.5,
        rmsRaw:           syntheticPhysics.presence * 0.5,
        pitch:            220,
        pitchConfidence:  0.8,
        pitchMidi:        57,
        pitchCents:       0,
        spectralCentroid: preset.mode === 'heat' || preset.mode === 'gravel' ? 3500 : 1800,
        spectralFlux:     syntheticPhysics.bounce * 0.3,
        hnr:              preset.mode === 'glow' || preset.mode === 'ice' ? 12 : 5,
        onsetDetected:    true,
        onsetStrength:    0.7,
        onsetTimestamp:   performance.now(),
        voiceActive:      false,
        voiceConfidence:  0,
        sampleRate:       44100,
        timestamp:        performance.now(),
        frameIndex:       0,
      })

      stateMachine.forceState(OState.Flow, syntheticPhysics)
      stateMachine.setStateFloor(OState.Breathing)
      orchestr.primeFrame(syntheticPhysics, stateMachine.getCurrentState())
      if (preset.subGenre) {
        orchestr.swapSubGenre(preset.subGenre, preset.bpm)
      }
      applyPresetBand(orchestr, preset, instrumentAssignmentsRef.current)
      await waitForStartupParts()
      if (swapPresetTokenRef.current !== swapToken) return
      await orchestr.start(preset.bpm, true)
      if (swapPresetTokenRef.current !== swapToken) return
      applyStablePlaybackDefaults()
      restoreOutputLevel()

      // Re-compose for the new preset — Song Mode only (see quickStart note).
      if (songModeEnabledRef.current) void composeForPreset(preset).then(plan => {
        if (swapPresetTokenRef.current !== swapToken) return
        if (!plan) return
        orchestr.loadArrangementPlan(plan)

        // Trigger stems render/fetch on the hybrid controller
        if (controllerRef.current) {
          const req = {
            prompt: plan.acePrompt || `A ${plan.subGenre} track in ${plan.key} at ${plan.bpm} bpm. Mood: ${plan.mood}`,
            bpm: plan.bpm,
            key: plan.key
          }
          controllerRef.current.setRequest(req)
        }

        orgLog('compose:loaded', {
          presetId,
          planId: plan.id,
          templateId: plan.templateId,
          sections: plan.sections.length,
          bpm: plan.bpm,
          key: plan.key,
          via: 'swap',
        })
      }).catch(err => orgLog('compose:failed-jam-fallback', { presetId, err: String(err), via: 'swap' }))

      setV2Status({
        active:       true,
        presetId:     preset.id,
        kitBpm:       preset.bpm,
        targetBpm:    preset.bpm,
        playbackRate: 1,
        section:      'intro',
        bar:          0,
        cycleBars:    32,
        stems:        [],
      })
      setActivePresetId(presetId)

      // Re-run the per-preset voicing decision (keys-comp vs. real-instrument
      // lead) for the NEW preset. Without this, a live swap kept whatever the
      // previous preset set — e.g. a chill/keys default disables the melody
      // (keys-comp), and swapping to Violin Trap left the violin LEAD hard-off
      // ("melody: off" in the debug HUD, no lead audible). onStarted is the only
      // listener and is idempotent, so re-dispatching just re-applies voicing.
      window.dispatchEvent(new CustomEvent('organism:started', { detail: { presetId } }))

      // Keep a reference-first preset on its recorded foundation through a live
      // preset swap too. If the user already selected a Hybrid row set, preserve
      // that exact set; otherwise activate the whole reference pack.
      const useReferenceFoundation = preset.startWithReferenceLoops === true
      // Reload loops if loops mode is enabled, otherwise ensure loop playback is cleared.
      // Same row-preserving reload as quickStart — see the comment there (the
      // "all rows silently flipped to loop" hybrid bug).
      if (loopsModeEnabledRef.current || useReferenceFoundation) {
        const src = orchestr.getRowSources()
        const rows = (Object.keys(src) as Array<'drums' | 'bass' | 'melody' | 'chords' | 'texture'>)
          .filter(r => src[r] === 'loop')
        await loadLoops(true, preset, rows.length > 0 ? rows : undefined)
      } else {
        orchestr.clearLoopPack()
      }

      endSwap({ presetId, bpm: preset.bpm, mode: preset.mode, subGenre: preset.subGenre })
    } catch (err) {
      // TEMP DIAGNOSTIC — remove after root cause is fixed.
      console.error('[organism] SWAP THREW →', err, '\nSTACK:\n', (err as any)?.stack)
      endSwap({ presetId, error: err instanceof Error ? err.message : String(err) })
      setError(err instanceof Error ? err.message : 'Preset swap failed')
    }
  }, [quickStart, applyStablePlaybackDefaults, waitForStartupParts, loadLoops])

  /**
   * Real Beat — curated one-click start for the given rap sub-genre.
   * Picks the preset that pushes the existing generators to their realistic
   * ceiling (genre-authentic drums, bass, and sparse harmony) and starts it.
   */
  const startRealBeat = useCallback(async (subGenre: 'trap' | 'boom-bap' | 'drill') => {
    const presetId =
      subGenre === 'trap' ? 'real-beat-trap-140'
      : subGenre === 'boom-bap' ? 'real-beat-boombap-90'
      : 'real-beat-drill-144'
    orgLog('realbeat:start', { subGenre, presetId })
    await quickStart(presetId)
  }, [quickStart])

  /**
   * Natural Language Vibe Interpreter
   *
   * Takes a free-text description ("dark drill beat like Kendrick, fired up")
   * and applies matching beat parameters to the live organism.
   *
   * Resolution order:
   *   1. /api/organism/interpret-vibe (Ollama → Grok AI)
   *   2. ArtistReferenceBank.interpretVibeRuleBased (rule-based fallback)
   *
   * If the organism isn't running, it cold-starts on the closest preset
   * and then overrides with the interpreted params.
   */
  const interpretVibe = useCallback(async (text: string) => {
    const vibeToken = ++vibeInterpretTokenRef.current

    // 1. Rule-based interpretation is synchronous — fires INSTANTLY so the
    //    beat responds the moment the user presses Enter or finishes speaking.
    //    (The previous pattern tried the AI API first with a 4-second timeout,
    //    which made the feature feel completely broken — nothing happened for
    //    4 full seconds before any sound or visual feedback arrived.)
    const params = interpretVibeRuleBased(text)
    orgLog('interpretVibe:ruleBased', { text: text.slice(0, 60), interpretation: params.interpretation })

    if (vibeInterpretTokenRef.current !== vibeToken) return

    // Show what was understood
    setVibeInterpretation({
      text,
      result: params.interpretation,
      confidence: params.confidence,
    })

    // Hot path: apply params to the running organism
    const mode = params.mode as OrganismMode

    // Cold start if not already running — pick closest preset by mode, then override
    if (!isRunningRef.current) {
      const closestPreset = QUICK_START_PRESETS.find(p => p.mode === mode) ?? QUICK_START_PRESETS[0]
      await quickStart(closestPreset.id)
      // Small delay to ensure engines have fully initialized before applying overrides
      await new Promise<void>(resolve => setTimeout(resolve, 200))
      if (vibeInterpretTokenRef.current !== vibeToken) return
    }

    const physics = physicsRef.current
    const orchestr = orchestrRef.current
    if (physics && orchestr) {
      physics.lockMode(mode)
      orchestr.setBpm(params.bpm)
      useStudioStore.getState().setBpm(params.bpm)
      orchestr.forceSubGenre(params.subGenre as HipHopSubGenre)
      orchestr.regenerateAll()

      // Apply instrument assignments if the vibe text named specific instruments
      const applyInstrument = (role: OrganismInstrumentRole, id: string | null | undefined) => {
        if (id === undefined) return
        const castId = id as InstrumentPerformerId | null
        setInstrumentAssignments(prev => ({ ...prev, [role]: castId }))
        orchestr.setInstrumentPerformer(role, castId)
      }
      applyInstrument('lead',  params.instrumentLead)
      applyInstrument('bass',  params.instrumentBass)
      applyInstrument('chord', params.instrumentChord)

      // Emotional intent shapes melody dynamics and scale choice.
      if (params.emotionalIntent !== undefined) {
        orchestr.setMelodyEmotionalIntent(params.emotionalIntent)
      }
      // Only override progressive intro if the rule explicitly set it — don't
      // touch the current value when the vibe has no opinion (undefined).
      if (params.progressiveIntro !== undefined) {
        orchestr.setProgressiveIntroEnabled(params.progressiveIntro)
      }

      orgLog('interpretVibe:applied', {
        bpm: params.bpm, mode, subGenre: params.subGenre,
        confidence: params.confidence,
        emotionalIntent: params.emotionalIntent,
        progressiveIntro: params.progressiveIntro,
        instruments: { lead: params.instrumentLead, bass: params.instrumentBass, chord: params.instrumentChord },
      })
    }

    // 2. Background AI label enhancement — only updates the UI label if the AI
    //    returns a more confident, descriptive result. Does NOT re-apply beat
    //    params so there's no jarring double-change. Uses a short 1.5s timeout
    //    so it either arrives quickly or is abandoned gracefully.
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), 1500)
    try {
      const res = await fetch('/api/organism/interpret-vibe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
        signal: controller.signal,
      })
      if (res.ok) {
        const aiParams = await res.json() as VibeParams
        if (vibeInterpretTokenRef.current !== vibeToken) return
        if (aiParams.confidence > params.confidence + 0.05 && aiParams.interpretation) {
          orgLog('interpretVibe:ai-label', { text: text.slice(0, 60), label: aiParams.interpretation })
          setVibeInterpretation({ text, result: aiParams.interpretation, confidence: aiParams.confidence })
        }
      }
    } catch {
      // AI unavailable or timed out — rule-based label already shown, no action needed
    } finally {
      clearTimeout(timeoutId)
    }
  }, [quickStart])

  /**
   * Count-In Start — plays a "1, 2, 3, 4" metronome at the preset BPM,
   * then drops the beat on the downbeat of bar 2 via quickStart.
   */
  const countInStart = useCallback(async (presetId: string) => {
    if (isRunningRef.current || startInFlightRef.current) return

    const preset = getQuickStartPreset(presetId)
    if (!preset) {
      setError(`Unknown preset: ${presetId}`)
      return
    }

    // Dispose any existing count-in
    countInRef.current?.dispose()

    setCountInBeat(0)
    setActivePresetId(presetId)

    const engine = new CountInEngine()
    countInRef.current = engine

    await engine.start({
      bpm: preset.bpm,
      beats: 4,
      onBeat: (beat) => {
        setCountInBeat(beat)
      },
      onComplete: () => {
        setCountInBeat(null)
        countInRef.current = null
        // Now drop the beat via quickStart
        quickStart(presetId)
      },
    })
  }, [quickStart])

  /**
   * Sound Trigger — arm the mic so any loud sound triggers the beat.
   *
   * Opens the mic via the AudioAnalysisEngine, subscribes to its frames,
   * and watches for any frame with RMS above a threshold. When triggered,
   * the initial RMS determines the energy level:
   *   - RMS > 0.3 → high energy (loud clap)
   *   - RMS > 0.1 → medium energy
   *   - RMS < 0.1 → low energy (soft "hey")
   *
   * Uses the specified preset but may override the energy based on trigger volume.
   */
  const armSoundTrigger = useCallback((presetId: string) => {
    if (isRunningRef.current || startInFlightRef.current) return

    // Disarm any previous trigger
    soundTriggerCleanupRef.current?.()

    soundTriggerPresetRef.current = presetId
    setSoundTriggerArmed(true)

    // We need to listen to the input source's frames for a loud sound
    const input = inputRef.current
    if (!input) {
      setError('Input source not initialized — cannot arm sound trigger')
      setSoundTriggerArmed(false)
      return
    }

    let triggered = false
    const TRIGGER_THRESHOLD = 0.025  // Intentional sound above noise floor

    const unsubscribe = input.subscribe((frame) => {
      if (triggered) return
      const rms = frame.rms ?? 0
      if (rms < TRIGGER_THRESHOLD) return

      // Triggered!
      triggered = true
      setSoundTriggerArmed(false)
      soundTriggerCleanupRef.current = null

      // Use the preset, and launch quickStart
      const pid = soundTriggerPresetRef.current ?? presetId
      quickStart(pid)
    })

    // Start the input source so mic is active
    input.start().catch((err) => {
      setError(err instanceof Error ? err.message : 'Failed to start mic for sound trigger')
      setSoundTriggerArmed(false)
    })

    soundTriggerCleanupRef.current = () => {
      unsubscribe()
      triggered = true  // prevent late triggers
    }
  }, [quickStart])

  const disarmSoundTrigger = useCallback(() => {
    soundTriggerCleanupRef.current?.()
    soundTriggerCleanupRef.current = null
    soundTriggerPresetRef.current = null
    setSoundTriggerArmed(false)
  }, [])

  // ── Recording: captures beat audio (master bus) + vocal audio (mic) ──

  // Tracks whether startRecording owns the vocal mic stream (true) or is
  // reusing the AudioAnalysisEngine's stream (false). Controls whether
  // stopRecording stops the tracks at end-of-session.
  const ownsVocalStreamRef = useRef(false)

  // Where the performer was in the beat when the recorder started. They rap to
  // what they hear, which trails the audio clock by the output delay.
  const takeStartStepRef = useRef<number | null>(null)
  const heardStep = () => {
    const transport = Tone.getTransport()
    const delay = (Tone.getContext().rawContext as AudioContext).outputLatency || 0
    return Math.max(0, transport.getTicksAtTime(Math.max(0, Tone.immediate() - delay)) / (transport.PPQ / 4))
  }

  const recordingOwnerRef = useRef(userId)
  const recordingTicketRef = useRef(takeTicket())
  const startRecording = useCallback(async (externalMicStream?: MediaStream) => {
    if (isRecording) return
    recordingOwnerRef.current = userIdRef.current
    recordingTicketRef.current = takeTicket()
    const endPhase = orgPhase('recording:start', 500)

    // If organism isn't running yet, start it first
    if (!isRunning) {
      await start()
    }

    recordingStartRef.current = Date.now()
    vocalChunksRef.current = []
    beatChunksRef.current = []

    // 1. Vocal recording — prefer to reuse an external stream (e.g. Recording
    //    Booth already opened one) or the AudioAnalysisEngine's open mic stream
    //    so we avoid opening a competing audio session (Windows drops one of the
    //    streams under contention, which makes the beat "just stop" mid-freestyle).
    try {
      let micStream: MediaStream | null = externalMicStream ?? null

      if (!micStream) {
        const analyzerInput = inputRef.current as unknown as { getStream?: () => MediaStream | null }
        if (inputSource === 'mic' && typeof analyzerInput?.getStream === 'function') {
          micStream = analyzerInput.getStream() ?? null
        }
      }

      if (micStream) {
        ownsVocalStreamRef.current = false  // shared — don't stop tracks in stopRecording
      } else {
        // Raw (RAW_VOICE): right for headphones or a quiet room; on open speakers
        // the beat and the room are recorded too.
        micStream = await openLiveMic()
        ownsVocalStreamRef.current = true
        // Re-assert AudioContext after getUserMedia — Windows suspends it due to audio session contention
        try { await Tone.start() } catch { /* ignore */ }
      }

      vocalStreamRef.current = micStream
      takeStartStepRef.current = null
      const vocalRecorder = new MediaRecorder(micStream, recorderFormat())
      vocalRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) vocalChunksRef.current.push(e.data)
      }
      vocalRecorder.onstart = () => { takeStartStepRef.current = heardStep() }
      vocalRecorderRef.current = vocalRecorder
      vocalRecorder.start(1000)
    } catch (err) {
      console.warn('[OrganismProvider] Vocal recording failed (mic access):', err)
      setError(`Your voice is not being recorded. ${micErrorMessage(err)}`)
      orgLog('recording:vocal-error', { error: String(err) }, 'warn')
    }

    // 2. Beat recording — tap into Tone.js audio context master output
    try {
      const toneCtx = Tone.getContext()
      const rawCtx = toneCtx.rawContext as AudioContext
      const dest = rawCtx.createMediaStreamDestination()
      beatDestRef.current = dest

      // Connect Tone.js master output to the recording destination
      Tone.getDestination().connect(dest)

      const beatRecorder = new MediaRecorder(dest.stream, recorderFormat())
      beatRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) beatChunksRef.current.push(e.data)
      }
      // No mic: the beat recording is the whole take.
      beatRecorder.onstart = () => { takeStartStepRef.current ??= heardStep() }
      beatRecorderRef.current = beatRecorder
      beatRecorder.start(1000)
    } catch (err) {
      console.warn('[OrganismProvider] Beat recording failed:', err)
      orgLog('recording:beat-error', { error: String(err) }, 'warn')
    }

    setIsRecording(true)
    endPhase({ inputSource, reusedMic: !ownsVocalStreamRef.current })
    orgLog('recording:started', { inputSource, reusedMic: !ownsVocalStreamRef.current })
    window.dispatchEvent(new CustomEvent('organism:recording-started'))
  }, [isRecording, isRunning, start, inputSource])

  const stopRecording = useCallback(async (): Promise<SavedSession | null> => {
    if (!isRecordingLiveRef.current) return null
    const endPhase = orgPhase('recording:stop', 700)

    const takeStartStep = takeStartStepRef.current
    takeStartStepRef.current = null
    const takeEndStep = heardStep()
    const durationMs = Date.now() - recordingStartRef.current
    const sessionId = `session-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

    // Stop vocal recorder
    let vocalBlob: Blob | null = null
    if (vocalRecorderRef.current && vocalRecorderRef.current.state !== 'inactive') {
      await new Promise<void>((resolve) => {
        vocalRecorderRef.current!.onstop = () => resolve()
        vocalRecorderRef.current!.stop()
      })
      if (vocalChunksRef.current.length > 0) {
        vocalBlob = new Blob(vocalChunksRef.current, { type: vocalRecorderRef.current.mimeType || 'audio/webm' })
      }
    }
    // Release mic stream — but ONLY if startRecording opened it. When we
    // reuse the AudioAnalysisEngine's stream, stopping tracks here would
    // kill the organism's mic input too.
    if (ownsVocalStreamRef.current) {
      vocalStreamRef.current?.getTracks().forEach(t => t.stop())
    }
    vocalStreamRef.current = null
    vocalRecorderRef.current = null
    ownsVocalStreamRef.current = false

    // Stop beat recorder
    let beatBlob: Blob | null = null
    if (beatRecorderRef.current && beatRecorderRef.current.state !== 'inactive') {
      await new Promise<void>((resolve) => {
        beatRecorderRef.current!.onstop = () => resolve()
        beatRecorderRef.current!.stop()
      })
      if (beatChunksRef.current.length > 0) {
        beatBlob = new Blob(beatChunksRef.current, { type: beatRecorderRef.current.mimeType || 'audio/webm' })
      }
    }
    // Disconnect recording destination from Tone master
    if (beatDestRef.current) {
      try { Tone.getDestination().disconnect(beatDestRef.current) } catch { /* ok */ }
      beatDestRef.current = null
    }
    beatRecorderRef.current = null

    // The account changed mid-take: it is not the new person's to keep or hear.
    const notTheirs = () => recordingOwnerRef.current !== userIdRef.current || !ticketIsMine(recordingTicketRef.current)
    const discard = () => {
      setIsRecording(false)
      endPhase({ discarded: true })
      return null
    }
    if (notTheirs()) return discard()

    // Capture session DNA + MIDI
    const dna = captureRef.current ? await captureRef.current.capture() : null
    if (notTheirs()) return discard() // again: that took a while
    const midiResult = captureRef.current?.exportMidi()
    const midiBlob = midiResult?.blob ?? null

    // Get lyrics from transcriber
    const lyrics = transcriberRef.current?.getLyricsText() || null

    const session: SavedSession = {
      sessionId,
      createdAt: recordingStartRef.current,
      durationMs,
      dna,
      midiBlob,
      beatBlob,
      vocalBlob,
      lyrics: lyrics && lyrics.length > 0 ? lyrics : null,
      take: takeStartStep !== null && takeEndStep > takeStartStep
        ? { startStep: takeStartStep, endStep: takeEndStep } : undefined,
    }

    // Persist DNA to server so profile can learn from this session
    if (dna && userIdRef.current) {
      void (async () => {
        try {
          const response = await fetch('/api/organism/sessions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...dna, generatorEvents: [], userId: userIdRef.current }),
          })
          if (!response.ok) {
            if (response.status >= 500) throw new Error(`Session sync failed: ${response.status}`)
            return
          }
          recomputeProfileRef.current()
        } catch {
          console.warn("⚠️ Session sync paused: Server Offline")
        }
      })()
    }

    // The recordings go to the take vault; the list keeps only descriptions
    setLastSavedSession(session)
    void keepLastTake(session)
    setSavedSessions(prev => {
      const next = [session, ...prev].slice(0, 50)
      try {
        const meta = next.map(s => ({
          sessionId: s.sessionId,
          createdAt: s.createdAt,
          durationMs: s.durationMs,
          hasVocals: !!s.vocalBlob,
          hasBeat: !!s.beatBlob,
          hasMidi: !!s.midiBlob,
          hasLyrics: !!s.lyrics,
        }))
        localStorage.setItem('organism:savedSessions:meta', JSON.stringify(meta))
      } catch { /* storage full — ok */ }
      return next
    })

    setIsRecording(false)
    setLastSessionDNA(dna)
    endPhase({
      durationMs,
      sessionId,
      hasBeat: !!beatBlob,
      hasVocals: !!vocalBlob,
      hasMidi: !!midiBlob,
      hasLyrics: !!session.lyrics,
    })
    orgLog('recording:stopped', {
      durationMs,
      sessionId,
      hasBeat: !!beatBlob,
      hasVocals: !!vocalBlob,
      hasMidi: !!midiBlob,
      hasLyrics: !!session.lyrics,
    })
    window.dispatchEvent(new CustomEvent('organism:recording-stopped', { detail: session }))

    return session
  }, [])

  // Takes belong to one account. This provider outlives a sign-out, so on a
  // shared browser the next person would otherwise find the last one's voice.
  const takesOwnerRef = useRef(userId)
  useEffect(() => {
    if (takesOwnerRef.current === userId) return
    takesOwnerRef.current = userId
    void stopRecording()
    setLastSavedSession(null)
    setSavedSessions([])
    setLastSharedPostUrl(null)
    setLastSessionDNA(null)
  }, [userId, stopRecording])

  // The last take is still here after a refresh.
  const vaultOwner = useSyncExternalStore(onTakeOwner, takeOwner, () => null)
  useEffect(() => {
    if (vaultOwner === null) return
    let gone = false
    void readLastTake().then((session) => {
      if (!gone && session) setLastSavedSession((now) => now ?? session)
    })
    return () => { gone = true }
  }, [vaultOwner])

  const lockChordProgression = useCallback(() => {
    orchestrRef.current?.lockChordProgression()
    setIsProgressionLocked(true)
  }, [])

  const unlockChordProgression = useCallback(() => {
    orchestrRef.current?.unlockChordProgression()
    setIsProgressionLocked(false)
  }, [])

  /**
   * Record for exactly N bars then auto-stop.
   * Starts the organism if not running, locks the chord progression after the
   * first bar (so all future takes share the same harmonic DNA), and resolves
   * with the SavedSession when the recording finishes.
   */
  const recordForBars = useCallback(async (bars: number, label?: string): Promise<SavedSession | null> => {
    const bpm = useStudioStore.getState().bpm ?? 90
    const msPerBar = (60_000 / bpm) * 4  // 4 beats per bar
    const durationMs = bars * msPerBar

    if (!isRunningRef.current) {
      const firstPreset = QUICK_START_PRESETS[0]
      await quickStart(firstPreset.id)
    }

    setRecordingBarsTotal(bars)
    setRecordingBarsElapsed(0)

    await startRecording()

    // Tick elapsed bars in real time for the progress display
    const tickInterval = msPerBar
    let elapsed = 0
    if (recordingBarTimerRef.current) clearInterval(recordingBarTimerRef.current)
    recordingBarTimerRef.current = setInterval(() => {
      elapsed += 1
      setRecordingBarsElapsed(elapsed)
    }, tickInterval)

    // Lock chord progression after take 1 so every subsequent take is harmonically compatible
    if (!isProgressionLocked) {
      setTimeout(() => { orchestrRef.current?.lockChordProgression(); setIsProgressionLocked(true) }, 200)
    }

    // Auto-stop after the requested duration (cancellable via cancelTakeRecording)
    const session = await new Promise<SavedSession | null>(resolve => {
      recordingAutoStopResolveRef.current = resolve
      recordingAutoStopRef.current = setTimeout(async () => {
        recordingAutoStopRef.current = null
        recordingAutoStopResolveRef.current = null
        if (recordingBarTimerRef.current) { clearInterval(recordingBarTimerRef.current); recordingBarTimerRef.current = null }
        setRecordingBarsTotal(null)
        setRecordingBarsElapsed(0)
        const s = await stopRecording()
        resolve(s)
      }, durationMs)
    })

    // Takes reach MIX only through the command center's explicit "Send to
    // arrangement" (uploads beat + vocal, then the project inbox). This used to
    // auto-dispatch a blob: URL to a MIX listener that is never mounted while
    // the Organism is on screen (product review K1/K7).

    return session
  }, [quickStart, startRecording, stopRecording, isProgressionLocked])

  const cancelTakeRecording = useCallback(async () => {
    if (!recordingAutoStopRef.current && !recordingAutoStopResolveRef.current) return
    // Clear the auto-stop timer so it doesn't fire after we manually resolve
    if (recordingAutoStopRef.current) {
      clearTimeout(recordingAutoStopRef.current)
      recordingAutoStopRef.current = null
    }
    const resolve = recordingAutoStopResolveRef.current
    recordingAutoStopResolveRef.current = null
    // Clean up bar ticker
    if (recordingBarTimerRef.current) {
      clearInterval(recordingBarTimerRef.current)
      recordingBarTimerRef.current = null
    }
    setRecordingBarsTotal(null)
    setRecordingBarsElapsed(0)
    // Finalise recording — this gives us whatever audio was captured so far
    const s = await stopRecording()
    resolve?.(s)
  }, [stopRecording])

  const downloadSession = useCallback((session: SavedSession) => {
    const timestamp = new Date(session.createdAt).toISOString().replace(/[:.]/g, '-')
    const prefix = `organism-${timestamp}`

    // Download beat audio
    if (session.beatBlob) {
      const url = URL.createObjectURL(session.beatBlob)
      const a = document.createElement('a')
      a.href = url
      a.download = `${prefix}-beat.${recordingExtension(session.beatBlob)}`
      a.click()
      URL.revokeObjectURL(url)
    }

    // Download vocal audio
    if (session.vocalBlob) {
      const url = URL.createObjectURL(session.vocalBlob)
      const a = document.createElement('a')
      a.href = url
      a.download = `${prefix}-vocals.${recordingExtension(session.vocalBlob)}`
      a.click()
      URL.revokeObjectURL(url)
    }

    // Download MIDI
    if (session.midiBlob) {
      const url = URL.createObjectURL(session.midiBlob)
      const a = document.createElement('a')
      a.href = url
      a.download = `${prefix}-session.mid`
      a.click()
      URL.revokeObjectURL(url)
    }

    // Download lyrics
    if (session.lyrics) {
      const blob = new Blob([session.lyrics], { type: 'text/plain' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `${prefix}-lyrics.txt`
      a.click()
      URL.revokeObjectURL(url)
    }
  }, [])

  // ── Inbound command listener ────────────────────────────────────────
  // Allows Astutely (or any external system) to control the organism
  // by dispatching: window.dispatchEvent(new CustomEvent('organism:command', { detail: { action: 'start' } }))

  useEffect(() => {
    const handleCommand = async (e: Event) => {
      const detail = (e as CustomEvent).detail as { action: string; inputSource?: InputSourceType } | undefined
      if (!detail) return

      switch (detail.action) {
        case 'start':
          if (detail.inputSource) {
            setInputSourceType(detail.inputSource)
          }
          // Small delay to let inputSource state propagate if changed
          setTimeout(() => start(), detail.inputSource ? 100 : 0)
          break
        case 'quick-start': {
          const presetId = (detail as Record<string, unknown>).presetId as string | undefined
          if (presetId) quickStart(presetId)
          break
        }
        case 'stop':
          stop()
          break
        case 'capture':
          captureSession()
          break
        case 'download-midi':
          downloadMidi()
          break
        case 'start-recording':
          startRecording()
          break
        case 'stop-recording':
          stopRecording()
          break

        // ── Extended commands for Astutely brain integration ──────────────
        case 'lock-mode': {
          const mode = (detail as Record<string, unknown>).mode as OrganismMode | undefined
          if (mode && physicsRef.current) physicsRef.current.lockMode(mode)
          break
        }
        case 'unlock-mode':
          physicsRef.current?.unlockMode()
          break
        case 'set-bpm': {
          const bpm = (detail as Record<string, unknown>).bpm as number | undefined
          if (bpm && orchestrRef.current) {
            orchestrRef.current.setBpm(bpm)
            useStudioStore.getState().setBpm(bpm)
          }
          break
        }
        case 'force-state': {
          const targetState = (detail as Record<string, unknown>).state as string | undefined
          const physics = physicsRef.current?.getLastState?.()
          if (targetState && stateMachRef.current && physics) {
            const stateMap: Record<string, OState> = {
              dormant: OState.Dormant,
              awakening: OState.Awakening,
              breathing: OState.Breathing,
              flow: OState.Flow,
            }
            const mapped = stateMap[targetState.toLowerCase()]
            if (mapped !== undefined) stateMachRef.current.forceState(mapped, physics)
          }
          break
        }
        case 'set-generator-volume': {
          const { generator, volume } = detail as Record<string, unknown>
          const orch = orchestrRef.current
          if (!orch || typeof volume !== 'number') break
          const v = Math.max(0, Math.min(2, volume))
          if (generator === 'bass') {
            setBassVolumeState(v)
            orch.setBassVolumeMultiplier(v)
          } else if (generator === 'melody') {
            setMelodyVolumeState(v)
            orch.setMelodyVolumeMultiplier(v)
          } else if (generator === 'hatDensity') {
            setHatDensityState(v)
            orch.setHatDensityMultiplier(v)
          } else if (generator === 'kickVelocity') {
            setKickVelocityState(v)
            orch.setKickVelocityMultiplier(v)
          } else if (generator === 'texture') {
            // Sync React state + the ref like the four branches above do. Writing
            // only the orchestrator left textureVolumeRef stale, and
            // applyStablePlaybackDefaults() (called on every preset swap, silent-start
            // recovery and Record) restores FROM that ref — so a preset swap silently
            // reverted this AI mix decision to the last value the UI slider happened
            // to set, with no visible change in the UI.
            setTextureVolumeState(v)
            textureVolumeRef.current = v
            orch.setTextureVolumeMultiplier(v)
          } else if (generator === 'chord') {
            // State sync for the same reason. NOTE: chord volume still has two
            // disjoint mechanisms — the UI setter writes the mix channel's dB gain
            // (setChordVolume, ~line 3643) while this AI path writes the
            // orchestrator's multiplier. They are not reconciled, so the fader cannot
            // undo a multiplier the AI lowered. Deliberately NOT writing the mix dB
            // here too: that would attenuate chord twice. Needs a decision on which
            // mechanism owns chord level.
            setChordVolumeState(v)
            orch.setChordVolumeMultiplier(v)
          }
          break
        }
        case 'set-texture-enabled': {
          const enabled = (detail as Record<string, unknown>).enabled as boolean | undefined
          if (typeof enabled === 'boolean' && orchestrRef.current) {
            orchestrRef.current.setTextureEnabled(enabled)
          }
          break
        }
        case 'set-melody-only': {
          const enabled = (detail as Record<string, unknown>).enabled as boolean | undefined
          if (typeof enabled === 'boolean' && orchestrRef.current) {
            setMelodyFocusEnabledState(enabled)
            orchestrRef.current.setMelodyOnly(enabled)
          }
          break
        }
        case 'set-chord-technique': {
          const { techniqueId } = detail as Record<string, unknown>
          if (typeof techniqueId === 'string' && orchestrRef.current) {
            orchestrRef.current.setChordTechnique(techniqueId)
          }
          break
        }
        case 'set-melody-articulation': {
          const { articulationId } = detail as Record<string, unknown>
          if (typeof articulationId === 'string' && orchestrRef.current) {
            orchestrRef.current.setMelodyArticulation(articulationId)
          }
          break
        }
        case 'improve-melody': {
          const orch = orchestrRef.current
          if (!orch) break
          const articulationId = (detail as Record<string, unknown>).articulationId
          if (typeof articulationId === 'string') {
            orch.setMelodyArticulation(articulationId)
          }
          orch.setMelodyVolumeMultiplier(Math.max(1, melodyVolumeRef.current) * 1.08)
          orch.regenerateMelody()
          window.dispatchEvent(new CustomEvent('organism:melody-improved', {
            detail: (window as unknown as { __organismSnapshot?: unknown }).__organismSnapshot ?? null,
          }))
          break
        }
        case 'set-bass-articulation': {
          const { articulationId } = detail as Record<string, unknown>
          if (typeof articulationId === 'string' && orchestrRef.current) {
            orchestrRef.current.setBassArticulation(articulationId)
          }
          break
        }
        case 'reset-melody-articulation-override': {
          if (orchestrRef.current) {
            orchestrRef.current.resetMelodyArticulationOverride()
          }
          break
        }
        case 'reset-bass-articulation-override': {
          if (orchestrRef.current) {
            orchestrRef.current.resetBassArticulationOverride()
          }
          break
        }
        case 'reset-chord-technique-override': {
          if (orchestrRef.current) {
            orchestrRef.current.resetChordTechniqueOverride()
          }
          break
        }
        case 'set-groove-locked': {
          const { locked } = detail as Record<string, unknown>
          if (typeof locked === 'boolean' && orchestrRef.current) {
            orchestrRef.current.setGrooveLocked(locked)
          }
          break
        }
        case 'set-style-shifts-enabled': {
          const { enabled } = detail as Record<string, unknown>
          if (typeof enabled === 'boolean' && reactiveRef.current) {
            reactiveRef.current.setStyleShiftsEnabled(enabled)
          }
          break
        }
      }
    }

    // Studio transport Stop (GlobalTransportBar.handleStop) dispatches
    // 'stopAllTools'. Without this listener the Organism survives the bar's
    // Stop: the kill switch suspends audio, but the context auto-resume +
    // silent-start recovery resurrect it seconds later — so the transport bar
    // appeared to have no power over the Organism. One clock, one stop.
    const handleStopAllTools = () => {
      if (isRunningRef.current) stop()
    }

    window.addEventListener('organism:command', handleCommand)
    window.addEventListener('stopAllTools', handleStopAllTools)
    return () => {
      window.removeEventListener('organism:command', handleCommand)
      window.removeEventListener('stopAllTools', handleStopAllTools)
    }
  }, [start, stop, captureSession, downloadMidi, startRecording, stopRecording, quickStart])

  useEffect(() => {
    const handleListenNow = () => {
      selfListenRef.current?.captureNow()
    }
    window.addEventListener('organism:listen-now', handleListenNow)
    return () => window.removeEventListener('organism:listen-now', handleListenNow)
  }, [])

  // ── Voice Command Engine: TriggerWordDetector + VoiceCommandRouter ──
  // Initializes on mount, processes transcription text, routes detected
  // commands to quickStart / orchestrator actions.
  useEffect(() => {
    const detector = new TriggerWordDetector()
    const router = new VoiceCommandRouter()

    router.connect(detector)
    router.setHandler((action, event) => {
      if (action.type === 'quick-start') {
        quickStart(action.presetId)
        return
      }

      // On-the-fly commands — read live values from refs so this effect
      // never needs to be recreated when isRunning/volume changes.
      const orch = orchestrRef.current
      if (!orch || !isRunningRef.current) return

      // ── Emotional intent ────────────────────────────────────────────
      // Direct routing for tonal commitments ("sad", "beautiful", etc.).
      // Handled BEFORE mood-signal so a phrase like "beautiful" can't be
      // absorbed by the legacy chill/lo-fi path via fuzzy match overlap.
      // Calls into orchestrator.setEmotionalIntent which shapes melody
      // scale + velocity + duration and chord technique together.
      if (action.type === 'emotional-intent') {
        orch.setEmotionalIntent(action.intent)
        console.debug(`💭 Emotional intent: "${event.matchedPhrase}" → ${action.intent}`)
        return
      }

      // ── Ad-lib mood signals ─────────────────────────────────────────
      // Soft nudges from detected rapper phrases. Unlike commands, these
      // influence the MusicalDirector's energy + sub-genre preferences
      // rather than directly controlling instrument parameters.
      if (action.type === 'mood-signal') {
        const { mood } = action
        // Force sub-genre if the phrase strongly implies one
        if (mood.preferredSubGenre) {
          orch.forceSubGenre(mood.preferredSubGenre as HipHopSubGenre)
        }
        // Nudge energy via volume multipliers based on intent
        switch (mood.intent) {
          case 'hype':
          case 'aggro':
            // Boost drums + bass for energy, nudge hat density up
            orch.setHatDensityMultiplier(1.2 + mood.energy * 0.3)
            orch.setKickVelocityMultiplier(0.9 + mood.energy * 0.2)
            break
          case 'chill':
            // Pull back — reduce hat density, soften kick
            orch.setHatDensityMultiplier(0.5 + mood.energy * 0.3)
            orch.setKickVelocityMultiplier(0.7 + mood.energy * 0.2)
            break
          case 'transition':
            // Signal a pattern shuffle to keep things fresh
            orch.regenerateAll()
            break
          case 'vibing':
            // Rapper likes current beat — lock the groove (no-op: don't change anything)
            break
          case 'warmup': {
            // Warmup phrases carry instrumentFocus — spotlight specific
            // instruments so the beat "grows from" the rapper's entrance style.
            const focus = mood.instrumentFocus
            if (focus) {
              if (focus.bass     != null) orch.setBassVolumeMultiplier(focus.bass)
              if (focus.melody   != null) orch.setMelodyVolumeMultiplier(focus.melody)
              if (focus.hats     != null) orch.setHatDensityMultiplier(focus.hats)
              if (focus.kick     != null) orch.setKickVelocityMultiplier(focus.kick)
              if (focus.texture  != null) orch.setTextureVolumeMultiplier(focus.texture)
              if (focus.chord    != null) orch.setChordVolumeMultiplier(focus.chord)
              // Technique hint — overrides the mode default with an
              // instrument-specific playing style (guitar strum, piano roll,
              // strings pizzicato, etc.). Lets warmup phrases carry musical
              // intent beyond just loudness.
              if (focus.chordTechnique) {
                orch.setChordTechnique(focus.chordTechnique)
                console.debug(`🎸 Technique set: ${focus.chordTechnique}`)
              }
              // Articulations — single-note transforms for melody (flute/sax/lead)
              // and bass. Distinct from chord techniques because these generators
              // play one note at a time, not a full chord.
              if (focus.melodyArticulation) {
                orch.setMelodyArticulation(focus.melodyArticulation)
                console.debug(`🎺 Melody articulation: ${focus.melodyArticulation}`)
              }
              if (focus.bassArticulation) {
                orch.setBassArticulation(focus.bassArticulation)
                console.debug(`🎸 Bass articulation: ${focus.bassArticulation}`)
              }
              console.debug('🎛️ Warmup instrument focus applied:', focus)
            }
            break
          }
          case 'adlib':
            // Slight energy nudge — rapper is engaged but not commanding
            break
        }
        console.debug(`🎤 Ad-lib: "${event.matchedPhrase}" → ${mood.intent} (energy: ${mood.energy.toFixed(2)})`)
        return
      }

      switch (action.command) {
        case 'shuffle':
          orch.regenerateAll()
          break
        case 'bpm-up': {
          const delta = typeof action.value === 'number' ? action.value : 10
          // orch.setBpm routes through the store, which writes Transport too.
          orch.setBpm(useStudioStore.getState().bpm + delta)
          break
        }
        case 'bpm-down': {
          const delta = typeof action.value === 'number' ? action.value : 10
          orch.setBpm(useStudioStore.getState().bpm - delta)
          break
        }
        case 'drop':
          // Force to Flow state with high energy
          if (stateMachRef.current && physicsRef.current) {
            const currentPhysics = physicsRef.current.getLastState()
            if (currentPhysics) {
              const dropPhysics = {
                ...currentPhysics,
                bounce: 0.85,
                density: 0.9,
                presence: 0.95,
              }
              stateMachRef.current.forceState(OState.Flow, dropPhysics)
            }
          }
          break
        case 'strip':
          orch.setBassVolumeMultiplier(0)
          orch.setMelodyVolumeMultiplier(0)
          break
        case 'restore':
          orch.setBassVolumeMultiplier(bassVolumeRef.current)
          orch.setMelodyVolumeMultiplier(melodyVolumeRef.current)
          break
      }
    })

    triggerDetectorRef.current = detector
    voiceRouterRef.current = router

    return () => {
      detector.dispose()
      router.dispose()
      triggerDetectorRef.current = null
      voiceRouterRef.current = null
    }
  }, [quickStart])  // stable — isRunning/volume read from refs

  // Feed transcription text to the TriggerWordDetector on every update
  useEffect(() => {
    if (!transcription || !triggerDetectorRef.current) return

    // Process both interim and final text
    const textToScan = transcription.currentInterim
      || (transcription.lines.length > 0
        ? transcription.lines[transcription.lines.length - 1].text
        : '')

    if (textToScan) {
      triggerDetectorRef.current.processText(textToScan)
    }
  }, [transcription])

  // ── Cadence Lock Engine ──
  // Created once on mount so accumulated samples survive start/stop cycles.
  // cadenceLockEnabled and isRunning are read from refs inside the callback.
  const cadenceLockEnabledRef = useRef(cadenceLockEnabled)
  cadenceLockEnabledRef.current = cadenceLockEnabled

  useEffect(() => {
    const lock = new CadenceLock({ sensitivity: 0.3 })

    lock.onUpdate((snapshot) => {
      setCadenceSnapshot(snapshot)

      // Read live values from refs so this closure never goes stale
      if (cadenceLockEnabledRef.current && snapshot.confidence >= 0.5 && !snapshot.isLocked) {
        const orch = orchestrRef.current
        if (orch && isRunningRef.current) {
          orch.setBpm(snapshot.smoothedBpm)
          useStudioStore.getState().setBpm(snapshot.smoothedBpm)
        }
      }
    })

    cadenceLockRef.current = lock

    return () => {
      lock.dispose()
      cadenceLockRef.current = null
    }
  }, [])  // stable — cadenceLockEnabled/isRunning read from refs

  // Sync enabled state without recreating the engine
  useEffect(() => {
    cadenceLockRef.current?.setEnabled(cadenceLockEnabled)
  }, [cadenceLockEnabled])

  // Feed finalized transcription lines to CadenceLock — only new lines
  useEffect(() => {
    const lock = cadenceLockRef.current
    if (!lock || !transcription) return

    // Update the lock with current BPM from the store (single source of truth)
    lock.setCurrentBpm(useStudioStore.getState().bpm)

    // Only feed lines we haven't seen yet
    const lines = transcription.lines
    const nextIndex = cadenceLastLineIndexRef.current + 1
    if (lines.length > nextIndex) {
      const newLine = lines[nextIndex]
      lock.processLine(newLine.text, newLine.startTime, newLine.endTime)
      cadenceLastLineIndexRef.current = nextIndex
    }
  }, [transcription])

  // ── Call & Response Engine ──
  // Detects rapper pauses and boosts melody during gaps for natural call & response.
  // Use refs for volume values so the callback closure doesn't force engine recreation.
  const melodyVolumeRef = useRef(melodyVolume)
  const bassVolumeRef = useRef(bassVolume)
  const callResponseEnabledRef = useRef(callResponseEnabled)
  const isRunningRef = useRef(isRunning)
  const isRecordingRef = useRef(isRecording)
  const dropDetectorEnabledRef = useRef(dropDetectorEnabled)
  melodyVolumeRef.current = melodyVolume
  bassVolumeRef.current = bassVolume
  callResponseEnabledRef.current = callResponseEnabled
  isRunningRef.current = isRunning
  isRecordingRef.current = isRecording
  dropDetectorEnabledRef.current = dropDetectorEnabled

  // Track how many transcription lines we've already processed, so we never
  // feed the same finalized line to CadenceLock or FreestyleReportCard twice.
  const cadenceLastLineIndexRef   = useRef(-1)
  const reportCardLastLineIndexRef = useRef(-1)

  useEffect(() => {
    const engine = new CallResponseEngine()

    engine.onPhaseChange((state) => {
      setCallResponsePhase(state.phase)

      const orch = orchestrRef.current
      if (!orch || !callResponseEnabledRef.current) return

      if (state.phase === 'responding') {
        const cfg = engine.getConfig()
        orch.setMelodyVolumeMultiplier(melodyVolumeRef.current * cfg.melodyBoost)
        orch.setBassVolumeMultiplier(bassVolumeRef.current * cfg.bassReduction)
      } else if (state.phase === 'cooldown' || state.phase === 'idle') {
        orch.setMelodyVolumeMultiplier(melodyVolumeRef.current)
        orch.setBassVolumeMultiplier(bassVolumeRef.current)
      }
    })

    callResponseRef.current = engine

    return () => {
      engine.dispose()
      callResponseRef.current = null
    }
  }, [])  // stable — callResponseEnabled/volume read from refs

  // Sync enabled state so the gap timer stops when the feature is toggled off
  useEffect(() => {
    callResponseRef.current?.setEnabled(callResponseEnabled)
  }, [callResponseEnabled])

  // Feed transcription text to CallResponseEngine
  useEffect(() => {
    const engine = callResponseRef.current
    if (!engine || !transcription) return

    const hasInterim = !!transcription.currentInterim
    const lastLine = transcription.lines.length > 0
      ? transcription.lines[transcription.lines.length - 1].text
      : ''

    const text = transcription.currentInterim || lastLine
    engine.processText(text, hasInterim)
  }, [transcription])

  // ── Drop Detector Engine ──
  // Created once on mount so rolling window survives toggle cycles.
  // dropDetectorEnabled is read from a ref inside the callback.
  useEffect(() => {
    const detector = new DropDetector()

    detector.onDrop((event) => {
      setLastDropIntensity(event.intensity)

      // Feed to report card
      reportCardRef.current?.addDrop(event.intensity)

      // Force state machine to Flow with boosted physics on drop
      // Guard: skip if already in Flow to avoid pattern regeneration spam
      if (dropDetectorEnabledRef.current && stateMachRef.current && physicsRef.current) {
        const sm = stateMachRef.current
        const currentState = sm.getCurrentState()
        if (currentState.current !== OState.Flow) {
          const current = physicsRef.current.getLastState()
          if (current) {
            sm.forceState(OState.Flow, {
              ...current,
              bounce:   Math.min(1, current.bounce + event.intensity * 0.3),
              density:  Math.min(1, current.density + event.intensity * 0.2),
              presence: Math.min(1, current.presence + event.intensity * 0.25),
            })
          }
        }
      }
    })

    dropDetectorRef.current = detector

    return () => {
      detector.dispose()
      dropDetectorRef.current = null
    }
  }, [])  // stable — dropDetectorEnabled read from ref

  // Sync enabled state without resetting the rolling window
  useEffect(() => {
    dropDetectorRef.current?.setEnabled(dropDetectorEnabled)
  }, [dropDetectorEnabled])

  // ── Vibe Matcher Engine ──
  // Classifies the current beat into a genre label from physics + BPM.
  useEffect(() => {
    const matcher = new VibeMatcher()

    matcher.onVibeChange((event) => {
      setCurrentVibe(event.current)

      // Feed to report card
      if (event.previous) {
        reportCardRef.current?.addVibeChange(event.previous.genre, event.current.genre)
      }
    })

    vibeMatcherRef.current = matcher

    return () => {
      matcher.dispose()
      vibeMatcherRef.current = null
    }
  }, [])

  // ── Throttled physics feeding for DropDetector + VibeMatcher ──
  // Instead of feeding every frame (~43fps), throttle to ~6fps (every 150ms).
  // This dramatically reduces React state updates and re-renders.
  const lastPhysicsFeedRef = useRef<number>(0)
  const PHYSICS_FEED_INTERVAL_MS = 150

  useEffect(() => {
    if (!physicsState) return

    const now = performance.now()
    if (now - lastPhysicsFeedRef.current < PHYSICS_FEED_INTERVAL_MS) return
    lastPhysicsFeedRef.current = now

    // Feed DropDetector
    dropDetectorRef.current?.processFrame(
      physicsState.bounce,
      physicsState.density,
      physicsState.presence,
    )

    // Feed VibeMatcher
    if (vibeMatchEnabled && vibeMatcherRef.current) {
      const orch = orchestrRef.current
      const bpm = orch ? orch.getBpm() : 120
      vibeMatcherRef.current.processFrame(
        bpm,
        physicsState.bounce,
        physicsState.density,
        physicsState.swing,
        physicsState.pocket,
      )
    }
  }, [physicsState, vibeMatchEnabled])

  // ── Scale Snap Engine ──
  // Detects the musical key from pitch input and locks the melody to it.
  // Created once on mount and fed pitch frames from the physics subscription.
  useEffect(() => {
    const snap = new ScaleSnapEngine()

    snap.onScaleChange((detection) => {
      // Push detected scale straight to the melody generator
      const orch = orchestrRef.current
      if (orch && isRunningRef.current && !holdSettingsRef.current) {
        orch.setDetectedScale(detection.rootPitchClass, detection.intervals)
      }

      // Sync detected key to the global store so Piano Roll / Beat Maker see it
      if (detection.locked && detection.confidence >= 0.6) {
        const keyName = detection.rootName as MusicalKey
        const mode: KeyMode = detection.scaleType.includes('major') ? 'major' : 'minor'
        useStudioStore.getState().setDetectedKey(keyName, mode, detection.confidence)

        // Auto-promote to active key when confidence is very high (≥ 0.82).
        // Below that threshold the key is stored as "detected" only — the user
        // can manually accept it via the Key Signature dialog.
        if (detection.confidence >= 0.82) {
          useStudioStore.getState().acceptDetectedKey()
        }
      }
    })

    scaleSnapRef.current = snap

    return () => {
      snap.dispose()
      scaleSnapRef.current = null
    }
  }, [])

  // Feed pitch frames to ScaleSnapEngine — piggyback on the existing
  // 150ms throttle so it runs at the same ~6fps as DropDetector/VibeMatcher.
  // physicsState gives us the mode; we get the raw pitch from input.getLastFrame().
  useEffect(() => {
    if (!physicsState) return
    const snap  = scaleSnapRef.current
    const input = inputRef.current
    if (!snap || !input) return

    const frame = input.getLastFrame()
    if (!frame || frame.pitchConfidence < 0.3) return  // skip low-confidence frames early

    snap.processPitchFrame({
      pitchHz:    frame.pitch,
      pitchMidi:  frame.pitchMidi,
      confidence: frame.pitchConfidence,
      mode:       physicsState.mode,
      voiceActive: physicsState.voiceActive,
    })
  }, [physicsState])  // runs at same rate as physics UI updates (~15fps, ~150ms effective via existing throttle)

  // ── Freestyle Report Card ──
  // Initialize on session start, feed data throughout, generate on stop.
  useEffect(() => {
    const card = new FreestyleReportCard()
    reportCardRef.current = card

    return () => {
      card.dispose()
      reportCardRef.current = null
    }
  }, [])

  // Start/stop report card with the organism
  useEffect(() => {
    const card = reportCardRef.current
    if (!card) return

    if (isRunning) {
      const orch = orchestrRef.current
      card.startSession(orch ? orch.getBpm() : 120)
    }
  }, [isRunning])

  // Feed finalized transcription lines to report card — only new lines
  useEffect(() => {
    const card = reportCardRef.current
    if (!card || !transcription) return

    const lines = transcription.lines
    const nextIndex = reportCardLastLineIndexRef.current + 1
    if (lines.length > nextIndex) {
      const newLine = lines[nextIndex]
      card.addLine(newLine.text, newLine.startTime, newLine.endTime)
      reportCardLastLineIndexRef.current = nextIndex
    }
  }, [transcription])

  // ── Freestyle Lock ──
  //
  // While the user is recording a freestyle, two things must be guaranteed:
  //   1. The beat does NOT fade during rapper pauses. Normally physics
  //      collapses when RMS drops → StateMachine regresses toward Breathing
  //      / Awakening / Dormant → DrumGenerator applies a volume multiplier
  //      of 0–0.5 → the beat gets quiet or disappears.
  //   2. The arrangement cycler does NOT dip. The built-in 28-bar
  //      breakdown + outro sections drop drums to 0.5–0.6× for several bars
  //      each minute, which during a freestyle feels like the beat stopped.
  //
  // This effect pins the StateMachine to a minimum of Flow (so regressions
  // are ignored) and disables the arrangement cycler for the duration of
  // the recording. Both constraints lift the moment recording stops.
  useEffect(() => {
    const machine = stateMachRef.current
    const orchestr = orchestrRef.current
    if (!machine || !orchestr) return

    if (isRecording) {
      orgLog('recording:lock-engaged', {
        arrangementEnabled: orchestr.isArrangementEnabled(),
        floor: OState.Flow,
      })
      // Force up to Flow immediately so drums/bass/melody are at full level.
      const physics = physicsRef.current?.getLastState()
      if (physics) {
        machine.forceState(OState.Awakening, physics)
        machine.forceState(OState.Breathing, physics)
        machine.forceState(OState.Flow, physics)
      }
      machine.setStateFloor(OState.Flow)
      applyStablePlaybackDefaults()
      orchestr.setArrangementEnabled(false)
    } else {
      machine.setStateFloor(null)
      orchestr.setGrooveLocked(false)
      // Restore to the user's Song Mode switch, not a hardcoded "on".
      orchestr.setArrangementEnabled(songModeEnabledRef.current)
      orchestr.setBeatModeEnabled(beatModeEnabledRef.current)
      orgLog('recording:lock-released', {
        arrangementEnabled: orchestr.isArrangementEnabled(),
        floor: null,
      })
    }
  }, [isRecording, applyStablePlaybackDefaults])

  useEffect(() => startOrgHeartbeat(() => {
    const physics = physicsRef.current?.getLastState()
    const organism = stateMachRef.current?.getCurrentState()
    const musical = orchestrRef.current?.getMusicalState()
    const now = performance.now()

    const toneCtx   = Tone.getContext()
    const transport = Tone.getTransport()
    const dest      = Tone.getDestination()
    return {
      running: isRunningRef.current,
      recording: isRecordingRef.current,
      input: inputSource,
      preset: activePresetId,
      bpm: orchestrRef.current?.getBpm(),
      state: organism?.current,
      stateFloor: stateMachRef.current?.getStateFloor(),
      stateMs: organism ? Math.round(organism.msInState) : null,
      frameAgeMs: physics ? Math.round(now - physics.timestamp) : null,
      mode: physics?.mode,
      bounce: physics?.bounce !== undefined ? Number(physics.bounce.toFixed(2)) : undefined,
      density: physics?.density !== undefined ? Number(physics.density.toFixed(2)) : undefined,
      presence: physics?.presence !== undefined ? Number(physics.presence.toFixed(2)) : undefined,
      voiceActive: physics?.voiceActive,
      section: musical?.section,
      sectionBar: musical?.sectionBar,
      subGenre: musical?.subGenre,
      drumFill: musical?.drums.fillRequested,
      drumDropout: musical?.drums.dropout,
      melodyDropout: musical?.melody.dropout,
      // Audio system diagnostics — key for silence debugging
      ctxState: toneCtx.state,
      transportState: transport.state,
      destVol: Number(dest.volume.value.toFixed(1)),
    }
  }), [activePresetId, inputSource])

  // generateReport callback
  const generateReport = useCallback((): FreestyleReport | null => {
    const card = reportCardRef.current
    if (!card || !card.getIsActive()) return null

    const report = card.endSession()
    setLastReport(report)
    return report
  }, [])

  const shareSession = useCallback(async (caption: string): Promise<{ postUrl: string } | null> => {
    if (isSharingSession) return null
    setIsSharingSession(true)
    try {
      const dna = captureRef.current ? await captureRef.current.capture() : null

      // Get beat blob if available — reuse lastSavedSession if exists, else try live capture
      let beatBlob: Blob | null = null
      if (lastSavedSession?.beatBlob) {
        beatBlob = lastSavedSession.beatBlob
      }

      const bpm  = useStudioStore.getState().bpm
      const key  = useStudioStore.getState().key

      const sharedBy = userIdRef.current
      const form = new FormData()
      form.append('caption', caption)
      form.append('bpm', String(bpm))
      form.append('key', key)
      if (dna) form.append('dna', JSON.stringify(dna))
      if (beatBlob) form.append('audio', beatBlob, 'session.webm')

      const res = await fetch('/api/social/share-organism-session', { method: 'POST', body: form })
      if (!res.ok) throw new Error('Share failed')

      const data = await res.json()
      const url: string = data.postUrl || '/social-hub'
      if (sharedBy === userIdRef.current) setLastSharedPostUrl(url)
      return { postUrl: url }
    } catch {
      return null
    } finally {
      setIsSharingSession(false)
    }
  }, [isSharingSession, lastSavedSession])

  const handleSetInputSource = useCallback(async (type: InputSourceType, file?: File): Promise<boolean> => {
    if (startInFlightRef.current || inputSwapInFlightRef.current) return false

    // Band already playing: open the new source first, then swap it in under
    // the beat. A blocked mic must not cost the performer their beat. (An audio
    // file is a new performance, so it still restarts below.)
    if (isRunningRef.current && type !== 'audioFile') {
      if (inputRef.current && isInputSourceType(inputRef.current, type)) return true
      inputSwapInFlightRef.current = true
      const next = createInputSource(type, null, autoEnergy)
      const token = startTokenRef.current
      try {
        await next.start()
      } catch (err) {
        next.stop()
        const why = err instanceof Error ? err.message : String(err)
        setError(type === 'mic' ? `Could not open the mic: ${why}` : `Could not switch input: ${why}`)
        return false
      } finally {
        inputSwapInFlightRef.current = false
      }
      // Slept (or restarted) while the permission prompt was up.
      if (!isRunningRef.current || startTokenRef.current !== token) {
        next.stop()
        return false
      }
      inputRef.current?.stop()
      inputRef.current = next
      hotSwapRef.current = true
      setInputSourceType(type)
      if (type === 'mic') {
        // Quiet between bars is not the end of the song.
        const machine = stateMachRef.current
        if (machine?.getCurrentState().current === OState.Flow) machine.setStateFloor(OState.Flow)
        selfListenRef.current?.start()
        if (transcriptionEnabled) transcriberRef.current?.start()
      } else {
        selfListenRef.current?.stop()
        transcriberRef.current?.stop()
        orchestrRef.current?.clearPerformerState()
      }
      orgLog('provider:input-hot-swap', { type })
      return true
    }

    // Stop current session before switching
    inputRef.current?.stop()
    orchestrRef.current?.stop()
    setIsRunning(false)

    if (type === 'audioFile' && file) {
      audioFileRef.current = file
    }

    // Eagerly create the new input so start() can use it immediately.
    // Child useEffects may call start()
    // before the parent's input-source effect fires. Without this eager swap,
    // start() would use the old stale input and the mic would never open.
    inputRef.current = createInputSource(type, audioFileRef.current, autoEnergy)

    setInputSourceType(type)
    return true
  }, [autoEnergy, transcriptionEnabled])

  const setListening = useCallback(async (on: boolean): Promise<boolean> => {
    const ok = await handleSetInputSource(on ? 'mic' : 'autoGenerate')
    if (!ok) return false
    setMicMonitoringEnabled(on)
    setReactToVoiceEnabledState(on)
    reactToVoiceEnabledRef.current = on
    reactiveRef.current?.setEnabled(on)
    orchestrRef.current?.setVoiceReactive(on && someoneHeardRef.current)
    return true
  }, [handleSetInputSource])

  // ── Context value ─────────────────────────────────────────────────

  // Physics context — separate memo so it only invalidates consumers that
  // actually need high-frequency physics data (Visualizer, ModeIndicator).
  const physicsValue = useMemo<OrganismPhysicsContextValue>(() => ({
    physicsState,
    organismState,
    meterReading,
  }), [physicsState, organismState, meterReading])

  useEffect(() => {
    const output = orchestrRef.current?.getOutput()
    const snapshot = {
      running: isRunning,
      starting: isStarting,
      inputSource,
      activePresetId,
      bpm: useStudioStore.getState().bpm,
      physics: physicsState ? {
        mode: physicsState.mode,
        pulse: physicsState.pulse,
        bounce: physicsState.bounce,
        swing: physicsState.swing,
        pocket: physicsState.pocket,
        presence: physicsState.presence,
        density: physicsState.density,
        voiceActive: physicsState.voiceActive,
      } : null,
      organism: organismState ? {
        state: organismState.current,
        flowDepth: organismState.flowDepth,
      } : null,
      levels: meterReading ? {
        masterRmsDb: meterReading.masterRmsDb,
        channels: Object.fromEntries(
          Object.entries(meterReading.channels).map(([name, ch]) => [name, ch.rmsDb])
        ),
      } : null,
      selfListen: selfListenReport ? {
        summary: selfListenReport.summary,
        rmsDb: selfListenReport.rmsDb,
        peakDb: selfListenReport.peakDb,
        clippingPercent: selfListenReport.clippingPercent,
        spectralCentroidHz: selfListenReport.spectralCentroidHz,
        estimatedBpm: selfListenReport.estimatedBpm,
        onsetCount: selfListenReport.onsetCount,
        onsetTimingStdDevMs: selfListenReport.onsetTimingStdDevMs,
        bandEnergy: selfListenReport.bandEnergy,
        isSilent: selfListenReport.isSilent,
      } : null,
      generators: output ? {
        drum: output.drum.activityLevel,
        bass: output.bass.activityLevel,
        melody: output.melody.activityLevel,
        chord: output.chord.activityLevel,
        texture: output.texture.activityLevel,
      } : null,
      transcription: transcription ? {
        supported: transcription.isSupported,
        enabled: transcriptionEnabled,
        lineCount: transcription.lines.length,
        latestLine: transcription.lines[transcription.lines.length - 1]?.text ?? null,
      } : null,
      updatedAt: Date.now(),
    }
    ;(window as unknown as { __organismSnapshot?: typeof snapshot }).__organismSnapshot = snapshot
    window.dispatchEvent(new CustomEvent('organism:snapshot', { detail: snapshot }))
  }, [
    isRunning,
    isStarting,
    inputSource,
    activePresetId,
    physicsState,
    organismState,
    meterReading,
    selfListenReport,
    transcription,
    transcriptionEnabled,
  ])

  const setOrganismInstrument = useCallback((
    role: OrganismInstrumentRole,
    instrumentId: InstrumentPerformerId | null,
  ) => {
    setInstrumentAssignments(prev => {
      if (prev[role] === instrumentId) return prev
      return { ...prev, [role]: instrumentId }
    })
    orchestrRef.current?.setInstrumentPerformer(role, instrumentId)
  }, [])

  const setFeaturedPerformance = useCallback((
    feature: import('../../organism/generators/featuredPerformance').FeaturedPerformance,
  ) => {
    setFeaturedPerformanceState(feature)
    featuredPerformanceRef.current = feature
    const orchestr = orchestrRef.current
    orchestr?.setFeaturedPerformance(feature)
    if (feature !== 'none') {
      // "Full Song" means the existing producer section arc is active. Mirror
      // the state in the UI so the Song Mode switch remains truthful.
      setSongModeEnabledState(true)
      songModeEnabledRef.current = true
      orchestr?.setArrangementEnabled(true)
    }
  }, [])

  const setV2MasterGain = useCallback((value: number) => {
    const normalized = Math.max(0.001, value / 1.45)
    mixRef.current?.setMasterGainDb(-2 + 20 * Math.log10(normalized))
  }, [])

  const setMasterBrightness = useCallback((value: number) => {
    mixRef.current?.setMasterBrightness(value)
  }, [])

  const setAceHybridMode = useCallback((mode: import('./AceHybridController').AceHybridMode) => {
    setAceHybridModeState(mode)
    controllerRef.current?.setMode(mode)
  }, [])

  const value: OrganismContextValue = useMemo(() => ({
    analysisEngine:    inputSource === 'mic' && inputRef.current && 'getStream' in inputRef.current
      ? inputRef.current as unknown as AudioAnalysisEngine
      : null,
    physicsEngine:     physicsRef.current,
    stateMachine:      stateMachRef.current,
    orchestrator:      orchestrRef.current,
    reactiveBehaviors: reactiveRef.current,
    mixEngine:         mixRef.current,
    captureEngine:     captureRef.current,
    lastSessionDNA,
    start,
    stop,
    capture: captureSession,
    sendBeatToMix,
    downloadMidi,

    // Quick Start
    quickStart,
    swapPreset,
    startRealBeat,
    quickStartPresets: QUICK_START_PRESETS,
    activePresetId,
    v2Status,
    setV2MasterGain,
    setMasterBrightness,
    aceHybridMode,
    setAceHybridMode,
    aceStemsLoading,

    // Count-In Start
    countInStart,
    countInBeat,

    // Sound Trigger Start
    soundTriggerArmed,
    armSoundTrigger,
    disarmSoundTrigger,

    // Cadence Lock
    cadenceLockEnabled,
    setCadenceLockEnabled,
    cadenceSnapshot,

    // Call & Response
    callResponseEnabled,
    setCallResponseEnabled,
    callResponsePhase,

    // Drop Detector
    dropDetectorEnabled,
    setDropDetectorEnabled,
    lastDropIntensity,

    // Vibe Match
    vibeMatchEnabled,
    setVibeMatchEnabled,
    currentVibe,

    // Freestyle Report Card
    lastReport,
    generateReport,

    inputSource,
    setInputSource: handleSetInputSource,
    setListening,
    autoEnergy,
    setAutoEnergy,
    micMonitoringEnabled,
    setMicMonitoringEnabled,
    transcription,
    transcriptionEnabled,
    setTranscriptionEnabled: (enabled: boolean) => {
      setTranscriptionEnabled(enabled)
      if (!enabled) transcriberRef.current?.stop()
      else if (isRunning) transcriberRef.current?.start()
    },
    copyLyrics: async () => {
      if (!transcriberRef.current) return false
      return transcriberRef.current.copyLyrics()
    },
    exportLyrics: () => {
      transcriberRef.current?.exportLyrics()
    },
    isRecording,
    startRecording,
    stopRecording,
    lastSavedSession,
    savedSessions,
    downloadSession,

    // Multi-take producer workflow — read from store (single source of truth)
    currentBpm: useStudioStore.getState().bpm ?? 90,
    isProgressionLocked,
    lockChordProgression,
    unlockChordProgression,
    recordForBars,
    cancelTakeRecording,
    recordingBarsTotal,
    recordingBarsElapsed,

    // Latch mode
    latchMode,
    setLatchMode: (enabled: boolean) => {
      setLatchModeState(enabled)
      const src = inputRef.current
      if (src && 'setLatch' in src) (src as unknown as { setLatch: (v: boolean) => void }).setLatch(enabled)
    },

    // Pattern lock
    isPatternLocked,
    lockPattern: () => {
      orchestrRef.current?.lockDrumPattern()
      setIsPatternLocked(true)
    },
    unlockPattern: () => {
      orchestrRef.current?.unlockDrumPattern()
      setIsPatternLocked(false)
    },
    setGrooveLocked: (locked: boolean) => {
      orchestrRef.current?.setGrooveLocked(locked)
    },
    toggleStoryMode: () => {
      // Audit 2026-04-30: consolidated from three near-identical copies
      // (OrganismCommandCenter, FloatingAudioMonitor).
      // Reads the latest isPatternLocked from the React state setter form
      // so it can't drift in stale closures held by event handlers.
      setIsPatternLocked(prev => {
        const next = !prev
        if (next) {
          orchestrRef.current?.lockDrumPattern()
          orchestrRef.current?.setGrooveLocked(true)
        } else {
          orchestrRef.current?.unlockDrumPattern()
          orchestrRef.current?.setGrooveLocked(false)
        }
        return next
      })
    },

    // Tweak controls
    hatDensity,
    kickVelocity,
    drumsVolume,
    bassVolume,
    melodyVolume,
    chordVolume,
    textureVolume,
    melodyFocusEnabled,
    setHatDensity: (v: number) => {
      setHatDensityState(v)
      orchestrRef.current?.setHatDensityMultiplier(v)
    },
    setKickVelocity: (v: number) => {
      setKickVelocityState(v)
      orchestrRef.current?.setKickVelocityMultiplier(v)
    },
    setDrumsVolume: (v: number) => {
      setDrumsVolumeState(v)
      const db = v <= 0 ? -60 : DRUM_BASE_DB + 20 * Math.log10(v)
      mixRef.current?.setChannelGainDb('drum', db)
      orchestrRef.current?.setDrumEnabled(v > 0)
    },
    setBassVolume: (v: number) => {
      setBassVolumeState(v)
      orchestrRef.current?.setBassVolumeMultiplier(v)
      orchestrRef.current?.setBassEnabled(v > 0)
    },
    setMelodyVolume: (v: number) => {
      setMelodyVolumeState(v)
      // Drive the melody CHANNEL gain — it governs BOTH the synth melody and the
      // real-instrument loop player, which now route through this channel. The
      // The offset is the channel's CONFIGURED level, so a fader at v=1 lands
      // exactly on DEFAULT_MIX_CONFIG. It used to be hardcoded (+8) and had
      // already drifted from the config (+3): setChannelGainDb writes the Tone
      // node WITHOUT updating the config object, so the hardcoded base silently
      // won while the config still *reported* its own value — every probe agreed
      // with the config while the audio disagreed. Read the config; never retype it.
      mixRef.current?.setChannelGainDb('melody', v <= 0 ? -60 : MELODY_BASE_DB + 20 * Math.log10(v))
      orchestrRef.current?.setMelodyEnabled(v > 0)
    },
    setChordVolume: (v: number) => {
      setChordVolumeState(v)
      mixRef.current?.setChannelGainDb('chord', CHORD_BASE_DB + 20 * Math.log10(Math.max(0.001, v)))
      orchestrRef.current?.setChordEnabled(v > 0)
    },
    setTextureVolume: (v: number) => {
      setTextureVolumeState(v)
      textureVolumeRef.current = v
      orchestrRef.current?.setTextureVolumeMultiplier(v)
      orchestrRef.current?.setTextureEnabled(v > 0)
    },
    setMelodyFocusEnabled: (enabled: boolean) => {
      setMelodyFocusEnabledState(enabled)
      orchestrRef.current?.setMelodyOnly(enabled)
    },

    // Texture toggle
    textureEnabled,
    setTextureEnabled: (enabled: boolean) => {
      setTextureEnabledState(enabled)
      textureEnabledRef.current = enabled
      orchestrRef.current?.setTextureEnabled(enabled)
    },

    // Switches-not-modes toggles
    reactToVoiceEnabled,
    setReactToVoiceEnabled: (enabled: boolean) => {
      if (enabled && inputSource !== 'mic') {
        if (isRunningRef.current || startInFlightRef.current) {
          setError('React to Voice needs Mic input. Stop playback, switch to Mic, then start again.')
          return
        }
        void handleSetInputSource('mic')
        setMicMonitoringEnabled(true)
      } else if (enabled) {
        setMicMonitoringEnabled(true)
      }
      setError(null)
      setReactToVoiceEnabledState(enabled)
      reactToVoiceEnabledRef.current = enabled
      reactiveRef.current?.setEnabled(enabled)
      // This toggle used to stop ONLY the ReactiveBehaviorEngine's ducking. The
      // generators read physics.voiceActive directly and never consulted it, so
      // with "React to Voice" OFF the melody still thinned out and dropped its
      // velocity floor the moment the mic heard you — the switch half-worked.
      // Now it gates both, so OFF genuinely means the band plays through like a
      // produced beat.
      orchestrRef.current?.setVoiceReactive(enabled && someoneHeardRef.current)
    },
    csblActive,
    auditionCsbl: (source: string) => {
      const orchestr = orchestrRef.current
      if (!orchestr) return { ok: false, error: 'Start the Organism first' }
      const result = orchestr.auditionCsbl(source)
      setCsblActive(result.ok ? source : null)
      return result.ok ? { ok: true } : { ok: false, error: result.error }
    },
    clearCsbl: () => {
      orchestrRef.current?.clearCsbl()
      setCsblActive(null)
    },
    reimagine: () => orchestrRef.current?.reimagine() ?? null,
    reimagineSeat: (seat) => orchestrRef.current?.reimagineSeat(seat) ?? null,
    beatModeEnabled,
    setBeatModeEnabled: (enabled: boolean) => {
      setBeatModeEnabledState(enabled)
      beatModeEnabledRef.current = enabled
      orchestrRef.current?.setBeatModeEnabled(enabled)
    },
    songModeEnabled,
    setSongModeEnabled: (enabled: boolean) => {
      setSongModeEnabledState(enabled)
      songModeEnabledRef.current = enabled
      if (!enabled && featuredPerformanceRef.current !== 'none') {
        // A Full Song feature cannot remain truthful with the song arc off.
        featuredPerformanceRef.current = 'none'
        setFeaturedPerformanceState('none')
        orchestrRef.current?.setFeaturedPerformance('none')
      }
      orchestrRef.current?.setArrangementEnabled(enabled)
    },

    loopsModeEnabled,
    isLoopsLoading,
    setLoopsModeEnabled: (enabled: boolean) => loadLoops(enabled, currentPresetRef.current),
    playPackLoops: (loops) => {
      if (loops) void loadLoops(true, { loopPackId: loops.pack }, loops.rows)
      else if (loopsModeEnabledRef.current) void loadLoops(false, null)
    },

    // Hybrid: band leads, chosen rows run pack loops as beds. The quick
    // toggle flips texture → loop and keeps drums/bass/melody/chords live
    // (feedback rule: generators are THE fire source; loops = texture only).
    loopRowSources,
    setHybridModeEnabled: (enabled: boolean) =>
      loadLoops(enabled, currentPresetRef.current, enabled ? ['texture'] : undefined),
    setLoopRowSource: (row: 'drums' | 'bass' | 'melody' | 'chords' | 'texture', source: 'band' | 'loop') => {
      const ok = orchestrRef.current?.setRowSource(row, source) ?? false
      syncLoopRowSources()
      return ok
    },

    // Sample Leads: the band builds the beat AROUND the loop (its analyzed
    // key/chords/bounce feed the Conductor + song cell). Picks the first
    // musical loop row — chords, then melody, then texture, then bass.
    sampleLeadRow,
    setSampleLeads: (enabled: boolean) => {
      const o = orchestrRef.current
      if (!o) return false
      if (!enabled) {
        const ok = o.setSampleLead(null)
        syncLoopRowSources()
        return ok
      }
      const sources = o.getRowSources()
      const candidates = (['chords', 'melody', 'texture', 'bass'] as const)
        .filter(r => sources[r] === 'loop')
      let ok = false
      for (const r of candidates) {
        if (o.setSampleLead(r)) { ok = true; break }
      }
      syncLoopRowSources()
      return ok
    },

    // Instrument picker
    instrumentAssignments,
    setOrganismInstrument,
    featuredPerformance,
    setFeaturedPerformance,


    // Session sharing
    shareSession,
    isSharingSession,
    lastSharedPostUrl,

    isRunning,
    isStarting,
    isCapturing,
    error,

    // Ears system
    performerState,
    selfListenReport,

    // Natural Language Vibe Interpreter
    interpretVibe,
    vibeInterpretation,

    // Direct ref to the trigger detector so UI input handlers can pipe typed
    // text through the same pipeline that voice transcription uses.
    triggerDetectorRef,

    wowMoment,
    clearWowMomentLog,
  }), [
    lastSessionDNA,
    start, stop, captureSession, sendBeatToMix, downloadMidi,
    quickStart, swapPreset, startRealBeat, activePresetId, v2Status, setV2MasterGain,
    setMasterBrightness,
    aceHybridMode, setAceHybridMode, aceStemsLoading,
    countInStart, countInBeat,
    soundTriggerArmed, armSoundTrigger, disarmSoundTrigger,
    cadenceLockEnabled, cadenceSnapshot,
    callResponseEnabled, callResponsePhase,
    dropDetectorEnabled, lastDropIntensity,
    vibeMatchEnabled, currentVibe,
    lastReport, generateReport,
    inputSource, inputSourceRevision, handleSetInputSource, setListening, autoEnergy, micMonitoringEnabled,
    transcription, transcriptionEnabled,
    isRecording, startRecording, stopRecording,
    lastSavedSession, savedSessions, downloadSession,
    isProgressionLocked,
    lockChordProgression,
    unlockChordProgression,
    recordForBars,
    cancelTakeRecording,
    recordingBarsTotal,
    recordingBarsElapsed,
    latchMode, isPatternLocked,
    hatDensity, kickVelocity, drumsVolume, bassVolume, melodyVolume, chordVolume, textureVolume, melodyFocusEnabled, textureEnabled,
    reactToVoiceEnabled, songModeEnabled, beatModeEnabled, csblActive, loopsModeEnabled, isLoopsLoading,
    instrumentAssignments, setOrganismInstrument, featuredPerformance, setFeaturedPerformance,
    shareSession, isSharingSession, lastSharedPostUrl,
    isRunning, isStarting, isCapturing, error,
    performerState, selfListenReport,
    interpretVibe, vibeInterpretation,
    wowMoment, clearWowMomentLog,
  ])

  return (
    <OrganismContext.Provider value={value}>
      <OrganismPhysicsContext.Provider value={physicsValue}>
        {children}
      </OrganismPhysicsContext.Provider>
    </OrganismContext.Provider>
  )
}
