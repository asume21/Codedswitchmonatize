import * as React from "react";
import { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo } from "react";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Slider } from "@/components/ui/slider";
import { cn } from "@/lib/utils";
import { 
  Music, Link2, Link2Off, Info, Play, Pause, RotateCw, GripVertical, Plus, Trash2, Circle, Repeat, Wand2, Send, Zap, Undo2, Redo2, Copy, Clipboard, Scissors, ArrowUp, ArrowDown, Grid3X3, Magnet, Eye, EyeOff, Shuffle, MousePointer2, Pencil, Eraser, ZoomIn, ZoomOut, Layers, Guitar, Link, SplitSquareVertical, Repeat1, X, Volume2, FolderOpen, Sliders, Drum, Piano, Waves, Mic2, Sparkles, Download, Square, RotateCcw, VolumeX, Headphones, Settings, BarChart3, TrendingUp, Radio, FileMusic, Filter, Plug2, Activity
} from "lucide-react";
import { Arpeggiator } from "./Arpeggiator";
import { realisticAudio } from "@/lib/realisticAudio";
import { professionalAudio } from "@/lib/professionalAudio";
import { useToast } from "@/hooks/use-toast";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useSongWorkSession } from "@/contexts/SongWorkSessionContext";
import { useTransport } from "@/contexts/TransportContext";
import { useTracks } from "@/hooks/useTracks";
import type { TrackClip } from "@/types/studioTracks";
import { useTrackStore } from "@/contexts/TrackStoreContext";
import { useStudioStore } from "@/stores/useStudioStore";
import type { MusicalKey } from "@/stores/useStudioStore";
import { useInstrumentOptional } from "@/contexts/InstrumentContext";
import { PianoKeys } from "./PianoKeys";
import { StepGrid } from "./StepGrid";
import { VelocityLane } from "./VelocityLane";
import { TrackControls } from "./TrackControls";
import { TrackWaveformLane } from "./TrackWaveformLane";
import AILoopGenerator from "./AILoopGenerator";
import { PlaybackControls } from "./PlaybackControls";
import { KeyScaleSelector } from "./KeyScaleSelector";
import { v4 as uuidv4 } from "uuid";
import { ChordProgressionDisplay } from "./ChordProgressionDisplay";
import { duplicateTrackData } from "@/lib/trackClone";
import { useRenderCounter } from "@/lib/perf/useRenderCounter";
import { apiRequest } from "@/lib/queryClient";
import { useAbortableRequest, isAbortError } from "@/hooks/use-abortable-request";
import { useMIDI, useMidiActiveNotes } from "@/hooks/use-midi";
import { 
  Note, 
  Track, 
  PianoKey, 
  ChordProgression, 
  DEFAULT_customKeys, 
  CIRCLE_OF_FIFTHS, 
  STEPS, 
  KEY_HEIGHT, 
  STEP_WIDTH,
  AVAILABLE_INSTRUMENTS
} from "./types/pianoRollTypes";
import { createTrackPayload, createArrangementClip } from "@/types/studioTracks";
import { openMidiFilePicker, readFileAsArrayBuffer, parseMidiFile, parseMidiBase64 } from "@/lib/midiImport";
import { pianoRollScheduler } from "@/lib/pianoRollScheduler";
import { gridStepsFor } from "@/lib/renderProject";
import { uploadAudioBlob } from "@/lib/uploadAudio";
import { generalMidiFor, isKitId, organismInstrumentLabel } from "@/lib/organismInstruments";
import { chordPitches, nextEmptyBar, type Pitch } from "@/lib/chordSymbols";
import { playTrackNote, prepareBeatKits, prepareEditorInstruments, stopEditorInstruments } from "@/lib/editorInstrumentPlayer";
import { StudioVocalRecorder, type VocalTake } from "./StudioVocalRecorder";
import { getAudioContext } from "@/lib/audioContext";
import { giveFile } from '@/lib/giveFile';

/** The drums an Organism beat was made with. */
const kitOf = (track: Track): unknown => (track as { data?: { kit?: unknown } }).data?.kit;

// ISSUE #1: Pattern storage key
const PIANO_ROLL_STORAGE_KEY = "piano-roll-patterns";

