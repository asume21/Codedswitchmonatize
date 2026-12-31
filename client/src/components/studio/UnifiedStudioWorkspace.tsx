import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { useLocation } from 'wouter';
import { createPortal } from 'react-dom';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Slider } from '@/components/ui/slider';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { useStudioStore, type MusicalKey } from '@/stores/useStudioStore';
import {
  ChevronDown, ChevronRight, ChevronLeft, Maximize2, Minimize2, Music, Sliders, Piano, Layers, Mic, Mic2, FileText, Wand2, Upload, Cable, RefreshCw, Settings, Workflow, Wrench, Play, Pause, Square, Repeat, ArrowLeft, Home, BookOpen, X, Circle, ExternalLink, Download, Loader2
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useIsMobile } from '@/hooks/use-media-query';
import MobileStudioLayout from './MobileStudioLayout';
import { DesktopBridgeToggle } from './DesktopBridgeToggle';
const ProAudioGenerator = React.lazy(() => import('./ProAudioGenerator').then(m => ({ default: m.ProAudioGenerator })));
const LyricsFocusMode = React.lazy(() => import('./LyricsFocusMode'));
const ProjectManagerPanel = React.lazy(() => import('./ProjectManagerPanel'));
import { Resizable } from 'react-resizable';
const LyricLab = React.lazy(() => import('./LyricLab'));
const CodebeatStudio = React.lazy(() => import('./CodebeatStudio'));
import VerticalPianoRoll from './VerticalPianoRoll';
const ProfessionalMixer = React.lazy(() => import('./ProfessionalMixer'));
const SongUploader = React.lazy(() => import('./SongUploader'));
import WorkflowSelector from './WorkflowSelector';
import type { WorkflowPreset } from './WorkflowSelector';
import { useToast } from '@/hooks/use-toast';
import { useInstrumentOptional } from '@/contexts/InstrumentContext';
import { AVAILABLE_INSTRUMENTS } from './types/pianoRollTypes';
import { realisticAudio } from '@/lib/realisticAudio';
import { importOrganismBeat } from '@/lib/organismImport';
import { generalMidiFor, isKitId } from '@/lib/organismInstruments';
import { arrangementScheduler } from '@/lib/arrangementScheduler';
import { playEditorNote as playOrganismVoice, playEditorDrum as playOrganismDrum, drumForNote, drumKey } from '@/lib/editorInstrumentPlayer';
import { getAudioContext } from '@/lib/audioContext';
import { AudioPremixCache } from '@/lib/audioPremix';
import { duplicateTrackData } from '@/lib/trackClone';
import { loadProject, saveProjectToCloud } from '@/lib/projectManager';
import { useProjectInbox, sendToProject } from '@/lib/projectInbox';
import { bounceProjectAudio } from '@/lib/bounceProject';
import { audibleTracks, audioClipsOf } from '@/lib/renderProject';
const AudioAnalysisPanel = React.lazy(() => import('./AudioAnalysisPanel'));
const AudioToolsPage = React.lazy(() => import('./AudioToolsPage'));
import type { Note } from './types/pianoRollTypes';
import BeatLab from './BeatLab';
import { useRenderCounter } from '@/lib/perf/useRenderCounter';
import { DawArrangementView, type TimelineZoom } from './DawArrangementView';
const AIMasteringCard = React.lazy(() => import('./AIMasteringCard'));
const AIArrangementBuilder = React.lazy(() => import('./AIArrangementBuilder'));
const AIVocalMelody = React.lazy(() => import('./AIVocalMelody'));
const AIStemSeparation = React.lazy(() => import('./AIStemSeparation'));
const SpectrumAnalyzer = React.lazy(() => import('./SpectrumAnalyzer'));
const ReferenceTrackAB = React.lazy(() => import('./ReferenceTrackAB'));
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Package } from 'lucide-react';
import { useTransport } from '@/contexts/TransportContext';
import { useAuth } from '@/contexts/AuthContext';
import { saveAutosave, saveCheckpoints, saveUndoTimeline, studioBackupKeys, type StudioBackupKeys } from '@/lib/studioBackupStorage';
import { recordTrackEdits, useTracks, type StudioTrack } from '@/hooks/useTracks';
import { loadMixMaster, recordMasterEdits, useMixMaster } from '@/lib/mixMaster';
import type { MixMaster } from '@/lib/mixStrip';
import { createArrangementClip, createTrackPayload } from '@/types/studioTracks';
import { useNotePlayback } from '@/lib/useNotePlayback';
import { addEmptyClip, DEFAULT_GRID, GRID_SIZES, pasteClip, readGrid, trackAudioUrl, type Grid, type TrackEdit } from '@/lib/trackClips';
import { followGroup, groupOf, groupTracks, ungroupTracks } from '@/lib/trackGroups';
import {
  bounceTrack, clipTimeOf, editMarkerTime, editTrackTime, fadeTrack, flattenTrack, freezeTrack, isFrozen, normalizeTrack, readMarkers, reverseTrack, unfreezeTrack,
} from '@/lib/trackCommands';
import { readClickLevel, saveClickLevel, startMetronome } from '@/lib/metronome';
import { showKeyboardShortcuts } from './KeyboardShortcutsHelp';
import 'react-resizable/css/styles.css';
import { replayForMix } from '@/lib/mixEvents';
import { GUEST_CLIENT_STATE_OWNER, readClientStateOwner } from '@/lib/clientStateOwner';
import { needAccountTo } from '@/lib/accountGate';
import { loadLocalAudio, uploadLocalAudio, withLiveAudio } from '@/lib/localAudio';
import { uploadAudioBlob } from '@/lib/uploadAudio';
import { importAudioFiles } from '@/lib/importAudioFiles';
import { TunerModal } from './TunerModal';
import {
  isBlankProject, projectFingerprint, readAutosave, readCheckpoints, requestProjectInMix, takeRequestedProject, uniqueVersions,
} from '@/lib/projectRecovery';
import RecoveryDialog, { type RecoveryChoice } from './RecoveryDialog';
import { getTimelineRecorder, type RecorderState } from '@/lib/timelineRecorder';
import AudioDetector from './AudioDetector';
import AstutelyChatbot from '../ai/AstutelyChatbot';
import { astutelyToNotes, type AstutelyResult } from '@/lib/astutelyEngine';
import { Zap, Sparkles } from 'lucide-react';
import { professionalAudio } from '@/lib/professionalAudio';
const SampleBrowser = React.lazy(() => import('./SampleBrowser'));
const InspectorPanel = React.lazy(() => import('./InspectorPanel'));
const InstrumentLibrary = React.lazy(() => import('./InstrumentLibrary'));
import { WindowManagerProvider } from '@/contexts/WindowManagerContext';
import WindowLauncher from './WindowLauncher';
const StudioWindowRenderer = React.lazy(() => import('./StudioWindowRenderer'));
import UndoRedoControls from './UndoRedoControls';
import { StudioListenPanel } from './StudioListenPanel';
import { giveFile } from '@/lib/giveFile';

function TabLoadingFallback() {
  return (
    <div className="flex items-center justify-center h-64 text-cyan-300/60">
      <div className="text-center">
        <div className="w-6 h-6 mx-auto mb-2 border-2 border-cyan-500/20 border-t-cyan-400 rounded-full animate-spin" />
        <p className="text-[10px] font-bold uppercase tracking-widest">Loading...</p>
      </div>
    </div>
  );
}

/** What a workflow opens. It is applied once, when it is picked. */
interface WorkflowConfig {
  activeView: 'arrangement' | 'piano-roll' | 'mixer' | 'ai-studio' | 'lyrics' | 'song-uploader' | 'code-to-music' | 'audio-tools' | 'beat-lab';
  assistant?: boolean;
  generate?: boolean;
  lyricsFocus?: boolean;
  instruments?: boolean;
  fullScreen?: boolean;
  description: string;
}

const DEFAULT_TRACK_HEIGHT = 180;
const STUDIO_AUTOSAVE_INTERVAL_MS = 30000;
const STUDIO_AUTOSAVE_SETTLE_MS = 1000;
/** Whose project MIX already opened since the page loaded. Coming back from another tab must not ask again. */
let projectOpenedFor: string | null = null;
/** The tracks as they were when MIX was last left, and whose undo history they belong to. */
let leftTracks: { key: string; tracks: StudioTrack[] } | null = null;
const STUDIO_MAX_CHECKPOINTS = 10;
const STUDIO_MAX_UNDO_ENTRIES = 100;
/** The same control moved again within this long is still the same drag. */
const SAME_DRAG_MS = 700;

interface SessionSettings {
  bpm: number;
  key: string;
}

// Workflow Configuration Profiles
const WORKFLOW_CONFIGS: Record<WorkflowPreset['id'], WorkflowConfig> = {
  'song-analyzer': { activeView: 'song-uploader', description: 'Upload a song to find its BPM, key and structure.' },
  'mixing': { activeView: 'mixer', description: 'The mixer: levels, effects and master for every track.' },
  'ai': { activeView: 'ai-studio', description: 'The AI tools, all in one place.' },
  'composition': { activeView: 'piano-roll', instruments: true, description: 'The piano roll, with the instruments beside it.' },
  'pro-beatmaker': { activeView: 'beat-lab', description: 'Drums, bass and loops.' },
  'immersive': { activeView: 'arrangement', fullScreen: true, description: 'The timeline, full screen. Press F11 to leave.' },
  'beginner': { activeView: 'arrangement', assistant: true, description: 'The timeline, with Astutely open. Ask it how to do anything.' },
  'lyrics-focus': { activeView: 'lyrics', lyricsFocus: true, description: 'Just the words, on a page of their own.' },
  'ai-song-production': { activeView: 'arrangement', generate: true, description: 'Describe a beat, then build your song on it.' },
  'hybrid-workflow': { activeView: 'arrangement', assistant: true, instruments: true, description: 'The timeline, with the instruments and Astutely beside it.' },
};

type AstutelyTrackType = 'drums' | 'bass' | 'chords' | 'melody';

const ASTUTELY_NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

const dbToLinear = (db: number) => Math.pow(10, db / 20);
const linearToDb = (linear: number) => Math.max(-60, 20 * Math.log10(Math.max(linear, 0.0001)));

const clampTimelineVolume = (value?: number) => {
  if (typeof value !== 'number' || Number.isNaN(value)) return 0.8;
  return Math.min(1, Math.max(0, value));
};

const getKindSendDefaults = (kind?: string) => {
  switch ((kind || '').toLowerCase()) {
    case 'vocal':
      return { hall: -14, delay: -12 };
    case 'drums':
      return { hall: -18, delay: -24 };
    case 'bass':
      return { hall: -24, delay: -40 };
    case 'synth':
    case 'keys':
      return { hall: -16, delay: -18 };
    case 'guitar':
      return { hall: -18, delay: -16 };
    case 'fx':
      return { hall: -12, delay: -12 };
    default:
      return { hall: -20, delay: -22 };
  }
};

const ASTUTELY_DRUM_PITCH_MAP: Record<number, 'kick' | 'snare' | 'hihat' | 'perc'> = {
  36: 'kick',
  38: 'snare',
  42: 'hihat',
  46: 'perc'
};

const ASTUTELY_TRACK_CONFIG: Record<AstutelyTrackType, {
  id: string;
  name: string;
  color: string;
  instrument: string;
  kind: StudioTrack['kind'];
  type: StudioTrack['type'];
  priority: number;
}> = {
  drums: {
    id: 'track-astutely-drums',
    name: 'Astutely Drums',
    color: 'bg-pink-500',
    instrument: 'drums',
    kind: 'beat',
    type: 'beat',
    priority: 4
  },
  bass: {
    id: 'track-astutely-bass',
    name: 'Astutely Bass',
    color: 'bg-green-500',
    instrument: 'bass-electric',
    kind: 'midi',
    type: 'midi',
    priority: 3
  },
  chords: {
    id: 'track-astutely-chords',
    name: 'Astutely Chords',
    color: 'bg-purple-500',
    instrument: 'piano',
    kind: 'midi',
    type: 'midi',
    priority: 2
  },
  melody: {
    id: 'track-astutely-melody',
    name: 'Astutely Melody',
    color: 'bg-blue-500',
    instrument: 'synth',
    kind: 'midi',
    type: 'midi',
    priority: 1
  }
};

function midiToNoteData(midi: number) {
  const pitch = Number.isFinite(midi) ? midi : 60;
  const octave = Math.floor(pitch / 12) - 1;
  const noteIndex = ((pitch % 12) + 12) % 12;
  return {
    note: ASTUTELY_NOTE_NAMES[noteIndex],
    octave
  };
}

function convertAstutelyNotes(notes: ReturnType<typeof astutelyToNotes>) {
  const grouped: Record<AstutelyTrackType, Note[]> = {
    drums: [],
    bass: [],
    chords: [],
    melody: []
  };

  notes.forEach((n) => {
    const trackType = (n.trackType ?? 'melody') as AstutelyTrackType;
    const { note, octave } = midiToNoteData(n.pitch ?? 60);
    grouped[trackType].push({
      id: `astutely-${trackType}-${n.id || `${Date.now()}-${Math.random()}`}`,
      note,
      octave,
      step: n.startStep || 0,
      length: Math.max(1, n.duration || 1),
      velocity: n.velocity || 100,
      drumType: trackType === 'drums' ? (ASTUTELY_DRUM_PITCH_MAP[n.pitch ?? 36] || 'perc') : undefined
    });
  });

  return grouped;
}

function getAstutelyBars(grouped: ReturnType<typeof convertAstutelyNotes>) {
  let maxStep = 0;
  (Object.keys(grouped) as AstutelyTrackType[]).forEach((type) => {
    grouped[type].forEach((n) => {
      const endStep = (n.step ?? 0) + (n.length ?? 1);
      if (endStep > maxStep) maxStep = endStep;
    });
  });
  return Math.max(1, Math.ceil((maxStep + 1) / 16)); // 16 steps per bar
}

function buildAstutelyTrack(
  existing: StudioTrack | undefined,
  config: (typeof ASTUTELY_TRACK_CONFIG)[AstutelyTrackType],
  notes: Note[],
  bpm: number,
  lengthBars: number
): StudioTrack {
  const base: StudioTrack = existing || {
    id: config.id,
    name: config.name,
    kind: config.kind,
    type: config.type,
    instrument: config.instrument,
    notes: [],
    audioUrl: undefined,
    source: 'astutely',
    color: config.color,
    volume: 0.8,
    pan: 0,
    muted: false,
    solo: false,
    lengthBars,
    startBar: 0,
    bpm,
    data: {},
    sendA: -60,
    sendB: -60,
    payload: createTrackPayload({
      type: config.type,
      instrument: config.instrument,
      notes: [],
      source: 'astutely',
      bpm
    })
  };

  return {
    ...base,
    notes,
    lengthBars,
    bpm,
    payload: {
      ...(base.payload ?? createTrackPayload({ type: config.type })),
      instrument: config.instrument,
      notes,
      source: 'astutely',
      bpm
    }
  };
}

function mergeAstutelyTracks(
  currentTracks: StudioTrack[],
  groupedNotes: ReturnType<typeof convertAstutelyNotes>,
  bpm: number
) {
  let next = [...currentTracks];
  const totalBars = getAstutelyBars(groupedNotes);

  (Object.keys(ASTUTELY_TRACK_CONFIG) as AstutelyTrackType[]).forEach((type) => {
    const noteSet = groupedNotes[type];
    if (!noteSet.length) return;
    const config = ASTUTELY_TRACK_CONFIG[type];
    const existingIndex = next.findIndex((track) => track.id === config.id);
    const existing = existingIndex !== -1 ? next[existingIndex] : undefined;
    const updated = buildAstutelyTrack(existing, config, noteSet, bpm, totalBars);
    if (existingIndex !== -1) {
      next[existingIndex] = updated;
    } else {
      next = [...next, updated];
    }
  });

  return { tracks: next, totalBars };
}

function chooseAstutelyFocusTrack(groupedNotes: ReturnType<typeof convertAstutelyNotes>) {
  let chosen: string | null = null;
  (Object.keys(ASTUTELY_TRACK_CONFIG) as AstutelyTrackType[])
    .sort((a, b) => ASTUTELY_TRACK_CONFIG[a].priority - ASTUTELY_TRACK_CONFIG[b].priority)
    .forEach((type) => {
      if (chosen) return;
      if (groupedNotes[type].length > 0) {
        chosen = ASTUTELY_TRACK_CONFIG[type].id;
      }
    });
  return chosen;
}

