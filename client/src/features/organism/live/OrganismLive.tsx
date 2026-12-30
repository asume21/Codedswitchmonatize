import type { OctavePart } from '@shared/partOctaves'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { connectMidi, midiNoteName, useMidiDevices } from '@/lib/midi/midiInput'
import * as Tone from 'tone'
import { useAuth } from '@/contexts/AuthContext'
import { useToast } from '@/hooks/use-toast'
import { useStudioStore } from '@/stores/useStudioStore'
import { sendToProject } from '@/lib/projectInbox'
import { persistAudioUrl } from '@/lib/uploadAudio'
import { getConductor } from '../../../organism/conductor/Conductor'
import { OState } from '../../../organism/state/types'
import { subscribe, type PerfRole } from '../../../organism/performance/performanceStream'
import { bridgeOrganismToStore } from '../../../stores/organismToStudioBridge'
import { takeRunId } from '../../../lib/organismImport'
import { useOrganismSafe } from '../GlobalOrganismWrapper'
import { useOrganismPhysics } from '../OrganismContext'
import { LIVE_TOKENS } from './liveTokens'
import {
  MODE_CELLS,
  MODE_ORDER,
  NOTE_NAMES,
  SCALES,
  SCALE_LABELS,
  SECTION_CELLS,
  STYLE_OPTIONS,
  styleForFamily,
  chordLabel,
  createSafeEngineActions,
  meterDbToPercent,
  sectionIndex,
  stateCells,
  tapTempo,
  voiceLabel,
  type LiveScene,
  type ModeKey,
  type ScaleKey,
  type StyleOption,
} from './liveModel'
import {
  applyLiveSettings,
  getLiveSettings,
  chooseKey,
  useLiveSessionOwner,
  useLiveSetting,
  useLiveWake,
  useReplayBeat,
  setLiveLevel,
  setLiveMute,
  setLiveSolo,
  startNewTake,
  type LiveSettings,
} from './liveSession'
import { mixForProject } from './bandMix'
import { LiveVisualizer } from './LiveVisualizer'
import { LiveMicMonitor } from './LiveMicMonitor'
import { LiveMicSign } from './LiveMicSign'
import { nameForStore, useLiveScenes } from './sceneStore'
import { MicPicker } from '../../../components/studio/MicPicker'
import { LiveMixer } from './LiveMixer'
import { LiveTake, RecordClock } from './LiveTake'
import { LiveLowerBand } from './LiveLowerBand'
import { LiveArchitecture } from './LiveArchitecture'
import { LiveFiveFingers } from './LiveFiveFingers'
import { useFiveFingers } from './fiveFingers'

export interface OrganismLiveProps {
  startMode?: ModeKey
  showArchitecture?: boolean
}

const SLIDER_SETTLE_MS = 200

const headerToggle = (on: boolean): React.CSSProperties => ({
  minWidth: 120,
  padding: '14px 20px',
  border: 'none',
  borderLeft: LIVE_TOKENS.border,
  borderRadius: 0,
  background: on ? LIVE_TOKENS.ink : 'transparent',
  color: on ? LIVE_TOKENS.onFill : LIVE_TOKENS.ink,
  fontSize: 15,
  fontWeight: 600,
  textAlign: 'left',
})