// Initialize piano keys
// Highest note at the top, one semitone a row, so up is always higher.
const PIANO_KEYS: PianoKey[] = [];
for (let octave = 8; octave >= 0; octave--) {
  const notes = ['B', 'A#', 'A', 'G#', 'G', 'F#', 'F', 'E', 'D#', 'D', 'C#', 'C'];
  for (const note of notes) {
    PIANO_KEYS.push({
      note,
      octave,
      isBlack: note.includes('#'),
      key: `${note}${octave}`
    });
  }
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const pitchOf = (n: { note: string; octave: number }) => n.octave * 12 + NOTE_NAMES.indexOf(n.note);

// Keyboard shortcut mapping - QWERTY keys to piano notes
const KEYBOARD_TO_NOTE: Record<string, { note: string; octave: number }> = {
  // Bottom row — Octave 3 (chromatic)
  'z': { note: 'C', octave: 3 }, 'x': { note: 'C#', octave: 3 }, 'd': { note: 'D', octave: 3 },
  'c': { note: 'D#', octave: 3 }, 'v': { note: 'E', octave: 3 }, 'b': { note: 'F', octave: 3 },
  'n': { note: 'F#', octave: 3 }, 'm': { note: 'G', octave: 3 }, 'k': { note: 'G#', octave: 3 },
  ',': { note: 'A', octave: 3 }, '.': { note: 'A#', octave: 3 }, '/': { note: 'B', octave: 3 },
  // Top row — Octave 4 (chromatic)
  'q': { note: 'C', octave: 4 }, 'w': { note: 'C#', octave: 4 }, 'e': { note: 'D', octave: 4 },
  'r': { note: 'D#', octave: 4 }, 't': { note: 'E', octave: 4 }, 'y': { note: 'F', octave: 4 },
  'u': { note: 'F#', octave: 4 }, 'i': { note: 'G', octave: 4 }, 'o': { note: 'G#', octave: 4 },
  'p': { note: 'A', octave: 4 }, '[': { note: 'A#', octave: 4 }, ']': { note: 'B', octave: 4 },
  // Upper row — Octave 5 (partial)
  '-': { note: 'C', octave: 5 }, '=': { note: 'C#', octave: 5 },
  '\\': { note: 'D', octave: 5 }, "'": { note: 'D#', octave: 5 },
};

const DRUM_PITCH_TO_TYPE: Record<number, 'kick' | 'snare' | 'hihat' | 'perc'> = {
  36: 'kick',
  38: 'snare',
  42: 'hihat',
  46: 'perc',
};

// Chord progressions
const CHORD_PROGRESSIONS: ChordProgression[] = [
  { id: 'heartsoul', name: '♥ Heart and Soul (from Big)', chords: ['I', 'vi', 'IV', 'V'], key: 'C' },
  { id: 'classic', name: 'Classic (I-V-vi-IV)', chords: ['I', 'V', 'vi', 'IV'], key: 'C' },
  { id: 'jazz', name: 'Jazz (ii-V-I)', chords: ['ii', 'V', 'I'], key: 'C' },
  { id: 'pop', name: 'Pop (vi-IV-I-V)', chords: ['vi', 'IV', 'I', 'V'], key: 'C' },
  { id: 'electronic', name: 'Electronic (i-VII-VI-VII)', chords: ['vi', 'V', 'IV', 'V'], key: 'C' },
  { id: 'minor', name: 'Minor (i-III-VII)', chords: ['i', 'III', 'VII'], key: 'Am' },
  { id: 'blues', name: 'Blues (I-IV-V)', chords: ['I', 'IV', 'V'], key: 'C' },
  { id: 'rock', name: 'Rock (I-V-IV)', chords: ['I', 'V', 'IV'], key: 'G' },
  { id: 'funk', name: 'Funk (I-IV-ii)', chords: ['I', 'IV', 'ii'], key: 'C' },
  { id: 'hiphop', name: 'Hip-Hop (vi-IV-V)', chords: ['vi', 'IV', 'V'], key: 'C' },
  { id: 'reggae', name: 'Reggae (I-VII-IV)', chords: ['I', 'VII', 'IV'], key: 'C' }
];

// Track color palette for multi-track visualization
const TRACK_COLORS = ['bg-blue-500', 'bg-purple-500', 'bg-green-500', 'bg-pink-500', 'bg-yellow-500', 'bg-red-500', 'bg-indigo-500', 'bg-orange-500'];

// ALL AVAILABLE INSTRUMENTS
// Imported from types/pianoRollTypes.ts

const DEFAULT_TRACKS: Track[] = [
  {
    id: 'track1',
    name: 'Piano',
    color: 'bg-blue-500',
    notes: [],
    muted: false,
    volume: 80,
    instrument: 'piano'
  },
  {
    id: 'track2',
    name: 'Bass',
    color: 'bg-green-500',
    notes: [],
    muted: false,
    volume: 75,
    instrument: 'bass-electric'
  },
  {
    id: 'track3',
    name: 'Strings',
    color: 'bg-purple-500',
    notes: [],
    muted: false,
    volume: 70,
    instrument: 'strings-violin'
  },
  {
    id: 'track4',
    name: 'Synth',
    color: 'bg-yellow-500',
    notes: [],
    muted: false,
    volume: 65,
    instrument: 'synth-analog'
  }
];

interface VerticalPianoRollProps {
  tracks?: any[];
  selectedTrack?: string;
  isPlaying?: boolean;
  currentTime?: number;
  onPlayNoteOff?: (note: string, octave: number, instrument: string, releaseSeconds?: number) => void;
  /** Notes by track, and tracks that are new. Edits sharing a gesture (one drag, one take) undo together. */
  onEdit?: (notes: Record<string, any[]>, added: any[], gesture?: string) => void;
  onUndo?: () => void;
  onRedo?: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
  /** One pane among others: it takes the keyboard only once clicked. */
  embedded?: boolean;
  /** A phone: the notes get the screen, and the extras wait behind a button. */
  compact?: boolean;
  /** The parent owns the selection; the track list asks it to change. */
  onSelectTrack?: (trackId: string) => void;
  onAddRecording?: (trackId: string, take: { name: string; url: string; startBeat: number; beats: number }) => void;
}

const LIVE_PREVIEW_HOLD_SECONDS = 8;

export const VerticalPianoRoll: React.FC<VerticalPianoRollProps> = ({
  tracks: propTracks,
  selectedTrack: propSelectedTrack,
  isPlaying: propIsPlaying,
  currentTime: propCurrentTime,
  onPlayNoteOff,
  onEdit,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  embedded,
  compact = false,
  onSelectTrack,
  onAddRecording
}) => {
  const keyHeight = compact ? 15 : KEY_HEIGHT;
  const [showMore, setShowMore] = useState(!compact);
  const sideways = useMediaQuery('(orientation: landscape)');
  useRenderCounter('VerticalPianoRoll');
  // Get transport state from context for sync with floating transport
  const { isPlaying: transportIsPlaying, tempo: transportTempo, play: playTransport, pause: pauseTransport, stop: stopTransportCtx, seek, setTempo, timeSignature } = useTransport();
  // Playhead position subscribed directly from the store — only this component
  // re-renders on RAF tick, not every useTransport consumer in the app.
  const transportPosition = useStudioStore((s) => s.position);

  // Ref keeps latest transport beat without retriggering useCallback deps
  const transportPositionRef = useRef(transportPosition);
  useEffect(() => { transportPositionRef.current = transportPosition; }, [transportPosition]);
  
  // Get global instrument context for unified MIDI/piano roll sync
  const globalInstrument = useInstrumentOptional();
  
  const recordRef = useRef({ on: (_key: string, _note: string, _octave: number, _velocity: number) => {}, off: (_key: string) => {} });
  const {
    isConnected: midiConnected,
    updateSettings: updateMIDISettings
  } = useMIDI({
    onNoteOn: (midi, velocity) => recordRef.current.on(`midi${midi}`, NOTE_NAMES[midi % 12], Math.floor(midi / 12) - 1, velocity),
    onNoteOff: (midi) => recordRef.current.off(`midi${midi}`),
  });
  
  const midiActiveNotes = useMidiActiveNotes();

  // State - sync with transport context
  const [internalIsPlaying, setInternalIsPlaying] = useState(false);
  const isPlaying = propIsPlaying !== undefined ? propIsPlaying : internalIsPlaying;
  
  const [internalCurrentStep, setInternalCurrentStep] = useState(0);
  const [bpm, setBpm] = useState(120);
  
  const [internalTracks, setInternalTracks] = useState<Track[]>(() => 
    JSON.parse(JSON.stringify(DEFAULT_TRACKS))
  );

  // Use prop tracks if provided, otherwise internal
  const tracks = useMemo(() => {
    if (propTracks && propTracks.length > 0) {
      return propTracks.map(t => {
        const normalizedVolume = typeof t.volume === 'number'
          ? (t.volume <= 1 ? t.volume * 100 : t.volume)
          : 80;
        return {
          ...t,
          id: t.id,
          name: t.name,
          color: t.color || 'bg-blue-500',
          notes: t.notes || [],
          muted: t.muted ?? false,
          volume: normalizedVolume,
          instrument: t.instrument || 'piano'
        };
      });
    }
    return internalTracks;
  }, [propTracks, internalTracks]);

  // The notes repeat over this many steps; the playhead's place within them.
  const chosenSteps = useStudioStore((s) => s.gridSteps);
  const setGridSteps = useStudioStore((s) => s.setGridSteps);
  const patternSteps = gridStepsFor(tracks, chosenSteps);
  const currentStep = propCurrentTime !== undefined ? Math.floor(propCurrentTime * 4) % patternSteps : internalCurrentStep;

  const [internalSelectedTrackIndex, setInternalSelectedTrackIndex] = useState(0);
  
  const selectedTrackIndex = useMemo(() => {
    if (propSelectedTrack) {
      const idx = tracks.findIndex(t => t.id === propSelectedTrack);
      return idx !== -1 ? idx : 0;
    }
    return internalSelectedTrackIndex;
  }, [propSelectedTrack, tracks, internalSelectedTrackIndex]);

  const setSelectedTrackIndex = (idx: number) => {
    setInternalSelectedTrackIndex(idx);
    const id = tracks[idx]?.id;
    if (id) onSelectTrack?.(id);
  };

  // Always the newest list: two notes can arrive before the next render.
  const latestTracksRef = useRef<Track[]>(tracks);
  latestTracksRef.current = tracks;
  const setTracks = (next: Track[] | ((prev: Track[]) => Track[]), gesture?: string) => {
    const before = latestTracksRef.current;
    const after = typeof next === 'function' ? next(before) : next;
    latestTracksRef.current = after;
    if (!onEdit) { setInternalTracks(after); return; }
    const inProject = new Set((propTracks ?? []).map((t) => t.id));
    const notes: Record<string, Note[]> = {};
    const added: Track[] = [];
    for (const track of after) {
      const old = before.find((t) => t.id === track.id);
      if (old === track) continue;
      if (!inProject.has(track.id)) added.push(track);
      else if (old?.notes !== track.notes) notes[track.id] = track.notes;
    }
    if (added.length || Object.keys(notes).length) onEdit(notes, added, gesture);
    if (added.length && !inProject.size) onSelectTrack?.(added[0].id);
  };

  const [zoom, setZoom] = useState(compact ? 0.4 : 1);
  const currentKey = useStudioStore((s) => s.key);
  const storeSetKey = useStudioStore((s) => s.setKey);
  const setCurrentKey = useCallback((k: string) => storeSetKey(k as MusicalKey), [storeSetKey]);
  const [selectedProgression, setSelectedProgression] = useState<ChordProgression>(CHORD_PROGRESSIONS[0]);
  const [chordMode, setChordMode] = useState(false);
  const [currentChordIndex, setCurrentChordIndex] = useState(0);
  const [activeKeys, setActiveKeys] = useState<Set<number>>(new Set());
  const [syncScroll, setSyncScroll] = useState(true);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingStartTime, setRecordingStartTime] = useState(0);
  
  const [chordInversion, setChordInversion] = useState(0); // 0 = root, 1 = 1st inversion, 2 = 2nd inversion
  const [scaleStates, setScaleStates] = useState<Record<string, Set<number>>>({});

  // NEW ADVANCED FEATURES
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [snapValue, setSnapValue] = useState(1); // in steps: 1 = 1/16 note, 4 = 1/4
  // Quantize-on-record: snap recorded steps to the grid automatically
  const [quantizeOnRecord, setQuantizeOnRecord] = useState(false);
  // MIDI takes — each recording session is saved as a take
  const [midiTakes, setMidiTakes] = useState<Array<{ id: string; name: string; notes: any[]; createdAt: number }>>([]);
  const [showTakes, setShowTakes] = useState(false);
  const [showVelocityEditor, setShowVelocityEditor] = useState(!compact);
  const [showTrackOverview, setShowTrackOverview] = useState(!compact);
  const [clipboard, setClipboard] = useState<Note[]>([]);
  const [pianoRollTool, setPianoRollTool] = useState<'draw' | 'select' | 'erase' | 'slice'>('draw');
  const [selectedNoteIds, setSelectedNoteIds] = useState<Set<string>>(new Set());
  // LIVE ARPEGGIATOR - plays notes automatically when keys are held
  const [liveArpEnabled, setLiveArpEnabled] = useState(false);
  const [liveSustainEnabled, setLiveSustainEnabled] = useState(true);
  const [liveReleaseMs, setLiveReleaseMs] = useState(280);
  const [showAILoopGenerator, setShowAILoopGenerator] = useState(false);
  const [showGhostNotes, setShowGhostNotes] = useState(true); // Show other tracks' notes in gray

  const [showMidiPanel, setShowMidiPanel] = useState(false);
  // The notes come first where there is little height.
  const [showChords, setShowChords] = useState(() => !embedded && !compact && window.innerHeight >= 850);
  const [midiChannel, setMidiChannel] = useState<number>(0); // 0 = all channels
  
  // ─── Per-track record arm ───────────────────────────────────────────────────
  // Set of track IDs currently armed for recording.
  // Multiple tracks can be armed simultaneously — MIDI/keyboard input records
  // to ALL armed MIDI tracks at once.
  const [armedTracks, setArmedTracks] = useState<Set<string>>(new Set());
  const toggleArm = useCallback((trackId: string) => {
    setArmedTracks(prev => {
      const next = new Set(prev);
      if (next.has(trackId)) next.delete(trackId);
      else next.add(trackId);
      return next;
    });
  }, []);
  const { toast } = useToast();
  const { currentSession, updateSession } = useSongWorkSession();
  // Use useTracks hook for persistence
  const { tracks: registeredClips, updateTrack: updateTrackInStore } = useTracks();

  // ─── Vocal takes ────────────────────────────────────────────────────────────
  // Each new take is saved to the account and lands on the track's timeline.
  const seenTakesRef = useRef<Record<string, Set<string>>>({});
  const handleVocalTakesChange = (trackId: string, takes: VocalTake[]) => {
    const seen = seenTakesRef.current[trackId];
    seenTakesRef.current[trackId] = new Set(takes.map((t) => t.id));
    const openedAt = Date.now() - 1000;
    const fresh = takes.filter((t) => (seen ? !seen.has(t.id) : t.createdAt >= openedAt));
    const { position, isPlaying: playing } = useStudioStore.getState();
    for (const take of fresh) {
      const beats = Math.max(0.25, (take.durationMs / 1000) * (Math.max(1, transportTempo || 120) / 60));
      const startBeat = Math.max(0, playing ? position - beats : position);
      void uploadAudioBlob(take.blob, take.name).then((url) => {
        onAddRecording?.(trackId, { name: take.name, url, startBeat, beats });
        toast({ title: 'Take added to the arrangement', description: 'Drag the clip on the timeline to reposition.' });
      }).catch((err) => {
        toast({ title: 'Take not saved', description: `${String((err as Error)?.message ?? err)}. It is still in the takes list.`, variant: 'destructive' });
      });
    }
  };
  const pianoKeysRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const isSyncingRef = useRef(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const recordingNotesRef = useRef<Note[]>([]);
  const selectedTrack = useMemo(() => 
    (tracks[selectedTrackIndex] || tracks[0] || internalTracks[0]) as Track,
    [tracks, selectedTrackIndex, internalTracks]
  );
  
  // Refs so the mount-once subscription can access latest state without stale closures
  const isRecordingRef = useRef(false);
  isRecordingRef.current = isRecording;

  // Recording over a repeating beat: every time it comes round, what was just
  // played is kept as a take.
  useEffect(() => {
    let last = -1;
    return pianoRollScheduler.subscribeVisual((step) => {
      setInternalCurrentStep(step);
      if (step < last && isRecordingRef.current && recordingNotesRef.current.length > 0) {
        const takeNotes = recordingNotesRef.current;
        recordingNotesRef.current = [];
        setMidiTakes((prev) => [{ id: crypto.randomUUID(), name: `Loop Take ${prev.length + 1}`, notes: takeNotes, createdAt: Date.now() }, ...prev]);
        setShowTakes(true);
      }
      last = step;
    });
  }, []);

  // Sync BPM with transport tempo
  useEffect(() => {
    if (transportTempo && transportTempo !== bpm) {
      setBpm(transportTempo);
    }
  }, [transportTempo]);

  // Listen for Astutely-generated notes and load them into tracks
  // Use ref to avoid stale closure issues
  const toastRef = useRef(toast);
  toastRef.current = toast;

  // 🎹 MIDI preview playback is owned by the useMIDI hook (handleNoteOn plays the
  // note + tracks noteOff). The piano roll previously ALSO played every MIDI note
  // through realisticAudio here — that layered a second voice, and because the
  // useMIDI hook's instrument only synced on a manual instrument change you heard
  // its default piano fighting the piano roll's real instrument on the first hit.
  // Instead of double-triggering, keep the hook's instrument in lock-step with
  // the selected track so its single preview is always the right sound.
  const globalInstrumentRef = useRef(globalInstrument);
  globalInstrumentRef.current = globalInstrument;
  useEffect(() => {
    if (!selectedTrack?.instrument) return;
    // Live keys play through General MIDI, which has no Organism recordings.
    const instrument = generalMidiFor(selectedTrack.instrument);
    updateMIDISettings({ currentInstrument: instrument });
    // Also drives InstrumentContext (which pre-loads the soundfont) so the first
    // press isn't delayed waiting on a cold load.
    globalInstrumentRef.current?.setCurrentInstrument?.(instrument);
    if (instrument !== 'drums') realisticAudio.loadAdditionalInstrument(instrument).catch(() => {});
  }, [selectedTrack?.instrument, updateMIDISettings]);

  // Update MIDI channel setting when changed
  useEffect(() => {
    updateMIDISettings({ channel: midiChannel });
    return () => updateMIDISettings({ channel: 0 });
  }, [midiChannel, updateMIDISettings]);

  // Listen for notes from the AI editor bridge
  const loadNotesRef = useRef<(e: CustomEvent) => void>(() => {});
  useEffect(() => {
    const listener = (e: Event) => loadNotesRef.current(e as CustomEvent);
    window.addEventListener('ai:loadNotes', listener);
    return () => window.removeEventListener('ai:loadNotes', listener);
  }, []);
  loadNotesRef.current = (e) => {
    const { notes, trackName, instrument } = e.detail as { notes: Note[]; trackName: string; instrument: string };
    if (embedded || !notes?.length) return; // the main piano roll takes them
    const existing = latestTracksRef.current.find((t) => t.name?.toLowerCase() === trackName.toLowerCase());
    const id = existing?.id ?? `ai-track-${crypto.randomUUID()}`;
    setTracks((prev) => existing
      ? prev.map((t) => (t.id === id ? { ...t, notes } : t))
      : [...prev, { id, name: trackName, color: TRACK_COLORS[prev.length % TRACK_COLORS.length], notes, muted: false, volume: 80, instrument: instrument || 'piano' }]);
    onSelectTrack?.(id);
    toastRef.current({ title: 'Notes loaded', description: `${notes.length} notes on "${trackName}"` });
  };

  // Scroll synchronization - keep piano keys and grid in sync
  const handlePianoScroll = useCallback(() => {
    if (!syncScroll || isSyncingRef.current) return;
    if (!pianoKeysRef.current || !gridRef.current) return;
    
    isSyncingRef.current = true;
    const scrollTop = pianoKeysRef.current.scrollTop;
    gridRef.current.scrollTop = scrollTop;
    
    setTimeout(() => {
      isSyncingRef.current = false;
    }, 0);
  }, [syncScroll]);

  // Zooming keeps the point under the mouse, or the playhead, where it is.
  const zoomAnchorRef = useRef<{ step: number; x: number } | null>(null);
  const zoomTo = (next: number, clientX?: number) => {
    const grid = gridRef.current;
    if (grid) {
      const playheadX = currentStep * STEP_WIDTH * zoom - grid.scrollLeft;
      const x = clientX !== undefined ? clientX - grid.getBoundingClientRect().left
        : playheadX >= 0 && playheadX <= grid.clientWidth ? playheadX : grid.clientWidth / 2;
      zoomAnchorRef.current = { step: (grid.scrollLeft + x) / (STEP_WIDTH * zoom), x };
    }
    setZoom(Math.max(0.1, Math.min(12, next)));
  };
  useLayoutEffect(() => {
    const anchor = zoomAnchorRef.current;
    if (anchor && gridRef.current) gridRef.current.scrollLeft = anchor.step * STEP_WIDTH * zoom - anchor.x;
    zoomAnchorRef.current = null;
  }, [zoom]);

  const velocityLaneRef = useRef<HTMLDivElement>(null);
  const handleGridScroll = useCallback(() => {
    if (velocityLaneRef.current && gridRef.current) velocityLaneRef.current.scrollLeft = gridRef.current.scrollLeft;
    if (!syncScroll || isSyncingRef.current) return;
    if (!pianoKeysRef.current || !gridRef.current) return;
    
    isSyncingRef.current = true;
    const scrollTop = gridRef.current.scrollTop;
    pianoKeysRef.current.scrollTop = scrollTop;
    
    setTimeout(() => {
      isSyncingRef.current = false;
    }, 0);
  }, [syncScroll]);

  // A track opens with its notes in view, not at C8.
  const openedTrackRef = useRef<string | null>(null);
  useEffect(() => {
    const grid = gridRef.current;
    // A phone that is turned shows the notes again.
    const opened = selectedTrack ? `${selectedTrack.id}${compact && sideways ? ' sideways' : ''}` : null;
    if (!grid?.clientHeight || !selectedTrack?.notes?.length || openedTrackRef.current === opened) return;
    openedTrackRef.current = opened;
    const rows = selectedTrack.notes
      .map((n: Note) => PIANO_KEYS.findIndex((k) => k.note === n.note && k.octave === n.octave))
      .filter((row: number) => row >= 0)
      .sort((a: number, b: number) => a - b);
    if (!rows.length) return;
    grid.scrollTop = Math.max(0, rows[Math.floor(rows.length / 2)] * keyHeight - grid.clientHeight / 2);
    if (pianoKeysRef.current) pianoKeysRef.current.scrollTop = grid.scrollTop;
  });

  const handlePlay = useCallback(() => {
    if (isPlaying) pauseTransport(); else playTransport();
    setInternalIsPlaying(!isPlaying);
  }, [isPlaying, playTransport, pauseTransport]);

  const handleStop = useCallback(() => {
    setInternalIsPlaying(false);
    stopTransportCtx();
  }, [stopTransportCtx]);

  const handleKeyChangeRef = useRef<(key: string) => void>(() => {});
  useEffect(() => { setInternalIsPlaying(transportIsPlaying); }, [transportIsPlaying]);

  // ─── Recording ── MIDI keys, the computer keyboard and the keys on screen all
  // come through here, so they are timed, saved and undone the same way.
  const takeGestureRef = useRef('');
  const heldRef = useRef(new Map<string, { id: string; at: number; step: number }>());
  /** Now, as the player hears it: the sound reaches the speakers a little late. */
  const heardAt = () => {
    const ctx = getAudioContext();
    return ctx ? ctx.currentTime - (ctx.outputLatency || 0) : 0;
  };
  recordRef.current = {
    on: (key, note, octave, velocity) => {
      if (!isRecording || !pianoRollScheduler.isRunning) return;
      const at = heardAt();
      const played = pianoRollScheduler.audioTimeToStep(at);
      const step = quantizeOnRecord
        ? (Math.round(played / snapValue) * snapValue) % patternSteps
        : Math.round(played * 100) / 100;
      const recorded: Note = { id: uuidv4(), note, octave, step, velocity, length: 1 };
      recordingNotesRef.current.push(recorded);
      heldRef.current.set(key, { id: recorded.id, at, step });
      setTracks((prev) => prev.map((track, idx) => {
        const isTarget = armedTracks.size > 0 ? armedTracks.has(track.id) : idx === selectedTrackIndex;
        return isTarget && (track as { type?: string }).type !== 'audio' ? { ...track, notes: [...track.notes, recorded] } : track;
      }), takeGestureRef.current);
    },
    off: (key) => {
      const held = heldRef.current.get(key);
      if (!held) return;
      heldRef.current.delete(key);
      const least = quantizeOnRecord ? Math.min(1, snapValue) : 0.25;
      const steps = Math.max(least, Math.round(((heardAt() - held.at) / pianoRollScheduler.stepDuration) * 100) / 100);
      const length = Math.min(steps, Math.max(least, patternSteps - held.step));
      recordingNotesRef.current = recordingNotesRef.current.map((n) => (n.id === held.id ? { ...n, length } : n));
      setTracks((prev) => prev.map((track) => (track.notes.some((n) => n.id === held.id)
        ? { ...track, notes: track.notes.map((n) => (n.id === held.id ? { ...n, length } : n)) }
        : track)), takeGestureRef.current);
    },
  };

  const startRecording = useCallback(() => {
    setIsRecording(true);
    recordingNotesRef.current = [];
    heldRef.current.clear();
    takeGestureRef.current = `take-${uuidv4()}`;
    if (!isPlaying) handlePlay();
  }, [isPlaying, handlePlay]);

  const finishRecording = useCallback(() => {
    setIsRecording(false);
    const notes = recordingNotesRef.current;
    recordingNotesRef.current = [];
    heldRef.current.clear();
    if (notes.length) setMidiTakes((prev) => [{ id: uuidv4(), name: `Take ${prev.length + 1}`, notes, createdAt: Date.now() }, ...prev]);
  }, []);

  const stopRecording = useCallback(() => {
    finishRecording();
    handleStop();
  }, [finishRecording, handleStop]);

  // Stopping from the transport bar ends the take too.
  const wasPlayingRef = useRef(false);
  useEffect(() => {
    if (wasPlayingRef.current && !isPlaying && isRecording) finishRecording();
    wasPlayingRef.current = isPlaying;
  }, [isPlaying, isRecording, finishRecording]);

  // Toggle function for the Record button
  const handleRecord = useCallback(() => {
    if (isRecording) {
      stopRecording();
    } else {
      startRecording();
    }
  }, [isRecording, startRecording, stopRecording]);

  // One sound for every preview: the track's own, Organism instruments included.
  const previewNote = useCallback((note: string, octave: number, seconds = 0.8, delay = 0) => {
    if (!selectedTrack) return;
    const channel = professionalAudio.getChannels().find(ch => ch.id === selectedTrack.id);
    const instrument = selectedTrack.instrument === 'audio' ? 'piano' : selectedTrack.instrument;
    const when = (getAudioContext()?.currentTime ?? 0) + 0.02 + delay;
    void playTrackNote({ note, octave }, seconds, instrument, selectedTrack.volume / 100, when, channel?.input, kitOf(selectedTrack));
  }, [selectedTrack]);

  // Adds a whole chord as one edit: one undo, and no note overwrites another.
  const placeNotes = (pitches: Pitch[], step: number, length: number) => {
    const isNew = (p: Pitch) => !selectedTrack.notes.some((n: Note) => n.step === step && n.note === p.note && n.octave === p.octave);
    const added: Note[] = pitches.filter(isNew).map((p) => ({ ...p, id: uuidv4(), step, length, velocity: 100 }));
    const updatedNotes = [...selectedTrack.notes, ...added];
    setTracks(prev => prev.map((track, index) =>
      index === selectedTrackIndex ? { ...track, notes: updatedNotes } : track
    ));
  };

  // A progression chord, clicked or on keys 1-7: heard, and written into the
  // track's next empty bar so clicking through a progression lays it out.
  const toldPlayedOnlyRef = useRef<string | null>(null);
  const playProgressionChord = (symbol: string) => {
    const stepsPerBar = Math.round((timeSignature.numerator * 16) / timeSignature.denominator);
    const pitches = chordPitches(currentKey, symbol, chordInversion);
    if (!pitches.length || !selectedTrack) return;
    pitches.forEach((p, i) => previewNote(p.note, p.octave, 0.8, i * 0.05));
    const melodic = selectedTrack.instrument !== 'audio' && !isKitId(selectedTrack.instrument);
    const step = melodic ? nextEmptyBar(selectedTrack.notes, currentStep, patternSteps + stepsPerBar, stepsPerBar) : null;
    if (step === null) {
      // Say why it isn't on the grid once per track, not on every click.
      if (toldPlayedOnlyRef.current === selectedTrack.id) return;
      toldPlayedOnlyRef.current = selectedTrack.id;
      toast({
        title: 'Chord not added',
        description: melodic
          ? 'Played only: this track has no empty bar after the playhead.'
          : 'Played only: pick a track with an instrument to write chords.',
      });
      return;
    }
    placeNotes(pitches, step, stepsPerBar);
    const grid = gridRef.current;
    if (grid) {
      const left = step * STEP_WIDTH * zoom;
      const row = PIANO_KEYS.findIndex((k) => k.note === pitches[0].note && k.octave === pitches[0].octave);
      if (left < grid.scrollLeft || left >= grid.scrollLeft + grid.clientWidth) grid.scrollLeft = left;
      const top = row * keyHeight;
      if (top < grid.scrollTop || top >= grid.scrollTop + grid.clientHeight) grid.scrollTop = Math.max(0, top - grid.clientHeight / 2);
    }
  };

  // ─── Editing the selected notes ─────────────────────────────────────────────
  const editNotes = (change: (notes: Note[]) => Note[], gesture?: string) => {
    setTracks((prev) => prev.map((track, idx) => (idx === selectedTrackIndex ? { ...track, notes: change(track.notes) } : track)), gesture);
  };
  const isPicked = (n: Note) => selectedNoteIds.has(n.id);
  const pickedNotes = selectedTrack?.notes?.filter(isPicked) ?? [];

  const copySelected = () => { if (pickedNotes.length) setClipboard(pickedNotes); };
  /** Keeps the notes' places against each other; they start at `step`. */
  const addCopies = (notes: Note[], step: number) => {
    if (!notes.length) return;
    const first = Math.min(...notes.map((n) => n.step));
    const copies = notes.map((n) => ({ ...n, id: uuidv4(), step: step + n.step - first }));
    editNotes((all) => [...all, ...copies]);
    setSelectedNoteIds(new Set(copies.map((n) => n.id)));
  };
  const pasteNotes = () => addCopies(clipboard, currentStep);
  const duplicateSelected = () => {
    if (!pickedNotes.length) return;
    const unit = snapEnabled ? Math.max(1, snapValue) : 1;
    const from = Math.min(...pickedNotes.map((n) => n.step));
    const to = Math.max(...pickedNotes.map((n) => n.step + n.length));
    addCopies(pickedNotes, from + Math.max(unit, Math.ceil((to - Math.floor(from)) / unit) * unit));
  };
  const deleteSelected = () => {
    if (!pickedNotes.length) return;
    editNotes((all) => all.filter((n) => !isPicked(n)));
    setSelectedNoteIds(new Set());
  };
  const transposeSelected = (semitones: number) => {
    const rows = pickedNotes.map((n) => pitchOf(n) + semitones);
    // All or none: a chord squashed against the edge is a different chord.
    if (!rows.length || Math.min(...rows) < 0 || Math.max(...rows) > 8 * 12 + 11) return;
    editNotes((all) => all.map((n) => (isPicked(n)
      ? { ...n, note: NOTE_NAMES[(pitchOf(n) + semitones) % 12], octave: Math.floor((pitchOf(n) + semitones) / 12) }
      : n)));
  };
  const quantizeSelected = () => {
    editNotes((all) => all.map((n) => (isPicked(n) ? { ...n, step: Math.round(n.step / snapValue) * snapValue } : n)));
  };
  /** Cuts the picked notes, or every note, at the playhead. */
  const sliceAtPlayhead = () => {
    const at = currentStep;
    const crossing = (n: Note) => n.step < at && n.step + n.length > at && (!pickedNotes.length || isPicked(n));
    if (!selectedTrack.notes.some(crossing)) {
      toast({ title: 'No note under the playhead', description: 'Click a number above the grid to put the playhead inside a note.' });
      return;
    }
    editNotes((all) => all.flatMap((n) => (crossing(n)
      ? [{ ...n, length: at - n.step }, { ...n, id: uuidv4(), step: at, length: n.step + n.length - at }]
      : [n])));
  };

  const handleNoteOff = useCallback((note: string, octave: number) => {
    const releaseSeconds = liveSustainEnabled ? liveReleaseMs / 1000 : 0.008;
    if (onPlayNoteOff) {
      onPlayNoteOff(note, octave, selectedTrack?.instrument || 'piano', releaseSeconds);
    } else {
      realisticAudio.noteOff(note, octave, selectedTrack?.instrument || 'piano', releaseSeconds);
    }

    recordRef.current.off(`${note}${octave}`);
  }, [onPlayNoteOff, selectedTrack, liveSustainEnabled, liveReleaseMs]);

  const playPreviewNote = useCallback((note: string, octave: number) => {
    const channel = professionalAudio.getChannels().find(ch => ch.id === selectedTrack?.id);
    const instrument = generalMidiFor(selectedTrack?.instrument || 'piano');
    if (instrument === 'drums') { previewNote(note, octave); return; }
    realisticAudio.playNote(note, octave, LIVE_PREVIEW_HOLD_SECONDS, instrument, 0.8, true, channel?.input);
  }, [selectedTrack, previewNote]);

  // A key pressed on screen or on the computer keyboard: heard, and recorded if recording.
  const handlePianoKeyPlay = useCallback((note: string, octave: number) => {
    playPreviewNote(note, octave);
    recordRef.current.on(`${note}${octave}`, note, octave, 100);
  }, [playPreviewNote]);

  // 🎹 KEYBOARD SHORTCUTS - Play piano with your QWERTY keyboard!
  // The window listeners are attached ONCE (effect below) and dispatch through
  // these refs, so the ~20-dependency closure rebuild here never re-attaches DOM
  // listeners — and held-key state survives a dependency change mid-press.
  const hasKeyboardRef = useRef(false);
  useEffect(() => {
    const onDown = (e: PointerEvent) => { hasKeyboardRef.current = !!rootRef.current?.contains(e.target as Node); };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, []);
  const pressedKeysRef = useRef<Set<string>>(new Set());
  const keyDownRef = useRef<(ev: KeyboardEvent) => void>(() => {});
  const keyUpRef = useRef<(ev: KeyboardEvent) => void>(() => {});
  useEffect(() => {
    const kd = (ev: KeyboardEvent) => keyDownRef.current(ev);
    const ku = (ev: KeyboardEvent) => keyUpRef.current(ev);
    window.addEventListener('keydown', kd);
    window.addEventListener('keyup', ku);
    // Switching windows mid-press swallows the key-up: let go of everything.
    const release = () => {
      for (const key of [...pressedKeysRef.current]) keyUpRef.current(new KeyboardEvent('keyup', { key }));
      pressedKeysRef.current.clear();
    };
    window.addEventListener('blur', release);
    return () => {
      window.removeEventListener('blur', release);
      window.removeEventListener('keydown', kd);
      window.removeEventListener('keyup', ku);
    };
  }, []);

  useEffect(() => {
    const pressedKeys = pressedKeysRef.current;

    const handleKeyDown = (ev: KeyboardEvent) => {
      // Off screen, or typing, or another pane has the keyboard: not ours.
      const target = ev.target as HTMLElement | null;
      if (!rootRef.current?.offsetParent || ev.repeat) return;
      if (target?.closest?.('input, textarea, select, [contenteditable="true"], [role="dialog"]')) return;
      if (embedded && !hasKeyboardRef.current) return;

      const k = ev.key.toLowerCase();

      if (ev.ctrlKey || ev.metaKey) {
        const action: Record<string, () => void> = {
          c: copySelected,
          x: () => { copySelected(); deleteSelected(); },
          v: pasteNotes,
          d: duplicateSelected,
          a: () => setSelectedNoteIds(new Set(selectedTrack.notes.map((n: Note) => n.id))),
          i: () => setChordInversion((prev) => (prev + 1) % 3),
        };
        // Everything else with Ctrl (save, undo, reload) belongs to MIX or the browser.
        if (action[k]) { ev.preventDefault(); action[k](); }
        return;
      }
      if (ev.altKey || pressedKeys.has(k)) return;
      if ((k === 'delete' || k === 'backspace') && pickedNotes.length) { ev.preventDefault(); deleteSelected(); return; }
      if (k === 'escape') { setSelectedNoteIds(new Set()); return; }
      if (pickedNotes.length && (k === 'arrowup' || k === 'arrowdown')) {
        ev.preventDefault();
        transposeSelected((k === 'arrowup' ? 1 : -1) * (ev.shiftKey ? 12 : 1));
        return;
      }
      if (pickedNotes.length && (k === 'arrowleft' || k === 'arrowright')) {
        ev.preventDefault();
        const by = (k === 'arrowright' ? 1 : -1) * (snapEnabled ? snapValue : 0.25);
        if (Math.min(...pickedNotes.map((n) => n.step)) + by >= 0) editNotes((all) => all.map((n) => (isPicked(n) ? { ...n, step: n.step + by } : n)));
        return;
      }

      // 1-7 play the progression's chords
      if (k >= '1' && k <= '7') {
        ev.preventDefault();
        const symbol = selectedProgression.chords[parseInt(k) - 1];
        if (symbol) playProgressionChord(symbol);
        return;
      }

      // Shift+U / Shift+J - Cycle musical key up/down
      if ((k === 'u' || k === 'j') && ev.shiftKey && !ev.ctrlKey && !ev.metaKey) {
        ev.preventDefault();
        const keys = Object.keys(DEFAULT_customKeys);
        const idx = keys.indexOf(currentKey);
        const next = k === 'u'
          ? keys[(idx + 1) % keys.length]
          : keys[(idx - 1 + keys.length) % keys.length];
        handleKeyChangeRef.current(next);
        const keyData = DEFAULT_customKeys[next as keyof typeof DEFAULT_customKeys];
        toast({ title: `Key: ${keyData?.name || next}`, duration: 1500 });
        return;
      }

      // Check if this key maps to a piano note
      const noteMapping = KEYBOARD_TO_NOTE[k];
      if (noteMapping) {
        ev.preventDefault();
        pressedKeys.add(k);
        
        // Find the piano key index
        const keyIndex = PIANO_KEYS.findIndex(
          pk => pk.note === noteMapping.note && pk.octave === noteMapping.octave
        );

        if (keyIndex !== -1) {
          const pianoKey = PIANO_KEYS[keyIndex];
          if (liveArpEnabled) {
            setActiveKeys(prev => {
              const next = new Set(prev);
              next.add(keyIndex);
              return next;
            });
          } else {
            handlePianoKeyPlay(pianoKey.note, pianoKey.octave);
          }

          if (chordMode) {
            setActiveKeys(prev => {
              const next = new Set(prev);
              next.add(keyIndex);
              return next;
            });
          }
        }
      }
    };

    // ─── KEY UP: NoteOff + Recording length capture ───
    const handleKeyUp = (ev: KeyboardEvent) => {
      const k = ev.key.toLowerCase();
      if (!pressedKeys.delete(k)) return;

      // Check if this key maps to a piano note
      const noteMapping = KEYBOARD_TO_NOTE[k];
      if (noteMapping) {
        if (liveArpEnabled) {
          const keyIndex = PIANO_KEYS.findIndex(
            pk => pk.note === noteMapping.note && pk.octave === noteMapping.octave
          );
          if (keyIndex !== -1) {
            setActiveKeys(prev => {
              const next = new Set(prev);
              next.delete(keyIndex);
              return next;
            });
          }
        } else {
          handleNoteOff(noteMapping.note, noteMapping.octave);
        }

      }
    };

    keyDownRef.current = handleKeyDown;
    keyUpRef.current = handleKeyUp;
  });

  const clearAll = () => {
    if (!selectedTrack.notes.length) return;
    editNotes(() => []);
    toast({ title: 'Notes cleared', description: `"${selectedTrack.name}" is empty. Ctrl+Z brings them back.` });
  };

  // Remove a note from the grid
  const removeNote = (noteId: string) => editNotes((all) => all.filter((n) => n.id !== noteId));

  // Add a note to the grid
  const addNote = (keyIndex: number, step: number, length: number) => {
    const key = PIANO_KEYS[keyIndex];
    if (!key) return;
    previewNote(key.note, key.octave);
    editNotes((all) => [...all, { id: uuidv4(), note: key.note, octave: key.octave, step, velocity: 100, length }]);
  };

  // Chord progression functions - adds YOUR selected keys to the grid
  const addChordToGrid = (step: number, length: number) => {
    try {
      if (activeKeys.size === 0) {
        toast({
          title: "No Keys Selected",
          description: "Click piano keys first to build your chord, then click the grid!",
          variant: "default"
        });
        return;
      }

      const pitches = Array.from(activeKeys).map((i) => PIANO_KEYS[i]).filter(Boolean)
        .map(({ note, octave }) => ({ note, octave }));
      placeNotes(pitches, step, length);
      pitches.forEach((p, i) => previewNote(p.note, p.octave, 0.8, i * 0.05));
      
      // Clear selected keys after adding to grid
      setActiveKeys(new Set());
      
      toast({
        title: "Chord Added! ✅",
        description: `${pitches.length} notes added to step ${step + 1}`,
      });
    } catch (error) {
      console.error('Error adding chord to grid:', error);
      toast({
        title: "Error",
        description: "Failed to add chord to grid",
        variant: "destructive"
      });
    }
  };

  // Track management
  const handleTrackSelect = useCallback((index: number) => {
    setSelectedTrackIndex(index);
  }, []);

  /** Volume, mute and instrument live on the project's track, so the mixer and this view agree. */
  const updateTrackSetting = (trackId: string, inStore: Record<string, unknown>, shown: Partial<Track> = inStore) => {
    if (propTracks?.some((t) => t.id === trackId)) updateTrackInStore(trackId, inStore);
    else setInternalTracks((prev) => prev.map((t) => (t.id === trackId ? { ...t, ...shown } : t)));
  };
  const handleVolumeChange = (trackId: string, volume: number) => updateTrackSetting(trackId, { volume: volume / 100 }, { volume });
  const handleMuteToggle = (trackId: string) => updateTrackSetting(trackId, { muted: !tracks.find((t) => t.id === trackId)?.muted });
  const handleInstrumentChange = (trackId: string, instrument: string) => {
    updateTrackSetting(trackId, { instrument });

    // Update global instrument context for MIDI sync
    if (globalInstrument?.setCurrentInstrument) {
      globalInstrument.setCurrentInstrument(instrument);
    }
    
    // 🎹 Sync MIDI keyboard instrument with Piano Roll selection
    updateMIDISettings({ currentInstrument: instrument });
    
    // Pre-load the instrument
    if (instrument !== 'drums') realisticAudio.loadAdditionalInstrument(instrument).then(() => {
      toast({
        title: "Instrument Loaded",
        description: `Changed track instrument to ${AVAILABLE_INSTRUMENTS.find(i => i.value === instrument)?.label}`,
      });
    });
  };

  const handleKeyChange = useCallback((key: string) => {
    // Save current scale state before switching
    setScaleStates(prev => ({
      ...prev,
      [currentKey]: activeKeys
    }));
    
    // Switch to new key
    setCurrentKey(key);
    
    // Restore saved state for new key or start fresh
    const savedState = scaleStates[key];
    if (savedState) {
      setActiveKeys(savedState);
    } else {
      setActiveKeys(new Set());
    }
  }, [currentKey, activeKeys, scaleStates]);
  useEffect(() => { handleKeyChangeRef.current = handleKeyChange; }, [handleKeyChange]);

  const handleProgressionChange = useCallback((progression: ChordProgression) => {
    setSelectedProgression(progression);
    setCurrentChordIndex(0);
  }, []);

  // ISSUE #2: Export as MIDI file
  const exportMIDI = useCallback(() => {
    const allNotes = tracks.flatMap(t => t.notes);
    if (allNotes.length === 0) {
      toast({ title: 'No notes to export', variant: 'destructive' });
      return;
    }
    
    // Simple MIDI file format (Type 0)
    const noteNames = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
    const ticksPerBeat = 480;
    const ticksPerStep = ticksPerBeat / 4; // 16th notes
    
    // Build MIDI events
    const events: Array<{time: number; type: 'on' | 'off'; note: number; velocity: number}> = [];
    
    const clampByte = (v: number) => Math.max(0, Math.min(127, Math.round(v)));
    allNotes.forEach(note => {
      const midiNote = clampByte((note.octave + 1) * 12 + noteNames.indexOf(note.note));
      // Steps can be fractional (swing/humanize) — round ticks to whole integers
      // so they don't get truncated when pushed into the byte stream.
      const startTick = Math.round(note.step * ticksPerStep);
      const endTick = Math.max(startTick + 1, Math.round((note.step + note.length) * ticksPerStep));

      events.push({ time: startTick, type: 'on', note: midiNote, velocity: clampByte(note.velocity ?? 100) });
      events.push({ time: endTick, type: 'off', note: midiNote, velocity: 0 });
    });

    // Sort by time; on a tie, note-offs must come before note-ons.
    events.sort((a, b) => a.time - b.time || (a.type === 'off' ? -1 : 1));

    // Standard MIDI variable-length quantity encoder (handles deltas of any size).
    const pushVLQ = (buf: number[], value: number) => {
      let v = Math.max(0, Math.round(value));
      const bytes = [v & 0x7f];
      v >>= 7;
      while (v > 0) {
        bytes.unshift((v & 0x7f) | 0x80);
        v >>= 7;
      }
      buf.push(...bytes);
    };
    
    // Build MIDI binary
    const midiData: number[] = [];
    
    // Header chunk
    midiData.push(0x4D, 0x54, 0x68, 0x64); // "MThd"
    midiData.push(0x00, 0x00, 0x00, 0x06); // Header length
    midiData.push(0x00, 0x00); // Format type 0
    midiData.push(0x00, 0x01); // 1 track
    midiData.push((ticksPerBeat >> 8) & 0xFF, ticksPerBeat & 0xFF); // Ticks per beat
    
    // Track chunk
    const trackData: number[] = [];
    
    // Tempo meta event (microseconds per beat)
    const microsecondsPerBeat = Math.round(60000000 / bpm);
    trackData.push(0x00); // Delta time
    trackData.push(0xFF, 0x51, 0x03); // Tempo meta event
    trackData.push((microsecondsPerBeat >> 16) & 0xFF);
    trackData.push((microsecondsPerBeat >> 8) & 0xFF);
    trackData.push(microsecondsPerBeat & 0xFF);
    
    // Note events
    let lastTime = 0;
    events.forEach(event => {
      const delta = event.time - lastTime;
      lastTime = event.time;

      pushVLQ(trackData, delta);

      // Note on/off
      trackData.push(event.type === 'on' ? 0x90 : 0x80);
      trackData.push(event.note);
      trackData.push(event.velocity);
    });
    
    // End of track
    trackData.push(0x00, 0xFF, 0x2F, 0x00);
    
    // Track header
    midiData.push(0x4D, 0x54, 0x72, 0x6B); // "MTrk"
    const trackLength = trackData.length;
    midiData.push((trackLength >> 24) & 0xFF);
    midiData.push((trackLength >> 16) & 0xFF);
    midiData.push((trackLength >> 8) & 0xFF);
    midiData.push(trackLength & 0xFF);
    midiData.push(...trackData);
    
    // Download
    const blob = new Blob([new Uint8Array(midiData)], { type: 'audio/midi' });
    if (!giveFile(blob, `piano-roll-${Date.now()}.mid`)) return;
    
    toast({ title: '🎹 MIDI Exported', description: `${allNotes.length} notes exported` });
  }, [tracks, bpm, toast]);

  // ─── MIDI import ── the file's tracks join the project as new tracks.
  const addImported = (result: ReturnType<typeof parseMidiFile>, name: string) => {
    if (result.tracks.length === 0) {
      toast({ title: 'Empty MIDI file', description: 'No notes found in it.', variant: 'destructive' });
      return;
    }
    const newTracks = result.tracks.map((imported, idx): Track => ({
      id: `midi-${uuidv4()}`,
      name: (imported.name || `MIDI Track ${idx + 1}`).slice(0, 80),
      color: TRACK_COLORS[idx % TRACK_COLORS.length],
      notes: imported.notes.map((n) => ({ ...n, id: uuidv4(), length: Math.max(0.25, n.length) })),
      muted: false,
      volume: 80,
      instrument: imported.instrument,
    }));
    if (result.bpm && result.bpm !== bpm) setTempo(result.bpm);
    setTracks((prev) => [...prev, ...newTracks]);
    onSelectTrack?.(newTracks[0].id);
    const count = newTracks.reduce((sum, t) => sum + t.notes.length, 0);
    toast({ title: 'MIDI imported', description: `${name}: ${newTracks.length} track${newTracks.length === 1 ? '' : 's'}, ${count} notes at ${Math.round(result.bpm)} BPM` });
  };
  const importMIDI = async () => {
    try {
      const file = await openMidiFilePicker();
      if (file) addImported(parseMidiFile(await readFileAsArrayBuffer(file), bpm), file.name);
    } catch (error) {
      toast({ title: 'Import failed', description: String((error as Error)?.message ?? error), variant: 'destructive' });
    }
  };

  // Listen for external MIDI import events (from the chatbot or other components)
  const importBase64Ref = useRef<(base64: string) => void>(() => {});
  importBase64Ref.current = (base64) => {
    if (embedded) return;
    try {
      addImported(parseMidiBase64(base64, bpm), 'MIDI');
    } catch (error) {
      toast({ title: 'Import failed', description: String((error as Error)?.message ?? error), variant: 'destructive' });
    }
  };
  useEffect(() => {
    const listener = (e: Event) => {
      const base64 = (e as CustomEvent).detail?.base64;
      if (base64) importBase64Ref.current(base64);
    };
    window.addEventListener('pianoroll:importMidiBase64', listener);
    return () => window.removeEventListener('pianoroll:importMidiBase64', listener);
  }, []);

  // Memoized components
  const keyScaleSelector = useMemo(() => (
    <KeyScaleSelector
      currentKey={currentKey}
      onKeyChange={handleKeyChange}
      selectedProgression={selectedProgression}
      onProgressionChange={handleProgressionChange}
      chordProgressions={CHORD_PROGRESSIONS}
    />
  ), [currentKey, handleKeyChange, selectedProgression, handleProgressionChange]);

  const chordProgressionDisplay = (
    <ChordProgressionDisplay
      progression={selectedProgression}
      currentKey={currentKey}
      currentChordIndex={currentChordIndex}
      onChordClick={playProgressionChord}
      chordInversion={chordInversion}
    />
  );

  const liveArpNotes = useMemo(
    () => Array.from(activeKeys)
      .sort((a, b) => b - a) // lowest note first
      .map((index) => {
        const key = PIANO_KEYS[index];
        if (!key) return null;
        return {
          note: key.note,
          octave: key.octave,
          midiNote: (key.octave + 1) * 12 + ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'].indexOf(key.note),
        };
      })
      .filter((note): note is { note: string; octave: number; midiNote: number } => note !== null),
    [activeKeys]
  );

  return (
    <div ref={rootRef} className="flex flex-col h-full bg-black/90 text-cyan-500 font-mono overflow-x-hidden overflow-y-auto astutely-panel rounded-none phone-dense">
      {/* Top Professional DAW Toolbar — transport now lives in the persistent studio chrome (App.tsx StudioProviders) */}
      {showMore && <div className={cn("flex flex-col gap-2 border-b border-cyan-500/30 astutely-header flex-shrink-0 phone-bar", compact ? "px-2 py-1" : "p-2")}>
        <div className={cn("flex items-center justify-between gap-3 overflow-x-auto whitespace-nowrap", embedded && "pr-20")}>
          <div className="flex items-center gap-4">
            {embedded ? (
              <div className="flex items-center gap-2 px-3 py-1 bg-cyan-500/10 border border-cyan-500/30">
                <Piano className="w-4 h-4 text-cyan-400" />
                <span className="text-xs font-black tracking-widest uppercase">Piano Roll</span>
              </div>
            ) : !compact && <div className="w-16 sm:w-40 flex-shrink-0" /> /* the Back to Studio button floats here */}
            <div className="h-6 w-px bg-cyan-500/20" />
            <div className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setPianoRollTool('draw')}
                className={cn("h-8 w-8 p-0 rounded-none", pianoRollTool === 'draw' ? "bg-cyan-500 text-white shadow-glow-cyan" : "text-cyan-500/60")}
              >
                <Pencil className="w-4 h-4" />
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setPianoRollTool('select')}
                className={cn("h-8 w-8 p-0 rounded-none", pianoRollTool === 'select' ? "bg-cyan-500 text-white shadow-glow-cyan" : "text-cyan-500/60")}
              >
                <MousePointer2 className="w-4 h-4" />
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setPianoRollTool('erase')}
                className={cn("h-8 w-8 p-0 rounded-none", pianoRollTool === 'erase' ? "bg-cyan-500 text-white shadow-glow-cyan" : "text-cyan-500/60")}
              >
                <Eraser className="w-4 h-4" />
              </Button>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <Button
              variant="ghost"
              size="sm"
              onClick={handleRecord}
              className={cn(
                "h-8 px-4 rounded-none font-black tracking-widest border transition-all",
                isRecording
                  ? "bg-red-600/30 text-red-300 border-red-500/70 animate-pulse shadow-[0_0_12px_rgba(239,68,68,0.4)]"
                  : "bg-black/60 text-cyan-500/60 border-cyan-500/30 hover:bg-red-500/20 hover:text-red-400 hover:border-red-500/40"
              )}
              title="Toggle MIDI/keyboard recording (starts playback automatically)"
            >
              <Circle className={cn("w-3 h-3 mr-2", isRecording ? "fill-red-400 text-red-400" : "text-current")} />
              {isRecording ? `REC ${midiConnected ? '• MIDI' : '• KEYS'}` : 'REC'}
            </Button>
            {/* ─ Quantize-on-record toggle ─ */}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setQuantizeOnRecord(v => !v)}
              className={cn(
                "h-8 px-3 rounded-none font-black tracking-widest border transition-all",
                quantizeOnRecord
                  ? "bg-yellow-500/20 text-yellow-300 border-yellow-500/50 shadow-[0_0_8px_rgba(234,179,8,0.3)]"
                  : "bg-black/60 text-cyan-500/40 border-cyan-500/20 hover:bg-yellow-500/10 hover:text-yellow-300"
              )}
              title={`Quantize-on-record: snap what you record to the grid`}
            >
              Q
            </Button>
            {/* ─ Velocity lane toggle ─ */}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setShowVelocityEditor(v => !v)}
              className={cn(
                "h-8 px-3 rounded-none font-black tracking-widest border transition-all",
                showVelocityEditor
                  ? "bg-cyan-500/20 text-cyan-300 border-cyan-500/50"
                  : "bg-black/60 text-cyan-500/40 border-cyan-500/20 hover:bg-cyan-500/10 hover:text-cyan-300"
              )}
              title="Toggle velocity lane"
            >
              VEL
            </Button>
            {/* ─ Takes panel toggle ─ */}
            {midiTakes.length > 0 && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setShowTakes(v => !v)}
                className={cn(
                  "h-8 px-3 rounded-none font-black tracking-widest border transition-all",
                  showTakes
                    ? "bg-violet-500/20 text-violet-300 border-violet-500/50"
                    : "bg-black/60 text-cyan-500/40 border-cyan-500/20 hover:bg-violet-500/10 hover:text-violet-300"
                )}
                title="MIDI Takes — load or delete previous recordings"
              >
                TAKES ({midiTakes.length})
              </Button>
            )}
            <button type="button" onClick={() => setShowChords((on) => !on)} title={showChords ? 'Hide key and chords' : 'Show key and chords'}
              className="flex items-center gap-2 px-3 h-8 bg-black/60 border border-cyan-500/30 hover:bg-cyan-500/20">
              <div className={cn("w-2 h-2 rounded-full", isPlaying ? "bg-cyan-500 animate-pulse shadow-glow-cyan" : "bg-cyan-950")} />
              <span className="text-[10px] font-black tabular-nums tracking-widest uppercase">
                {currentKey} · {showChords ? 'HIDE CHORDS' : 'CHORDS'}
              </span>
            </button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setLiveSustainEnabled(v => !v)}
              className={cn(
                "h-8 px-4 rounded-none font-black tracking-widest border",
                liveSustainEnabled
                  ? "bg-amber-500/20 text-amber-300 border-amber-500/50"
                  : "bg-black/60 text-cyan-500/60 border-cyan-500/30 hover:bg-amber-500/15 hover:text-amber-300"
              )}
              title="Add release tail to live piano-roll keys"
            >
              <Waves className="w-4 h-4 mr-2" />
              SUSTAIN
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setLiveArpEnabled(v => !v)}
              className={cn(
                "h-8 px-4 rounded-none font-black tracking-widest border",
                liveArpEnabled
                  ? "bg-yellow-500/20 text-yellow-300 border-yellow-500/50"
                  : "bg-black/60 text-cyan-500/60 border-cyan-500/30 hover:bg-yellow-500/15 hover:text-yellow-300"
              )}
              title="Arpeggiate held live keys"
            >
              <Zap className="w-4 h-4 mr-2" />
              ARP
            </Button>

            <Button
              variant="ghost"
              size="sm"
              onClick={() => setShowMidiPanel(v => !v)}
              className={cn(
                "h-8 px-4 rounded-none font-black tracking-widest border",
                showMidiPanel
                  ? "bg-cyan-500/20 text-cyan-300 border-cyan-500/60"
                  : midiConnected
                    ? "bg-green-500/10 text-green-400 border-green-500/40"
                    : "bg-black/60 text-cyan-500/60 border-cyan-500/30 hover:bg-cyan-500/20 hover:text-cyan-400"
              )}
              title="MIDI controller interface"
            >
              <Plug2 className="w-4 h-4 mr-2" />
              <span className={cn("w-1.5 h-1.5 rounded-full mr-2", midiConnected ? "bg-green-400" : "bg-red-500/60")} />
              MIDI
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={importMIDI}
              className="h-8 px-4 rounded-none font-black tracking-widest bg-black/60 text-cyan-500/60 border border-cyan-500/30 hover:bg-cyan-500/20 hover:text-cyan-400"
              title="Import .mid file into piano roll"
            >
              <FolderOpen className="w-4 h-4 mr-2" />
              IMPORT
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={exportMIDI}
              className="h-8 px-4 rounded-none font-black tracking-widest bg-black/60 text-cyan-500/60 border border-cyan-500/30 hover:bg-cyan-500/20 hover:text-cyan-400"
              title="Export piano roll as .mid file"
            >
              <Download className="w-4 h-4 mr-2" />
              EXPORT
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setShowAILoopGenerator(v => !v)}
              className={cn(
                "h-8 px-4 rounded-none font-black tracking-widest",
                showAILoopGenerator
                  ? "bg-purple-500/20 text-purple-400 border border-purple-500/30"
                  : "bg-black/60 text-cyan-500/60 border border-cyan-500/30"
              )}
            >
              <Sparkles className="w-4 h-4 mr-2" />
              LOOP
            </Button>
          </div>
        </div>
      </div>}

      {/* ─────────────────────────────────────────────────────────────────────
          MIDI TAKES PANEL — appears when showTakes is true
          ─────────────────────────────────────────────────────────────────── */}
      {showTakes && midiTakes.length > 0 && (
        <div className="border-b border-violet-500/30 bg-black/80 px-3 py-2 flex gap-2 overflow-x-auto flex-shrink-0">
          {midiTakes.map(take => (
            <div
              key={take.id}
              className="flex-shrink-0 flex flex-col gap-1 p-2 bg-violet-500/10 border border-violet-500/25 rounded hover:border-violet-400/50 transition-all"
              style={{ minWidth: 120 }}
            >
              <div className="text-[10px] font-semibold text-violet-300 truncate">{take.name}</div>
              <div className="text-[9px] text-gray-600">{take.notes.length} notes</div>
              <div className="text-[9px] text-gray-700">{new Date(take.createdAt).toLocaleTimeString()}</div>
              <div className="flex gap-1 mt-1">
                <button
                  onClick={() => {
                    // Load take: replace the selected track's notes
                    const trackIdx = selectedTrackIndex;
                    setTracks((prev: any[]) => prev.map((t: any, idx: number) =>
                      idx === trackIdx ? { ...t, notes: take.notes.map((n) => ({ ...n, id: uuidv4() })) } : t
                    ));
                    toast({ title: `Loaded: ${take.name}`, description: `${take.notes.length} notes loaded` });
                  }}
                  className="px-2 py-0.5 bg-violet-600/40 hover:bg-violet-600/70 text-violet-200 text-[9px] rounded transition-colors"
                >Load</button>
                <button
                  onClick={() => setMidiTakes(ts => ts.filter(t => t.id !== take.id))}
                  className="px-2 py-0.5 bg-red-600/20 hover:bg-red-600/50 text-red-400 text-[9px] rounded transition-colors"
                >✕</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {liveArpEnabled && (
        <div className="border-b border-cyan-500/20 bg-black/70 px-3 py-3 max-h-[40vh] overflow-y-auto flex-shrink-0">
          <Arpeggiator
            enabled={liveArpEnabled}
            onEnabledChange={setLiveArpEnabled}
            bpm={bpm}
            activeNotes={liveArpNotes}
            instrument={selectedTrack?.instrument || 'piano'}
          />
        </div>
      )}

      {/* MIDI Interface Panel */}
      {showMidiPanel && (
        <div className="border-b border-cyan-500/30 bg-black/80 px-3 py-3 animate-in slide-in-from-top-2 duration-200">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-3">
              <Plug2 className="w-4 h-4 text-cyan-400" />
              <span className="text-xs font-black tracking-widest uppercase text-cyan-300">MIDI Controller</span>
              <span className={cn(
                "px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-widest border",
                midiConnected
                  ? "bg-green-500/20 text-green-400 border-green-500/40"
                  : "bg-red-500/20 text-red-400 border-red-500/40"
              )}>
                {midiConnected ? '● Connected' : '○ No Device'}
              </span>
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setShowMidiPanel(false)}
              className="h-6 w-6 p-0 text-cyan-500/40 hover:text-cyan-300"
            >
              <X className="w-3 h-3" />
            </Button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {/* Channel selector */}
            <div className="space-y-1">
              <span className="text-[10px] font-black text-cyan-400/60 uppercase tracking-widest">MIDI Channel</span>
              <select
                value={midiChannel}
                onChange={(e) => setMidiChannel(Number(e.target.value))}
                className="w-full h-8 bg-black/60 border border-cyan-500/30 text-cyan-200 text-xs px-2 rounded-none focus:outline-none focus:border-cyan-400"
              >
                <option value={0}>All Channels</option>
                {Array.from({ length: 16 }, (_, i) => (
                  <option key={i + 1} value={i + 1}>Channel {i + 1}</option>
                ))}
              </select>
            </div>

            {/* Active notes monitor */}
            <div className="space-y-1">
              <div className="flex items-center gap-1">
                <Activity className="w-3 h-3 text-cyan-400/60" />
                <span className="text-[10px] font-black text-cyan-400/60 uppercase tracking-widest">Live Notes</span>
              </div>
              <div className="h-8 flex items-center gap-1 flex-wrap overflow-hidden">
                {midiActiveNotes.size > 0 ? (
                  Array.from(midiActiveNotes).map(midiNote => {
                    const octave = Math.floor(midiNote / 12) - 1;
                    const name = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'][midiNote % 12];
                    return (
                      <span key={midiNote} className="px-1.5 py-0.5 bg-cyan-500/20 text-cyan-300 text-[10px] font-black rounded border border-cyan-500/40 animate-pulse">
                        {name}{octave}
                      </span>
                    );
                  })
                ) : (
                  <span className="text-[10px] text-cyan-500/30">— none —</span>
                )}
              </div>
            </div>

            {/* Recording tip */}
            <div className="space-y-1">
              <span className="text-[10px] font-black text-cyan-400/60 uppercase tracking-widest">How To Record</span>
              <div className="text-[10px] text-cyan-500/50 leading-relaxed">
                Keys always preview sound. Press{' '}
                <span className="text-red-400 font-black">REC</span> + {' '}
                <span className="text-cyan-400 font-black">PLAY</span>{' '}
                to capture MIDI notes onto the selected track.
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Edit bar: everything the shortcuts do, where a finger can reach it */}
      {selectedTrack && (compact || (selectedTrack as { type?: string }).type !== 'audio') && (
        <div className="flex items-center gap-1 px-2 py-1 border-b border-cyan-500/20 bg-black/60 overflow-x-auto flex-shrink-0 phone-bar">
          {compact && (
            <>
              <select value={selectedTrackIndex} aria-label="Track" onChange={(e) => handleTrackSelect(Number(e.target.value))}
                className="h-9 !py-0 w-32 flex-shrink-0 bg-black/60 border border-cyan-500/30 text-cyan-100 px-1 rounded-none">
                {tracks.map((t, i) => <option key={t.id} value={i}>{t.name}</option>)}
              </select>
              {([['draw', 'Draw', Pencil], ['select', 'Select', MousePointer2], ['erase', 'Erase', Eraser]] as const).map(([tool, label, Icon]) => (
                <button key={tool} type="button" aria-label={label} aria-pressed={pianoRollTool === tool} onClick={() => setPianoRollTool(tool)}
                  className={cn('h-9 w-9 flex-shrink-0 flex items-center justify-center', pianoRollTool === tool ? 'bg-cyan-500 text-white' : 'text-cyan-400')}>
                  <Icon className="w-4 h-4" />
                </button>
              ))}
              <button type="button" onClick={() => setShowMore((on) => !on)} aria-expanded={showMore}
                className={cn('h-9 px-2 flex-shrink-0 text-[10px] font-black', showMore ? 'bg-cyan-500/30 text-white' : 'text-cyan-400')}>
                MORE
              </button>
            </>
          )}
          {(selectedTrack as { type?: string }).type !== 'audio' && (<>
          {([
            ['Undo (Ctrl+Z)', Undo2, onUndo, !canUndo],
            ['Redo (Ctrl+Y)', Redo2, onRedo, !canRedo],
            null,
            ['Copy (Ctrl+C)', Copy, copySelected, !pickedNotes.length],
            ['Paste at the playhead (Ctrl+V)', Clipboard, pasteNotes, !clipboard.length],
            ['Duplicate after itself (Ctrl+D)', Repeat1, duplicateSelected, !pickedNotes.length],
            ['Delete selected notes (Delete)', Trash2, deleteSelected, !pickedNotes.length],
            null,
            ['Up a semitone (Up arrow; Shift for an octave)', ArrowUp, () => transposeSelected(1), !pickedNotes.length],
            ['Down a semitone (Down arrow; Shift for an octave)', ArrowDown, () => transposeSelected(-1), !pickedNotes.length],
            ['Move selected notes onto the snap grid', Magnet, quantizeSelected, !pickedNotes.length],
            ['Cut notes at the playhead', Scissors, sliceAtPlayhead, !selectedTrack.notes.length],
          ] as Array<[string, typeof Undo2, (() => void) | undefined, boolean] | null>).map((item, i) => {
            if (!item) return <div key={i} className="h-4 w-px bg-cyan-500/20 flex-shrink-0 mx-1" />;
            const [label, Icon, action, disabled] = item;
            return (
              <button key={label} type="button" title={label} aria-label={label} onClick={action} disabled={disabled}
                className="h-7 w-7 flex-shrink-0 flex items-center justify-center text-cyan-400 hover:bg-cyan-500/20 disabled:opacity-25 disabled:hover:bg-transparent">
                <Icon className="w-3.5 h-3.5" />
              </button>
            );
          })}
          <button type="button" onClick={clearAll} disabled={!selectedTrack.notes.length} title="Remove every note on this track"
            className="h-7 px-2 flex-shrink-0 text-[10px] font-black text-cyan-400 hover:bg-red-500/20 hover:text-red-300 disabled:opacity-25">
            CLEAR
          </button>
          <div className="h-4 w-px bg-cyan-500/20 flex-shrink-0 mx-1" />
          <label className="flex items-center gap-1 flex-shrink-0 text-[10px] font-black text-cyan-500/70">
            SNAP
            <select value={snapEnabled ? snapValue : 0} title="How notes line up when you draw, drag and resize them"
              onChange={(e) => { const v = Number(e.target.value); setSnapEnabled(v > 0); if (v > 0) setSnapValue(v); }}
              className="h-7 !py-0 bg-black/60 border border-cyan-500/30 text-cyan-200 text-[10px] font-mono px-1 rounded-none">
              <option value={0}>Off</option>
              <option value={16}>1 bar</option>
              <option value={8}>1/2</option>
              <option value={4}>1/4</option>
              <option value={2}>1/8</option>
              <option value={1}>1/16</option>
              <option value={0.5}>1/32</option>
              <option value={8 / 3}>1/4 triplet</option>
              <option value={4 / 3}>1/8 triplet</option>
              <option value={2 / 3}>1/16 triplet</option>
            </select>
          </label>
          <label className="flex items-center gap-1 flex-shrink-0 text-[10px] font-black text-cyan-500/70"
            title="How long the notes play before they repeat. A longer beat stretches this by itself.">
            BARS
            <input type="number" min={1} max={512} value={patternSteps / 16}
              onChange={(e) => { const bars = Number(e.target.value); if (bars >= 1) setGridSteps(bars * 16); }}
              className="h-7 w-14 bg-black/60 border border-cyan-500/30 text-cyan-200 text-[10px] font-mono px-1 rounded-none" />
          </label>
          <button type="button" onClick={() => setChordMode((on) => !on)} title="Pick keys on the left, then click the grid to place them as a chord"
            className={cn("h-7 px-2 flex-shrink-0 text-[10px] font-black", chordMode ? "bg-cyan-500/30 text-white" : "text-cyan-400 hover:bg-cyan-500/20")}>
            CHORD
          </button>
          <button type="button" onClick={() => setShowGhostNotes((on) => !on)} title="Show the other tracks' notes behind this one"
            className={cn("h-7 w-7 flex-shrink-0 flex items-center justify-center", showGhostNotes ? "text-cyan-300" : "text-cyan-500/30")}>
            {showGhostNotes ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
          </button>
          <div className="h-4 w-px bg-cyan-500/20 flex-shrink-0 mx-1" />
          <button type="button" onClick={() => zoomTo(zoom / 1.4)} title="Zoom out" aria-label="Zoom out"
            className="h-7 w-7 flex-shrink-0 flex items-center justify-center text-cyan-400 hover:bg-cyan-500/20"><ZoomOut className="w-3.5 h-3.5" /></button>
          <button type="button" onClick={() => zoomTo(1)} title="Back to normal zoom"
            className="h-7 w-12 flex-shrink-0 text-[10px] font-mono text-cyan-400 hover:bg-cyan-500/20">{Math.round(zoom * 100)}%</button>
          <button type="button" onClick={() => zoomTo(zoom * 1.4)} title="Zoom in (or Ctrl + mouse wheel)" aria-label="Zoom in"
            className="h-7 w-7 flex-shrink-0 flex items-center justify-center text-cyan-400 hover:bg-cyan-500/20"><ZoomIn className="w-3.5 h-3.5" /></button>
          {liveSustainEnabled && (
            <label className="flex items-center gap-2 flex-shrink-0 ml-2 text-[10px] font-black text-cyan-500/70"
              title="How long a played key rings after you let go">
              RELEASE
              <Slider aria-label="Release" value={[liveReleaseMs]} min={20} max={1200} step={10}
                onValueChange={([value]) => setLiveReleaseMs(value)} className="w-24" />
              <span className="w-12 tabular-nums text-amber-300">{liveReleaseMs}ms</span>
            </label>
          )}
          {pickedNotes.length > 0 && <span className="flex-shrink-0 text-[10px] text-cyan-300 ml-2">{pickedNotes.length} selected</span>}
          </>)}
        </div>
      )}

      {/* Key / Scale selector + Chord progression row */}
      {showChords && (
        <div className="flex items-center gap-2 px-2 py-1 border-b border-cyan-500/20 bg-black/60 overflow-x-auto flex-shrink-0">
          {keyScaleSelector}
          <div className="h-4 w-px bg-cyan-500/20 flex-shrink-0" />
          {chordProgressionDisplay}
        </div>
      )}

      <div className={cn("flex flex-1 min-w-0 overflow-hidden relative", compact ? "min-h-0" : "min-h-[220px]")}>
        {showAILoopGenerator && (
          <div className="absolute inset-0 z-[200] bg-black/70">
            <div className="absolute right-4 top-4 bottom-4 w-[min(760px,calc(100%-2rem))] overflow-y-auto">
              <AILoopGenerator
                currentBpm={bpm}
                currentKey={currentKey}
                currentScale={'minor'}
                onClose={() => setShowAILoopGenerator(false)}
              />
            </div>
          </div>
        )}
        {/* Track Overview Sidebar */}
        {showTrackOverview && (
          <div className="w-48 border-r border-cyan-500/30 bg-black/40 flex flex-col">
            <div className="p-3 border-b border-cyan-500/20 bg-cyan-500/5">
              <span className="text-[9px] font-black tracking-[0.2em] uppercase opacity-60">Matrix Status</span>
            </div>

            <div className="border-b border-cyan-500/20 p-2 bg-black/60">
              <TrackControls
                tracks={tracks}
                selectedTrack={selectedTrackIndex}
                onTrackSelect={handleTrackSelect}
                onVolumeChange={handleVolumeChange}
                onMuteToggle={handleMuteToggle}
                onInstrumentChange={handleInstrumentChange}
                showTrackList={false}
              />
            </div>

            <div className="flex-1 overflow-y-auto astutely-scrollbar">
              {tracks.map((track, idx) => {
                const isArmed = armedTracks.has(track.id);
                const isVocal = (track as any).type === 'audio';
                return (
                  <div
                    key={`track-${idx}`}
                    onClick={() => setSelectedTrackIndex(idx)}
                    className={cn(
                      "px-2 py-2 border-b border-cyan-500/10 cursor-pointer transition-all",
                      selectedTrackIndex === idx ? "bg-cyan-500/20 border-l-4 border-l-cyan-500" : "hover:bg-cyan-500/5",
                      isArmed && "border-l-4 border-l-red-500"
                    )}
                  >
                    <div className="flex items-center gap-1.5 mb-1">
                      {/* Record arm button */}
                      <button
                        onClick={e => { e.stopPropagation(); toggleArm(track.id); }}
                        title={isArmed ? 'Disarm track' : 'Arm track for recording'}
                        className={cn(
                          "w-4 h-4 rounded-full flex items-center justify-center flex-shrink-0 border transition-all",
                          isArmed
                            ? "bg-red-500 border-red-400 shadow-lg shadow-red-500/40 animate-pulse"
                            : "bg-transparent border-white/20 hover:border-red-400/60"
                        )}
                      >
                        <Circle className={cn("w-2 h-2", isArmed ? "fill-white text-white" : "text-white/30")} />
                      </button>

                      {isVocal && <Mic2 className="w-2.5 h-2.5 text-purple-400 flex-shrink-0" />}

                      <span className={cn(
                        "text-[10px] font-black truncate uppercase tracking-tighter flex-1",
                        selectedTrackIndex === idx ? "text-white" : "text-cyan-500/60"
                      )}>
                        {track.name}
                      </span>
                      <div className={cn("w-1.5 h-1.5 rounded-full flex-shrink-0", track.muted ? "bg-red-500" : "bg-cyan-500")} />
                    </div>
                    <div className="text-[8px] font-bold opacity-40 uppercase pl-5.5">
                      {isVocal ? 'Audio / Vocal' : organismInstrumentLabel(track.instrument) ?? track.instrument}
                    </div>
                  </div>
                );
              })}

              {/* Add Vocal Track button */}
              <button
                onClick={() => {
                  const vocalTrack: any = {
                    id: `vocal-${uuidv4()}`,
                    name: `Vocal ${tracks.filter((t: any) => t.type === 'audio').length + 1}`,
                    color: 'bg-purple-500',
                    notes: [],
                    muted: false,
                    volume: 80,
                    instrument: 'vocal',
                    type: 'audio',
                  };
                  setTracks(prev => [...prev, vocalTrack]);
                  onSelectTrack?.(vocalTrack.id);
                }}
                className="w-full flex items-center gap-2 px-2 py-2 text-[10px] font-black uppercase tracking-widest text-purple-400/60 hover:text-purple-300 hover:bg-purple-500/5 border-b border-cyan-500/10 transition-all"
              >
                <Mic2 className="w-3 h-3" />
                + Add Vocal Track
              </button>
            </div>
          </div>
        )}

        {/* Piano Roll Grid Area — shows vocal recorder for audio tracks, note grid for MIDI tracks */}
        <div className="flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden relative">
          {(selectedTrack as any)?.type === 'audio' ? (
            <div className="flex-1 min-h-0 overflow-y-auto">
            <StudioVocalRecorder
              trackId={selectedTrack.id}
              trackName={selectedTrack.name}
              trackColor="#a855f7"
              bpm={bpm}
              isTransportPlaying={isPlaying}
              isArmed={armedTracks.has(selectedTrack.id)}
              onTakesChange={takes => handleVocalTakesChange(selectedTrack.id, takes)}
            />
            </div>
          ) : (<>
          <div className="flex-1 min-h-0 min-w-0 flex overflow-hidden">
          <PianoKeys
            pianoKeys={PIANO_KEYS}
            selectedTrack={selectedTrack}
            keyHeight={keyHeight}
            chordMode={chordMode}
            activeKeys={activeKeys}
            onActiveKeysChange={setActiveKeys}
            scrollRef={pianoKeysRef}
            onScroll={handlePianoScroll}
            onPlayNote={handlePianoKeyPlay}
            onPlayNoteOff={handleNoteOff}
            arpEnabled={liveArpEnabled}
            narrow={compact}
          />
          <StepGrid 
            steps={patternSteps}
            pianoKeys={PIANO_KEYS}
            selectedTrack={selectedTrack}
            currentStep={currentStep}
            stepWidth={STEP_WIDTH}
            keyHeight={keyHeight}
            zoom={zoom}
            onStepClick={addNote}
            onChordAdd={addChordToGrid}
            onNoteRemove={removeNote}
            onEditNotes={editNotes}
            onSelectNotes={setSelectedNoteIds}
            onZoom={(factor, clientX) => zoomTo(zoom * factor, clientX)}
            chordMode={chordMode}
            onScroll={handleGridScroll}
            selectedNoteIds={selectedNoteIds}
            onPlayheadClick={(step) => seek(step / 4)}
            tracks={tracks}
            selectedTrackIndex={selectedTrackIndex}
            scrollRef={gridRef}
            tool={pianoRollTool}
            snapEnabled={snapEnabled}
            snapValue={snapValue}
            showGhostNotes={showGhostNotes}
            timeSignature={timeSignature}
          />
          </div>
          {/* ── Velocity lane ─────────────────────────────────────────────── */}
          {showVelocityEditor && selectedTrack && (
            <div ref={velocityLaneRef} className={cn(compact ? "ml-10" : "ml-28", "shrink-0 overflow-hidden")}>
            <VelocityLane
              notes={selectedTrack.notes ?? []}
              steps={patternSteps}
              stepWidth={STEP_WIDTH * zoom}
              selectedNoteIds={selectedNoteIds}
              onEditNotes={editNotes}
            />
            </div>
          )}
          </>)}
        </div>
      </div>
    </div>
  );
};

export default VerticalPianoRoll;