export default function UnifiedStudioWorkspace() {
  useRenderCounter('UnifiedStudioWorkspace');
  const isMobile = useIsMobile();
  const [, navigate] = useLocation();
  const currentKey = useStudioStore((s) => s.key);
  const { toast } = useToast();
  const { subscription } = useAuth();
  const backupOwnerId = subscription?.userId ?? GUEST_CLIENT_STATE_OWNER;
  const backupKeys = useMemo(() => studioBackupKeys(backupOwnerId), [backupOwnerId]);
  const [undoTimelineLoadedKey, setUndoTimelineLoadedKey] = useState<string | null>(null);
  // Nothing is saved, and nothing arrives, until the project on screen is the right one.
  const [autosaveRecoveryReadyKey, setAutosaveRecoveryReadyKey] = useState<string | null>(null);
  const projectReady = autosaveRecoveryReadyKey === backupKeys.autosave;
  const [recovery, setRecovery] = useState<{ versions: RecoveryChoice[]; starting: boolean } | null>(null);
  const {
    tempo,
    setTempo: setTransportTempo,
    isPlaying: transportPlaying,
    play: startTransport,
    pause: pauseTransport,
    stop: stopTransport,
    loop,
    setLoop,
    seek,
    isRecordArmed,
    toggleRecordArm,
  } = useTransport();
  // Playhead: direct store subscription. Note this still re-renders this file on
  // every RAF tick because Bar/Beat displays inline below read `position`. A follow-up
  // improvement would extract those into a small subcomponent that owns the subscription.
  const position = useStudioStore((s) => s.position);
  const {
    tracks,
    addTrack: addTrackToStore,
    addAndSaveTrack,
    writeTrack: updateTrackInStore,
    removeTrack: removeTrackFromStore,
    orderTracks,
    loadTracks,
    isLoading: tracksLoading,
    isSynced: tracksSynced,
  } = useTracks();

  const tracksRef = useRef<StudioTrack[]>(tracks as StudioTrack[]);
  useEffect(() => {
    tracksRef.current = tracks as StudioTrack[];
  }, [tracks]);

  /** Changes that share a gesture (one drag, one take) are one undo step. */
  const lastGestureRef = useRef<string | undefined>(undefined);
  const setTracks = useCallback((next: StudioTrack[] | ((prev: StudioTrack[]) => StudioTrack[]), gesture?: string) => {
    const currentTracks = tracksRef.current;
    let nextTracks: StudioTrack[];
    if (typeof next === 'function') {
      nextTracks = (next as (prev: StudioTrack[]) => StudioTrack[])(currentTracks);
    } else {
      nextTracks = next;
    }
    tracksRef.current = nextTracks;

    const sameGesture = gesture !== undefined && gesture === lastGestureRef.current;
    lastGestureRef.current = isRestoringTracksRef.current ? undefined : gesture;
    if (isRestoringTracksRef.current) {
      isRestoringTracksRef.current = false;
    } else if (!sameGesture) {
      setTrackHistory((prev) => [...prev, currentTracks].slice(-STUDIO_MAX_UNDO_ENTRIES));
      setTrackFuture([]);
    }

    const nextIds = new Set(nextTracks.map((t) => t.id));

    currentTracks.forEach((track) => {
      if (!nextIds.has(track.id)) {
        removeTrackFromStore(track.id);
      }
    });

    nextTracks.forEach((track) => {
      if (currentTracks.includes(track)) return; // untouched
      const payload = {
        ...(track as any).payload,
        type: track.type ?? 'midi',
        instrument: track.instrument,
        notes: track.notes,
        audioUrl: track.audioUrl,
        volume: track.volume ?? 0.8,
        pan: track.pan ?? 0,
        data: track.data,
        sendA: track.sendA ?? -60,
        sendB: track.sendB ?? -60,
        sendLevels: track.sendLevels ?? {},
        color: track.color,
      };

      if (currentTracks.some((existing) => existing.id === track.id)) {
        updateTrackInStore(track.id, {
          name: track.name,
          muted: track.muted,
          solo: track.solo,
          payload,
          type: track.type,
          instrument: track.instrument,
          notes: track.notes,
          audioUrl: track.audioUrl,
          volume: track.volume,
          pan: track.pan,
          // Undoing the first cut puts the clips back to none.
          clips: track.clips,
          startBar: track.startBar,
          lengthBars: track.lengthBars,
          // Spelled out even when empty: undo has to be able to clear them.
          automation: track.automation ?? {},
          lowEq: track.lowEq ?? 0,
          lowMidEq: track.lowMidEq ?? 0,
          highMidEq: track.highMidEq ?? 0,
          highEq: track.highEq ?? 0,
          duck: track.duck ?? null,
        });
      } else {
        addTrackToStore({
          id: track.id,
          name: track.name,
          type: (track.type ?? 'midi') as any,
          instrument: track.instrument,
          notes: track.notes,
          audioUrl: track.audioUrl,
          muted: track.muted,
          solo: track.solo,
          volume: track.volume ?? 0.8,
          pan: track.pan ?? 0,
          lengthBars: (track as any).lengthBars ?? 4,
          startBar: (track as any).startBar ?? 0,
          bpm: track.bpm,
          data: track.data,
          clips: track.clips,
          automation: track.automation,
          lowEq: track.lowEq,
          lowMidEq: track.lowMidEq,
          highMidEq: track.highMidEq,
          highEq: track.highEq,
          duck: track.duck,
          payload,
        });
      }
    });

    const kept = currentTracks.filter((t) => nextIds.has(t.id));
    const inStore = [...kept, ...nextTracks.filter((t) => !kept.some((k) => k.id === t.id))];
    if (nextTracks.some((t, i) => t.id !== inStore[i].id)) orderTracks(nextTracks.map((t) => t.id));
  }, [addTrackToStore, updateTrackInStore, removeTrackFromStore, orderTracks]);

  // Faders, mutes, automation, names: one drag of one control is one undo step.
  const lastEditRef = useRef({ what: '', at: 0, n: 0 });
  /** The master controls as they were when each undo step was left. */
  const masterAtRef = useRef(new WeakMap<StudioTrack[], MixMaster>());
  useEffect(() => {
    const editNumber = (what: string) => {
      const last = lastEditRef.current;
      const now = Date.now();
      const n = what === last.what && now - last.at < SAME_DRAG_MS ? last.n : last.n + 1;
      lastEditRef.current = { what, at: now, n };
      return n;
    };
    recordMasterEdits((what) => {
      const before = tracksRef.current;
      const n = editNumber(`master:${what}`);
      if (lastGestureRef.current !== `edit-${n}`) masterAtRef.current.set(before, useMixMaster.getState());
      setTracks((prev) => [...prev], `edit-${n}`);
    });
    recordTrackEdits((id, updates) => {
      const n = editNumber(`${id}:${Object.keys(updates).sort().join()}`);
      setTracks((prev) => followGroup(prev, id, updates).map((t) => (t.id !== id ? t : {
        ...t, ...updates, ...(updates.payload ? { payload: { ...t.payload, ...updates.payload } } : {}),
      })), `edit-${n}`);
    });
    return () => { recordTrackEdits(null); recordMasterEdits(null); };
  }, [setTracks]);

  const timelineAudioRefs = useRef<Map<string, HTMLAudioElement>>(new Map());
  const timelinePremixCacheRef = useRef(new AudioPremixCache());
  const [timelinePlayingTrack, setTimelinePlayingTrack] = useState<string | null>(null);
  const timelinePlayingTrackRef = useRef<string | null>(null);
  const [channelMeters, setChannelMeters] = useState<Record<string, { peak: number; rms: number }>>({});
  const [activeView, setActiveViewRaw] = useState<'arrangement' | 'piano-roll' | 'mixer' | 'ai-studio' | 'lyrics' | 'song-uploader' | 'code-to-music' | 'audio-tools' | 'beat-lab'>(() => {
    const valid = ['arrangement','piano-roll','mixer','ai-studio','lyrics','song-uploader','code-to-music','audio-tools','beat-lab'];
    const params = new URLSearchParams(window.location.search);
    // ?popout=view — used when the user pops a tab out into its own window
    const popout = params.get('popout');
    if (popout && valid.includes(popout)) return popout as any;
    // ?tab=view — deep-link into a specific studio tab (beats sessionStorage)
    const tab = params.get('tab');
    if (tab && valid.includes(tab)) return tab as any;
    const saved = sessionStorage.getItem('studio:activeView');
    return (saved && valid.includes(saved) ? saved : 'arrangement') as any;
  });
  const setActiveView = useCallback((v: 'arrangement' | 'piano-roll' | 'mixer' | 'ai-studio' | 'lyrics' | 'song-uploader' | 'code-to-music' | 'audio-tools' | 'beat-lab') => {
    sessionStorage.setItem('studio:activeView', v);
    // Sync URL so refresh/back-button/deep-link all work. Skip in popout mode — that's a separate-window concept.
    const url = new URL(window.location.href);
    if (!url.searchParams.get('popout')) {
      url.searchParams.set('tab', v);
      window.history.replaceState({}, '', url.toString());
    }
    setActiveViewRaw(v);
  }, []);
  const [selectedTrack, setSelectedTrack] = useState<string | null>(null);
  const [showAstutely, setShowAstutely] = useState(false);
  const [showAIArrange, setShowAIArrange] = useState(false);
  const [showMusicGen, setShowMusicGen] = useState(false);
  const [showLyricsFocus, setShowLyricsFocus] = useState(false);
  const [pianoRollExpanded, setPianoRollExpanded] = useState(false);
  const [lyricsExpanded, setLyricsExpanded] = useState(false);
  const [mixerExpanded, setMixerExpanded] = useState(false);
  const [timelineExpanded, setTimelineExpanded] = useState(true);
  const [instrumentsExpanded, setInstrumentsExpanded] = useState(false);
  const [showSampleBrowser, setShowSampleBrowser] = useState(false);
  const [showInspector, setShowInspector] = useState(false);
  const [showAudioDetector, setShowAudioDetector] = useState(false);

  // Timeline Recorder
  const [recorderState, setRecorderState] = useState<RecorderState>(() => getTimelineRecorder().getState());
  useEffect(() => {
    return getTimelineRecorder().subscribe(setRecorderState);
  }, []);
  const [showTuner, setShowTuner] = useState(false);
  const [tunerFreq, setTunerFreq] = useState(440);
  const [showMetronomeSettings, setShowMetronomeSettings] = useState(false);
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const menuBarRef = useRef<HTMLDivElement>(null);

  // Close menu on click outside
  useEffect(() => {
    if (!openMenu) return;
    const handler = (e: MouseEvent) => {
      if (menuBarRef.current && !menuBarRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [openMenu]);

  // Helper: wrap a menu-item click so it fires the action then closes the menu
  const menuAction = (fn: () => void) => () => { fn(); setOpenMenu(null); };

  const [snapToGridEnabled, setSnapToGridEnabled] = useState(true);
  const [grid, setGrid] = useState<Grid>(DEFAULT_GRID);
  const [showGridDialog, setShowGridDialog] = useState(false);
  const [groupDraft, setGroupDraft] = useState<{ name: string; ids: string[] } | null>(null);
  const [metronomeEnabled, setMetronomeEnabled] = useState(false);
  const [clickLevel, setClickLevel] = useState(readClickLevel);
  const clickLevelRef = useRef(clickLevel);
  clickLevelRef.current = clickLevel;
  useEffect(() => (metronomeEnabled ? startMetronome(() => clickLevelRef.current) : undefined), [metronomeEnabled]);
  const [beatLabTab, setBeatLabTab] = useState<'pro' | 'bass-studio' | 'loop-library' | 'pack-generator'>('pro');
  // Desktop menu bar (File/Edit/View/…) is tucked behind a ☰ button by default so
  // MIX reads as a surface, not a DAW. Power users click ☰ to reveal it.
  const [menuBarExpanded, setMenuBarExpanded] = useState(false);
  const [pianoRollTool, setPianoRollTool] = useState<'select' | 'draw' | 'erase'>('draw');
  const timelineZoomRef = useRef<TimelineZoom | null>(null);
  const [trackListWidth, setTrackListWidth] = useState(200);
  const [trackHeights, setTrackHeights] = useState<Record<string, number>>({});
  const [playheadPosition, setPlayheadPosition] = useState(0);

  // Sync playheadPosition with transport position so the Piano Roll
  // receives real-time position updates and can trigger note playback
  useEffect(() => {
    setPlayheadPosition(position);
  }, [position]);
  const audioContextRef = useRef<AudioContext | null>(null);
  const trackListRef = useRef<HTMLDivElement>(null);

  // Track control helpers
  const toggleTrackMute = useCallback((trackId: string) => {
    setTracks(prev => prev.map(t => t.id === trackId ? { ...t, muted: !t.muted } : t));
  }, [setTracks]);

  const toggleTrackSolo = useCallback((trackId: string) => {
    setTracks(prev => prev.map(t => t.id === trackId ? { ...t, solo: !t.solo } : t));
  }, [setTracks]);

  const toggleTrackSend = useCallback((trackId: string, send: string) => {
    setTracks(prev => prev.map(t => {
      if (t.id !== trackId) return t;
      const sends = (t.data as any)?.sends || {};
      const currentDb = sends[send] ?? -60;
      const newDb = currentDb > -50 ? -60 : 0;
      return { ...t, data: { ...(t.data ?? {}), sends: { ...sends, [send]: newDb } } };
    }));
  }, [setTracks]);

  const getTrackSendDb = useCallback((track: StudioTrack, send: string): number => {
    const sends = (track.data as any)?.sends;
    if (!sends) return -60;
    return sends[send] ?? -60;
  }, []);

  const formatMeterDb = (value: number | undefined): string => {
    if (value == null || value <= 0) return '-∞ dB';
    const db = 20 * Math.log10(value);
    if (!Number.isFinite(db) || db < -60) return '-∞ dB';
    return `${db.toFixed(1)} dB`;
  };

  const handleTimelineTrackPlay = (trackId: string) => {
    // If already playing this track, stop it
    if (timelinePlayingTrackRef.current === trackId) {
      const existing = timelineAudioRefs.current.get(trackId);
      if (existing) {
        existing.pause();
        existing.currentTime = 0;
      }
      setTimelinePlayingTrack(null);
      timelinePlayingTrackRef.current = null;
      return;
    }

    // Stop any currently playing track first
    stopTimelineAudio();

    const track = tracks.find(t => t.id === trackId);
    if (!track) return;

    const audioUrl = (track.payload as any)?.audioUrl || (track.data as any)?.audioUrl;
    if (!audioUrl) {
      // For MIDI tracks, start transport playback instead
      if (track.type === 'midi' && track.notes?.length > 0) {
        startTransport();
        setTimelinePlayingTrack(trackId);
        timelinePlayingTrackRef.current = trackId;
        toast({ title: 'Playing', description: `${track.name} via Piano Roll` });
        return;
      }
      toast({ title: 'No Audio', description: `${track.name} has no audio to play`, variant: 'destructive' });
      return;
    }

    let audio = timelineAudioRefs.current.get(trackId);
    if (!audio) {
      audio = new Audio();
      audio.crossOrigin = 'anonymous';
      audio.src = audioUrl;
      timelineAudioRefs.current.set(trackId, audio);
    }

    audio.volume = Math.min(1, Math.max(0, track.volume ?? 0.8));
    audio.currentTime = 0;
    audio.onended = () => {
      setTimelinePlayingTrack(null);
      timelinePlayingTrackRef.current = null;
    };

    audio.play().then(() => {
      setTimelinePlayingTrack(trackId);
      timelinePlayingTrackRef.current = trackId;
    }).catch(err => {
      toast({ title: 'Playback Error', description: String(err), variant: 'destructive' });
    });
  };

  const stopTimelineAudio = () => {
    timelineAudioRefs.current.forEach((audio) => {
      try {
        audio.pause();
        audio.currentTime = 0;
      } catch { /* ignore */ }
    });
    setTimelinePlayingTrack(null);
    timelinePlayingTrackRef.current = null;
  };

  const handleAstutelyResult = useCallback((result: AstutelyResult) => {
    const notes = astutelyToNotes(result);

    if (result.bpm && result.bpm > 0) {
      setTransportTempo(result.bpm);
    }

    // Astutely output is now preserved in useStudioStore.organismSnapshots — no localStorage needed.

    setActiveView('piano-roll');

    toast({
      title: '🔥 Astutely Generated!',
      description: `${notes.length} notes at ${result.bpm} BPM added to Piano Roll.`,
      duration: 5000,
      onClick: () => { setActiveView('piano-roll'); setPianoRollExpanded(true); },
    });
  }, [setTransportTempo, setActiveView, toast]);
  // Section markers are the ones on the timeline's ruler; the project saves them.
  const markers = useStudioStore((s) => s.sectionMarkers);
  const setMarkers = useStudioStore((s) => s.setSectionMarkers);

  // ── sessionSettings reads from the Zustand store (single source of truth) ──
  const storeBpm = useStudioStore((s) => s.bpm);
  const cloudProject = useStudioStore((s) => s.cloudProject);
  const setCloudProject = useStudioStore((s) => s.setCloudProject);
  const [showProjectsDialog, setShowProjectsDialog] = useState(false);
  const lastCloudSaveRef = useRef<string | null>(null);
  const audioTracksRef = useRef<Set<string>>(new Set());
  const inboxHandlersRef = useRef<Partial<Record<'notes' | 'snapshot' | 'audio', (e: Event) => void>>>({});
  const cloudAutosaveFailedRef = useRef(false);
  const storeKey = useStudioStore((s) => s.key);
  const storeSetBpm = useStudioStore((s) => s.setBpm);
  const storeSetKey = useStudioStore((s) => s.setKey);

  const sessionSettings: SessionSettings = useMemo(() => ({
    bpm: storeBpm,
    key: storeKey,
  }), [storeBpm, storeKey]);

  // Shim so existing code that calls setSessionSettings still works
  const setSessionSettings = useCallback((updater: SessionSettings | ((prev: SessionSettings) => SessionSettings)) => {
    const prev: SessionSettings = {
      bpm: useStudioStore.getState().bpm,
      key: useStudioStore.getState().key,
    };
    const next = typeof updater === 'function' ? updater(prev) : updater;
    if (next.bpm !== undefined) storeSetBpm(next.bpm);
    if (next.key !== undefined) storeSetKey(next.key as MusicalKey);
  }, [storeSetBpm, storeSetKey]);
  const [showTempoMapDialog, setShowTempoMapDialog] = useState(false);
  const [showKeySignatureDialog, setShowKeySignatureDialog] = useState(false);
  const [showMarkerListDialog, setShowMarkerListDialog] = useState(false);
  const [showInsertTimeDialog, setShowInsertTimeDialog] = useState(false);
  const [insertTimeBars, setInsertTimeBars] = useState(4);
  const [timeDialogMode, setTimeDialogMode] = useState<'insert' | 'delete' | 'duplicate' | 'loop'>('insert');
  const keySignatures = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  const [tempoMap, setTempoMap] = useState(sessionSettings.bpm);
  const [keySignatureDraft, setKeySignatureDraft] = useState(sessionSettings.key);

  // Keep dialog drafts in sync when the store is updated from an external source
  // (e.g. Organism detects a new key/BPM, or another tab updates the store).
  useEffect(() => { setTempoMap(storeBpm); }, [storeBpm]);
  useEffect(() => { setKeySignatureDraft(storeKey); }, [storeKey]);
  const [insertTimeError, setInsertTimeError] = useState<string | null>(null);
  const tabScrollRef = useRef<HTMLDivElement>(null);
  const [tabScrollPos, setTabScrollPos] = useState(0);
  const [tabScrollMax, setTabScrollMax] = useState(0);
  useEffect(() => {
    const el = tabScrollRef.current;
    if (!el) return;
    const update = () => setTabScrollMax(el.scrollWidth - el.clientWidth);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const isRestoringTracksRef = useRef(false);
  const [trackHistory, setTrackHistory] = useState<StudioTrack[][]>([]);
  const [trackFuture, setTrackFuture] = useState<StudioTrack[][]>([]);
  const trackClipboardRef = useRef<StudioTrack | null>(null);
  
  // Master Volume Control
  const [masterVolume, setMasterVolume] = useState(0.7); // Default 70%
  const [transportBarCollapsed, setTransportBarCollapsed] = useState(false);
  
  // Auto-collapse transport bar when entering piano-roll view
  useEffect(() => {
    if (activeView === 'piano-roll') {
      setTransportBarCollapsed(true);
    }
  }, [activeView]);

  const [transportBarPos, setTransportBarPos] = useState<{ x: number; y: number }>(() => {
    if (typeof window === 'undefined') return { x: 0, y: 0 };
    try {
      const raw = localStorage.getItem('studio:floatingTransport:pos');
      if (!raw) return { x: 0, y: 0 };
      const parsed = JSON.parse(raw);
      if (typeof parsed?.x === 'number' && typeof parsed?.y === 'number') {
        return { x: parsed.x, y: parsed.y };
      }
      return { x: 0, y: 0 };
    } catch {
      return { x: 0, y: 0 };
    }
  });
  const transportDragRef = useRef<{ startX: number; startY: number; baseX: number; baseY: number; dragging: boolean } | null>(null);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      localStorage.setItem('studio:floatingTransport:pos', JSON.stringify(transportBarPos));
    } catch {
      // ignore
    }
  }, [transportBarPos]);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      localStorage.setItem('studio:floatingTransport:collapsed', JSON.stringify(transportBarCollapsed));
    } catch {
      // ignore
    }
  }, [transportBarCollapsed]);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const raw = localStorage.getItem('studio:floatingTransport:collapsed');
      if (raw != null) setTransportBarCollapsed(Boolean(JSON.parse(raw)));
    } catch {
      // ignore
    }
     
  }, []);
  useEffect(() => {
    if (!audioContextRef.current) {
      audioContextRef.current = getAudioContext();
    }
  }, []);

  // 1-2-3-4 Hotkeys for instant view switching
  // Disabled when in piano-roll or beat-lab views where number keys are used for playing notes/chords
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Skip if typing in input/textarea
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      // Skip if modifier keys are pressed
      if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
      // Don't steal number keys from piano roll or beat lab — they're used for notes and chords
      if (activeView === 'piano-roll' || activeView === 'beat-lab') return;

      switch (e.key) {
        case '1':
          e.preventDefault();
          setActiveView('beat-lab');
          toast({ title: '🥁 Beat Lab', description: 'Press 1' });
          break;
        case '2':
          e.preventDefault();
          setActiveView('piano-roll');
          toast({ title: '🎹 Piano Roll', description: 'Press 2' });
          break;
        case '3':
          e.preventDefault();
          setActiveView('mixer');
          toast({ title: '🎚️ Mixer', description: 'Press 3' });
          break;
        case '4':
          e.preventDefault();
          setActiveView('arrangement');
          toast({ title: '📐 Arrangement', description: 'Press 4' });
          break;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [toast, activeView]);

  // Sync dialog drafts with current settings when opened
  useEffect(() => {
    if (showTempoMapDialog) {
      setTempoMap(sessionSettings.bpm);
    }
  }, [showTempoMapDialog, sessionSettings.bpm]);

  useEffect(() => {
    if (showKeySignatureDialog) {
      setKeySignatureDraft(sessionSettings.key);
    }
  }, [showKeySignatureDialog, sessionSettings.key]);

  useEffect(() => {
    if (showInsertTimeDialog) {
      setInsertTimeError(null);
    }
  }, [showInsertTimeDialog]);

  // Handle navigation requests from child components (e.g. LyricLab, BeatLab)
  useEffect(() => {
    const handleNavigateToTab = (event: Event) => {
      const customEvent = event as CustomEvent<string>;
      const detail = customEvent.detail;

      switch (detail) {
        case 'beat-lab':
        case 'beatmaker':
          setActiveView('beat-lab');
          toast({ title: '🥁 Beat Lab', description: 'Opening Beat Lab for generated patterns.' });
          break;
        case 'piano-roll':
        case 'melody':
          setActiveView('piano-roll');
          setPianoRollExpanded(true);
          toast({ title: '🎹 Piano Roll', description: 'Opening Piano Roll for generated melodies.' });
          break;
        case 'lyrics':
          setActiveView('lyrics');
          break;
        case 'mixer':
        case 'mix-studio':
          setActiveView('mixer');
          break;
        case 'audio-tools':
          setActiveView('audio-tools');
          break;
        case 'uploader':
        case 'song-uploader':
          setActiveView('song-uploader');
          break;
        case 'code-to-music':
        case 'codebeat':
          navigate('/studio/ai?tool=codebeat');
          break;
        case 'ai-studio':
        case 'assistant':
          navigate('/studio/ai');
          break;
        case 'multitrack': // the old second timeline
        case 'arrangement':
          setActiveView('arrangement');
          break;
        // Legacy tab-ID aliases → canonical mixer view
        case 'musicmixer':
        case 'professionalmixer':
          setActiveView('mixer');
          break;
        case 'translator':
        case 'musiccode':
        case 'layers':
          navigate('/studio/ai?tool=codebeat');
          break;
        case 'midi':
        case 'advanced-sequencer':
          setActiveView('piano-roll');
          break;
        case 'pack-generator':
          setActiveView('beat-lab');
          break;
        case 'metrics':
        case 'song-structure':
          setActiveView('audio-tools');
          break;
        case 'security':
          navigate('/studio/ai?tool=tools');
          break;
        case 'granular-engine':
        case 'wavetable-oscillator':
          navigate('/studio/ai?tool=generate');
          toast({ title: 'Synth Engine', description: 'Opening Astutely AI for synthesis tools', onClick: () => navigate('/studio/ai?tool=generate') });
          break;
        default:
          // Try direct match as activeView value
          if (detail === 'ai-studio') {
            navigate('/studio/ai');
          } else if (detail === 'code-to-music') {
            navigate('/studio/ai?tool=codebeat');
          } else if (['arrangement', 'beat-lab', 'piano-roll', 'mixer', 'lyrics', 'song-uploader', 'audio-tools'].includes(detail)) {
            setActiveView(detail as any);
          }
          break;
      }
    };

    window.addEventListener('navigateToTab', handleNavigateToTab as EventListener);
    return () => window.removeEventListener('navigateToTab', handleNavigateToTab as EventListener);
  }, [navigate, toast]);

  // Handle stem-separator navigation
  useEffect(() => {
    const handler = () => setActiveView('audio-tools');
    window.addEventListener('navigate-to-stem-separator', handler);
    return () => window.removeEventListener('navigate-to-stem-separator', handler);
  }, []);

  // Handle AI assistant panel open/close
  useEffect(() => {
    // Opens the one assistant (Astutely); the panel these used to toggle was
    // a disabled duplicate.
    const open  = () => setShowAstutely(true);
    const close = () => setShowAstutely(false);
    window.addEventListener('astutely:open-panel', open);
    window.addEventListener('astutely:close-panel', close);
    return () => {
      window.removeEventListener('astutely:open-panel', open);
      window.removeEventListener('astutely:close-panel', close);
    };
  }, []);

  // Arrange / timeline actions
  const getCurrentBar = () => Math.max(1, Math.floor(position / 4) + 1);

  /** What each time edit starts from: the bar the playhead is in. */
  const handleTimeEdit = async (how: 'insert' | 'delete' | 'duplicate', bars: number) => {
    const bar = getCurrentBar();
    const from = (bar - 1) * 4;
    const before = tracksRef.current;
    const times = await Promise.all(before.map((t) => clipTimeOf(t, storeBpm)));
    if (tracksRef.current !== before) return stillWorking();
    const edited = before.map((t, i) => editTrackTime(t, how, from, bars * 4, times[i]) ?? t);
    if (edited.some((t, i) => t !== before[i])) setTracks(edited);
    setMarkers(editMarkerTime(useStudioStore.getState().sectionMarkers, how, from, bars * 4));
    const said = { insert: 'added', delete: 'removed', duplicate: 'repeated' }[how];
    toast({ title: `${bars} bar${bars === 1 ? '' : 's'} ${said}`, description: `From bar ${bar}, on every track.` });
  };
  const stillWorking = () => toast({ title: 'Try that again', description: 'The project changed while it was working.' });

  const handleAddMarker = () => {
    const bar = getCurrentBar();
    setMarkers([...markers, {
      id: `marker-${crypto.randomUUID()}`, beat: (bar - 1) * 4, label: `Marker ${markers.length + 1}`, color: '#06b6d4', type: 'section',
    }]);
    setActiveView('arrangement');
    toast({ title: 'Marker added', description: `At bar ${bar}. Double-click it on the ruler to rename it.` });
  };

  const handleSetLoopLength = (bars: number) => {
    const bar = getCurrentBar();
    setLoop({ enabled: true, start: (bar - 1) * 4, end: (bar - 1 + bars) * 4 }); // the loop is in beats
    toast({ title: 'Loop on', description: bars === 1 ? `Bar ${bar}` : `Bars ${bar} to ${bar + bars - 1}` });
  };

  const openTimeDialog = (mode: typeof timeDialogMode) => {
    setTimeDialogMode(mode);
    setShowInsertTimeDialog(true);
  };
  const handleApplyTimeDialog = () => {
    if (!Number.isInteger(insertTimeBars) || insertTimeBars < 1 || insertTimeBars > 200) {
      setInsertTimeError('Enter a whole number of bars, from 1 to 200.');
      return;
    }
    if (timeDialogMode === 'loop') handleSetLoopLength(insertTimeBars);
    else void handleTimeEdit(timeDialogMode, insertTimeBars);
    setShowInsertTimeDialog(false);
  };

  const handleSaveTempoMap = () => {
    const bpm = Math.max(20, Math.min(400, tempoMap));
    setSessionSettings((prev) => ({ ...prev, bpm }));
    setTransportTempo(bpm);
    setShowTempoMapDialog(false);
    toast({ title: 'Tempo Updated', description: `${bpm} BPM` });
  };

  const handleSaveKeySignature = () => {
    setSessionSettings((prev) => ({ ...prev, key: keySignatureDraft }));
    setShowKeySignatureDialog(false);
    toast({ title: 'Key Signature Updated', description: keySignatureDraft });
  };

  const handleDeleteMarker = (id: string) => {
    setMarkers(markers.filter((m) => m.id !== id));
  };

  useEffect(() => {
    if (!backupKeys) {
      setTrackHistory([]);
      setTrackFuture([]);
      setUndoTimelineLoadedKey(null);
      return;
    }

    let history: StudioTrack[][] = [];
    let future: StudioTrack[][] = [];
    try {
      const raw = localStorage.getItem(backupKeys.undoTimeline);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<{ history: StudioTrack[][]; future: StudioTrack[][] }>;
        if (Array.isArray(parsed.history)) {
          history = parsed.history.slice(-STUDIO_MAX_UNDO_ENTRIES);
        }
        if (Array.isArray(parsed.future)) {
          future = parsed.future.slice(0, STUDIO_MAX_UNDO_ENTRIES);
        }
      }
    } catch {
      // ignore invalid persisted undo timeline payloads
    }
    // Changed while another tab was open (an arrangement applied in Astutely, say):
    // that is a step of its own, or the next undo would take it away too.
    if (leftTracks?.key === backupKeys.undoTimeline && JSON.stringify(leftTracks.tracks) !== JSON.stringify(tracksRef.current)) {
      history = [...history, leftTracks.tracks].slice(-STUDIO_MAX_UNDO_ENTRIES);
      future = [];
    }
    leftTracks = null;
    setTrackHistory(history);
    setTrackFuture(future);
    setUndoTimelineLoadedKey(backupKeys.undoTimeline);
  }, [backupKeys]);

  useEffect(() => {
    if (!backupKeys || undoTimelineLoadedKey !== backupKeys.undoTimeline) return;
    try {
      saveUndoTimeline(backupKeys, trackHistory.slice(-STUDIO_MAX_UNDO_ENTRIES), trackFuture.slice(0, STUDIO_MAX_UNDO_ENTRIES));
    } catch {
      // ignore non-blocking undo timeline persistence failures
    }
  }, [trackHistory, trackFuture, backupKeys, undoTimelineLoadedKey]);

  useEffect(() => {
    if (!backupKeys) return;
    return () => { leftTracks = { key: backupKeys.undoTimeline, tracks: tracksRef.current }; };
  }, [backupKeys]);

  useEffect(() => {
    const handleFocusTrack = (event: Event) => {
      const customEvent = event as CustomEvent<{ trackId?: string; view?: string } | undefined>;
      const trackId = customEvent.detail?.trackId;
      const view = customEvent.detail?.view;

      if (!trackId) return;

      setSelectedTrack(trackId);

      if (view === 'piano-roll' || view === 'melody') {
        setActiveView('piano-roll');
        setPianoRollExpanded(true);
        return;
      }

      if (view === 'mixer') {
        setActiveView('mixer');
        return;
      }

      if (view === 'arrangement') {
        setActiveView('arrangement');
        return;
      }
    };

    window.addEventListener('studio:focusTrack', handleFocusTrack as EventListener);
    return () => window.removeEventListener('studio:focusTrack', handleFocusTrack as EventListener);
  }, []);
  // Both listeners above are on: run what was asked for from another tab.
  useEffect(() => replayForMix(), []);

  // Workflow Selector State
  const [showWorkflowSelector, setShowWorkflowSelector] = useState(false);

  // Handle audio import events from other tools (e.g., Audio Tools router)
  // studio:importAudioTrack used to be handled here; its producers now send
  // 'audio' items through the project inbox (see the inbox drain below).

  useEffect(() => {
    const handleAstutelyGenerated = (event: Event) => {
      const customEvent = event as CustomEvent<{ notes: ReturnType<typeof astutelyToNotes>; bpm: number; key?: string }>;
      const detail = customEvent.detail;
      if (!detail?.notes || detail.notes.length === 0) {
        console.warn('Astutely payload missing notes');
        return;
      }

      const grouped = convertAstutelyNotes(detail.notes);
      const focusTrackId = chooseAstutelyFocusTrack(grouped);

      setSessionSettings(prev => ({ ...prev, bpm: detail.bpm || prev.bpm }));
      if (detail.bpm) {
        setTransportTempo(detail.bpm);
      }

      const { tracks: mergedTracks, totalBars } = mergeAstutelyTracks(tracks as StudioTrack[], grouped, detail.bpm || sessionSettings.bpm);
      setTracks(mergedTracks);

      // Set loop to cover the generated pattern length
      if (totalBars && totalBars > 0) {
        setLoop({ enabled: true, start: 0, end: totalBars });
      }

      if (focusTrackId) {
        setSelectedTrack(focusTrackId);
      }

      // ── Route drums to Beat Lab (always-mounted, no localStorage needed) ──
      const drumNotes = detail.notes.filter((n: any) => n.trackType === 'drums');
      if (drumNotes.length > 0) {
        const pitchToTrack: Record<number, string> = { 36: 'kick', 38: 'snare', 42: 'hihat', 46: 'perc' };
        const patternLength = 16;
        const emptyStep = () => ({ active: false, velocity: 100, probability: 100, swing: 0, pitch: 0 });
        const trackDefs = [
          { id: 'kick', name: 'Kick' },
          { id: 'snare', name: 'Snare' },
          { id: 'hihat', name: 'Hi-Hat' },
          { id: 'perc', name: 'Perc' },
        ];
        const trackMap: Record<string, ReturnType<typeof emptyStep>[]> = {};
        trackDefs.forEach(td => { trackMap[td.id] = Array.from({ length: patternLength }, emptyStep); });
        for (const dn of drumNotes) {
          const trackId = pitchToTrack[dn.pitch as number] || (dn as any).drumType;
          if (!trackId || !trackMap[trackId]) continue;
          const stepIdx = ((dn as any).startStep ?? (dn as any).step ?? 0) % patternLength;
          trackMap[trackId][stepIdx] = { ...trackMap[trackId][stepIdx], active: true, velocity: (dn as any).velocity || 100 };
        }
        const beatTracks = trackDefs.map(td => ({ id: td.id, name: td.name, pattern: trackMap[td.id] }));
        window.dispatchEvent(new CustomEvent('ai:loadBeatPattern', {
          detail: { tracks: beatTracks, bpm: detail.bpm || 90, timestamp: Date.now() },
        }));
      }

      // ── Preserve Astutely output in the Zustand store history ──
      const snapshotBpm = detail.bpm || sessionSettings.bpm;
      const astutelySnapshot: import('@/stores/useStudioStore').OrganismSnapshot = {
        id: `astutely-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        timestamp: Date.now(),
        bpm: snapshotBpm,
        key: useStudioStore.getState().key,
        keyMode: useStudioStore.getState().keyMode,
        source: 'astutely',
        tracks: {
          drum:    grouped.drums  as import('@/stores/useStudioStore').StudioNote[],
          bass:    grouped.bass   as import('@/stores/useStudioStore').StudioNote[],
          melody:  grouped.melody as import('@/stores/useStudioStore').StudioNote[],
          texture: [],
          chord:   grouped.chords as import('@/stores/useStudioStore').StudioNote[],
        },
      };
      useStudioStore.getState().pushOrganismSnapshot(astutelySnapshot);

      // ── Tell the user what was loaded and where — let THEM choose where to go ──
      const melodicCount = grouped.melody.length + grouped.bass.length + grouped.chords.length;
      const drumCount = grouped.drums.length;

      const destinations: string[] = [];
      if (melodicCount > 0) destinations.push(`${melodicCount} notes → Piano Roll`);
      if (drumCount > 0) destinations.push(`${drumCount} hits → Beat Lab`);

      // Toast for melodic content
      if (melodicCount > 0) {
        toast({
          title: '🎹 Piano Roll Ready',
          description: `Melody, bass & chords loaded (${melodicCount} notes)`,
          onClick: () => { setActiveView('piano-roll'); setPianoRollExpanded(true); },
        });
      }

      // Toast for drum content
      if (drumCount > 0) {
        toast({
          title: '🥁 Beat Lab Ready',
          description: `Drum pattern loaded (${drumCount} hits)`,
          onClick: () => setActiveView('beat-lab'),
        });
      }

      // Fallback if somehow nothing categorised
      if (melodicCount === 0 && drumCount === 0) {
        toast({ title: 'AI Pattern Loaded', description: `${detail.notes.length} notes ready`, onClick: () => { setActiveView('piano-roll'); setPianoRollExpanded(true); } });
      }
    };

    inboxHandlersRef.current.notes = handleAstutelyGenerated;
    return () => {
      inboxHandlersRef.current.notes = undefined;
    };
  }, [setTracks, setTransportTempo, sessionSettings.bpm, toast]);

  // ── Organism → Studio bridge: merge snapshot notes into workspace tracks ──
  useEffect(() => {
    const handleSnapshotReady = (event: Event) => {
      const snapshot = (event as CustomEvent).detail as import('@/stores/useStudioStore').OrganismSnapshot | undefined;
      if (!snapshot) return;

      const result = importOrganismBeat(tracks as StudioTrack[], snapshot);
      if (result.added.length === 0) return;
      setTracks(result.tracks);
      const lead = result.added.find((t) => t.type === 'midi') ?? result.added[0];
      setSelectedTrack(lead.id);
      toast({
        title: `🎹 ${result.beatName} is ready to edit`,
        description: `${result.added.length} tracks in the piano roll, drums included.${result.mutedBeats ? ' Your other Organism beats are muted, not changed.' : ''}`,
        onClick: () => { setActiveView('piano-roll'); setPianoRollExpanded(true); },
      });
    };

    inboxHandlersRef.current.snapshot = handleSnapshotReady;
    return () => {
      inboxHandlersRef.current.snapshot = undefined;
    };
  }, [tracks, setTracks, setActiveView, toast]);

  // Organism multi-take producer: receives a finished recording and adds it to the arrangement
  useEffect(() => {
    const handleTakeReady = (e: Event) => {
      const detail = (e as CustomEvent).detail as {
        audioUrl: string
        name: string
        bpm?: number
        bars?: number
        sessionId: string
        color?: string
        source?: string
        startBar?: number
        muted?: boolean
      };

      const newTrack: StudioTrack = {
        id: detail.sessionId || `audio-${Date.now()}`,
        name: detail.name || 'Organism Take',
        kind: 'audio',
        type: 'audio',
        instrument: 'audio',
        notes: [],
        volume: 0.85,
        pan: 0,
        muted: detail.muted ?? false,
        solo: false,
        lengthBars: Math.max(1, detail.bars ?? 4),
        startBar: Math.max(0, detail.startBar ?? 0),
        source: detail.source ?? 'recording',
        bpm: detail.bpm ?? useStudioStore.getState().bpm ?? 120,
        audioUrl: detail.audioUrl,
        payload: createTrackPayload({ type: 'audio', audioUrl: detail.audioUrl, bpm: detail.bpm ?? useStudioStore.getState().bpm ?? 120, source: detail.source ?? 'recording' }),
        color: detail.color ?? '#38bdf8',
        data: { sessionId: detail.sessionId, lengthUnknown: detail.bars === undefined },
        sendA: -60,
        sendB: -60,
      };

      setTracks((prev) => {
        // Avoid duplicate if same sessionId already added
        if (prev.some((t) => t.id === newTrack.id)) return prev;
        return [...prev, newTrack];
      });
      // A take comes with its editable parts; those stay selected.
      if (detail.source !== 'organism-live') setSelectedTrack(newTrack.id);

      toast({
        title: '🎛️ Added to your timeline',
        description: detail.bars ? `"${newTrack.name}" — ${Math.ceil(detail.bars)} bars` : `"${newTrack.name}"`,
        onClick: () => setActiveView('arrangement'),
      });
    };

    inboxHandlersRef.current.audio = handleTakeReady;
    return () => {
      inboxHandlersRef.current.audio = undefined;
    };
  }, [setTracks, setSelectedTrack, toast]);

  // Audio tracks (vocals, takes, samples) play with the transport.
  const audioSecondsRef = useRef(new Map<string, number>());
  useEffect(() => {
    const inProject = new Set<string>();
    let current = true;
    const audible = new Set(audibleTracks(tracks as StudioTrack[]).map((t) => t.id));
    for (const track of tracks as StudioTrack[]) {
      const audioUrl = trackAudioUrl(track);
      if (!audioUrl) continue;
      inProject.add(track.id);
      const register = () => {
        const seconds = track.data?.lengthUnknown ? audioSecondsRef.current.get(audioUrl) : undefined;
        arrangementScheduler.setClips(
          track.id, audioClipsOf(track, storeBpm, seconds), !audible.has(track.id),
        );
      };
      register();
      void arrangementScheduler.loadAudioBuffer(audioUrl).then((buffer) => {
        if (!buffer || audioSecondsRef.current.has(audioUrl)) return;
        audioSecondsRef.current.set(audioUrl, buffer.duration);
        if (current && track.data?.lengthUnknown) register();
      });
    }
    for (const id of audioTracksRef.current) if (!inProject.has(id)) arrangementScheduler.removeTrack(id);
    audioTracksRef.current = inProject;
    return () => { current = false; };
  }, [tracks, storeBpm]);
  useEffect(() => () => arrangementScheduler.clearAll(), []);

  // ── Project inbox: everything other surfaces send into MIX ──────────────
  // Drained on mount and whenever items arrive while MIX is open. Each item
  // runs through the same importer the old window events used; the importer's
  // toast is the arrival confirmation. See lib/projectInbox.ts.
  const inboxItems = useProjectInbox((st) => st.items);
  // The inbox store re-renders before the new tracks do. So an item counts as
  // imported through React state, which arrives together with its tracks: the
  // next beat then sees this one, and an emptied inbox never looks like an
  // empty project.
  const [importedIds, setImportedIds] = useState<ReadonlySet<string>>(new Set());
  const startedImportsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!projectReady) return; // opening a project would replace what arrived
    const arrived = inboxItems.filter((i) => importedIds.has(i.inboxId));
    if (arrived.length) useProjectInbox.getState().remove(arrived.map((i) => i.inboxId));

    const waiting = inboxItems.filter((i) => !importedIds.has(i.inboxId));
    if (waiting.some((i) => startedImportsRef.current.has(i.inboxId))) return;
    const item = waiting.find((i) => inboxHandlersRef.current[i.kind]);
    if (!item) return;
    startedImportsRef.current.add(item.inboxId);
    const detail =
      item.kind === 'snapshot' ? item.snapshot
      : item.kind === 'audio' ? { ...item, sessionId: item.trackId }
      : { notes: item.notes, bpm: item.bpm, key: item.key };
    try {
      inboxHandlersRef.current[item.kind]!(new CustomEvent(`inbox:${item.kind}`, { detail: withLiveAudio(detail) }));
    } catch (err) {
      console.error('[projectInbox] import failed', item, err);
      toast({ title: 'Could not add to project', description: String((err as Error)?.message ?? err), variant: 'destructive' });
    }
    setImportedIds((prev) => new Set(prev).add(item.inboxId));
  }, [inboxItems, importedIds, toast, projectReady]);

  const [isBouncing, setIsBouncing] = useState(false);

  const saveBeatMix = useCallback(async () => {
    setIsBouncing(true);
    try {
      const bounce = await bounceProjectAudio(tracks as StudioTrack[], storeBpm || 90);
      if (!bounce) {
        toast({ title: 'Nothing to save yet', description: 'Add notes or audio first, or unmute a track.' });
        return;
      }
      URL.revokeObjectURL(bounce.url);
      if (!giveFile(bounce.blob, `beat-mix-${Date.now()}.wav`)) return;
      toast(bounce.missing.length
        ? { title: 'Beat saved, with sounds missing', description: `Could not load: ${bounce.missing.join(', ')}`, variant: 'destructive' }
        : { title: '✓ Beat saved', description: `${bounce.trackCount} tracks mixed to WAV` });
    } catch (err) {
      toast({ title: 'Bounce failed', description: String(err), variant: 'destructive' });
    } finally {
      setIsBouncing(false);
    }
  }, [tracks, storeBpm, toast]);

  // ── One undo history for MIX: the arrangement, the piano roll and the menu share it ──
  const stepHistory = useCallback((back: boolean) => {
    const from = back ? trackHistory : trackFuture;
    const snapshot = back ? from[from.length - 1] : from[0];
    if (!snapshot) return;
    const current = tracksRef.current;
    if (back) {
      setTrackHistory((prev) => prev.slice(0, -1));
      setTrackFuture((prev) => [current, ...prev].slice(0, STUDIO_MAX_UNDO_ENTRIES));
    } else {
      setTrackFuture((prev) => prev.slice(1));
      setTrackHistory((prev) => [...prev, current].slice(-STUDIO_MAX_UNDO_ENTRIES));
    }
    masterAtRef.current.set(current, useMixMaster.getState());
    const master = masterAtRef.current.get(snapshot);
    if (master) loadMixMaster(master);
    isRestoringTracksRef.current = true;
    setTracks(snapshot);
  }, [setTracks, trackHistory, trackFuture]);
  const handleUndo = useCallback(() => stepHistory(true), [stepHistory]);
  const handleRedo = useCallback(() => stepHistory(false), [stepHistory]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      // A text box has its own undo.
      if ((e.target as HTMLElement | null)?.closest?.('input:not([type="range"]), textarea, [contenteditable="true"]')) return;
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) handleUndo();
      else if (key === 'y' || key === 'z') handleRedo();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleUndo, handleRedo]);

  // Notes play whichever view is open, and whichever track is selected.
  useNotePlayback(tracks as StudioTrack[], transportPlaying);

  const ensureDefaultTrack = useCallback(() => {
    // Something is arriving: no empty track on top of it.
    if (tracks.length === 0 && inboxItems.length === 0) {
      const defaultTrack: StudioTrack = {
        id: 'track-1',
        name: 'Piano 1',
        kind: 'midi',
        type: 'midi',
        instrument: 'piano',
        data: [],
        notes: [],
        volume: 0.8,
        pan: 0,
        muted: false,
        solo: false,
        lengthBars: 4,
        startBar: 0,
        source: 'default',
        bpm: 120,
        payload: createTrackPayload({ type: 'midi' }),
        sendA: -60,
        sendB: -60,
      };
      setTracks([defaultTrack]);
      setSelectedTrack(defaultTrack.id);
    }
  }, [setTracks, tracks, setSelectedTrack, inboxItems.length]);
  
  useEffect(() => {
    ensureDefaultTrack();
    if (!selectedTrack && tracks.length > 0) {
      setSelectedTrack(tracks[0].id);
    } else if (selectedTrack && !tracks.some(track => track.id === selectedTrack)) {
      setSelectedTrack(tracks[0]?.id ?? null);
    }
  }, [ensureDefaultTrack, tracks, selectedTrack]);

  useEffect(() => {
    setTrackHeights((prev) => {
      const next = { ...prev };
      let changed = false;

      tracks.forEach((track) => {
        if (!next[track.id]) {
          next[track.id] = DEFAULT_TRACK_HEIGHT;
          changed = true;
        }
      });

      Object.keys(next).forEach((id) => {
        if (!tracks.some((t) => t.id === id)) {
          delete next[id];
          changed = true;
        }
      });

      return changed ? next : prev;
    });
  }, [tracks]);

  useEffect(() => {
    const measureWidth = () => {
      setTrackListWidth(trackListRef.current?.clientWidth || 1000);
    };
    measureWidth();
    window.addEventListener('resize', measureWidth);
    return () => window.removeEventListener('resize', measureWidth);
  }, []);

  // Handle workflow selection
  const handleSelectWorkflow = (workflowId: WorkflowPreset['id']) => {
    const config = WORKFLOW_CONFIGS[workflowId];
    
    if (!config) {
      console.error(`Unknown workflow: ${workflowId}`);
      return;
    }

    setActiveView(config.activeView);
    setShowAstutely(!!config.assistant);
    setShowMusicGen(!!config.generate);
    setShowLyricsFocus(!!config.lyricsFocus);
    setInstrumentsExpanded(!!config.instruments);
    if (config.fullScreen && !document.fullscreenElement) void handleToggleFullScreen();
    setShowWorkflowSelector(false);
    toast({ title: 'Workflow applied', description: config.description, duration: 4000 });
  };

  // Handle skip/close workflow selector
  const handleSkipWorkflow = () => {
    setShowWorkflowSelector(false);
  };

  const addTrack = (instrument: string, type: 'midi' | 'audio' | 'beat' | 'vocal') => {
    // Map friendly intents to the underlying track kind/type used by the store.
    // 'beat'  → midi track pre-wired to the drum grid
    // 'vocal' → audio track that will render the StudioVocalRecorder in the piano roll
    const kind: StudioTrack['kind'] =
      type === 'beat' ? 'beat' :
      type === 'vocal' ? 'vocal' :
      type === 'audio' ? 'audio' : 'midi';
    const payloadType = type === 'vocal' || type === 'audio' ? 'audio' : type === 'beat' ? 'beat' : 'midi';
    const newTrack: StudioTrack = {
      id: `track-${Date.now()}`,
      name: `${instrument} ${tracks.length + 1}`,
      kind,
      type: payloadType as StudioTrack['type'],
      instrument: kind === 'audio' || kind === 'vocal' ? 'audio' : AVAILABLE_INSTRUMENTS.some((i) => i.value === instrument) ? instrument : 'piano',
      data: {},
      notes: [],
      volume: 0.8,
      pan: 0,
      muted: false,
      solo: false,
      lengthBars: 4,
      startBar: 0,
      source: 'user-created',
      bpm: 120,
      payload: createTrackPayload({ type: payloadType as any }),
      sendA: -60,
      sendB: -60,
    };
    setTracks([...tracks, newTrack]);
    setSelectedTrack(newTrack.id);
    // Vocals should open the piano roll so the recorder is visible; beats should
    // jump the user straight to BeatLab so they can start programming.
    if (type === 'beat') {
      setActiveView('beat-lab');
    } else {
      setPianoRollExpanded(true);
      if (type === 'vocal') setActiveView('piano-roll');
    }
  };

  // Playback is now controlled by Global Transport
  // This function prepares the track data for the Global Transport to play
  const preparePlaybackData = () => {
    const notesToPlay: Array<{ note: string; octave: number; time: number; track: StudioTrack }> = [];
    
    tracks.forEach(track => {
      if (!track.muted && track.notes && track.notes.length > 0) {
        track.notes.forEach(note => {
          notesToPlay.push({
            note: note.note, // Keep note name as-is (already has #)
            octave: note.octave,
            time: note.step * 0.125, // 4 steps per beat, 0.5s per beat = 0.125s per step
            track
          });
        });
      }
    });
    
    return notesToPlay;
  };

  // Map UI instrument names to General MIDI Soundfont names DIRECTLY
  const mapInstrumentName = (uiName: string): string => {
    const mapping: Record<string, string> = {
      // Piano
      'Grand Piano': 'acoustic_grand_piano',
      'Electric Piano': 'electric_piano_1',
      'Synth Piano': 'electric_piano_2',
      'Harpsichord': 'harpsichord',
      
      // Bass - CORRECT General MIDI mappings
      '808 Bass': 'synth_bass_2', // Deep electronic bass (play low notes for 808 effect)
      'Synth Bass': 'synth_bass_1', // Standard synth bass
      'Electric Bass': 'electric_bass_finger', // Fingered electric bass (standard)
      'Upright Bass': 'acoustic_bass', // Acoustic upright/double bass
      'Sub Bass': 'fretless_bass', // Smooth, deep fretless bass
      
      // Guitar
      'Acoustic Guitar': 'acoustic_guitar_steel',
      'Electric Guitar': 'electric_guitar_clean',
      'Classical Guitar': 'acoustic_guitar_nylon',
      'Bass Guitar': 'electric_bass_pick',
      
      // Strings - EACH ONE DIFFERENT
      'Violin': 'violin',
      'Viola': 'viola',
      'Cello': 'cello',
      'Double Bass': 'contrabass',
      'String Ensemble': 'string_ensemble_1',
      
      // Winds - MORE VARIETY
      'Flute': 'flute',
      'Clarinet': 'clarinet',
      'Saxophone': 'tenor_sax',
      'Trumpet': 'trumpet',
      'Horn': 'french_horn',
      'Trombone': 'trombone',
      
      // Synth
      'Lead Synth': 'lead_1_square',
      'Pad Synth': 'pad_2_warm',
      'Arp Synth': 'lead_2_sawtooth',
      'Bass Synth': 'synth_bass_1',
      
      // Drums - CORRECT General MIDI percussion instruments
      'Kick': 'taiko_drum', // Deep Japanese drum (closest to kick)
      'Snare': 'steel_drums', // Sharp metallic hit (snare crack, no lollipop sound)
      'Hi-Hat': 'agogo', // Metallic bell sound (hi-hat)
      'Tom': 'melodic_tom', // Actual melodic tom drum
      'Cymbal': 'reverse_cymbal', // Cymbal crash/splash sound
      'Full Kit': 'synth_drum', // Multi-purpose drum
      
      // Other category - ACTUAL INSTRUMENTS
      'Percussion': 'timpani',
      'Sound Effects': 'synth_voice',
      'Vocal': 'choir_aahs',
      'Samples': 'orchestral_harp',
    };
    
    return mapping[uiName] || 'acoustic_grand_piano';
  };

  // Per-track StereoPannerNode cache for applying pan to note playback
  const trackPanners = useRef<Map<string, StereoPannerNode>>(new Map());

  // Get or create a StereoPannerNode for a track, connected to the shared AudioContext destination
  const getTrackPanner = (trackId: string, panValue: number): StereoPannerNode | null => {
    try {
      const ctx = getAudioContext();
      if (!ctx) return null;

      let panner = trackPanners.current.get(trackId);
      if (!panner) {
        panner = ctx.createStereoPanner();
        panner.connect(ctx.destination);
        trackPanners.current.set(trackId, panner);
      }
      panner.pan.value = Math.max(-1, Math.min(1, panValue));
      return panner;
    } catch {
      return null;
    }
  };

  // Play a note with the REAL audio engines (Synthesis for instruments, realisticAudio for drums)
  const playNote = async (note: string, octave: number, instrumentType?: string, durationSeconds: number = 0.5, velocity127?: number) => {
    try {
      const currentTrack = tracks.find(t => t.id === selectedTrack);
      const uiInstrument = instrumentType || currentTrack?.instrument || 'Grand Piano';
      const trackVolume = currentTrack?.volume ?? 0.8;
      const trackPan = currentTrack?.pan ?? 0;

      const noteLevel01 = velocity127 === undefined
        ? trackVolume
        : (Math.min(127, Math.max(0, velocity127)) / 127) * trackVolume;

      const drumMap: Record<string, string> = { Kick: 'kick', Snare: 'snare', 'Hi-Hat': 'hihat', Tom: 'tom', Cymbal: 'crash', 'Full Kit': 'kick' };
      const drumType = drumMap[uiInstrument] ?? (isKitId(uiInstrument) || currentTrack?.kind === 'beat' ? drumForNote(note, octave) : undefined);
      if (drumType) {
        // The Organism's sampled kit first — the same samples the performance
        // used. realisticAudio's synth drum set is the fallback.
        if (await playOrganismDrum(drumType, noteLevel01, undefined, undefined, currentTrack?.data?.kit, drumKey(note, octave))) return;
        await realisticAudio.playDrumSound(drumType, trackVolume);
        return;
      }

      // Melodic: the multisample the Organism performed on, when there is one.
      if (await playOrganismVoice(note, octave, durationSeconds, uiInstrument, noteLevel01)) return;
      
      // For melodic instruments, use the RealisticAudioEngine with General MIDI soundfonts.
      // If we were given an internal/soundfont key (e.g. electric_bass_pick), pass it through.
      const looksLikeSoundfontKey = /^[a-z0-9_-]+$/.test(uiInstrument);
      const standIn = generalMidiFor(uiInstrument);
      const midiInstrument = standIn !== uiInstrument ? standIn : looksLikeSoundfontKey ? uiInstrument : mapInstrumentName(uiInstrument);
      
      console.log(`🎹 Playing ${note}${octave} with instrument: ${uiInstrument} → ${midiInstrument}`);
      
      // Apply pan via StereoPannerNode when the track has a non-zero pan value
      const pannerNode = (trackPan !== 0 && currentTrack)
        ? getTrackPanner(currentTrack.id, trackPan)
        : null;

      // The engine's 5th argument is VELOCITY (0–1), not volume. Passing
      // trackVolume there made every note play at the same level and threw away
      // the performance's dynamics. Note velocity (0–127) scaled by the track
      // fader is what that argument should carry.
      await realisticAudio.playNote(
        note,
        octave,
        durationSeconds,
        midiInstrument,
        Math.min(1, Math.max(0, noteLevel01)),
        false,
        pannerNode ?? undefined
      );
    } catch (error) {
      console.error('Error playing note:', error);
    }
  };

  // Stop a note (for note-off events)
  const playNoteOff = (note: string, octave: number, instrument?: string, releaseSeconds?: number) => {
    try {
      const currentTrack = tracks.find(t => t.id === selectedTrack);
      const uiInstrument = instrument || currentTrack?.instrument || 'Grand Piano';
      const looksLikeSoundfontKey = /^[a-z0-9_-]+$/.test(uiInstrument);
      const standIn = generalMidiFor(uiInstrument);
      const midiInstrument = standIn !== uiInstrument ? standIn : looksLikeSoundfontKey ? uiInstrument : mapInstrumentName(uiInstrument);
      realisticAudio.noteOff(note, octave, midiInstrument, releaseSeconds);
    } catch (error) {
      console.error('Error stopping note:', error);
    }
  };

  // Memoized callbacks for VerticalPianoRoll — prevents re-render on unrelated state changes
  const pianoRollPlayNoteOff = useCallback((note: string, octave: number, instrument: string, releaseSeconds?: number) => {
    playNoteOff(note, octave, instrument, releaseSeconds);
  }, []);
  const selectedTrackRef = useRef(selectedTrack);
  selectedTrackRef.current = selectedTrack;
  /** Notes by track, plus tracks that are new (MIDI import, vocal tracks). */
  const editFromPianoRoll = useCallback((notes: Record<string, any[]>, added: any[], gesture?: string) => {
    const newTracks = added.map((t): StudioTrack => {
      const type = t.type === 'audio' ? 'audio' : 'midi';
      return {
        id: t.id, name: t.name, kind: type === 'audio' ? 'vocal' : 'midi', type, instrument: t.instrument,
        data: {}, notes: t.notes, volume: 0.8, pan: 0, muted: false, solo: false, lengthBars: 4, startBar: 0,
        source: 'piano-roll', bpm: storeBpm, payload: createTrackPayload({ type }), sendA: -60, sendB: -60,
      };
    });
    setTracks((prev) => [...prev.map((t) => (notes[t.id] ? { ...t, notes: notes[t.id] } : t)), ...newTracks], gesture);
  }, [setTracks, storeBpm]);

  const editClips = useCallback((trackId: string, edit: TrackEdit) => {
    setTracks((prev) => prev.map((t) => (t.id === trackId ? { ...t, ...edit } : t)));
  }, [setTracks]);

  /** Puts a track where another one is. */
  const moveTrackTo = useCallback((trackId: string, targetId: string) => {
    const from = tracksRef.current.findIndex((t) => t.id === trackId);
    const to = tracksRef.current.findIndex((t) => t.id === targetId);
    if (from < 0 || to < 0 || from === to) return;
    setTracks((prev) => {
      const next = [...prev];
      next.splice(to, 0, ...next.splice(from, 1));
      return next;
    });
  }, [setTracks]);

  const [importingAudio, setImportingAudio] = useState(false);
  const importFiles = useCallback(async (files: File[]) => {
    if (!files.length) return;
    setImportingAudio(true);
    try {
      for (const { name, reason } of await importAudioFiles(files)) {
        toast({ title: `"${name}" was not added`, description: reason, variant: 'destructive' });
      }
    } finally {
      setImportingAudio(false);
    }
  }, [toast]);

  /** A vocal take, put where it was sung. */
  const addRecording = useCallback((trackId: string, take: { name: string; url: string; startBeat: number; beats: number }) => {
    const clip = createArrangementClip({
      name: take.name, type: 'audio', audioUrl: take.url, startBeat: take.startBeat, endBeat: take.startBeat + take.beats, bpm: storeBpm,
    });
    setTracks((prev) => prev.map((t) => {
      if (t.id !== trackId) return t;
      if (!trackAudioUrl(t)) return { ...t, audioUrl: take.url, clips: [clip] };
      return { ...t, ...pasteClip(t, { clip, notes: [] }, take.startBeat, { bpm: storeBpm }) };
    }));
  }, [setTracks, storeBpm]);

  const editDrums = useCallback((trackId: string, notes: any[]) => editFromPianoRoll({ [trackId]: notes }, []), [editFromPianoRoll]);
  const renderBeatLab = () => (
    <BeatLab
      initialTab={beatLabTab}
      isActive={activeView === 'beat-lab'}
      projectTracks={tracks as StudioTrack[]}
      openTrackId={selectedTrack}
      onEditDrums={editDrums}
      onAddTrack={(track) => { setTracks((prev) => [...prev, track]); setSelectedTrack(track.id); }}
    />
  );

  const renderPianoRoll = (trackId: string | null, embedded = false) => (
    <VerticalPianoRoll
      tracks={tracks as any}
      selectedTrack={trackId || undefined}
      isPlaying={transportPlaying}
      currentTime={playheadPosition}
      onPlayNoteOff={pianoRollPlayNoteOff}
      onEdit={editFromPianoRoll}
      onUndo={handleUndo}
      onRedo={handleRedo}
      canUndo={trackHistory.length > 0}
      canRedo={trackFuture.length > 0}
      onSelectTrack={setSelectedTrack}
      onAddRecording={addRecording}
      embedded={embedded}
    />
  );

  // Memoized track summary for AIArrangementBuilder — avoids new array allocation every render
  const arrangementTrackSummary = useMemo(() =>
    tracks.map(t => ({ id: t.id, name: t.name, type: t.type, instrument: t.instrument, noteCount: t.notes?.length || 0, muted: t.muted, volume: t.volume })),
    [tracks]
  );

  // Handle grid click based on tool mode
  const addNoteToGrid = (note: string, octave: number, barPosition: number) => {
    if (!selectedTrack) {
      toast({
        title: "No Track Selected",
        description: "Please select a MIDI track first",
        variant: "destructive",
      });
      return;
    }
    
    // Don't replace # with Sharp - keep note name as-is
    const noteStr = note;
    
    const snappedStep = snapToGridEnabled ? Math.round(barPosition / 4) * 4 : barPosition;

    if (pianoRollTool === 'erase') {
      // Erase mode - remove notes at this position
      setTracks(tracks.map(t => {
        if (t.id === selectedTrack) {
          const existingNotes = t.notes || [];
          const filtered = existingNotes.filter(n => 
            !(n.note === noteStr && n.octave === octave && n.step === snappedStep)
          );
          return { ...t, notes: filtered };
        }
        return t;
      }));
      toast({
        title: "Note Erased",
        description: `Removed ${note}${octave} at bar ${barPosition + 1}`,
        duration: 1000,
      });
      return;
    }
    
    if (pianoRollTool === 'draw') {
      // Draw mode - add note using unified Note structure
      const newNote: Note = {
        id: `note-${Date.now()}`,
        note: noteStr,
        octave,
        step: snappedStep,  // Position in steps
        velocity: 100,      // Default velocity
        length: 4,          // Default length (4 steps = 1 beat)
      };
      
      setTracks(tracks.map(t => {
        if (t.id === selectedTrack) {
          const existingNotes = t.notes || [];
          return { ...t, notes: [...existingNotes, newNote] };
        }
        return t;
      }));
      
      playNote(note, octave);
    }
    
    // Select mode - just preview the note
    if (pianoRollTool === 'select') {
      playNote(note, octave);
    }
  };

  // File menu actions
  const mixMaster = useMixMaster();
  const buildProjectData = useCallback(() => ({
    version: 1,
    timestamp: new Date().toISOString(),
    tracks,
    markers,
    sessionSettings,
    loop,
    tempo,
    selectedTrack,
    snapToGridEnabled,
    grid,
    mixMaster,
  }), [
    mixMaster,
    tracks,
    markers,
    sessionSettings,
    loop,
    tempo,
    selectedTrack,
    snapToGridEnabled,
    grid,
  ]);

  const downloadProject = (data: any) => {
    const dataStr = JSON.stringify(data, null, 2);
    const dataBlob = new Blob([dataStr], { type: 'application/json' });
    return giveFile(dataBlob, `CodedSwitch-Project-${Date.now()}.json`);
  };

  const applyProjectData = useCallback((saved: any) => {
    const projectData = withLiveAudio(saved);
    const normalizedTracks: StudioTrack[] = (projectData.tracks ?? []).map((t: any) => ({
      ...t,
      id: t.id ?? `track-${crypto.randomUUID ? crypto.randomUUID() : Date.now()}`,
      type: t.type ?? 'midi',
      volume: t.volume ?? 0.8,
      pan: t.pan ?? 0,
      notes: t.notes ?? [],
      lengthBars: t.lengthBars ?? 4,
      startBar: t.startBar ?? 0,
      payload: t.payload ?? {},
    }));
    setTracks(normalizedTracks);
    setMarkers(readMarkers(projectData.markers));
    if (projectData.sessionSettings) {
      setSessionSettings(projectData.sessionSettings);
      if (projectData.sessionSettings.bpm) {
        setTransportTempo(projectData.sessionSettings.bpm);
      }
    } else if (projectData.tempo) {
      setTransportTempo(projectData.tempo);
    }
    if (projectData.loop) setLoop(projectData.loop);
    loadMixMaster(projectData.mixMaster);
    if (projectData.selectedTrack) setSelectedTrack(projectData.selectedTrack);
    setGrid(readGrid(projectData.grid));
    if (typeof projectData.snapToGridEnabled === 'boolean') setSnapToGridEnabled(projectData.snapToGridEnabled);
    setTrackHistory([]);
    setTrackFuture([]);
  }, [setLoop, setMarkers, setSelectedTrack, setSessionSettings, setSnapToGridEnabled, setTracks, setTransportTempo]);

  // The browser backup used to fail silently once storage filled up (review
  // M12). Say so once — the account save is the real safety net.
  const localStorageWarnedRef = useRef(false);
  const warnLocalStorageFull = useCallback(() => {
    if (localStorageWarnedRef.current) return;
    localStorageWarnedRef.current = true;
    toast({
      title: 'Browser backup is full',
      description: 'Save to your account (Ctrl+S) — this browser can no longer keep a backup copy of the project.',
      variant: 'destructive',
    });
  }, [toast]);

  const saveAutosaveSnapshot = useCallback(() => {
    // Signed out or replaced, here or in another tab: don't write a backup back.
    // Not before this owner's project is open: a guest's empty studio must not replace it.
    if (projectOpenedFor !== backupKeys.autosave || readClientStateOwner() !== backupOwnerId) return;
    try {
      const snapshot = {
        savedAt: Date.now(),
        projectData: buildProjectData(),
        cloudProject,
      };
      if (saveAutosave(backupKeys, JSON.stringify(snapshot))) localStorageWarnedRef.current = false;
      else warnLocalStorageFull();
    } catch {
      warnLocalStorageFull();
    }
  }, [backupKeys, backupOwnerId, buildProjectData, cloudProject, warnLocalStorageFull]);

  const pushProjectCheckpoint = useCallback((reason: 'autosave' | 'manual-save' | 'restore') => {
    if (readClientStateOwner() !== backupOwnerId) return;
    try {
      const raw = localStorage.getItem(backupKeys.checkpoints);
      const existing = raw ? JSON.parse(raw) as Array<{ createdAt: number; reason: string; projectData: unknown }> : [];
      const projectData = buildProjectData();
      if (isBlankProject(projectData)) return;
      if (existing[0] && projectFingerprint(existing[0].projectData) === projectFingerprint(projectData)) return;
      const checkpoint = {
        createdAt: Date.now(),
        reason,
        projectData,
        cloudProject,
      };

      const next = [checkpoint, ...existing].slice(0, STUDIO_MAX_CHECKPOINTS);
      saveCheckpoints(backupKeys, next);
    } catch { /* the autosave is the one that must fit, and it warns */ }
  }, [backupKeys, backupOwnerId, buildProjectData, cloudProject]);

  // The autosave follows every change, once it settles; a checkpoint every 30 s.
  const saveAutosaveRef = useRef(saveAutosaveSnapshot);
  saveAutosaveRef.current = saveAutosaveSnapshot;
  const pushCheckpointRef = useRef(pushProjectCheckpoint);
  pushCheckpointRef.current = pushProjectCheckpoint;
  useEffect(() => {
    if (!projectReady) return;
    const timer = window.setTimeout(saveAutosaveSnapshot, STUDIO_AUTOSAVE_SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [projectReady, saveAutosaveSnapshot]);
  useEffect(() => {
    if (!projectReady) return;
    const timer = window.setInterval(() => pushCheckpointRef.current('autosave'), STUDIO_AUTOSAVE_INTERVAL_MS);
    const flush = () => saveAutosaveRef.current();
    window.addEventListener('pagehide', flush);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [projectReady]);

  /** An account project must open anywhere, so audio that is only on this device goes up first. */
  const withUploadedAudio = async (data: any) => {
    await uploadLocalAudio(data, uploadAudioBlob);
    const moved = withLiveAudio(data);
    if (moved !== data) {
      setTracks(withLiveAudio(tracksRef.current) as StudioTrack[]);
    }
    return moved;
  };

  // Account autosave: once a project lives in the user's account, keep it
  // current every 30s when something changed. The browser snapshot above stays
  // as the offline fallback.
  useEffect(() => {
    // Only a project that was really opened: the link outlives a reload, its tracks don't.
    if (!cloudProject || !projectReady) return;
    const timer = window.setInterval(async () => {
      let data = buildProjectData();
      if (projectFingerprint(data) === lastCloudSaveRef.current) return;
      try {
        data = await withUploadedAudio(data);
        const serialized = projectFingerprint(data);
        await saveProjectToCloud({ id: cloudProject.id, name: cloudProject.name, data });
        lastCloudSaveRef.current = serialized;
        cloudAutosaveFailedRef.current = false;
      } catch (err) {
        if (!cloudAutosaveFailedRef.current) {
          cloudAutosaveFailedRef.current = true;
          toast({
            title: 'Autosave to your account failed',
            description: `${String((err as Error)?.message ?? err)} — your work is still kept in this browser.`,
            variant: 'destructive',
          });
        }
      }
    }, STUDIO_AUTOSAVE_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [cloudProject, projectReady, buildProjectData, toast]);

  const openVersion = (version: RecoveryChoice) => {
    applyProjectData(version.projectData);
    if (version.cloudProject !== undefined) setCloudProject(version.cloudProject);
  };
  /** Set the browser's last copy aside before something else takes its place. */
  const keepAsCheckpoint = (keys: StudioBackupKeys) => {
    try {
      const last = readAutosave(localStorage.getItem(keys.autosave));
      if (!last) return;
      const raw = JSON.parse(localStorage.getItem(keys.checkpoints) ?? '[]');
      const { savedAt: createdAt, ...rest } = last;
      saveCheckpoints(keys, [{ createdAt, reason: 'replaced', ...rest }, ...(Array.isArray(raw) ? raw : [])].slice(0, STUDIO_MAX_CHECKPOINTS));
    } catch { /* storage full: the account copy is the safety net */ }
  };
  const finishOpening = (key: string) => {
    projectOpenedFor = key;
    setRecovery(null);
    setAutosaveRecoveryReadyKey(key);
  };

  // Decide what is on screen as MIX opens. See lib/projectRecovery.ts.
  const startProject = async (keys: StudioBackupKeys, cancelled: () => boolean) => {
    const read = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
    await loadLocalAudio();
    if (cancelled()) return;
    const wanted = takeRequestedProject();
    // Made as a guest, and now they have an account: it is the project on screen, and
    // not the account project their last visit left linked.
    const guests = studioBackupKeys(GUEST_CLIENT_STATE_OWNER).autosave;
    const joined = projectOpenedFor === guests && keys.autosave !== guests
      && !isBlankProject({ tracks: tracksRef.current });
    if (joined && !wanted) {
      setCloudProject(null);
      if (autosaveRecoveryReadyKey === guests) return finishOpening(keys.autosave);
      projectOpenedFor = keys.autosave;
    }
    const local = readAutosave(read(keys.autosave));

    if (!wanted && projectOpenedFor === keys.autosave) {
      // Back from another tab: the tracks are still here, the rest lived in this view.
      if (local) {
        if (local.projectData.sessionSettings) setSessionSettings(local.projectData.sessionSettings);
      }
      return finishOpening(keys.autosave);
    }

    const linked = wanted ?? useStudioStore.getState().cloudProject;
    let account: RecoveryChoice | null = null;
    if (linked) {
      try {
        const project = await loadProject(linked.id);
        account = {
          label: `"${project.name}", saved in your account`,
          savedAt: project.updatedAt ? new Date(project.updatedAt).getTime() : Date.now(),
          projectData: project.data ?? {},
          cloudProject: { id: project.id, name: project.name },
        };
      } catch (err) {
        if (cancelled()) { if (wanted) requestProjectInMix(wanted); return; }
        // Let go of it: autosaving to a project that isn't open would overwrite it.
        setCloudProject(null);
        toast({
          title: `Could not open "${linked.name}"`,
          description: `${String((err as Error)?.message ?? err)}. Nothing in your account was changed; try File → Your Projects.`,
          variant: 'destructive',
        });
      }
      if (cancelled()) { if (wanted) requestProjectInMix(wanted); return; }
    }

    const sameAsAccount = local && account && projectFingerprint(local.projectData) === projectFingerprint(account.projectData);
    if (account && (wanted || !local || sameAsAccount)) {
      if (!sameAsAccount) keepAsCheckpoint(keys);
      openVersion(account);
      return finishOpening(keys.autosave);
    }
    if (!local) return finishOpening(keys.autosave);
    setRecovery({
      starting: true,
      versions: uniqueVersions([local, ...(account ? [account] : []), ...readCheckpoints(read(keys.checkpoints))]),
    });
  };
  const startProjectRef = useRef(startProject);
  startProjectRef.current = startProject;
  useEffect(() => {
    let gone = false;
    void startProjectRef.current(backupKeys, () => gone);
    return () => { gone = true; };
  }, [backupKeys]);

  const handleShowVersions = () => {
    let raw: string | null = null;
    try { raw = localStorage.getItem(backupKeys.checkpoints); } catch { /* storage unavailable */ }
    const versions = uniqueVersions(readCheckpoints(raw));
    if (versions.length) setRecovery({ starting: false, versions });
    else toast({ title: 'No earlier versions yet', description: 'One is kept every 30 seconds while you work.' });
  };

  const handleNewProject = () => {
    if (confirm('Create new project? This will clear all tracks.')) {
      setTracks([]);
      setMarkers([]);
      loadMixMaster(null);
      setSelectedTrack(null);
      // A new project must not overwrite the previously opened account project.
      setCloudProject(null);
      toast({
        title: "New Project",
        description: "Created new empty project",
      });
    }
  };

  // File → Save: writes the studio snapshot to the user's account (free for
  // everyone — product review M1/M3). Creates the project on first save.
  const handleSaveProject = async () => {
    if (!projectReady) return; // still opening: there is nothing of theirs on screen yet
    if (!needAccountTo('save this project', () => void saveProjectRef.current())) return;
    pushProjectCheckpoint('manual-save');
    try {
      const projectData = await withUploadedAudio(buildProjectData());
      const saved = await saveProjectToCloud({
        id: cloudProject?.id,
        name: cloudProject?.name || `Untitled ${new Date().toLocaleDateString()}`,
        data: projectData,
      });
      setCloudProject({ id: saved.id, name: saved.name });
      lastCloudSaveRef.current = projectFingerprint(projectData);
      toast({ title: "Saved to your account", description: saved.name });
    } catch (err) {
      toast({
        title: "Save failed",
        description: `${String((err as Error)?.message ?? err)} — use File → Download Project File to keep a copy.`,
        variant: "destructive",
      });
    }
  };

  // Ctrl/Cmd+S saves to the account, Ctrl/Cmd+O opens your projects — the
  // menu advertised both but nothing handled them (the browser's own "Save
  // page" fired). Same meaning on every view, Multitrack included.
  const saveProjectRef = useRef(handleSaveProject);
  saveProjectRef.current = handleSaveProject;
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === 's') {
        e.preventDefault();
        void saveProjectRef.current();
      } else if (key === 'o') {
        e.preventDefault();
        setShowProjectsDialog(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleDownloadProjectFile = () => {
    if (!downloadProject(buildProjectData())) return;
    toast({ title: "Project file downloaded", description: "Open it later with File → Open Project File…" });
  };

  const handleLoadProject = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const projectData = JSON.parse(text);
        applyProjectData(projectData);
        pushProjectCheckpoint('restore');
        toast({
          title: "Project Loaded",
          description: file.name,
        });
      } catch (err) {
        console.error(err);
        toast({
          title: "Load Failed",
          description: "Invalid project file",
          variant: "destructive",
        });
      }
    };
    input.click();
  };

  const handleExport = async () => {
    await saveBeatMix();
  };

  // Edit menu actions
  const handleCut = () => {
    if (!selectedTrack) {
      toast({ title: 'No Selection', description: 'Select a track to cut' });
      return;
    }

    const track = tracks.find((t) => t.id === selectedTrack);
    if (!track) {
      toast({ title: 'No Selection', description: 'Select a track to cut' });
      return;
    }

    trackClipboardRef.current = {
      ...track,
      notes: Array.isArray(track.notes) ? [...track.notes] : [],
    };
    const remaining = tracks.filter((t) => t.id !== selectedTrack);
    setTracks(remaining);
    setSelectedTrack(remaining[0]?.id ?? null);
    toast({ title: 'Cut', description: `${track.name} cut` });
  };

  const handleCopy = () => {
    if (!selectedTrack) {
      toast({ title: 'No Selection', description: 'Select a track to copy' });
      return;
    }

    const track = tracks.find((t) => t.id === selectedTrack);
    if (!track) {
      toast({ title: 'No Selection', description: 'Select a track to copy' });
      return;
    }

    trackClipboardRef.current = {
      ...track,
      notes: Array.isArray(track.notes) ? [...track.notes] : [],
    };
    toast({ title: 'Copy', description: `${track.name} copied` });
  };

  const handlePaste = () => {
    const clip = trackClipboardRef.current;
    if (!clip) {
      toast({ title: 'Nothing to paste' });
      return;
    }

    const id = `track-${crypto.randomUUID ? crypto.randomUUID() : Date.now()}`;
    const pasted: StudioTrack = {
      ...clip,
      id,
      name: `${clip.name} (Paste)`,
      notes: Array.isArray(clip.notes) ? [...clip.notes] : [],
    };
    setTracks([...tracks, pasted]);
    setSelectedTrack(pasted.id);
    toast({ title: 'Paste', description: `${clip.name} pasted` });
  };

  const handleDuplicate = () => {
    if (!selectedTrack) {
      toast({ title: "No Selection", description: "Select a track to duplicate" });
      return;
    }

    const trackToDupe = tracks.find(t => t.id === selectedTrack);
    if (!trackToDupe) {
      toast({ title: "Missing Track", description: "Could not find track to duplicate" });
      return;
    }

    const newTrack = duplicateTrackData(trackToDupe) as StudioTrack;
    setTracks([...tracks, newTrack]);
    setSelectedTrack(newTrack.id);
    toast({ title: "Duplicated", description: `Created copy of ${trackToDupe.name}` });
  };

  const handleDelete = () => {
    const track = tracks.find((t) => t.id === selectedTrack);
    if (!track) {
      toast({ title: 'No Selection', description: 'Select a track to delete' });
      return;
    }
    setTracks(tracks.filter(t => t.id !== selectedTrack));
    setSelectedTrack(null);
    toast({ title: 'Deleted', description: `${track.name}. Undo brings it back.` });
  };

  // Create menu actions
  const handleNewMIDITrack = () => {
    const newTrack: StudioTrack = {
      id: `track-${Date.now()}`,
      name: `MIDI ${tracks.length + 1}`,
      kind: 'midi',
      type: 'midi',
      instrument: 'piano',
      notes: [],
      volume: 0.8,
      pan: 0,
      muted: false,
      solo: false,
      lengthBars: 4,
      startBar: 0,
      source: 'user-created',
      bpm: 120,
      payload: createTrackPayload({ type: 'midi' }),
      data: {},
      sendA: -60,
      sendB: -60,
    };
    setTracks([...tracks, newTrack]);
    setSelectedTrack(newTrack.id);
    setActiveView('arrangement');
    setTimelineExpanded(true);
    toast({ title: "MIDI Track Created", description: newTrack.name });
  };

  const handleNewAudioTrack = () => {
    const newTrack: StudioTrack = {
      id: `track-${Date.now()}`,
      name: `Audio ${tracks.length + 1}`,
      kind: 'audio',
      type: 'audio',
      instrument: 'audio',
      notes: [],
      volume: 0.8,
      pan: 0,
      muted: false,
      solo: false,
      lengthBars: 4,
      startBar: 0,
      source: 'user-created',
      bpm: 120,
      payload: createTrackPayload({ type: 'audio' }),
      data: {},
      sendA: -60,
      sendB: -60,
    };
    setTracks([...tracks, newTrack]);
    setSelectedTrack(newTrack.id);
    setActiveView('arrangement');
    setTimelineExpanded(true);
    toast({ title: "Audio Track Created", description: newTrack.name });
  };

  const handleNewInstrumentTrack = () => {
    handleNewMIDITrack();
    setInstrumentsExpanded(true); // where its sound is chosen
  };

  const handleChooseInstrument = (instrument: { value: string; label: string }) => {
    const track = tracksRef.current.find((t) => t.id === selectedTrack);
    if (!track || trackAudioUrl(track)) {
      toast({ title: track ? `${track.name} is a recording` : 'Select a track first', description: 'Instruments play notes. Click a track that has notes, or make one with Create, New MIDI Track.' });
      return;
    }
    setTracks((prev) => prev.map((t) => (t.id === track.id ? { ...t, instrument: instrument.value } : t)));
    toast({ title: instrument.label, description: `Now on ${track.name}` });
  };

  const handleEmptyClip = () => {
    const track = tracksRef.current.find((t) => t.id === selectedTrack);
    if (!track || trackAudioUrl(track)) {
      toast({ title: 'Select a track for notes', description: 'An empty clip is somewhere to write notes.' });
      return;
    }
    const bar = getCurrentBar();
    const edit = addEmptyClip(track, (bar - 1) * 4, 16);
    if (!edit) {
      toast({ title: 'No room there', description: `${track.name} already has a clip in bars ${bar} to ${bar + 3}. Move the playhead to an empty spot.` });
      return;
    }
    editClips(track.id, edit);
    setActiveView('arrangement');
    toast({ title: 'Empty clip added', description: `${track.name}, bars ${bar} to ${bar + 3}. Double-click it to write notes.` });
  };

  // Mix menu actions
  const [trackBusy, setTrackBusy] = useState(false);
  /** Runs one change on the selected track, as one undo step. */
  const changeTrack = async (
    change: (track: StudioTrack) => StudioTrack | null | Promise<StudioTrack | null>,
    done: (track: StudioTrack) => { title: string; description?: string },
    nothing: string,
    apply = (next: StudioTrack) => setTracks((prev) => prev.map((t) => (t.id === next.id ? next : t))),
    trackId = selectedTrack,
  ) => {
    const track = tracksRef.current.find((t) => t.id === trackId);
    if (!track) {
      toast({ title: 'Select a track first', description: 'Click its name in the timeline.' });
      return;
    }
    if (trackBusy) return;
    setTrackBusy(true);
    try {
      const next = await change(track);
      if (!next) toast({ title: 'Nothing changed', description: nothing });
      else if (tracksRef.current.find((t) => t.id === track.id) !== track) stillWorking();
      else {
        apply(next);
        toast(done(track));
      }
    } catch (err) {
      toast({ title: 'That did not work', description: String((err as Error)?.message ?? err), variant: 'destructive' });
    } finally {
      setTrackBusy(false);
    }
  };
  const EMPTY = 'The track is empty.';

  const handleNormalize = () => changeTrack((t) => normalizeTrack(t, storeBpm),
    (t) => ({ title: 'Normalized', description: `The loudest moment of ${t.name} is now at full level.` }), EMPTY);
  const handleReverse = () => changeTrack((t) => reverseTrack(t, storeBpm),
    (t) => ({ title: 'Reversed', description: `${t.name} now plays backwards.` }), EMPTY);
  const handleFade = (end: 'in' | 'out') => changeTrack(async (t) => fadeTrack(t, end, await clipTimeOf(t, storeBpm)),
    (t) => ({ title: end === 'in' ? 'Fade in added' : 'Fade out added', description: `One bar, on ${t.name}.` }), EMPTY);

  const handleBounceToAudio = (trackId = selectedTrack) => changeTrack((t) => bounceTrack(t, tracksRef.current, storeBpm),
    (t) => ({ title: 'Bounced to audio', description: `${t.name} is muted, and its sound is on a new track.` }), EMPTY,
    (audio) => {
      setTracks((prev) => prev.flatMap((t) => (t.id === trackId ? [{ ...t, muted: true }, audio] : [t])));
      setSelectedTrack(audio.id);
    }, trackId);
  const handleFreezeTrack = (trackId = selectedTrack) => (isFrozen(tracksRef.current.find((t) => t.id === trackId))
    ? changeTrack(unfreezeTrack, (t) => ({ title: 'Unfrozen', description: `${t.name} can be edited again.` }), EMPTY, undefined, trackId)
    : changeTrack((t) => freezeTrack(t, tracksRef.current, storeBpm),
      (t) => ({ title: 'Frozen', description: `${t.name} is now a recording of itself. Unfreeze it to edit it again.` }), EMPTY, undefined, trackId));
  const handleFlattenTrack = () => changeTrack(flattenTrack,
    (t) => ({ title: 'Flattened', description: `${t.name} is audio for good now.` }), 'Freeze the track first. Flatten then keeps only its sound.');

  const openGroupDialog = () => {
    if (tracks.length < 2) {
      toast({ title: 'A group needs two tracks', description: 'Add another track first.' });
      return;
    }
    setGroupDraft({ name: '', ids: selectedTrack ? [selectedTrack] : [] });
  };
  const handleGroupTracks = () => {
    if (!groupDraft || groupDraft.ids.length < 2) return;
    setTracks((prev) => groupTracks(prev, groupDraft.ids, groupDraft.name));
    toast({ title: `${groupDraft.name.trim() || 'Group'}: ${groupDraft.ids.length} tracks`, description: 'Mute, solo or turn one down and the rest follow.' });
    setGroupDraft(null);
  };
  const selectedGroup = groupOf(tracks.find((t) => t.id === selectedTrack));
  const handleUngroupTracks = () => {
    if (!selectedGroup) return;
    setTracks((prev) => ungroupTracks(prev, selectedGroup.id));
    toast({ title: 'Ungrouped', description: `The tracks in ${selectedGroup.name} are on their own again.` });
  };

  const handleSoloAll = () => {
    setTracks(tracks.map(t => ({ ...t, solo: true })));
    toast({ title: "Solo All", description: "All tracks soloed" });
  };

  const handleMuteAll = () => {
    setTracks(tracks.map(t => ({ ...t, muted: true })));
    toast({ title: "Mute All", description: "All tracks muted" });
  };

  const handleUnsoloAll = () => {
    setTracks(tracks.map(t => ({ ...t, solo: false })));
    toast({ title: "Unsolo All", description: "All tracks unsoloed" });
  };

  const handleUnmuteAll = () => {
    setTracks(tracks.map(t => ({ ...t, muted: false })));
    toast({ title: "Unmute All", description: "All tracks unmuted" });
  };

  const handleResetFaders = () => {
    setTracks(tracks.map(t => ({ ...t, volume: 0.8 })));
    toast({ title: "Reset Faders", description: "All faders reset to 0dB" });
  };

  const handleResetPan = () => {
    setTracks(tracks.map(t => ({ ...t, pan: 0 })));
    toast({ title: "Reset Pan", description: "All pan controls centered" });
  };

  // Arrange menu actions (handleLoopSelection and handleAddMarker defined earlier)

  const handleSnapToGrid = () => {
    setSnapToGridEnabled((prev) => {
      const next = !prev;
      toast({ title: 'Snap to Grid', description: next ? 'Enabled' : 'Disabled' });
      return next;
    });
  };

  const handleToggleFullScreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
        toast({ title: 'Full Screen', description: 'Enabled' });
      } else {
        await document.exitFullscreen();
        toast({ title: 'Full Screen', description: 'Disabled' });
      }
    } catch {
      toast({ title: 'Full Screen', description: 'Not available in this browser', variant: 'destructive' });
    }
  };

  // Window menu actions
  const handleResetLayout = () => {
    setActiveView('arrangement');
    setInstrumentsExpanded(false);
    setShowSampleBrowser(false);
    setShowInspector(false);
    toast({ title: 'Layout reset' });
  };

  // Tools menu actions
  const handleTuner = () => setShowTuner(true);

  const handleMetronome = () => {
    const newState = !metronomeEnabled;
    setMetronomeEnabled(newState);
    toast({ 
      title: newState ? "Metronome On" : "Metronome Off", 
      description: newState ? "Clicks when you press Play" : undefined
    });
  };

  const handleMusicGenerated = (_audioUrl: string, metadata: any) => {
    // Close the generation modal and sync BPM.
    if (metadata?.bpm) {
      setSessionSettings(prev => ({ ...prev, bpm: metadata.bpm }));
    }
    setShowMusicGen(false);
  };

  const handleLyricsSaved = (lyrics: string, sections: any[]) => {
    // Add or update lyrics track
    const lyricsTrack = tracks.find(t => t.type === 'lyrics');
    if (lyricsTrack) {
      setTracks(tracks.map(t =>
        t.type === 'lyrics' ? { ...t, data: { lyrics, sections } } : t
      ));
    } else {
      const newTrack: StudioTrack = {
        id: `track-${Date.now()}`,
        name: 'Lyrics',
        kind: 'aux',
        type: 'lyrics',
        data: { lyrics, sections },
        notes: [], // Initialize notes array
        volume: 1,
        pan: 0,
        muted: false,
        solo: false,
        lengthBars: 8,
        startBar: 0,
        source: 'lyrics',
        bpm: 120,
        payload: createTrackPayload({ type: 'lyrics' }),
        sendA: -60,
        sendB: -60,
      };
      setTracks([...tracks, newTrack]);
    }
    setShowLyricsFocus(false);
  };

  // Mobile Layout - Simplified UI for touch devices
  if (isMobile) {
    const mobileTabMap: Record<string, typeof activeView> = {
      'home': 'arrangement',
      'piano': 'piano-roll',
      'beats': 'beat-lab',
      'lyrics': 'lyrics',
      'ai': 'ai-studio',
      'upload': 'song-uploader',
      'more': 'mixer',
    };
    
    const handleMobileTabChange = (tab: string) => {
      const view = mobileTabMap[tab];
      if (view) setActiveView(view);
    };
    
    const getMobileTab = (): 'home' | 'piano' | 'beats' | 'lyrics' | 'ai' | 'upload' | 'more' => {
      switch (activeView) {
        case 'piano-roll': return 'piano';
        case 'beat-lab': return 'beats';
        case 'lyrics': return 'lyrics';
        case 'ai-studio': return 'ai';
        case 'song-uploader': return 'upload';
        case 'mixer': return 'more';
        default: return 'home';
      }
    };
    
    return (
      <MobileStudioLayout
        activeTab={getMobileTab()}
        onTabChange={handleMobileTabChange}
        isPlaying={transportPlaying}
        onPlay={() => transportPlaying ? pauseTransport() : startTransport()}
        onStop={stopTransport}
        bpm={tempo}
        currentKey={currentKey}
      >
        {/* Mobile Content Views */}
        <div className="h-full overflow-auto">
          {activeView === 'piano-roll' && (
            renderPianoRoll(selectedTrack)
          )}
          {activeView === 'beat-lab' && renderBeatLab()}
          {activeView === 'lyrics' && <LyricLab />}
          {activeView === 'ai-studio' && (
            <div className="p-4">
              <div className="h-full min-h-[520px]"><AstutelyChatbot embedded /></div>
            </div>
          )}
          {activeView === 'song-uploader' && <SongUploader />}
          {/* These two views had no mobile branch → blank screen (review M11). */}
          {activeView === 'audio-tools' && (
            <React.Suspense fallback={<TabLoadingFallback />}><AudioToolsPage /></React.Suspense>
          )}
          {activeView === 'mixer' && <ProfessionalMixer />}
          {activeView === 'arrangement' && (
            <div className="p-4 space-y-4">
              <h2 className="text-xl font-bold">Welcome to Studio</h2>
              <p className="text-gray-400 text-sm">Select a tab below to get started</p>
              <div className="grid grid-cols-2 gap-3">
                <button onClick={() => setActiveView('piano-roll')} className="p-4 bg-gray-800 rounded-xl flex flex-col items-center gap-2 active:scale-95 transition-transform border border-cyan-500/30 hover:border-cyan-400/60 hover:shadow-[0_0_15px_rgba(6,182,212,0.2)]">
                  <Piano className="w-8 h-8 text-cyan-400" />
                  <span className="text-sm font-medium">Piano Roll</span>
                </button>
                <button onClick={() => setActiveView('beat-lab')} className="p-4 bg-gray-800 rounded-xl flex flex-col items-center gap-2 active:scale-95 transition-transform border border-cyan-500/30 hover:border-cyan-400/60 hover:shadow-[0_0_15px_rgba(6,182,212,0.2)]">
                  <Layers className="w-8 h-8 text-cyan-400" />
                  <span className="text-sm font-medium">Beat Lab</span>
                </button>
                <button onClick={() => setActiveView('lyrics')} className="p-4 bg-gray-800 rounded-xl flex flex-col items-center gap-2 active:scale-95 transition-transform border border-green-500/30 hover:border-green-400/60 hover:shadow-[0_0_15px_rgba(34,197,94,0.2)]">
                  <FileText className="w-8 h-8 text-green-400" />
                  <span className="text-sm font-medium">Lyrics</span>
                </button>
                <button onClick={() => navigate('/studio/ai')} className="p-4 bg-gray-800 rounded-xl flex flex-col items-center gap-2 active:scale-95 transition-transform border border-yellow-500/30 hover:border-yellow-400/60 hover:shadow-[0_0_15px_rgba(234,179,8,0.2)]">
                  <Wand2 className="w-8 h-8 text-yellow-400" />
                  <span className="text-sm font-medium">AI Studio</span>
                </button>
                <button onClick={() => setActiveView('audio-tools')} className="p-4 bg-gray-800 rounded-xl flex flex-col items-center gap-2 active:scale-95 transition-transform border border-orange-500/30 hover:border-orange-400/60 hover:shadow-[0_0_15px_rgba(249,115,22,0.2)]">
                  <Wrench className="w-8 h-8 text-orange-400" />
                  <span className="text-sm font-medium">Tools</span>
                </button>
                <button onClick={() => setActiveView('mixer')} className="p-4 bg-gray-800 rounded-xl flex flex-col items-center gap-2 active:scale-95 transition-transform border border-fuchsia-500/30 hover:border-fuchsia-400/60 hover:shadow-[0_0_15px_rgba(217,70,239,0.2)]">
                  <Sliders className="w-8 h-8 text-fuchsia-400" />
                  <span className="text-sm font-medium">Mixer</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </MobileStudioLayout>
    );
  }

  // Desktop Layout - Full featured UI
  return (
    <WindowManagerProvider>
    <div className="h-full w-full flex flex-col bg-black astutely-app astutely-scanlines astutely-grid-bg astutely-scrollbar overflow-visible isolate">
      {/* Floating Window Renderer — renders all open draggable windows */}
      <React.Suspense fallback={null}>
        <StudioWindowRenderer
          getProjectData={buildProjectData}
          onProjectLoaded={(data) => { applyProjectData(data); pushProjectCheckpoint('restore'); }}
          slicerBpm={tempo}
          freezeTracks={tracks as StudioTrack[]}
          freezeBusy={trackBusy}
          onFreezeTrack={(id) => void handleFreezeTrack(id)}
          onBounceTrack={(id) => void handleBounceToAudio(id)}
        />
      </React.Suspense>
      {recovery && (
        <RecoveryDialog
          versions={recovery.versions}
          dismissLabel={recovery.starting ? 'Start fresh' : 'Cancel'}
          onOpen={(version) => {
            if (recovery.starting) keepAsCheckpoint(backupKeys!);
            else pushProjectCheckpoint('restore');
            openVersion(version);
            finishOpening(backupKeys!.autosave);
          }}
          onDismiss={() => {
            if (!recovery.starting) return setRecovery(null);
            keepAsCheckpoint(backupKeys!);
            setCloudProject(null); // fresh work must not replace the saved project
            finishOpening(backupKeys!.autosave);
          }}
        />
      )}
      <Dialog open={showProjectsDialog} onOpenChange={setShowProjectsDialog}>
        <DialogContent className="max-w-lg bg-transparent border-none p-0 shadow-none">
          <DialogTitle className="sr-only">Your projects</DialogTitle>
          <React.Suspense fallback={<TabLoadingFallback />}>
            <ProjectManagerPanel
              getProjectData={buildProjectData}
              onProjectLoaded={(data) => { applyProjectData(data); pushProjectCheckpoint('restore'); }}
              onClose={() => setShowProjectsDialog(false)}
            />
          </React.Suspense>
        </DialogContent>
      </Dialog>
      {/* Top Bar */}
      <div className="min-h-14 bg-black/80 border-b border-cyan-500/30 backdrop-blur-md flex items-center gap-x-2 gap-y-1 flex-wrap px-2 sm:px-4 py-1 justify-between flex-shrink-0 astutely-header relative z-[1000]">
        <div className="flex items-center gap-x-2 sm:gap-x-4 gap-y-1 flex-wrap min-w-0">
          <h1 className="text-base sm:text-xl font-black tracking-[0.2em] sm:tracking-[0.3em] astutely-gradient-text uppercase hidden sm:block">CodedSwitch</h1>
          <DesktopBridgeToggle />
          <Button
            variant="ghost"
            size="sm"
            className="astutely-button shrink-0"
            title={menuBarExpanded ? 'Hide menus' : 'Show File / Edit / View menus'}
            onClick={() => setMenuBarExpanded(v => !v)}
          >
            ☰
          </Button>
          <div className={cn(
              // Wrap at EVERY width, and let the bar grow to fit. With
              // `md:flex-nowrap` these eight menu buttons could neither wrap nor
              // shrink (no min-w-0), so on desktop the row overflowed its flex
              // parent and printed straight over the right-hand controls —
              // "Listen" and "MIDI" rendered on top of each other.
              "gap-0.5 flex-wrap min-w-0",
              menuBarExpanded ? "flex" : "hidden",
            )} ref={menuBarRef}>
            <div className="relative">
              <Button variant="ghost" size="sm" className="astutely-button" onClick={() => setOpenMenu(openMenu === 'file' ? null : 'file')}>File ▼</Button>
              {openMenu === 'file' && (
              <div className="absolute top-full left-0 bg-black/90 backdrop-blur-md border border-cyan-500/40 rounded-lg shadow-[0_0_30px_rgba(6,182,212,0.3)] w-56 z-[9999] astutely-panel">
                <button onClick={menuAction(handleNewProject)} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item">
                  <span>New Project</span>
                </button>
                <button onClick={menuAction(() => setShowProjectsDialog(true))} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item">
                  <span>Open Project...</span>
                  <span className="text-xs text-cyan-400">Ctrl+O</span>
                </button>
                <button onClick={menuAction(handleLoadProject)} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item">
                  <span>Open Project File...</span>
                </button>
                <button onClick={menuAction(handleShowVersions)} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item">
                  <span>Earlier Versions...</span>
                </button>
                <div className="border-t border-cyan-500/30 my-1"></div>
                <button onClick={menuAction(handleSaveProject)} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item">
                  <span>{cloudProject ? `Save "${cloudProject.name}"` : 'Save Project'}</span>
                  <span className="text-xs text-cyan-400">Ctrl+S</span>
                </button>
                <button onClick={menuAction(handleDownloadProjectFile)} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item">
                  <span>Download Project File</span>
                </button>
                <div className="border-t border-cyan-500/30 my-1"></div>
                <button onClick={menuAction(() => setActiveView('song-uploader'))} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item">
                  <span>Import Audio...</span>
                </button>
                <div className="border-t border-cyan-500/30 my-1"></div>
                <button onClick={menuAction(handleExport)} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item">
                  <span>Export Audio...</span>
                  <span className="text-xs text-gray-500">Ctrl+E</span>
                </button>
              </div>
              )}
            </div>
            <div className="relative">
              <Button variant="ghost" size="sm" className="astutely-button" onClick={() => setOpenMenu(openMenu === 'edit' ? null : 'edit')}>Edit ▼</Button>
              {openMenu === 'edit' && (
              <div className="absolute top-full left-0 bg-black/90 backdrop-blur-md border border-cyan-500/40 rounded-lg shadow-[0_0_30px_rgba(6,182,212,0.3)] w-56 z-[9999] astutely-panel">
                <button onClick={menuAction(handleUndo)} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item">
                  <span>Undo</span>
                  <span className="text-xs text-cyan-400">Ctrl+Z</span>
                </button>
                <button onClick={menuAction(handleRedo)} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item">
                  <span>Redo</span>
                  <span className="text-xs text-cyan-400">Ctrl+Y</span>
                </button>
                <div className="border-t border-cyan-500/30 my-1"></div>
                <button onClick={menuAction(handleCut)} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item">
                  <span>Cut</span>
                </button>
                <button onClick={menuAction(handleCopy)} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item">
                  <span>Copy</span>
                </button>
                <button onClick={menuAction(handlePaste)} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item">
                  <span>Paste</span>
                </button>
                <button onClick={menuAction(handleDuplicate)} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item disabled:opacity-40 disabled:cursor-default">
                  <span>Duplicate</span>
                </button>
                <button onClick={menuAction(handleDelete)} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item disabled:opacity-40 disabled:cursor-default">
                  <span>Delete</span>
                </button>
              </div>
              )}
            </div>
            <div className="relative">
              <Button variant="ghost" size="sm" className="astutely-button" onClick={() => setOpenMenu(openMenu === 'view' ? null : 'view')}>View ▼</Button>
              {openMenu === 'view' && (
              <div className="absolute top-full left-0 bg-black/90 backdrop-blur-md border border-cyan-500/40 rounded-lg shadow-[0_0_30px_rgba(6,182,212,0.3)] w-56 z-[9999] astutely-panel">
                <button onClick={menuAction(() => setActiveView('arrangement'))} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item">
                  <span>{activeView === 'arrangement' ? '✓' : '  '} Arrangement</span>
                  <span className="text-xs text-cyan-400">4</span>
                </button>
                <button onClick={menuAction(() => setActiveView('beat-lab'))} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item">
                  <span>{activeView === 'beat-lab' ? '✓' : '  '} Beat Lab</span>
                  <span className="text-xs text-cyan-400">1</span>
                </button>
                <button onClick={menuAction(() => setActiveView('piano-roll'))} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item">
                  <span>{activeView === 'piano-roll' ? '✓' : '  '} Piano Roll</span>
                  <span className="text-xs text-cyan-400">2</span>
                </button>
                <button onClick={menuAction(() => setActiveView('mixer'))} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item">
                  <span>{activeView === 'mixer' ? '✓' : '  '} Mixer</span>
                  <span className="text-xs text-cyan-400">3</span>
                </button>
                <div className="border-t border-cyan-500/30 my-1"></div>
                <button onClick={menuAction(() => navigate('/studio/ai'))} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item">
                  <span>Astutely AI</span>
                </button>
                <button onClick={menuAction(() => navigate('/studio/ai?tool=codebeat'))} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item">
                  <span>Codebeat</span>
                </button>
                <button onClick={menuAction(() => setActiveView('lyrics'))} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item">
                  <span>{activeView === 'lyrics' ? '✓' : '  '} Lyrics</span>
                </button>
                <button onClick={menuAction(() => setActiveView('audio-tools'))} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item">
                  <span>{activeView === 'audio-tools' ? '✓' : '  '} Audio Tools</span>
                </button>
                <button onClick={menuAction(() => setActiveView('song-uploader'))} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item">
                  <span>{activeView === 'song-uploader' ? '✓' : '  '} Upload</span>
                </button>
                <div className="border-t border-cyan-500/30 my-1"></div>
                <button onClick={menuAction(() => setInstrumentsExpanded(!instrumentsExpanded))} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item">
                  <span>{instrumentsExpanded ? '✓' : '  '} Instrument Library</span>
                </button>
                <button onClick={menuAction(() => { setShowSampleBrowser(!showSampleBrowser); toast({ title: showSampleBrowser ? "Sample Browser Hidden" : "Sample Browser Shown" }); })} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item">
                  <span>{showSampleBrowser ? '✓' : '  '} Sample Browser</span>
                </button>
                <button onClick={menuAction(() => { setShowInspector(!showInspector); toast({ title: showInspector ? "Inspector Hidden" : "Inspector Shown" }); })} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item">
                  <span>{showInspector ? '✓' : '  '} Inspector</span>
                </button>
                <div className="border-t border-cyan-500/30 my-1"></div>
                <button onClick={menuAction(() => timelineZoomRef.current?.('in'))} disabled={activeView !== 'arrangement'} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item disabled:opacity-40 disabled:cursor-default">
                  <span>Zoom In</span>
                </button>
                <button onClick={menuAction(() => timelineZoomRef.current?.('out'))} disabled={activeView !== 'arrangement'} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item disabled:opacity-40 disabled:cursor-default">
                  <span>Zoom Out</span>
                </button>
                <button onClick={menuAction(() => timelineZoomRef.current?.('fit'))} disabled={activeView !== 'arrangement'} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item disabled:opacity-40 disabled:cursor-default">
                  <span>Zoom to Fit</span>
                </button>
                <div className="border-t border-cyan-500/30 my-1"></div>
                <button onClick={menuAction(handleToggleFullScreen)} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item">
                  <span>Full Screen</span>
                  <span className="text-xs text-cyan-400">F11</span>
                </button>
              </div>
              )}
            </div>

            {/* CREATE Menu */}
            <div className="relative">
              <Button variant="ghost" size="sm" className="astutely-button" onClick={() => setOpenMenu(openMenu === 'create' ? null : 'create')}>Create ▼</Button>
              {openMenu === 'create' && (
              <div className="absolute top-full left-0 bg-black/90 backdrop-blur-md border border-cyan-500/40 rounded-lg shadow-[0_0_30px_rgba(6,182,212,0.3)] w-56 z-[9999] astutely-panel">
                <button onClick={menuAction(handleNewMIDITrack)} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item">
                  <span>New MIDI Track</span>
                </button>
                <button onClick={menuAction(handleNewAudioTrack)} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item">
                  <span>New Audio Track</span>
                </button>
                <button onClick={menuAction(handleNewInstrumentTrack)} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer bg-transparent border-none text-cyan-100 astutely-menu-item">
                  New Instrument Track
                </button>
                <div className="border-t border-cyan-500/30 my-1"></div>
                <button onClick={menuAction(() => setActiveView('mixer'))} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item disabled:opacity-40 disabled:cursor-default">
                  <span>EQ and Effects...</span>
                </button>
                <button onClick={menuAction(() => setInstrumentsExpanded(true))} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item disabled:opacity-40 disabled:cursor-default">
                  <span>Choose Instrument...</span>
                </button>
                <div className="border-t border-cyan-500/30 my-1"></div>
                <button onClick={menuAction(handleEmptyClip)} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item disabled:opacity-40 disabled:cursor-default">
                  <span>Empty Clip</span>
                </button>
              </div>
              )}
            </div>

            {/* ARRANGE Menu */}
            <div className="relative">
              <Button variant="ghost" size="sm" className="astutely-button" onClick={() => setOpenMenu(openMenu === 'arrange' ? null : 'arrange')}>Arrange ▼</Button>
              {openMenu === 'arrange' && (
              <div className="absolute top-full left-0 bg-black/90 backdrop-blur-md border border-cyan-500/40 rounded-lg shadow-[0_0_30px_rgba(6,182,212,0.3)] w-56 z-[9999] astutely-panel">
                <button onClick={menuAction(() => openTimeDialog('insert'))} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item disabled:opacity-40 disabled:cursor-default">
                  <span>Insert Time...</span>
                </button>
                <button onClick={menuAction(() => openTimeDialog('delete'))} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item disabled:opacity-40 disabled:cursor-default">
                  <span>Delete Time...</span>
                </button>
                <button onClick={menuAction(() => openTimeDialog('duplicate'))} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item disabled:opacity-40 disabled:cursor-default">
                  <span>Duplicate Time...</span>
                </button>
                <div className="border-t border-cyan-500/30 my-1"></div>
                <button onClick={menuAction(() => handleSetLoopLength(4))} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item disabled:opacity-40 disabled:cursor-default">
                  <span>Loop 4 Bars Here</span>
                </button>
                <button onClick={menuAction(() => openTimeDialog('loop'))} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item disabled:opacity-40 disabled:cursor-default">
                  <span>Set Loop Length...</span>
                </button>
                <div className="border-t border-gray-700 my-1"></div>
                <button onClick={menuAction(handleAddMarker)} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item">
                  <span>Add Marker</span>
                </button>
                <button onClick={menuAction(() => setShowMarkerListDialog(true))} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer bg-transparent border-none text-cyan-100 astutely-menu-item">
                  Marker List...
                </button>
                <div className="border-t border-gray-700 my-1"></div>
                <button onClick={menuAction(handleSnapToGrid)} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item">
                  <span>{snapToGridEnabled ? '✓' : '  '} Snap to Grid</span>
                </button>
                <div className="border-t border-cyan-500/30 my-1"></div>
                <button onClick={menuAction(() => setShowGridDialog(true))} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item disabled:opacity-40 disabled:cursor-default">
                  <span>Grid... ({grid.size === 'auto' ? 'auto' : grid.size}{grid.triplet ? ' triplet' : ''})</span>
                </button>
                <button onClick={menuAction(() => setShowTempoMapDialog(true))} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer bg-transparent border-none text-cyan-100 astutely-menu-item">
                  Tempo...
                </button>
                <button onClick={menuAction(() => setShowKeySignatureDialog(true))} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer bg-transparent border-none text-cyan-100 astutely-menu-item">
                  Key...
                </button>
              </div>
              )}
            </div>

            {/* MIX Menu */}
            <div className="relative">
              <Button variant="ghost" size="sm" className="astutely-button" onClick={() => setOpenMenu(openMenu === 'mix' ? null : 'mix')}>Mix ▼</Button>
              {openMenu === 'mix' && (
              <div className="absolute top-full left-0 bg-black/90 backdrop-blur-md border border-cyan-500/40 rounded-lg shadow-[0_0_30px_rgba(6,182,212,0.3)] w-56 z-[9999] astutely-panel">
                <button onClick={menuAction(() => void handleNormalize())} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item disabled:opacity-40 disabled:cursor-default">
                  <span>Normalize</span>
                </button>
                <button onClick={menuAction(() => void handleReverse())} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item disabled:opacity-40 disabled:cursor-default">
                  <span>Reverse</span>
                </button>
                <button onClick={menuAction(() => void handleFade('in'))} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item disabled:opacity-40 disabled:cursor-default">
                  <span>Fade In</span>
                </button>
                <button onClick={menuAction(() => void handleFade('out'))} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item disabled:opacity-40 disabled:cursor-default">
                  <span>Fade Out</span>
                </button>
                <div className="border-t border-cyan-500/30 my-1"></div>
                <button onClick={menuAction(() => void handleBounceToAudio())} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item disabled:opacity-40 disabled:cursor-default">
                  <span>Bounce to Audio</span>
                </button>
                <button onClick={menuAction(() => void handleFreezeTrack())} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item disabled:opacity-40 disabled:cursor-default">
                  <span>{isFrozen(tracks.find((t) => t.id === selectedTrack)) ? 'Unfreeze Track' : 'Freeze Track'}</span>
                </button>
                <button onClick={menuAction(() => void handleFlattenTrack())} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item disabled:opacity-40 disabled:cursor-default">
                  <span>Flatten Track</span>
                </button>
                <div className="border-t border-cyan-500/30 my-1"></div>
                <button onClick={menuAction(openGroupDialog)} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item disabled:opacity-40 disabled:cursor-default">
                  <span>Group Tracks...</span>
                </button>
                <button onClick={menuAction(handleUngroupTracks)} disabled={!selectedGroup} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item disabled:opacity-40 disabled:cursor-default">
                  <span>Ungroup</span>
                </button>
                <div className="border-t border-cyan-500/20 my-1"></div>
                <button onClick={menuAction(handleSoloAll)} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer bg-transparent border-none text-cyan-100 astutely-menu-item">
                  Solo All Tracks
                </button>
                <button onClick={menuAction(handleMuteAll)} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer bg-transparent border-none text-cyan-100 astutely-menu-item">
                  Mute All Tracks
                </button>
                <button onClick={menuAction(handleUnsoloAll)} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer bg-transparent border-none text-cyan-100 astutely-menu-item">
                  Unsolo All
                </button>
                <button onClick={menuAction(handleUnmuteAll)} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer bg-transparent border-none text-cyan-100 astutely-menu-item">
                  Unmute All
                </button>
                <div className="border-t border-cyan-500/30 my-1"></div>
                <button onClick={menuAction(handleResetFaders)} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer bg-transparent border-none text-cyan-100 astutely-menu-item">
                  Reset All Faders
                </button>
                <button onClick={menuAction(handleResetPan)} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer bg-transparent border-none text-cyan-100 astutely-menu-item">
                  Reset All Pan
                </button>
              </div>
              )}
            </div>

            {/* MORE Menu - Flattened (no nested hover submenus) */}
            <div className="relative">
              <Button variant="ghost" size="sm" className="astutely-button" onClick={() => setOpenMenu(openMenu === 'more' ? null : 'more')}>More ▼</Button>
              {openMenu === 'more' && (
              <div className="absolute top-full left-0 bg-black/90 backdrop-blur-md border border-cyan-500/40 rounded-lg shadow-[0_0_30px_rgba(6,182,212,0.3)] w-56 z-[9999] astutely-panel max-h-[70vh] overflow-y-auto">
                <div className="px-4 py-1 text-xs text-cyan-400 font-semibold uppercase tracking-wider">Tools</div>
                <button onClick={menuAction(handleTuner)} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item">
                  <span>Tuning tone</span>
                </button>
                <button onClick={menuAction(handleMetronome)} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item">
                  <span>{metronomeEnabled ? '✓' : '  '} Metronome</span>
                </button>
                <button onClick={menuAction(() => setShowMetronomeSettings(true))} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item disabled:opacity-40 disabled:cursor-default">
                  <span>Metronome Settings...</span>
                </button>
                <button onClick={menuAction(() => { setShowAudioDetector(true); })} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer bg-transparent border-none text-cyan-100 astutely-menu-item">
                  Spectrum / Chord / BPM Detector
                </button>
                <div className="border-t border-cyan-500/30 my-1"></div>
                <div className="px-4 py-1 text-xs text-cyan-400 font-semibold uppercase tracking-wider">Window</div>
                <button onClick={menuAction(handleResetLayout)} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item">
                  <span>Reset Layout</span>
                </button>
                <button onClick={menuAction(() => setInstrumentsExpanded(!instrumentsExpanded))} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer bg-transparent border-none text-cyan-100 astutely-menu-item">
                  {instrumentsExpanded ? '✓' : '  '} Show Instrument Library
                </button>
                <button onClick={menuAction(handleToggleFullScreen)} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item">
                  <span>Full Screen</span>
                  <span className="text-xs text-cyan-400">F11</span>
                </button>
                <div className="border-t border-cyan-500/30 my-1"></div>
                <div className="px-4 py-1 text-xs text-cyan-400 font-semibold uppercase tracking-wider">Help</div>
                <button onClick={menuAction(showKeyboardShortcuts)} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item disabled:opacity-40 disabled:cursor-default">
                  <span>Keyboard Shortcuts</span>
                  <span className="text-xs text-cyan-400">?</span>
                </button>
                <button onClick={menuAction(() => window.open('/about', '_blank', 'noopener'))} className="w-full text-left px-4 py-2 hover:bg-cyan-500/20 text-sm cursor-pointer flex items-center justify-between bg-transparent border-none text-cyan-100 astutely-menu-item disabled:opacity-40 disabled:cursor-default">
                  <span>About CodedSwitch</span>
                </button>
              </div>
              )}
            </div>

          </div>
        </div>

        {/* Window Launcher Dock + Undo/Redo — right side of top bar */}
        <div className="flex items-center gap-2 shrink-0">
          <StudioListenPanel />
          <UndoRedoControls onUndo={handleUndo} onRedo={handleRedo} canUndo={trackHistory.length > 0} canRedo={trackFuture.length > 0} />
          <WindowLauncher />
        </div>
      </div>

      {/* Transport Controls — HIDDEN 2026-07-23: fully duplicated the global
          transport bar at the bottom (play/stop, record via the same
          getTimelineRecorder, loop, tempo). Kept the bottom bar as the one
          transport; this row is display:none so nothing else shifts. */}
        <div className="hidden w-full items-center gap-3 mt-2 mb-3 relative z-0 py-1 overflow-x-auto overflow-y-visible whitespace-nowrap">
          <div className="flex items-center gap-2 bg-black/60 border border-cyan-500/40 rounded px-3 h-12 shrink-0 astutely-panel">
            <Button
              size="sm"
              onClick={() => (transportPlaying ? pauseTransport() : startTransport())}
              className={transportPlaying ? "bg-green-600 hover:bg-green-500 astutely-button" : "bg-cyan-600 hover:bg-cyan-500 astutely-button"}
            >
              {transportPlaying ? <Pause className="w-4 h-4 mr-1" /> : <Play className="w-4 h-4 mr-1" />}
              {transportPlaying ? 'Pause' : 'Play'}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={async () => {
                if (recorderState.isRecording) {
                  const result = await getTimelineRecorder().stopRecording();
                  if (result) {
                    // Create a new audio track with the recording
                    addTrack(`Recording ${new Date().toLocaleTimeString()}`, 'audio');
                    // We need a tick to let the track render before we can set its payload,
                    // but for now let's use the current selected track if it's the new one,
                    // or just show a success toast and we can wire the payload directly.
                    toast({
                      title: "Recording Saved",
                      description: `Captured ${result.durationSeconds.toFixed(1)}s of audio.`,
                    });
                    
                    // The robust way is to update the store with the audioUrl
                    // Let's find the newly added track by assuming it's the last one added
                    // This will be handled in a useEffect looking for track creations or by direct store manipulation
                    const { useStudioStore } = await import('@/stores/useStudioStore');
                    const { useTrackStore } = await import('@/contexts/TrackStoreContext');
                    // Hack: Wait a tick for track store to update
                    setTimeout(() => {
                      const ts = document.querySelector('[data-track-type="audio"]:last-child') || null; // just an idea
                      // Better: dispatch a custom event with the Blob so that the track creation logic handles it
                      window.dispatchEvent(new CustomEvent('timeline-recording-complete', { detail: result }));
                    }, 100);
                  }
                } else {
                  // Start recording
                  const hasPerm = await getTimelineRecorder().requestPermission();
                  if (hasPerm) {
                    await getTimelineRecorder().startRecording(playheadPosition);
                    startTransport(); // start playback in sync
                    toast({ title: "Recording Started", description: "Sing or play into your mic!" });
                  } else {
                    toast({ title: "Mic Error", description: "Could not access microphone.", variant: "destructive" });
                  }
                }
              }}
              className={recorderState.isRecording ? "bg-red-600 hover:bg-red-500 text-white astutely-button border-red-500" : "astutely-button border-red-500/40 text-red-400 hover:bg-red-500/20"}
            >
              <Mic className="w-4 h-4 mr-1" />
              {recorderState.isRecording ? 'Stop Rec' : 'Rec'}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                stopTransport();
                seek(0);
              }}
              className="astutely-button border-cyan-500/40 text-cyan-100 hover:bg-cyan-500/20"
            >
              <Square className="w-4 h-4 mr-1" />
              Stop
            </Button>
            <div className="flex items-center gap-2 text-xs text-cyan-100 min-w-[110px]">
              <span className="font-semibold whitespace-nowrap">Bar {Math.max(1, Math.floor(playheadPosition / 16) + 1)}</span>
              <span className="text-cyan-400 whitespace-nowrap">Beat {Math.max(1, Math.floor(position % 4) + 1)}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 bg-black/60 border border-cyan-500/40 rounded px-3 h-12 shrink-0 astutely-panel">
            <Sliders className="w-4 h-4 text-cyan-400" />
            <span className="text-xs text-cyan-100 font-medium">Tempo</span>
            <div className="w-28">
              <Slider
                aria-label="Tempo"
                value={[tempo]}
                onValueChange={(value) => setTransportTempo(value[0])}
                max={200}
                min={40}
                step={1}
                className="w-full astutely-slider"
              />
            </div>
            <span className="text-xs text-cyan-400 font-bold w-14 text-right">{Math.round(tempo)} BPM</span>
          </div>

          <div className="flex items-center gap-2 bg-black/60 border border-cyan-500/40 rounded px-3 h-12 shrink-0 astutely-panel">
            <Repeat className="w-4 h-4 text-cyan-400" />
            <span className="text-xs text-cyan-100 font-medium">Loop</span>
            <Switch
              checked={loop.enabled}
              onCheckedChange={(checked) => setLoop({ enabled: checked })}
            />
            <span className="text-xs text-cyan-400 whitespace-nowrap">
              Bars {loop.start + 1}-{loop.end}
            </span>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  size="sm"
                  variant={loop.enabled ? 'default' : 'outline'}
                  className="px-3 astutely-button"
                >
                  {Math.max(1, Math.round((loop.end ?? 4) - (loop.start ?? 0)))}-Bar
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="bg-black/90 border border-cyan-500/40 text-cyan-100 astutely-panel">
                {[1, 2, 4, 8].map((bars) => (
                  <DropdownMenuItem
                    key={bars}
                    className="text-sm astutely-menu-item"
                    onClick={() => setLoop({ enabled: true, start: loop.start ?? 0, end: (loop.start ?? 0) + bars })}
                  >
                    {bars}-Bar
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

      {/* DAW-Style Tab Bar - All tabs together */}
      <div className="bg-black/60 border-b border-cyan-500/40 px-2 py-2 flex items-center justify-between gap-2 astutely-panel relative z-10 overflow-hidden">
        {/* All Tabs - horizontally scrollable on mobile */}
        <div
          ref={tabScrollRef}
          onScroll={(e) => {
            const el = e.currentTarget;
            setTabScrollPos(el.scrollLeft);
            setTabScrollMax(el.scrollWidth - el.clientWidth);
          }}
          className="flex items-center gap-1 overflow-x-auto flex-nowrap min-w-0 flex-1 pb-0.5 scrollbar-none"
          style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
        >
          <Button
            variant={activeView === 'arrangement' ? 'default' : 'ghost'}
            size="sm"
            onClick={() => setActiveView('arrangement')}
            className="h-8 px-3 text-xs astutely-button"
          >
            <Layers className="w-3 h-3 mr-1" />
            Timeline
          </Button>
          <Button
            variant={activeView === 'beat-lab' ? 'default' : 'ghost'}
            size="sm"
            onClick={() => {
              setBeatLabTab('pro');
              setActiveView('beat-lab');
            }}
            className="h-8 px-3 text-xs astutely-button"
          >
            <Music className="w-3 h-3 mr-1" />
            Beats
          </Button>
          <Button
            variant={activeView === 'beat-lab' && beatLabTab === 'pack-generator' ? 'default' : 'ghost'}
            size="sm"
            onClick={() => {
              setBeatLabTab('pack-generator');
              setActiveView('beat-lab');
            }}
            className="h-8 px-3 text-xs astutely-button"
            title="Open Pack Generator"
          >
            <Package className="w-3 h-3 mr-1" />
            Pack Generator
          </Button>
          <Button
            variant={activeView === 'piano-roll' ? 'default' : 'ghost'}
            size="sm"
            onClick={() => setActiveView('piano-roll')}
            className="h-8 px-3 text-xs astutely-button"
          >
            <Piano className="w-3 h-3 mr-1" />
            Piano
          </Button>
          <Button
            variant={activeView === 'mixer' ? 'default' : 'ghost'}
            size="sm"
            onClick={() => setActiveView('mixer')}
            className="h-8 px-3 text-xs astutely-button"
          >
            <Sliders className="w-3 h-3 mr-1" />
            Mixer
          </Button>

          <div className="w-px h-5 astutely-divider-green mx-1" />
          <Button
            variant={activeView === 'lyrics' ? 'default' : 'ghost'}
            size="sm"
            onClick={() => setActiveView('lyrics')}
            className={`h-8 px-3 text-xs ${activeView === 'lyrics' ? 'astutely-btn-green active' : 'astutely-btn-green'}`}
          >
            <Mic2 className="w-3 h-3 mr-1" />
            Lyrics
          </Button>
          <div className="w-px h-5 astutely-divider-orange mx-1" />
          <Button
            variant={activeView === 'audio-tools' ? 'default' : 'ghost'}
            size="sm"
            onClick={() => setActiveView('audio-tools')}
            className={`h-8 px-3 text-xs ${activeView === 'audio-tools' ? 'astutely-btn-orange active' : 'astutely-btn-orange'}`}
          >
            <Wrench className="w-3 h-3 mr-1" />
            Tools
          </Button>
          <Button
            variant={activeView === 'song-uploader' ? 'default' : 'ghost'}
            size="sm"
            onClick={() => setActiveView('song-uploader')}
            className={`h-8 px-3 text-xs ${activeView === 'song-uploader' ? 'astutely-btn-magenta active' : 'astutely-btn-magenta'}`}
          >
            <Upload className="w-3 h-3 mr-1" />
            Upload
          </Button>
        </div>

        {/* Right Side - Compact Action Buttons & Volume */}
        <div className="flex items-center gap-1 sm:gap-2 shrink-0 ml-1">
          <div className="hidden sm:block px-2 py-1 rounded border border-cyan-500/40 bg-black/60 text-xs text-cyan-100 astutely-panel">
            Snap: <span className={snapToGridEnabled ? 'text-green-400 font-semibold' : 'text-cyan-400'}>{snapToGridEnabled ? 'On' : 'Off'}</span>
          </div>
          <Button
            onClick={() => setShowAstutely(true)}
            className="h-8 px-2 sm:px-4 font-bold text-white transition-all hover:scale-105 astutely-button"
            style={{
              background: 'linear-gradient(135deg, #0891B2, #2563EB)',
              boxShadow: '0 0 20px rgba(37, 99, 235, 0.4)'
            }}
            size="sm"
            title="Astutely Brain - Neural control center"
          >
            <Sparkles className="w-4 h-4 sm:mr-1.5" />
            <span className="hidden sm:inline">Astutely Core</span>
          </Button>
          <Button
            onClick={() => setShowMusicGen(!showMusicGen)}
            className="bg-cyan-600 hover:bg-cyan-500 h-8 px-2 sm:px-3 astutely-button"
            size="sm"
            title="Generate Music"
          >
            <Music className="w-3 h-3 sm:mr-1" />
            <span className="hidden sm:inline">Generate</span>
          </Button>
          <Button
            onClick={() => setShowWorkflowSelector(true)}
            className="bg-cyan-700 hover:bg-cyan-600 h-8 px-3 astutely-button"
            data-testid="button-change-workflow"
            size="sm"
            title="Change Workflow"
          >
            <Workflow className="w-3 h-3 mr-1" />
            Workflow
          </Button>
          
          {/* Pop-out current view in new window */}
          <Button
            size="sm"
            variant="ghost"
            title={`Open ${activeView} in new window`}
            className="h-8 w-8 p-0 astutely-button text-gray-500 hover:text-cyan-300"
            onClick={() => {
              const viewParam = encodeURIComponent(activeView);
              window.open(
                `/studio?popout=${viewParam}`,
                `cs-${activeView}`,
                `width=1280,height=820,menubar=no,toolbar=no,location=no,status=no,scrollbars=yes,resizable=yes`
              );
            }}
          >
            <ExternalLink className="w-3.5 h-3.5" />
          </Button>

          {/* Master Volume - Compact */}
          <div className="flex items-center gap-2 px-2 py-1 bg-black/60 rounded border border-cyan-500/40 astutely-panel">
            <Sliders className="w-3 h-3 text-cyan-400" />
            <div className="w-16">
              <Slider
                aria-label="Master volume"
                value={[masterVolume * 100]}
                onValueChange={(value) => {
                  const newVolume = value[0] / 100;
                  setMasterVolume(newVolume);
                }}
                max={100}
                min={0}
                step={1}
                className="w-full astutely-slider"
              />
            </div>
            <span className="text-xs text-cyan-400 font-bold w-8 text-right">{Math.round(masterVolume * 100)}%</span>
          </div>
        </div>
      </div>

      {/* Tab Scroll Strip — only visible when tabs overflow */}
      {tabScrollMax > 0 && (
        <div className="px-3 py-0.5 bg-black/40 border-b border-cyan-500/10">
          <input
            type="range"
            aria-label="Scroll the tabs"
            min={0}
            max={tabScrollMax}
            step={1}
            value={tabScrollPos}
            onChange={(e) => {
              const el = tabScrollRef.current;
              if (el) el.scrollLeft = Number(e.target.value);
            }}
            className="w-full h-1 accent-cyan-500 cursor-pointer"
            style={{ display: 'block' }}
          />
        </div>
      )}

      {/* Global BPM Strip REMOVED 2026-07-23 — tempo is already shown/editable in
          the transport row above and the global transport bar below. Third copy. */}

      {/* Main Content */}
      <div className="flex-1 flex overflow-hidden">
        {/* Left Panel - Instrument Library */}
        {instrumentsExpanded && (
          <React.Suspense fallback={<TabLoadingFallback />}>
            <InstrumentLibrary 
              onClose={() => setInstrumentsExpanded(false)}
              current={tracks.find((t) => t.id === selectedTrack)?.instrument}
              onInstrumentSelect={handleChooseInstrument}
            />
          </React.Suspense>
        )}

        {/* Left Panel - Sample Browser */}
        {showSampleBrowser && (
          <React.Suspense fallback={<TabLoadingFallback />}>
          <SampleBrowser 
            onClose={() => setShowSampleBrowser(false)}
            onSampleSelect={(sample) => {
              // Add it as an audio track (this used to only toast "Selected"
              // while the browser announced "added to project").
              sendToProject({
                kind: 'audio',
                trackId: `sample-${sample.id}-${Date.now()}`,
                name: sample.filename.replace(/\.(wav|mp3|ogg|flac|aiff?)$/i, ''),
                audioUrl: sample.url,
                bpm: sample.bpm,
                bars: 1,
                source: 'sample-browser',
              });
            }}
          />
          </React.Suspense>
        )}

        {/* Center: Main Workspace with Tab Views */}
        {/* NOTE: overflow-hidden here is load-bearing — child views (piano-roll, arrangement)
            use internal flex-1 min-h-0 scrolling; parent overflow-auto collapses them to 0h. */}
        <div className="flex-1 flex flex-col overflow-hidden relative pb-20">
          
          {/* Floating Back to Studio Button - Shows when not in arrangement view */}
          {activeView !== 'arrangement' && (
            <div className="absolute top-4 left-4 z-50">
              <Button
                onClick={() => setActiveView('arrangement')}
                variant="outline"
                size="sm"
                className="bg-black/90 border-cyan-500/40 hover:bg-cyan-500/20 shadow-lg backdrop-blur-sm flex items-center gap-2 astutely-button"
              >
                <ArrowLeft className="w-4 h-4 text-cyan-400" />
                <span className="hidden sm:inline text-cyan-100">Back to Studio</span>
                <Home className="w-4 h-4 sm:hidden text-cyan-400" />
              </Button>
            </div>
          )}

          {/* ARRANGEMENT VIEW — CodedSwitch DAW Timeline */}
          {activeView === 'arrangement' && (
            <div className="flex-1 overflow-hidden pt-14 relative">
              {(tracks as StudioTrack[]).some(t => t.audioUrl || t.notes?.length) && (
                <div className="absolute top-0 right-3 z-20 flex items-center gap-2">
                  <Button
                    size="sm"
                    onClick={() => void saveBeatMix()}
                    disabled={isBouncing}
                    className="h-8 bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/30 text-xs font-bold gap-1.5"
                  >
                    {isBouncing
                      ? <><Loader2 className="h-3.5 w-3.5 animate-spin" />Mixing…</>
                      : <><Download className="h-3.5 w-3.5" />Save Beat</>
                    }
                  </Button>
                </div>
              )}
              <DawArrangementView
                selectedTrackId={selectedTrack}
                onSelectTrack={setSelectedTrack}
                zoomRef={timelineZoomRef}
                onOpenEditor={(trackId, view) => {
                  setSelectedTrack(trackId);
                  setActiveView(view ?? 'piano-roll');
                }}
                onAddTrack={(name, type) => addTrack(name, type as 'midi' | 'audio' | 'beat' | 'vocal')}
                onEditTrack={editClips}
                onMoveTrack={moveTrackTo}
                onImportFiles={(files) => void importFiles(files)}
                importing={importingAudio}
                onUndo={handleUndo}
                onRedo={handleRedo}
                canUndo={trackHistory.length > 0}
                canRedo={trackFuture.length > 0}
                snap={snapToGridEnabled}
                grid={grid}
                renderEditor={(trackId) => renderPianoRoll(trackId, true)}
              />
            </div>
          )}

          {/* BEAT LAB VIEW — always mounted so event listeners survive tab switches */}
          <div
            className="flex-1 min-h-0 overflow-y-auto bg-gray-900 pt-14 flex flex-col"
            style={{ display: activeView === 'beat-lab' ? 'flex' : 'none' }}
          >
            <div className="flex-1 min-h-0">
              {renderBeatLab()}
            </div>
          </div>

          {/* PIANO ROLL VIEW — always mounted so MIDI listeners + note state survive tab switches */}
          <div
            className="flex-1 min-h-0 overflow-hidden flex flex-col"
            style={{ display: activeView === 'piano-roll' ? 'flex' : 'none' }}
          >
            {renderPianoRoll(selectedTrack)}
          </div>

          {/* MIXER VIEW */}
          {activeView === 'mixer' && (
            <div className="flex-1 overflow-y-auto bg-gray-900 pt-14">
              <React.Suspense fallback={<TabLoadingFallback />}>
                <ProfessionalMixer />
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 p-4">
                  <SpectrumAnalyzer width={560} height={180} className="bg-zinc-900/80 rounded-lg border border-zinc-700/50 p-3" />
                  <ReferenceTrackAB />
                </div>
              </React.Suspense>
            </div>
          )}

          {/* AI STUDIO VIEW */}
          {activeView === 'ai-studio' && (
            <div className="flex-1 overflow-y-auto bg-gray-900 pt-14 p-4">
              <React.Suspense fallback={<TabLoadingFallback />}>
              <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-4 mb-4">
                <AIMasteringCard />
                <AIArrangementBuilder
                  currentBpm={tempo}
                  currentKey="C"
                  tracks={arrangementTrackSummary}
                  onApplySection={(sectionIndex, trackStates) => {
                    Object.entries(trackStates).forEach(([trackId, state]) => {
                      setTracks(prev => prev.map(t => t.id === trackId ? { ...t, muted: !state.active, volume: state.volume } : t));
                    });
                    toast({ title: 'Section Applied', description: `Applied track states for section ${sectionIndex + 1}` });
                  }}
                />
                <AIVocalMelody currentKey="C" currentBpm={tempo} />
                <AIStemSeparation />
              </div>
              <div className="h-full min-h-[520px]"><AstutelyChatbot embedded /></div>
              </React.Suspense>
            </div>
          )}

          {/* LYRICS LAB VIEW */}
          {activeView === 'lyrics' && (
            <div className="flex-1 overflow-y-auto bg-gray-900 pt-14">
              <div className="flex items-center justify-between px-4 pb-2">
                <h2 className="text-lg font-semibold">Lyric Lab</h2>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setShowLyricsFocus(true)}
                  className="gap-2"
                >
                  <BookOpen className="w-4 h-4" />
                  Focus Mode
                </Button>
              </div>
              <ErrorBoundary>
                <React.Suspense fallback={<TabLoadingFallback />}>
                  <LyricLab />
                </React.Suspense>
              </ErrorBoundary>
            </div>
          )}

          {/* SONG UPLOADER VIEW */}
          {activeView === 'song-uploader' && (
            <div className="flex-1 min-h-0 overflow-y-auto pt-14 astutely-pro-panel">
              <React.Suspense fallback={<TabLoadingFallback />}>
                <SongUploader />
              </React.Suspense>
            </div>
          )}

          {/* CODE TOOLS VIEW: Translator + Code to Music */}
          {activeView === 'code-to-music' && (
            <div className="flex-1 overflow-y-auto bg-gray-900 pt-14 px-4 pb-4">
              <Card className="border border-gray-700 bg-gray-850">
                <CardHeader>
                  <CardTitle className="text-xl flex items-center gap-2">
                    <Wand2 className="w-4 h-4 text-purple-400" />
                    Code Tools
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <Tabs defaultValue="code-music" className="w-full">
                    <TabsList className="bg-gray-800 mb-4 flex flex-wrap gap-2">
                      <TabsTrigger value="code-music" className="flex items-center gap-1">
                        <Music className="w-4 h-4" />
                        Code to Music
                      </TabsTrigger>
                    </TabsList>

                    <TabsContent value="code-music" className="mt-2">
                      <React.Suspense fallback={<TabLoadingFallback />}>
                        <CodebeatStudio />
                      </React.Suspense>
                    </TabsContent>
                  </Tabs>
                </CardContent>
              </Card>
            </div>
          )}

          {/* AUDIO TOOLS VIEW */}
          {activeView === 'audio-tools' && (
            <div className="flex-1 overflow-y-auto bg-gray-900 pt-14">
              <React.Suspense fallback={<TabLoadingFallback />}>
                <AudioToolsPage />
              </React.Suspense>
            </div>
          )}


        </div>

        {/* Right Panel - Inspector */}
        {showInspector && (
          <React.Suspense fallback={<TabLoadingFallback />}>
          <InspectorPanel 
            onClose={() => setShowInspector(false)}
            selectedTrackId={selectedTrack}
          />
          </React.Suspense>
        )}

      {/* Floating/Overlay Components */}

      {/* Over the studio's bars, which hid its Close button; under menus and dialogs (z-50), so its lists open. */}
      {showMusicGen && createPortal(
        <div className="fixed inset-0 bg-black/70 z-[48] flex flex-col items-center p-4">
          <div className="w-full max-w-5xl flex justify-end shrink-0 mb-2">
            <Button
              onClick={() => setShowMusicGen(false)}
              variant="ghost"
              className="text-white hover:bg-white/10"
            >
              <X className="w-4 h-4 mr-2" />
              Close
            </Button>
          </div>
          <div className="max-w-5xl w-full flex-1 min-h-0 overflow-y-auto rounded-lg bg-background border border-border shadow-2xl">
            <ErrorBoundary>
              <React.Suspense fallback={<TabLoadingFallback />}>
                <ProAudioGenerator />
              </React.Suspense>
            </ErrorBoundary>
          </div>
        </div>,
        document.body,
      )}

      {showLyricsFocus && (
        <React.Suspense fallback={<TabLoadingFallback />}>
        <LyricsFocusMode
          onClose={() => setShowLyricsFocus(false)}
          onSave={handleLyricsSaved}
        />
        </React.Suspense>
      )}

      {/* Workflow Selector Modal */}
      <Dialog open={showWorkflowSelector} onOpenChange={setShowWorkflowSelector}>
        <DialogContent className="max-w-[95vw] md:max-w-6xl max-h-[90vh] overflow-y-auto p-0 bg-background">
          <DialogTitle className="sr-only">Select Workflow</DialogTitle>
          <WorkflowSelector
            onSelectWorkflow={handleSelectWorkflow}
            onSkip={handleSkipWorkflow}
          />
        </DialogContent>
      </Dialog>

      {/* Insert/Delete/Duplicate Time Dialog */}
      <Dialog open={showInsertTimeDialog} onOpenChange={setShowInsertTimeDialog}>
        <DialogContent className="max-w-md bg-gray-900 border border-gray-700">
          <DialogTitle className="text-lg font-bold text-white mb-2">
            {timeDialogMode === 'insert' && 'Insert Time'}
            {timeDialogMode === 'delete' && 'Delete Time'}
            {timeDialogMode === 'duplicate' && 'Duplicate Time'}
            {timeDialogMode === 'loop' && 'Loop Length'}
          </DialogTitle>
          <p className="text-sm text-gray-400">
            {{ insert: 'Adds empty bars', delete: 'Cuts out bars', duplicate: 'Repeats bars', loop: 'Loops' }[timeDialogMode]} from bar {getCurrentBar()}, where the playhead is.
          </p>
          <div className="space-y-3">
            <label className="text-sm text-gray-300 flex items-center justify-between">
              Bars
              <Input
                type="number"
                min={1}
                value={insertTimeBars}
                onChange={(e) => setInsertTimeBars(Number(e.target.value))}
                className="bg-gray-800 border-gray-700 text-white w-24 ml-2"
              />
            </label>
            {insertTimeError && <p className="text-sm text-red-400">{insertTimeError}</p>}
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" size="sm" onClick={() => setShowInsertTimeDialog(false)}>
                Cancel
              </Button>
              <Button size="sm" onClick={handleApplyTimeDialog}>
                {timeDialogMode === 'insert' && 'Insert'}
                {timeDialogMode === 'delete' && 'Delete'}
                {timeDialogMode === 'duplicate' && 'Duplicate'}
                {timeDialogMode === 'loop' && 'Loop'}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={showGridDialog} onOpenChange={setShowGridDialog}>
        <DialogContent className="max-w-sm bg-gray-900 border border-gray-700">
          <DialogTitle className="text-lg font-bold text-white">Grid</DialogTitle>
          <label className="text-sm text-gray-300 flex items-center justify-between">
            Size
            <select value={grid.size} onChange={(e) => setGrid({ ...grid, size: e.target.value as Grid['size'] })}
              className="bg-gray-800 border border-gray-700 rounded px-2 py-1 text-white">
              {Object.keys(GRID_SIZES).map((size) => <option key={size} value={size}>{size === 'auto' ? 'Auto (follows the zoom)' : size}</option>)}
            </select>
          </label>
          <label className="text-sm text-gray-300 flex items-center justify-between">
            Triplets (three in the time of two)
            <input type="checkbox" checked={grid.triplet} disabled={grid.size === '1 bar'} onChange={(e) => setGrid({ ...grid, triplet: e.target.checked })} />
          </label>
          <p className="text-xs text-gray-500">Clips on the timeline snap to this. In the piano roll, choose triplets under SNAP.</p>
        </DialogContent>
      </Dialog>

      <Dialog open={!!groupDraft} onOpenChange={(open) => { if (!open) setGroupDraft(null); }}>
        <DialogContent className="max-w-sm bg-gray-900 border border-gray-700">
          <DialogTitle className="text-lg font-bold text-white">Group tracks</DialogTitle>
          <p className="text-sm text-gray-400">Mute, solo or turn one down and the whole group follows.</p>
          <Input aria-label="Group name" placeholder="Name, like Drums" maxLength={40} value={groupDraft?.name ?? ''}
            onChange={(e) => setGroupDraft((d) => d && { ...d, name: e.target.value })} className="bg-gray-800 border-gray-700 text-white" />
          <div className="max-h-60 overflow-y-auto space-y-1">
            {tracks.map((t) => (
              <label key={t.id} className="flex items-center gap-2 text-sm text-gray-200">
                <input type="checkbox" checked={!!groupDraft?.ids.includes(t.id)} onChange={(e) => setGroupDraft((d) => d && {
                  ...d, ids: e.target.checked ? [...d.ids, t.id] : d.ids.filter((id) => id !== t.id),
                })} />
                <span className="truncate">{t.name}</span>
              </label>
            ))}
          </div>
          <Button size="sm" disabled={(groupDraft?.ids.length ?? 0) < 2} onClick={handleGroupTracks}>Group</Button>
        </DialogContent>
      </Dialog>

      {/* Tempo Dialog */}
      <Dialog open={showTempoMapDialog} onOpenChange={setShowTempoMapDialog}>
        <DialogContent className="max-w-md bg-gray-900 border border-gray-700">
          <DialogTitle className="text-lg font-bold text-white mb-2">Tempo</DialogTitle>
          <div className="space-y-3">
            <label className="text-sm text-gray-300 flex items-center justify-between">
              BPM (20-400)
              <Input
                type="number"
                min={20}
                max={400}
                value={tempoMap}
                onChange={(e) => setTempoMap(Number(e.target.value))}
                className="bg-gray-800 border-gray-700 text-white w-24 ml-2"
              />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" size="sm" onClick={() => setShowTempoMapDialog(false)}>
                Cancel
              </Button>
              <Button size="sm" onClick={handleSaveTempoMap}>
                Save
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Key Signature Dialog */}
      <Dialog open={showKeySignatureDialog} onOpenChange={setShowKeySignatureDialog}>
        <DialogContent className="max-w-md bg-gray-900 border border-gray-700">
          <DialogTitle className="text-lg font-bold text-white mb-2">Key</DialogTitle>
          <div className="space-y-4">
            <label className="text-sm text-gray-300 flex items-center justify-between">
              Key
              <select
                value={keySignatureDraft}
                onChange={(e) => setKeySignatureDraft(e.target.value)}
                className="bg-gray-800 border border-gray-700 rounded px-2 py-1 text-white ml-2"
              >
                {keySignatures.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setShowKeySignatureDialog(false)}>
                Cancel
              </Button>
              <Button size="sm" onClick={handleSaveKeySignature}>
                Save
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Marker List Dialog */}
      <Dialog open={showMarkerListDialog} onOpenChange={setShowMarkerListDialog}>
        <DialogContent className="max-w-md bg-gray-900 border border-gray-700">
          <DialogTitle className="text-lg font-bold text-white mb-3">Markers</DialogTitle>
          <div className="space-y-2 max-h-64 overflow-y-auto">
            {markers.length === 0 && <p className="text-sm text-gray-400">No markers yet.</p>}
            {markers.map((m) => (
              <div key={m.id} className="flex items-center justify-between bg-gray-800 rounded px-2 py-1">
                <div className="text-sm text-gray-200">
                  <button className="font-semibold hover:text-cyan-300" title="Go there" onClick={() => seek(m.beat)}>Bar {Math.floor(m.beat / 4) + 1}</button>
                  <span className="text-gray-400 ml-2">{m.label}</span>
                </div>
                <Button size="sm" variant="outline" onClick={() => handleDeleteMarker(m.id)}>
                  Delete
                </Button>
              </div>
            ))}
          </div>
          <div className="flex justify-end pt-3">
            <Button variant="outline" size="sm" onClick={() => setShowMarkerListDialog(false)}>
              Close
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={showMetronomeSettings} onOpenChange={setShowMetronomeSettings}>
        <DialogContent className="max-w-sm bg-gray-900 border border-gray-700">
          <DialogTitle className="text-lg font-bold text-white">Metronome</DialogTitle>
          <label className="text-sm text-gray-300 flex items-center justify-between">
            Click when I press Play
            <input type="checkbox" checked={metronomeEnabled} onChange={(e) => setMetronomeEnabled(e.target.checked)} />
          </label>
          <div className="text-sm text-gray-300">
            <div className="flex justify-between mb-2"><span>Click volume</span><span>{Math.round(clickLevel * 100)}%</span></div>
            <Slider aria-label="Click volume" value={[clickLevel * 100]} min={0} max={100} step={1}
              onValueChange={([v]) => { setClickLevel(v / 100); saveClickLevel(v / 100); }} />
          </div>
          <p className="text-xs text-gray-500">The click is never in an export.</p>
        </DialogContent>
      </Dialog>

      <TunerModal open={showTuner} onClose={() => setShowTuner(false)} freq={tunerFreq} setFreq={setTunerFreq} />
      {/* Floating Transport Bar REMOVED 2026-08-01. Disabled in place on 2026-07-23
          with `false &&` because it duplicated the canonical full-width
          GlobalTransportBar (z-40) and rendered on top of it, overlapping the
          timeline. That left 166 lines of JSX that could never render, and ESLint
          correctly flagged the constant condition (no-constant-binary-expression) —
          which is what finally surfaced it. One transport, one source of truth. */}
    </div>
    {/* Audio Detector Dialog */}
    <Dialog open={showAudioDetector} onOpenChange={setShowAudioDetector}>
      <DialogContent className="max-w-2xl bg-gray-900 border-gray-700">
        <DialogTitle className="sr-only">Audio Detector</DialogTitle>
        <AudioDetector 
          onClose={() => setShowAudioDetector(false)}
          onChordDetected={(chord) => {
            if (chord.confidence > 0.7) {
              toast({ title: `🎵 ${chord.chord}`, description: `Confidence: ${Math.round(chord.confidence * 100)}%` });
            }
          }}
          onBPMDetected={(bpm) => {
            if (bpm.bpm > 0 && bpm.confidence > 0.5) {
              toast({ title: `🥁 ${bpm.bpm} BPM`, description: `Time signature: ${bpm.timeSignature}` });
            }
          }}
        />
      </DialogContent>
    </Dialog>

    {showAstutely && createPortal(
      <AstutelyChatbot
        onClose={() => setShowAstutely(false)}
        onBeatGenerated={handleAstutelyResult}
      />,
      document.body
    )}

    {/* AI Arrangement Builder Overlay */}
    {showAIArrange && createPortal(
      <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/80 backdrop-blur-sm" onClick={() => setShowAIArrange(false)}>
        <div className="w-full max-w-lg mx-4" onClick={(e) => e.stopPropagation()}>
          <div className="relative">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setShowAIArrange(false)}
              className="absolute -top-10 right-0 text-white/70 hover:text-white z-10"
            >
              <X className="w-5 h-5" />
            </Button>
            <AIArrangementBuilder
              currentBpm={tempo}
              currentKey="C"
              tracks={tracks.map(t => ({ id: t.id, name: t.name, type: t.type, instrument: t.instrument, noteCount: t.notes?.length || 0, muted: t.muted, volume: t.volume }))}
              onClose={() => setShowAIArrange(false)}
              onApplySection={(sectionIndex, trackStates) => {
                Object.entries(trackStates).forEach(([trackId, state]) => {
                  setTracks(prev => prev.map(t => t.id === trackId ? { ...t, muted: !state.active, volume: state.volume } : t));
                });
                toast({ title: 'Section Applied', description: `Applied track states for section ${sectionIndex + 1}` });
              }}
            />
          </div>
        </div>
      </div>,
      document.body
    )}

    </div>
    </WindowManagerProvider>
  );
} 