export function OrganismLive({ startMode = 'heat', showArchitecture = true }: OrganismLiveProps) {
  const organism = useOrganismSafe()
  const { physicsState, organismState, meterReading } = useOrganismPhysics()
  const { subscription } = useAuth()
  const { toast } = useToast()

  const userId = subscription?.isAuthenticated && subscription?.userId ? subscription.userId : null
  useLiveSessionOwner(userId, startMode)
  const wake = useLiveWake()
  const { ready: canReplay, replay } = useReplayBeat()

  // Local UI & control state
  const [audience, setAudience] = useState(false)
  // Settings live in liveSession so they survive leaving MAKE
  const [mode, setMode] = useLiveSetting('mode')
  const [style, setStyle] = useLiveSetting('style')
  const [bpm, setBpm] = useLiveSetting('bpm')
  const [root, setRoot] = useLiveSetting('root')
  const [scale, setScale] = useLiveSetting('scale')
  const [swing, setSwing] = useLiveSetting('swing')
  const [density, setDensity] = useLiveSetting('density')
  const [noteLength, setNoteLength] = useLiveSetting('noteLength')
  const [octaves, setOctaves] = useLiveSetting('octaves')
  const [mutation, setMutation] = useLiveSetting('mutation')
  const [levels, setLevels] = useLiveSetting('levels')
  const [master, setMaster] = useLiveSetting('master')
  const [muted, setMuted] = useLiveSetting('muted')
  const [solo, setSolo] = useLiveSetting('solo')
  const [fx, setFx] = useLiveSetting('fx')
  const { scenes, save: saveScene, status: sceneStatus } = useLiveScenes(userId)
  const [activeScene, setActiveScene] = useLiveSetting('activeScene')
  const [midiOut, setMidiOut] = useState(false)
  const midiDevices = useMidiDevices()
  const lastMidiNote = midiDevices.lastNote
  const midiStatus = !midiDevices.supported ? 'This browser cannot use MIDI'
    : midiDevices.status === 'blocked' ? 'The browser is blocking MIDI'
    : !midiDevices.inputs.length && !midiDevices.outputs.length ? 'No MIDI connected'
    : `In: ${midiDevices.inputs.map((d) => d.name).join(', ') || 'none'} · Out: ${midiDevices.outputs[0]?.name ?? 'none'}${lastMidiNote === null ? '' : ` · ${midiNoteName(lastMidiNote)}`}`
  const [sendingToMix, setSendingToMix] = useState(false)

  const tapsRef = useRef<number[]>([])
  const midiOutPortRef = useRef<any>(null)
  const midiOutId = midiDevices.outputs[0]?.id
  useEffect(() => {
    midiOutPortRef.current = null
    if (midiOutId) void connectMidi().then((midi) => { midiOutPortRef.current = midi.outputs.get(midiOutId) ?? null })
  }, [midiOutId])

  const isRunning = Boolean(organism?.isRunning)

  // Follow tempo/style changes made elsewhere (transport bar, Astutely, CSBL).
  // While asleep the screen keeps its own values: Wake is what applies them.
  const studioBpm = useStudioStore((st) => st.bpm)
  const lastStudioBpmRef = useRef(studioBpm)
  useEffect(() => {
    const changed = lastStudioBpmRef.current !== studioBpm
    lastStudioBpmRef.current = studioBpm
    if ((changed || isRunning) && Number.isFinite(studioBpm)) {
      setBpm(Math.max(60, Math.min(180, Math.round(studioBpm))))
    }
  }, [studioBpm, isRunning, setBpm])

  useEffect(() => {
    const adopt = (id: unknown) => {
      setStyle((current) => styleForFamily(current, id) ?? current)
    }
    if (isRunning) adopt(organism?.orchestrator?.getMusicalState?.()?.subGenre)
    const onStyle = (e: Event) => adopt((e as CustomEvent).detail?.subGenre)
    window.addEventListener('organism:subgenre-change', onStyle)
    return () => window.removeEventListener('organism:subgenre-change', onStyle)
  }, [isRunning, organism?.orchestrator, setStyle])

  // Song Mode must be ON in Organism Live so the 5-cell Section strip advances (plan constraint)
  useEffect(() => {
    if (organism && !organism.songModeEnabled) {
      organism.setSongModeEnabled(true)
    }
  }, [organism])

  // A blocked mic or a failed start used to look like a dead button.
  const organismError = organism?.error ?? null
  useEffect(() => {
    if (organismError) toast({ title: 'Organism', description: organismError, variant: 'destructive' })
  }, [organismError, toast])

  // Preserve the "O" keyboard shortcut to toggle Wake / Sleep (ignored in inputs)
  useEffect(() => {
    if (!organism) return
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName?.toLowerCase()
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return
      if ((e.target as HTMLElement)?.isContentEditable) return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key === 'o' || e.key === 'O') {
        e.preventDefault()
        if (organism.isStarting) return
        if (organism.isRunning) organism.stop()
        else void wake()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [organism, wake])

  // Web MIDI Out: route scheduled melody (ch 1) & bass (ch 2) from performanceStream
  useEffect(() => {
    if (!midiOut) return
    return subscribe((note) => {
      const port = midiOutPortRef.current
      if (!port || note.midi == null) return
      if (note.role !== 'melody' && note.role !== 'bass') return
      const ch = note.role === 'melody' ? 0 : 1
      let nowAudio = 0
      try {
        nowAudio = Tone.now()
      } catch {
        nowAudio = 0
      }
      const delayMs = Math.max(0, (note.time - nowAudio) * 1000)
      const sendAt = performance.now() + delayMs
      const midiNote = Math.max(0, Math.min(127, Math.round(note.midi)))
      const midiVel = Math.max(1, Math.min(127, Math.round(note.vel * 127)))
      try {
        port.send([0x90 | ch, midiNote, midiVel], sendAt)
        port.send([0x80 | ch, midiNote, 0], sendAt + Math.max(30, note.dur * 1000))
      } catch {
        // Ignore disconnected MIDI port errors
      }
    })
  }, [midiOut])

  const safeEngine = useMemo(
    () =>
      createSafeEngineActions({
        orchestrator: organism?.orchestrator,
        mixEngine: organism?.mixEngine,
        physicsEngine: organism?.physicsEngine,
      }),
    [organism?.orchestrator, organism?.mixEngine, organism?.physicsEngine],
  )

  // Derived readouts
  const currentOState = isRunning ? (organismState?.current ?? OState.Awakening) : OState.Dormant
  const stateCellsList = useMemo(() => stateCells(currentOState, isRunning), [currentOState, isRunning])
  const currentStateLabel = stateCellsList.find((c) => c.tone === 'current')?.label ?? 'Dormant'

  const musicalState = organism?.orchestrator?.getMusicalState?.()
  const rawSection =
    currentOState === OState.Flow
      ? (organism?.orchestrator?.getCurrentSection?.() || musicalState?.section || 'intro')
      : 'none'
  const activeSecIdx = currentOState === OState.Flow ? sectionIndex(rawSection) : -1
  const secBarText =
    activeSecIdx >= 0
      ? `${((musicalState?.sectionBar ?? 0) % 8) + 1}/8`
      : ''

  const liveChord = useMemo(() => {
    if (!isRunning) return '—'
    const orchChord = organism?.orchestrator?.getCurrentChord?.()
    if (orchChord) return chordLabel(orchChord, root)
    try {
      return chordLabel(getConductor().currentChord(), root)
    } catch {
      return '—'
    }
  }, [isRunning, organism?.orchestrator, root, organismState])

  const micOn = organism?.inputSource === 'mic'
  const liveVoiceLabel = voiceLabel(micOn, Boolean(physicsState?.voiceActive))

  const metersPct: Record<PerfRole, number> = useMemo(() => {
    const ch = meterReading?.channels
    return {
      drum: meterDbToPercent(ch?.drum?.peakDb),
      bass: meterDbToPercent(ch?.bass?.peakDb),
      chord: meterDbToPercent(ch?.chord?.peakDb),
      melody: meterDbToPercent(ch?.melody?.peakDb),
      texture: meterDbToPercent(ch?.texture?.peakDb),
    }
  }, [meterReading])

  const masterMeterPct = meterDbToPercent(meterReading?.masterPeakDb)

  const physRows = useMemo(() => {
    const p = physicsState
    const entries: Array<[string, number]> = [
      ['Bounce', p?.bounce ?? 0],
      ['Swing', p?.swing ?? swing],
      ['Pocket', p?.pocket ?? 0],
      ['Presence', p?.presence ?? 0],
      ['Density', p?.density ?? 0],
    ]
    return entries.map(([label, val]) => {
      const clamped = Math.max(0, Math.min(1, Number.isFinite(val) ? val : 0))
      return {
        label,
        pct: Math.round(clamped * 100),
        val: clamped.toFixed(2),
      }
    })
  }, [physicsState, swing])

  // Handlers
  const handleToggleRun = useCallback(() => {
    if (!organism) return
    if (organism.isRunning) organism.stop()
    else void wake()
  }, [organism, wake])

  const handleToggleMic = useCallback(() => {
    if (!organism) return
    void organism.setListening(organism.inputSource !== 'mic')
  }, [organism])

  const handleToggleRecord = useCallback(() => {
    if (!organism) return
    if (organism.isRecording) {
      void organism.stopRecording()
    } else {
      // Wake first, or the recorder would start the band on random settings.
      void wake().then(() => organism.startRecording())
    }
  }, [organism, wake])

  // These sliders rebuild the band's parts, so a drag sends one change when it
  // stops, not one for every step on the way.
  const settling = useRef<Record<string, ReturnType<typeof setTimeout>>>({})
  const whenSettled = useCallback((key: string, apply: () => void) => {
    clearTimeout(settling.current[key])
    settling.current[key] = setTimeout(apply, SLIDER_SETTLE_MS)
  }, [])
  const cancelSettling = useCallback(() => Object.values(settling.current).forEach(clearTimeout), [])

  const handleBpmChange = useCallback(
    (nextBpm: number) => {
      const clamped = Math.max(60, Math.min(180, Math.round(nextBpm)))
      setBpm(clamped)
      setActiveScene(null)
      safeEngine.setBpm(clamped)
    },
    [safeEngine],
  )

  const handleTap = useCallback(() => {
    const res = tapTempo(tapsRef.current, performance.now())
    tapsRef.current = res.taps
    if (res.bpm !== null) {
      setBpm(res.bpm)
      setActiveScene(null)
      safeEngine.setBpm(res.bpm)
    }
  }, [safeEngine])

  const handleRootChange = useCallback(
    (nextRoot: number) => {
      setRoot(nextRoot)
      chooseKey('player')
      setActiveScene(null)
      safeEngine.setKeyScale(nextRoot, scale)
    },
    [safeEngine, scale],
  )

  const handleScaleChange = useCallback(
    (nextScale: ScaleKey) => {
      setScale(nextScale)
      setActiveScene(null)
      safeEngine.setKeyScale(root, nextScale)
    },
    [root, safeEngine],
  )

  const handleStyleChange = useCallback(
    (nextStyle: string) => {
      setStyle(nextStyle)
      setActiveScene(null)
      const opt = STYLE_OPTIONS.find((s) => s.id === nextStyle)
      if (opt) {
        setBpm(opt.defaultBpm)
        setScale(opt.scale)
        setSwing(opt.swing)
        safeEngine.setKeyScale(root, opt.scale)
        cancelSettling()
        safeEngine.setSwing(opt.swing)
        safeEngine.setStyle(nextStyle, opt.defaultBpm)
      } else {
        safeEngine.setStyle(nextStyle)
      }
      // Another type of beat is another song: it opens on its intro.
      safeEngine.fromTheTop()
    },
    [cancelSettling, root, safeEngine],
  )

  // A challenge round: the beat is lined up now, the tempo follows on the downbeat.
  const playFinger = useCallback(
    (next: StyleOption) => {
      setStyle(next.id)
      setScale(next.scale)
      setSwing(next.swing)
      setActiveScene(null)
      safeEngine.setKeyScale(root, next.scale)
      cancelSettling()
      safeEngine.setSwing(next.swing)
      safeEngine.setStyle(next.id)
    },
    [root, safeEngine],
  )

  const fiveFingers = useFiveFingers({
    isRunning,
    playStyle: playFinger,
    setTempo: handleBpmChange,
    wake,
    onFinished: () => toast({ title: 'You made it through Five Fingers of Death', description: 'The last beat keeps playing.' }),
  })

  // A mode re-tunes the beat that is playing. The style is the player's pick, and
  // only New take replaces the beat.
  const handleModeClick = useCallback(
    (nextMode: ModeKey) => {
      const spec = MODE_CELLS[nextMode]
      setMode(nextMode)
      setBpm(spec.bpm)
      setRoot(spec.root)
      chooseKey('once')
      setScale(spec.scale)
      setSwing(spec.swing)
      const nextFx = { ...fx, drive: spec.drive }
      setFx(nextFx)
      setActiveScene(null)

      safeEngine.setMode(nextMode)
      safeEngine.setBpm(spec.bpm)
      safeEngine.setKeyScale(spec.root, spec.scale)
      cancelSettling()
      safeEngine.setSwing(spec.swing)
      safeEngine.setFx(nextFx)
    },
    [cancelSettling, fx, safeEngine],
  )

  const handleNewTake = useCallback(() => { if (organism) startNewTake(organism) }, [organism])

  // At 0 a part only goes very quiet; silence is what Mute is for.
  const handleLevelChange = useCallback(
    (role: PerfRole, value01: number) => { if (organism) setLiveLevel(organism, role, value01) },
    [organism],
  )

  const handleMasterChange = useCallback(
    (value01: number) => {
      setMaster(value01)
      setActiveScene(null)
      safeEngine.setMasterLevel(value01)
    },
    [safeEngine],
  )

  const handleToggleMute = useCallback(
    (role: PerfRole) => { if (organism) setLiveMute(organism, role, !muted[role]) },
    [organism, muted],
  )

  const handleToggleSolo = useCallback(
    (role: PerfRole) => { if (organism) setLiveSolo(organism, solo === role ? null : role) },
    [organism, solo],
  )

  const handleSwingChange = useCallback(
    (v: number) => {
      setSwing(v)
      setActiveScene(null)
      whenSettled('swing', () => safeEngine.setSwing(v))
    },
    [safeEngine, whenSettled],
  )

  const handleDensityChange = useCallback(
    (v: number) => {
      setDensity(v)
      setActiveScene(null)
      whenSettled('density', () => safeEngine.setDensity(v))
    },
    [safeEngine, whenSettled],
  )

  const handleNoteLengthChange = useCallback(
    (v: number) => {
      setNoteLength(v)
      setActiveScene(null)
      whenSettled('noteLength', () => safeEngine.setNoteLength(v))
    },
    [safeEngine, whenSettled],
  )

  const handleOctaveChange = useCallback(
    (part: OctavePart, v: number) => {
      setOctaves((prev) => ({ ...prev, [part]: v }))
      setActiveScene(null)
      whenSettled(`octave-${part}`, () => safeEngine.setOctave(part, v))
    },
    [safeEngine, whenSettled],
  )

  const handleMutationChange = useCallback(
    (v: number) => {
      setMutation(v)
      setActiveScene(null)
      whenSettled('mutation', () => safeEngine.setMutationRate(v))
    },
    [safeEngine, whenSettled],
  )

  const handleFxChange = useCallback(
    (key: 'reverb' | 'delay' | 'drive' | 'cutoff', v: number) => {
      setFx((prev) => {
        const next = { ...prev, [key]: v }
        safeEngine.setFx(next)
        return next
      })
      setActiveScene(null)
    },
    [safeEngine],
  )

  const handleRecallScene = useCallback(
    (index: number) => {
      const sc = scenes[index]
      if (!sc) return
      const next: LiveSettings = {
        mode: sc.mode,
        style: sc.style,
        bpm: sc.bpm,
        root: sc.root,
        scale: sc.scale,
        swing: sc.swing,
        density: sc.density,
        noteLength: sc.noteLength,
        octaves: { ...sc.octaves },
        mutation: sc.mutation,
        levels: { ...sc.levels },
        master: sc.master,
        muted,
        solo,
        fx: { ...sc.fx },
        mix: getLiveSettings().mix,
        activeScene: index,
      }
      setMode(next.mode)
      setStyle(next.style)
      setBpm(next.bpm)
      setRoot(next.root)
      chooseKey('once')
      setScale(next.scale)
      setSwing(next.swing)
      setDensity(next.density)
      setNoteLength(next.noteLength)
      setOctaves(next.octaves)
      setMutation(next.mutation)
      setLevels(next.levels)
      setMaster(next.master)
      setFx(next.fx)
      setActiveScene(index)
      cancelSettling()
      if (organism) applyLiveSettings(organism, next)
    },
    [cancelSettling, muted, organism, scenes, solo],
  )

  const handleStoreScene = useCallback(
    (index: number) => {
      saveScene(index, {
        name: nameForStore(index, scenes[index].name, style),
        mode,
        style,
        bpm,
        root,
        scale,
        swing,
        density,
        noteLength,
        octaves: { ...octaves },
        mutation,
        levels: { ...levels },
        master,
        fx: { ...fx },
      })
      setActiveScene(index)
    },
    [bpm, density, fx, levels, master, mode, mutation, noteLength, octaves, root, saveScene, scale, scenes, style, swing],
  )

  const handleConnectMidi = useCallback(async () => {
    if (!organism) return
    organism.setInputSource('midi')
    await connectMidi().catch(() => {}) // the status line says what went wrong
  }, [organism])

  const handleSendBeatToMix = useCallback(async () => {
    if (!organism) return
    const sent = await organism.sendBeatToMix().catch(() => false)
    toast(sent
      ? { title: 'Beat sent to MIX', description: 'Open MIX to edit its drums, bass, chords and melody.' }
      : { title: 'No beat to send yet', description: 'Wake the band and let it play a few bars first.' })
  }, [organism, toast])

  const handleSendTakeToMix = useCallback(async () => {
    const session = organism?.lastSavedSession
    if (!organism || !session) return
    setSendingToMix(true)
    try {
      const runId = takeRunId(session.sessionId)
      const label = `Take ${new Date(session.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
      const parts = session.take && session.dna
        ? bridgeOrganismToStore(session.dna.generatorEvents, { runId, label, mix: mixForProject(getLiveSettings()) }, session.take)
        : null
      // The recordings start where Record was pressed, inside the parts' first bar.
      const startBar = parts && session.take ? (session.take.startStep - (parts.originStep ?? 0)) / 16 : 0
      const placement = { bpm: parts?.bpm ?? bpm, startBar, bars: (session.durationMs / 1000) * ((parts?.bpm ?? bpm) / 240) }
      if (session.beatBlob) {
        const tempBeatUrl = URL.createObjectURL(session.beatBlob)
        try {
          const beatUrl = await persistAudioUrl(tempBeatUrl, `${label}-beat`)
          sendToProject({
            kind: 'audio',
            trackId: `${runId}-beat`,
            name: `${label} — Beat`,
            audioUrl: beatUrl,
            ...placement,
            // The editable parts are the same beat; both at once would double it.
            muted: Boolean(parts),
            color: LIVE_TOKENS.accent,
            source: 'organism-live',
          })
        } finally {
          URL.revokeObjectURL(tempBeatUrl)
        }
      }
      if (session.vocalBlob) {
        const tempVocalUrl = URL.createObjectURL(session.vocalBlob)
        try {
          const vocalUrl = await persistAudioUrl(tempVocalUrl, `${label}-vocal`)
          sendToProject({
            kind: 'audio',
            trackId: `${runId}-vocal`,
            name: `${label} — Vocal`,
            audioUrl: vocalUrl,
            ...placement,
            color: LIVE_TOKENS.ink,
            source: 'organism-live',
          })
        } finally {
          URL.revokeObjectURL(tempVocalUrl)
        }
      }
      const sent = [session.vocalBlob && 'your voice', session.beatBlob && 'the beat recording', parts && 'the editable parts']
        .filter(Boolean).join(', ')
      toast({ title: 'Sent to MIX', description: `On their own tracks in MIX: ${sent}.` })
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      toast({
        title: 'Could not send take to MIX',
        description: /401|auth/i.test(msg) ? 'Sign in to save takes into your MIX project.' : msg,
        variant: 'destructive',
      })
    } finally {
      setSendingToMix(false)
    }
  }, [bpm, organism, toast])

  const handleShareSession = useCallback(async () => {
    if (!organism) return
    await organism.shareSession(`${MODE_CELLS[mode].label} · ${style} · ${bpm} BPM`)
  }, [bpm, mode, organism, style])

  const modeLabel = MODE_CELLS[mode]?.label ?? 'Heat'
  const sectionLabel = activeSecIdx >= 0 ? SECTION_CELLS[activeSecIdx] : '—'
  const isRecording = Boolean(organism?.isRecording)

  return (
    <div
      className="organism-live"
      data-testid="organism-live-surface"
      style={{
        colorScheme: 'dark',
        minHeight: '100vh',
        display: 'flex',
        flexDirection: 'column',
        fontFamily: LIVE_TOKENS.fontFamily,
        color: LIVE_TOKENS.ink,
        background: LIVE_TOKENS.ground,
      }}
    >
      {/* 1. Header bar */}
      <header
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'stretch',
          borderBottom: LIVE_TOKENS.border,
        }}
      >
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            gap: 2,
            padding: '14px 20px',
            borderRight: LIVE_TOKENS.border,
            minWidth: 180,
          }}
        >
          <div style={{ fontSize: 22, fontWeight: 800, letterSpacing: '-0.02em' }}>ORGANISM</div>
          <div style={{ fontSize: 12, color: LIVE_TOKENS.muted }}>Live system · CodedSwitch</div>
        </div>

        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            gap: 2,
            padding: '14px 20px',
            borderRight: LIVE_TOKENS.border,
            minWidth: 140,
          }}
        >
          <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.08em', color: LIVE_TOKENS.muted }}>
            STATE
          </div>
          <div style={{ fontSize: 16, fontWeight: 700 }}>{currentStateLabel}</div>
        </div>

        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            gap: 2,
            padding: '14px 20px',
            borderRight: LIVE_TOKENS.border,
            minWidth: 120,
          }}
        >
          <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.08em', color: LIVE_TOKENS.muted }}>
            CHORD
          </div>
          <div style={{ fontSize: 16, fontWeight: 700 }}>{liveChord}</div>
        </div>

        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            gap: 2,
            padding: '14px 20px',
            borderRight: LIVE_TOKENS.border,
            minWidth: 120,
          }}
        >
          <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.08em', color: LIVE_TOKENS.muted }}>
            VOICE
          </div>
          <div style={{ fontSize: 16, fontWeight: 700 }}>{liveVoiceLabel}</div>
        </div>

        <div style={{ flex: 1 }} />

        <div style={{ display: 'flex', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={handleToggleRun}
            style={{
              minWidth: 150,
              padding: '14px 20px',
              border: 'none',
              borderLeft: LIVE_TOKENS.border,
              borderRadius: 0,
              background: isRunning ? LIVE_TOKENS.ink : LIVE_TOKENS.accent,
              color: LIVE_TOKENS.onFill,
              fontSize: 15,
              fontWeight: 700,
              textAlign: 'left',
            }}
          >
            {isRunning ? 'Sleep' : 'Wake'}
          </button>

          {canReplay && (
            <button
              type="button"
              title={isRunning ? 'Play the beat before this one again, from the top' : 'Play your last beat again instead of a new one'}
              onClick={() => { cancelSettling(); void replay() }}
              style={headerToggle(false)}
            >
              {isRunning ? 'Previous beat' : 'Last beat'}
            </button>
          )}

          <button
            type="button"
            aria-pressed={micOn}
            title="The band hears your mic and plays along with you. You don't need it to record."
            onClick={handleToggleMic}
            style={{
              minWidth: 120,
              padding: '14px 20px',
              border: 'none',
              borderLeft: LIVE_TOKENS.border,
              borderRadius: 0,
              background: micOn ? LIVE_TOKENS.ink : 'transparent',
              color: micOn ? LIVE_TOKENS.onFill : LIVE_TOKENS.ink,
              fontSize: 15,
              fontWeight: 600,
              textAlign: 'left',
            }}
          >
            {micOn ? 'Band listening' : 'Band listens'}
          </button>

          <LiveMicMonitor
            style={headerToggle}
            onError={(description) => toast({ title: 'Microphone', description, variant: 'destructive' })}
          />

          <MicPicker
            disabled={isRecording}
            style={{ ...headerToggle(false), width: 170, textOverflow: 'ellipsis', cursor: 'pointer' }}
            onError={(description) => toast({ title: 'Microphone', description, variant: 'destructive' })}
          />

          <button
            type="button"
            aria-pressed={isRecording}
            onClick={handleToggleRecord}
            style={{
              minWidth: 120,
              padding: '14px 20px',
              border: 'none',
              borderLeft: LIVE_TOKENS.border,
              borderRadius: 0,
              background: isRecording ? LIVE_TOKENS.record : 'transparent',
              color: isRecording ? LIVE_TOKENS.onFill : LIVE_TOKENS.ink,
              fontSize: 15,
              fontWeight: 600,
              textAlign: 'left',
            }}
          >
            {isRecording ? <>Stop · <RecordClock /></> : 'Record'}
          </button>

          <button
            type="button"
            aria-pressed={Boolean(organism?.isPatternLocked)}
            disabled={!isRunning}
            title="Keep the drum pattern exactly as it is while everything else moves"
            onClick={() => organism?.toggleStoryMode()}
            style={{ ...headerToggle(Boolean(organism?.isPatternLocked)), opacity: isRunning ? 1 : 0.45 }}
          >
            {organism?.isPatternLocked ? 'Groove held' : 'Hold groove'}
          </button>

          <button
            type="button"
            title="Put this beat, or the last one you played, in MIX as tracks you can edit"
            onClick={() => void handleSendBeatToMix()}
            style={headerToggle(false)}
          >
            Beat to MIX
          </button>

          <button
            type="button"
            aria-pressed={audience}
            onClick={() => setAudience((prev) => !prev)}
            style={{
              minWidth: 140,
              padding: '14px 20px',
              border: 'none',
              borderLeft: LIVE_TOKENS.border,
              borderRadius: 0,
              background: audience ? LIVE_TOKENS.ink : 'transparent',
              color: audience ? LIVE_TOKENS.onFill : LIVE_TOKENS.ink,
              fontSize: 15,
              fontWeight: 600,
              textAlign: 'left',
            }}
          >
            {audience ? 'Performer view' : 'Audience view'}
          </button>
        </div>
      </header>

      {isRecording && <LiveMicSign mic={organism?.recordingMic ?? null} />}

      {organism?.lastSavedSession && !isRecording && (
        <LiveTake
          take={organism.lastSavedSession}
          sendingToMix={sendingToMix}
          sharing={Boolean(organism.isSharingSession)}
          sharedUrl={organism.lastSharedPostUrl ?? null}
          onBeforePlay={() => { if (organism.isRunning) organism.stop() }}
          onSendToMix={() => void handleSendTakeToMix()}
          onDownload={() => { if (organism.lastSavedSession) organism.downloadSession(organism.lastSavedSession) }}
          onDownloadMidi={() => { if (organism.lastSavedSession) organism.downloadSession({ ...organism.lastSavedSession, beatBlob: null, vocalBlob: null, lyrics: null }) }}
          onShare={() => void handleShareSession()}
          onError={(description) => toast({ title: 'Your take', description, variant: 'destructive' })}
        />
      )}

      {/* 2. Audience band (only in audience view) */}
      {audience && (
        <div
          data-testid="organism-live-audience-band"
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
            borderBottom: LIVE_TOKENS.border,
          }}
        >
          <div
            style={{
              padding: '28px 24px',
              borderRight: LIVE_TOKENS.border,
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div style={{ fontSize: 14, fontWeight: 600, letterSpacing: '0.08em', color: LIVE_TOKENS.muted }}>
              STATE
            </div>
            <div
              style={{
                fontSize: 'clamp(48px, 7vw, 104px)',
                fontWeight: 800,
                letterSpacing: '-0.04em',
                lineHeight: 0.9,
                color: LIVE_TOKENS.accent,
              }}
            >
              {currentStateLabel}
            </div>
          </div>

          <div
            style={{
              padding: '28px 24px',
              borderRight: LIVE_TOKENS.border,
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div style={{ fontSize: 14, fontWeight: 600, letterSpacing: '0.08em', color: LIVE_TOKENS.muted }}>
              SECTION
            </div>
            <div
              style={{
                fontSize: 'clamp(48px, 7vw, 104px)',
                fontWeight: 800,
                letterSpacing: '-0.04em',
                lineHeight: 0.9,
              }}
            >
              {sectionLabel}
            </div>
          </div>

          <div
            style={{
              padding: '28px 24px',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div style={{ fontSize: 14, fontWeight: 600, letterSpacing: '0.08em', color: LIVE_TOKENS.muted }}>
              MODE · BPM
            </div>
            <div
              style={{
                fontSize: 'clamp(48px, 7vw, 104px)',
                fontWeight: 800,
                letterSpacing: '-0.04em',
                lineHeight: 0.9,
              }}
            >
              {modeLabel} {bpm}
            </div>
          </div>
        </div>
      )}

      {/* 3. State strip */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
          borderBottom: LIVE_TOKENS.border,
        }}
      >
        {stateCellsList.map((c) => {
          const bg =
            c.tone === 'current'
              ? LIVE_TOKENS.accent
              : c.tone === 'passed'
                ? LIVE_TOKENS.track
                : 'transparent'
          const fg = c.tone === 'current' ? LIVE_TOKENS.onFill : LIVE_TOKENS.ink
          return (
            <div
              key={c.n}
              style={{
                padding: '12px 16px',
                borderRight: LIVE_TOKENS.border,
                background: bg,
                color: fg,
                display: 'flex',
                flexDirection: 'column',
                gap: 4,
              }}
            >
              <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.08em', opacity: 0.8 }}>
                0{c.n}
              </div>
              <div style={{ fontSize: 15, fontWeight: 700 }}>{c.label}</div>
            </div>
          )
        })}
      </div>

      {/* 4. Section strip */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(5, minmax(0, 1fr))',
          borderBottom: LIVE_TOKENS.border,
        }}
      >
        {SECTION_CELLS.map((label, idx) => {
          const active = idx === activeSecIdx
          return (
            <div
              key={label}
              style={{
                padding: '10px 16px',
                borderRight: LIVE_TOKENS.border,
                background: active ? LIVE_TOKENS.ink : 'transparent',
                color: active ? LIVE_TOKENS.onFill : LIVE_TOKENS.ink,
                display: 'flex',
                justifyContent: 'space-between',
                gap: 8,
                fontSize: 13,
                fontWeight: 600,
              }}
            >
              <span>{label}</span>
              <span style={{ fontWeight: 500 }}>{active ? secBarText : ''}</span>
            </div>
          )
        })}
      </div>

      <LiveFiveFingers
        view={fiveFingers.view}
        disabled={!organism || Boolean(organism.isStarting && !fiveFingers.view)}
        onStart={() => void fiveFingers.start()}
        onStop={fiveFingers.stop}
      />

      {/* 5. Main band: Visualizer + Right column */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 520px), 1fr))',
          borderBottom: LIVE_TOKENS.border,
        }}
      >
        <div style={{ borderRight: LIVE_TOKENS.border, minWidth: 0 }}>
          <LiveVisualizer running={isRunning} bpm={bpm} audience={audience} metersPct={metersPct} />
        </div>

        {!audience && (
          <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
            {/* Tempo / Clock */}
            <div
              style={{
                padding: '16px 20px',
                borderBottom: LIVE_TOKENS.border,
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 }}>
                <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.08em', color: LIVE_TOKENS.muted }}>
                  TEMPO / CLOCK
                </div>
                <button
                  type="button"
                  onClick={handleTap}
                  style={{
                    padding: '6px 12px',
                    border: LIVE_TOKENS.border,
                    borderRadius: 0,
                    background: 'transparent',
                    color: LIVE_TOKENS.ink,
                    fontSize: 12,
                    fontWeight: 600,
                    textAlign: 'left',
                  }}
                >
                  Tap
                </button>
              </div>
              <div style={{ fontSize: 56, fontWeight: 800, letterSpacing: '-0.04em', lineHeight: 0.9 }}>
                {bpm}
                <span style={{ fontSize: 16, fontWeight: 600, letterSpacing: 0, marginLeft: 6 }}>BPM</span>
              </div>
              <input
                type="range"
                aria-label="Tempo BPM"
                min={60}
                max={180}
                step={1}
                value={bpm}
                onChange={(e) => handleBpmChange(parseInt(e.target.value, 10))}
                style={{ width: '100%', accentColor: LIVE_TOKENS.accent }}
              />
            </div>

            {/* Key / Scale / Rap Style */}
            <div
              style={{
                padding: '16px 20px',
                borderBottom: LIVE_TOKENS.border,
                display: 'grid',
                // minmax(0, …): a long style name must not push the page wider than a phone
                gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1.2fr)',
                gap: 12,
              }}
            >
              <label
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                  fontSize: 11,
                  fontWeight: 600,
                  letterSpacing: '0.08em',
                  color: LIVE_TOKENS.muted,
                }}
              >
                KEY
                <select
                  aria-label="Key"
                  value={root}
                  onChange={(e) => handleRootChange(parseInt(e.target.value, 10))}
                  style={{
                    width: '100%',
                    padding: 8,
                    border: LIVE_TOKENS.border,
                    borderRadius: 0,
                    background: LIVE_TOKENS.ground,
                    color: LIVE_TOKENS.ink,
                    font: `600 14px ${LIVE_TOKENS.fontFamily}`,
                  }}
                >
                  {NOTE_NAMES.map((n, idx) => (
                    <option key={n} value={idx}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>

              <label
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                  fontSize: 11,
                  fontWeight: 600,
                  letterSpacing: '0.08em',
                  color: LIVE_TOKENS.muted,
                }}
              >
                SCALE
                <select
                  aria-label="Scale"
                  value={scale}
                  onChange={(e) => handleScaleChange(e.target.value as ScaleKey)}
                  style={{
                    width: '100%',
                    padding: 8,
                    border: LIVE_TOKENS.border,
                    borderRadius: 0,
                    background: LIVE_TOKENS.ground,
                    color: LIVE_TOKENS.ink,
                    font: `600 14px ${LIVE_TOKENS.fontFamily}`,
                  }}
                >
                  {(Object.keys(SCALES) as ScaleKey[]).map((k) => (
                    <option key={k} value={k}>
                      {SCALE_LABELS[k]}
                    </option>
                  ))}
                </select>
              </label>

              <label
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                  fontSize: 11,
                  fontWeight: 600,
                  letterSpacing: '0.08em',
                  color: LIVE_TOKENS.muted,
                }}
              >
                STYLE
                <select
                  aria-label="Style"
                  value={style}
                  onChange={(e) => handleStyleChange(e.target.value)}
                  style={{
                    width: '100%',
                    padding: 8,
                    border: LIVE_TOKENS.border,
                    borderRadius: 0,
                    background: LIVE_TOKENS.ground,
                    color: LIVE_TOKENS.ink,
                    font: `600 14px ${LIVE_TOKENS.fontFamily}`,
                  }}
                >
                  {STYLE_OPTIONS.map((st) => (
                    <option key={st.id} value={st.id}>
                      {st.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {/* Physics */}
            <div style={{ padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.08em', color: LIVE_TOKENS.muted }}>
                PHYSICS
              </div>
              {physRows.map((p) => (
                <div
                  key={p.label}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '72px 1fr 36px',
                    alignItems: 'center',
                    gap: 10,
                    fontSize: 13,
                  }}
                >
                  <span style={{ fontWeight: 600 }}>{p.label}</span>
                  <div style={{ height: 8, background: LIVE_TOKENS.track }}>
                    <div style={{ height: 8, width: `${p.pct}%`, background: LIVE_TOKENS.ink }} />
                  </div>
                  <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{p.val}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 6. Mode strip */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(5, minmax(0, 1fr))',
          borderBottom: LIVE_TOKENS.border,
        }}
      >
        {MODE_ORDER.map((k) => {
          const spec = MODE_CELLS[k]
          const selected = mode === k
          return (
            <button
              key={k}
              type="button"
              onClick={() => handleModeClick(k)}
              style={{
                padding: '16px 18px',
                border: 'none',
                borderRight: LIVE_TOKENS.border,
                borderRadius: 0,
                background: selected ? LIVE_TOKENS.accent : 'transparent',
                color: selected ? LIVE_TOKENS.onFill : LIVE_TOKENS.ink,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'flex-start',
                gap: 4,
                textAlign: 'left',
              }}
            >
              <span style={{ fontSize: 'clamp(18px, 2.4vw, 28px)', fontWeight: 800, letterSpacing: '-0.02em' }}>
                {spec.label}
              </span>
              <span style={{ fontSize: 12, fontWeight: 500 }}>{spec.sub}</span>
            </button>
          )
        })}
      </div>

      {/* 7. Mixer & 8. Lower band */}
      {!audience && (
        <>
          <LiveMixer
            levels={levels}
            master={master}
            muted={muted}
            solo={solo}
            metersPct={metersPct}
            masterMeterPct={masterMeterPct}
            instrumentAssignments={
              organism?.instrumentAssignments ?? { lead: null, bass: null, chord: null, texture: null }
            }
            onLevelChange={handleLevelChange}
            onMasterChange={handleMasterChange}
            onToggleMute={handleToggleMute}
            onToggleSolo={handleToggleSolo}
            onSelectInstrument={(role, id) => organism?.setOrganismInstrument?.(role, id)}
          />

          <LiveLowerBand
            swing={swing}
            density={density}
            noteLength={noteLength}
            octaves={octaves}
            mutation={mutation}
            running={isRunning}
            fx={fx}
            scenes={scenes}
            activeScene={activeScene}
            sceneStatus={sceneStatus}
            midiStatus={midiStatus}
            midiOut={midiOut}
            onNewTake={handleNewTake}
            onFromTheTop={() => safeEngine.fromTheTop()}
            onSwingChange={handleSwingChange}
            onDensityChange={handleDensityChange}
            onNoteLengthChange={handleNoteLengthChange}
            onOctaveChange={handleOctaveChange}
            onMutationChange={handleMutationChange}
            onFxChange={handleFxChange}
            onRecallScene={handleRecallScene}
            onStoreScene={handleStoreScene}
            onSaveScene={saveScene}
            onConnectMidi={handleConnectMidi}
            onToggleMidiOut={() => setMidiOut((prev) => !prev)}
          />
        </>
      )}

      {/* 9. Architecture */}
      {showArchitecture && !audience && <LiveArchitecture />}
    </div>
  )
}
