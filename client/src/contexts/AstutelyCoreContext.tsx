// contexts/AstutelyCoreContext.tsx
// ASTUTELY CORE — The Central AI Brain of CodedSwitch
// Every component in the app can connect to this brain via useAstutelyCore()
// It can control: Transport, Tracks, Pattern Generation, Real Audio Generation,
// Song Library, Navigation, Stems, Mixer, Lyrics — everything.

import {
  createContext,
  useContext,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { SelfListenReport } from '@/organism/audio/types';
import { OrganismMode, type PhysicsState } from '@/organism/physics/types';
import {
  astutelyOrganismBridge,
  type OrganismStateSnapshot,
  type AstutelyOrganismBridgeState,
} from '@/lib/astutelyOrganismBridge';
import { astutelyMixerBridge, type MixerSnapshot, type GenreMixPreset, type EQBand } from '@/lib/astutelyMixerBridge';
import { AstutelyDecisionLoop, type DecisionResult } from '@/lib/astutelyDecisionLoop';
import { astutelyGenreEnforcer, type GenreProfile } from '@/lib/astutelyGenreEnforcer';
import { useTransport } from '@/contexts/TransportContext';
import { useStudioStore } from '@/stores/useStudioStore';
import { useTrackStore } from '@/contexts/TrackStoreContext';
import { useTracks } from '@/hooks/useTracks';
import type { TrackClip } from '@/types/studioTracks';
import {
  astutelyGenerate,
  astutelyToNotes,
  astutelyGenerateAudio,
  astutelyExtractMidiFromAudio,
  astutelyPlayAudio,
  stopActiveAstutelyAudio,
  stopAstutelyPreview,
  type AstutelyResult,
  type AstutelyGenerateOptions,
  type AstutelyCompleteResult,
} from '@/lib/astutelyEngine';
import { renderAstutelyToStems, audioBufferToWav } from '@/lib/astutelyAudioRenderer';
import { resumeAudioContext } from '@/lib/audioContext';
import { sendToProject } from '@/lib/projectInbox';

// Living Glyph / Presence module removed — these no-op shims preserve the
// 15+ existing call shapes inside music-generation paths so those code paths
// stay textually identical. When a replacement notification surface lands
// (toast / status pill / etc.), replace these shims with the new dispatcher.
const dispatchAstutelyCommand = (_command: string, _detail?: Record<string, unknown>): void => {}
const dispatchAstutelyEvent = (_name: string, _detail?: Record<string, unknown>): void => {}

// ═══════════════════════════════════════════════════════════════════════════════
// TYPES
// ═══════════════════════════════════════════════════════════════════════════════

export interface GeneratedAudio {
  audioUrl: string;
  duration: number;
  provider: string;
  style: string;
  timestamp: number;
}

export interface ProjectStatus {
  trackCount: number;
  totalNotes: number;
  bpm: number;
  key: string;
  isPlaying: boolean;
  currentPosition: number;
  tracks: { id: string; name: string; kind: string; muted?: boolean }[];
}

export type NavigationTarget =
  | 'piano-roll'
  | 'beatmaker'
  | 'melody'
  | 'mixer'
  | 'lyrics'
  | 'upload'
  | 'audio-tools'
  | 'stem-separator'
  | 'astutely-panel';

export interface AstutelyCoreValue {
  // ── Status ──
  isGeneratingPattern: boolean;
  isGeneratingAudio: boolean;
  lastGeneratedPattern: AstutelyResult | null;
  lastGeneratedAudio: GeneratedAudio | null;
  audioError: string | null;

  // ── Pattern Generation ──
  generatePattern: (options: AstutelyGenerateOptions) => Promise<AstutelyResult>;

  // ── Real Audio Generation ──
  generateRealAudio: (style: string, options?: {
    prompt?: string;
    bpm?: number;
    key?: string;
  }) => Promise<GeneratedAudio>;

  // ── UNIFIED GENERATION (Pattern + Audio) ──
  generateComplete: (options: AstutelyGenerateOptions) => Promise<AstutelyCompleteResult>;

  // ── Audio Playback ──
  playGeneratedAudio: (audioUrl: string) => Promise<HTMLAudioElement>;
  stopGeneratedAudio: () => void;
  isPlayingGeneratedAudio: boolean;
  activeAudioUrl: string | null;

  // ── Transport Control ──
  transportPlay: () => void;
  transportPause: () => void;
  transportStop: () => void;
  transportSetTempo: (bpm: number) => void;
  transportSeek: (position: number) => void;
  transportToggle: () => 'playing' | 'paused';
  getTransportState: () => { isPlaying: boolean; tempo: number; position: number };

  // ── Track Management ──
  getProjectStatus: () => ProjectStatus;
  addGeneratedTracks: (result: AstutelyResult) => void;
  addAudioTrack: (name: string, audioUrl: string, duration: number, provider: string, bpm: number) => void;
  renderPatternToStems: (result: AstutelyResult) => Promise<void>;
  muteTrack: (trackId: string, muted: boolean) => void;
  removeTrack: (trackId: string) => void;

  // ── Navigation ──
  navigateTo: (target: NavigationTarget, detail?: Record<string, unknown>) => void;

  // ── Song Library ──
  routeToStems: (songName: string, songUrl: string) => void;
  routeToMixer: (songId?: number, songName?: string) => void;
  importAudioTrack: (name: string, audioUrl: string) => void;

  // ── Events ──
  emitEvent: (name: string, detail?: Record<string, unknown>) => void;
  emitCommand: (command: string, detail?: Record<string, unknown>) => void;

  // ── Download ──
  downloadAudio: (audioUrl: string, filename: string) => void;

  // ── Organism Control ──
  organismMode: boolean;
  startOrganism: (inputSource?: string) => void;
  stopOrganism: () => void;
  captureOrganism: () => void;

  // ── Melody-Only Mode — silence drums/bass, just the hook for freestyling ──
  melodyOnlyMode: boolean;
  setMelodyOnlyMode: (enabled: boolean) => void;

  // ── Audio Intelligence (WebEar-powered ears) ──
  /** Latest self-listen report from the Organism — null if not running. */
  latestAudioReport: SelfListenReport | null;

  // ── Organism Brain Control (bidirectional bridge) ──
  organismPhysicsState: PhysicsState | null;
  organismCurrentState: OrganismStateSnapshot | null;
  organismIsRunning: boolean;
  organismLockMode: (mode: OrganismMode) => void;
  organismUnlockMode: () => void;
  organismSetBpm: (bpm: number) => void;
  organismForceState: (state: string) => void;
  organismSetGeneratorVolume: (generator: 'bass' | 'melody' | 'hatDensity' | 'kickVelocity' | 'texture', volume: number) => void;
  organismSetTextureEnabled: (enabled: boolean) => void;
  organismSetMelodyOnly: (enabled: boolean) => void;
  organismQuickStart: (presetId: string) => void;
  organismSetChordTechnique: (techniqueId: string) => void;
  organismSetMelodyArticulation: (articulationId: string) => void;
  organismSetBassArticulation: (articulationId: string) => void;
  organismSetGrooveLocked: (locked: boolean) => void;
  organismResetMelodyArticulationOverride: () => void;
  organismResetBassArticulationOverride: () => void;
  organismResetChordTechniqueOverride: () => void;
  organismSetStyleShiftsEnabled: (enabled: boolean) => void;

  // ── Mixer Control ──
  getMixerSnapshot: () => MixerSnapshot;
  setMixerChannelVolume: (channelId: string, volume: number) => void;
  setMixerChannelPan: (channelId: string, pan: number) => void;
  setMixerChannelEQ: (channelId: string, band: EQBand, gain: number) => void;
  setMixerMasterLevel: (level: number) => void;
  applyMixerPreset: (preset: GenreMixPreset) => void;

  // ── Auto-Mix Decision Loop ──
  autoMixEnabled: boolean;
  setAutoMixEnabled: (enabled: boolean) => void;
  lastDecisionResult: DecisionResult | null;

  // ── Genre Enforcement ──
  activeGenre: GenreProfile | null;
  availableGenres: GenreProfile[];
  setGenre: (genreId: string) => void;
  clearGenre: () => void;
}

const AstutelyCoreContext = createContext<AstutelyCoreValue | undefined>(undefined);

// ═══════════════════════════════════════════════════════════════════════════════
// CHANNEL MAPPING
// ═══════════════════════════════════════════════════════════════════════════════

const ASTUTELY_CHANNEL_MAPPING: Record<'drums' | 'bass' | 'chords' | 'melody', string> = {
  drums: 'track-astutely-drums',
  bass: 'track-astutely-bass',
  chords: 'track-astutely-chords',
  melody: 'track-astutely-melody',
};

// ═══════════════════════════════════════════════════════════════════════════════
// USER-TRACK ROLE DETECTION
// ═══════════════════════════════════════════════════════════════════════════════
// When the user adds a clip matching an Organism role, the matching generator
// silences itself so the two aren't fighting. Detection is kind-first, then
// name-based as a fallback (same convention as astutelyDecisionLoop).

type OrganismRole = 'drums' | 'bass' | 'melody' | 'chords';

const ASTUTELY_TRACK_ID_PREFIX = 'track-astutely-';

function detectUserRoles(tracks: TrackClip[]): Set<OrganismRole> {
  const roles = new Set<OrganismRole>();
  for (const t of tracks) {
    if (t.id.startsWith(ASTUTELY_TRACK_ID_PREFIX)) continue;
    if (t.muted) continue;
    const name = (t.name || '').toLowerCase();
    const kind = t.kind;

    if (kind === 'beat' || /\b(drum|beat|kick|snare|hat)\b/.test(name)) roles.add('drums');
    if (/\bbass\b/.test(name) || /\b808\b/.test(name)) roles.add('bass');
    if (kind === 'vocal' || /\b(melody|lead|vocal|top\s?line)\b/.test(name)) roles.add('melody');
    if (kind === 'piano' || /\b(chord|pad|keys|piano)\b/.test(name)) roles.add('chords');
  }
  return roles;
}

// Role-specific backoff levels applied when a user track covers that role.
// Melody ducks but stays audible — rappers use the organism melody as a
// rhyme-scheme scaffold, so killing it removes a tool they're actively
// using. Bass/drums/chords fully mute because user-provided versions are
// almost always "replace" not "layer underneath".
const ORGANISM_DUCK_LEVELS: Record<OrganismRole, number> = {
  melody: 0.35,
  chords: 0.4,
  bass: 0,
  drums: 0,
};

function applyOrganismBackoff(role: OrganismRole, backingOff: boolean): void {
  const level = backingOff ? ORGANISM_DUCK_LEVELS[role] : 1;
  switch (role) {
    case 'bass':
      astutelyOrganismBridge.setGeneratorVolume('bass', level);
      break;
    case 'melody':
      astutelyOrganismBridge.setGeneratorVolume('melody', level);
      break;
    case 'chords':
      astutelyOrganismBridge.setGeneratorVolume('chord', level);
      break;
    case 'drums':
      // No single drum volume — duck both density axes the bridge exposes.
      astutelyOrganismBridge.setGeneratorVolume('kickVelocity', level);
      astutelyOrganismBridge.setGeneratorVolume('hatDensity', level);
      break;
  }
}

// ═══════════════════════════════════════════════════════════════════════════════
// PROVIDER
// ═══════════════════════════════════════════════════════════════════════════════

export function AstutelyCoreProvider({ children }: { children: ReactNode }) {
  const transport = useTransport();
  const trackStore = useTrackStore();
  const { tracks: studioTracks, updateTrack: updateStudioTrack } = useTracks();
  // Astutely mixes the project's own tracks, so what it does is saved, exported and can be undone.
  useEffect(() => { astutelyMixerBridge.connect(studioTracks, updateStudioTrack); }, [studioTracks, updateStudioTrack]);

  // ── State ──
  const [isGeneratingPattern, setIsGeneratingPattern] = useState(false);
  const [isGeneratingAudio, setIsGeneratingAudio] = useState(false);
  const [lastGeneratedPattern, setLastGeneratedPattern] = useState<AstutelyResult | null>(null);
  const [lastGeneratedAudio, setLastGeneratedAudio] = useState<GeneratedAudio | null>(null);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [isPlayingGeneratedAudio, setIsPlayingGeneratedAudio] = useState(false);
  const [activeAudioUrl, setActiveAudioUrl] = useState<string | null>(null);

  const generatedAudioRef = useRef<HTMLAudioElement | null>(null);

  // ═══════════════════════════════════════════════════════════════════════════
  // TRANSPORT CONTROL
  // ═══════════════════════════════════════════════════════════════════════════

  const transportPlay = useCallback(() => {
    transport.play();
  }, [transport]);

  const transportPause = useCallback(() => {
    transport.pause();
  }, [transport]);

  const transportStop = useCallback(() => {
    transport.stop();
  }, [transport]);

  const transportSetTempo = useCallback((bpm: number) => {
    const clamped = Math.max(40, Math.min(300, bpm));
    transport.setTempo(clamped);
  }, [transport]);

  const transportSeek = useCallback((position: number) => {
    transport.seek(Math.max(0, position));
  }, [transport]);

  const transportToggle = useCallback((): 'playing' | 'paused' => {
    if (transport.isPlaying) {
      transport.pause();
      return 'paused';
    }
    transport.play();
    return 'playing';
  }, [transport]);

  const getTransportState = useCallback(() => ({
    isPlaying: transport.isPlaying,
    tempo: transport.tempo,
    // Read position fresh from the store — it's no longer exposed on the
    // transport context (avoids 60fps re-renders of every useTransport consumer).
    position: useStudioStore.getState().position,
  }), [transport]);

  // ═══════════════════════════════════════════════════════════════════════════
  // PROJECT STATUS
  // ═══════════════════════════════════════════════════════════════════════════

  const getProjectStatus = useCallback((): ProjectStatus => {
    const totalNotes = trackStore.tracks.reduce((sum: number, track: TrackClip) => {
      const notes = track.payload?.notes;
      return sum + (Array.isArray(notes) ? notes.length : 0);
    }, 0);

    return {
      trackCount: trackStore.tracks.length,
      totalNotes,
      bpm: transport.tempo,
      key: 'C',
      isPlaying: transport.isPlaying,
      currentPosition: useStudioStore.getState().position,
      tracks: trackStore.tracks.slice(0, 20).map((t: TrackClip) => ({
        id: t.id,
        name: t.name || t.kind || 'Track',
        kind: t.kind,
        muted: t.muted,
      })),
    };
  }, [trackStore.tracks, transport]);

  // ═══════════════════════════════════════════════════════════════════════════
  // PATTERN GENERATION
  // ═══════════════════════════════════════════════════════════════════════════

  const generatePattern = useCallback(async (options: AstutelyGenerateOptions): Promise<AstutelyResult> => {
    setIsGeneratingPattern(true);
    setAudioError(null);
    dispatchAstutelyEvent('generation-started', { style: options.style });

    try {
      const result = await astutelyGenerate(options);
      setLastGeneratedPattern(result);

      const notes = astutelyToNotes(result);

      // Broadcast pattern to all listeners (piano roll, timeline, etc.)
      const payload = {
        notes,
        bpm: result.bpm,
        key: result.key,
        style: result.style,
        timestamp: Date.now(),
        channelMapping: ASTUTELY_CHANNEL_MAPPING,
      };
      sendToProject({ kind: 'notes', notes: payload.notes, bpm: payload.bpm, key: (payload as any).key, source: 'astutely' });
      // Astutely output is now preserved in useStudioStore.organismSnapshots
      // via the handler in UnifiedStudioWorkspace — no localStorage needed.

      // Focus the most interesting track
      const priorityOrder: Array<keyof typeof ASTUTELY_CHANNEL_MAPPING> = ['melody', 'chords', 'bass', 'drums'];
      const targetType = priorityOrder.find(type => notes.some(n => n.trackType === type));
      if (targetType) {
        setTimeout(() => {
          dispatchAstutelyCommand('focus-track', {
            trackId: ASTUTELY_CHANNEL_MAPPING[targetType],
            view: 'piano-roll',
          });
          window.dispatchEvent(new CustomEvent('studio:focusTrack', {
            detail: { trackId: ASTUTELY_CHANNEL_MAPPING[targetType], view: 'piano-roll' },
          }));
        }, 120);
      }

      // Sync transport
      try {
        transport.setTempo(result.bpm);
        transport.seek(0);
        transport.play();
      } catch {
        // transport sync non-critical
      }

      dispatchAstutelyEvent('generation-completed', { style: options.style, success: true });
      return result;
    } catch (error) {
      dispatchAstutelyEvent('generation-error', {
        error: error instanceof Error ? error.message : 'Unknown error',
        style: options.style,
      });
      throw error;
    } finally {
      setIsGeneratingPattern(false);
    }
  }, [transport]);

  // ═══════════════════════════════════════════════════════════════════════════
  // REAL AUDIO GENERATION
  // ═══════════════════════════════════════════════════════════════════════════

  const generateRealAudio = useCallback(async (
    style: string,
    options?: { prompt?: string; bpm?: number; key?: string }
  ): Promise<GeneratedAudio> => {
    setIsGeneratingAudio(true);
    setAudioError(null);

    try {
      const result = await astutelyGenerateAudio(style, options);

      const generated: GeneratedAudio = {
        audioUrl: result.audioUrl,
        duration: result.duration,
        provider: result.provider,
        style,
        timestamp: Date.now(),
      };

      setLastGeneratedAudio(generated);

      // Make audio available for manual playback — don't auto-play
      setActiveAudioUrl(result.audioUrl);

      return generated;
    } catch (error: unknown) {
      const msg = (error instanceof Error ? error.message : null) || 'Audio generation failed';
      setAudioError(msg);
      throw error;
    } finally {
      setIsGeneratingAudio(false);
    }
  }, []);

  // ═══════════════════════════════════════════════════════════════════════════
  // UNIFIED GENERATION (Pattern + Audio)
  // ═══════════════════════════════════════════════════════════════════════════

  const generateComplete = useCallback(async (
    options: AstutelyGenerateOptions
  ): Promise<AstutelyCompleteResult> => {
    setIsGeneratingPattern(true);
    setIsGeneratingAudio(true);
    setAudioError(null);

    try {
      console.log(`🎵 UNIFIED: Generating music for "${options.style}"...`);

      // Step 1: Generate the AI instrumental audio (ACE-Step / MusicGen)
      console.log('🎵 Step 1/3: Generating professional AI audio...');
      const aiAudio = await astutelyGenerateAudio(options.style, {
        prompt: options.prompt,
        bpm: options.tempo,
        key: options.key,
      });
      const audioUrl = aiAudio.audioUrl;
      const audioDuration = aiAudio.duration;

      // Store audio info
      const generated: GeneratedAudio = {
        audioUrl,
        duration: audioDuration,
        provider: aiAudio.provider,
        style: options.style,
        timestamp: Date.now(),
      };
      setLastGeneratedAudio(generated);

      // Make audio available for manual playback — don't auto-play
      setActiveAudioUrl(audioUrl);

      // Step 2: Extract MIDI notes FROM the audio so Piano Roll matches
      console.log('🎵 Step 2/3: Extracting MIDI from audio for Piano Roll...');
      const bpm = options.tempo || 120;
      const key = options.key || 'C';
      let notes: AstutelyCompleteResult['notes'] = [];
      let pattern: AstutelyResult;

      const extracted = await astutelyExtractMidiFromAudio(audioUrl, bpm, key);

      if (extracted.notes.length > 0) {
        console.log(`✅ Extracted ${extracted.notes.length} notes from AI audio`);
        notes = extracted.notes.map(n => ({
          ...n,
          trackType: n.trackType as 'drums' | 'bass' | 'chords' | 'melody',
        }));

        // Build a synthetic AstutelyResult from the extracted notes for compatibility
        pattern = {
          drums: notes.filter(n => n.trackType === 'drums').map(n => ({ step: n.startStep, note: n.pitch, type: 'kick' as const, duration: n.duration })),
          bass: notes.filter(n => n.trackType === 'bass').map(n => ({ step: n.startStep, note: n.pitch, duration: n.duration })),
          chords: notes.filter(n => n.trackType === 'chords').map(n => ({ step: n.startStep, notes: [n.pitch], duration: n.duration })),
          melody: notes.filter(n => n.trackType === 'melody').map(n => ({ step: n.startStep, note: n.pitch, duration: n.duration })),
          bpm,
          key,
          style: options.style,
          instruments: { bass: 'electric_bass_finger', chords: 'acoustic_grand_piano', melody: 'flute', drumKit: 'default' },
        };
      } else {
        // Fallback: if extraction failed, generate a pattern separately
        console.log('⚠️ Audio-to-MIDI extraction returned no notes, generating pattern...');
        pattern = await astutelyGenerate(options);
        notes = astutelyToNotes(pattern);
      }

      setLastGeneratedPattern(pattern);

      const instruments = {
        bass: pattern.instruments?.bass || 'electric_bass_finger',
        chords: pattern.instruments?.chords || 'acoustic_grand_piano',
        melody: pattern.instruments?.melody || 'flute',
        drumKit: pattern.instruments?.drumKit || 'default',
      };

      // Step 3: Broadcast extracted/generated notes to Piano Roll
      console.log('🎵 Step 3/3: Loading notes into Piano Roll...');
      const broadcastPayload = {
        notes,
        bpm: pattern.bpm,
        key: pattern.key,
        style: pattern.style,
        timestamp: Date.now(),
        channelMapping: ASTUTELY_CHANNEL_MAPPING,
      };
      sendToProject({ kind: 'notes', notes: broadcastPayload.notes, bpm: broadcastPayload.bpm, key: (broadcastPayload as any).key, source: 'astutely' });
      // Astutely output is now preserved in useStudioStore.organismSnapshots — no localStorage needed.

      // Focus the most relevant track
      const priorityOrder: Array<keyof typeof ASTUTELY_CHANNEL_MAPPING> = ['melody', 'chords', 'bass', 'drums'];
      const targetType = priorityOrder.find(type => notes.some(n => n.trackType === type));
      if (targetType) {
        setTimeout(() => {
          window.dispatchEvent(new CustomEvent('studio:focusTrack', {
            detail: { trackId: ASTUTELY_CHANNEL_MAPPING[targetType], view: 'piano-roll' },
          }));
        }, 120);
      }

      // Sync transport BPM
      try { transport.setTempo(pattern.bpm); transport.seek(0); } catch { /* */ }

      // Add audio track to timeline
      trackStore.addTrack({
        id: `ai-audio-${Date.now()}`,
        name: `${options.style} (AI Instrumental)`,
        kind: 'audio',
        lengthBars: Math.ceil((bpm / 60) * audioDuration / 4),
        startBar: 0,
        payload: {
          type: 'audio',
          audioUrl,
          duration: audioDuration,
          bpm,
          source: aiAudio.provider,
          volume: 0.8,
          pan: 0,
          color: '#10b981',
          notes: [],
        },
      });

      dispatchAstutelyEvent('generation-completed', {
        style: options.style,
        success: true,
        hasAudio: true,
        hasPattern: true,
        extractedNotes: extracted.notes.length,
      });

      console.log(`✅ UNIFIED: AI audio + ${notes.length} extracted notes loaded into Piano Roll!`);
      return {
        pattern,
        audio: { audioUrl, duration: audioDuration, provider: aiAudio.provider },
        instruments,
        notes,
      };
    } catch (error: unknown) {
      const msg = (error instanceof Error ? error.message : null) || 'Unified generation failed';
      setAudioError(msg);
      dispatchAstutelyEvent('generation-error', {
        error: msg,
        style: options.style,
      });
      throw error;
    } finally {
      setIsGeneratingPattern(false);
      setIsGeneratingAudio(false);
    }
  }, [transport, trackStore]);

  // ═══════════════════════════════════════════════════════════════════════════
  // AUDIO PLAYBACK
  // ═══════════════════════════════════════════════════════════════════════════

  const playGeneratedAudio = useCallback(async (audioUrl: string): Promise<HTMLAudioElement> => {
    stopActiveAstutelyAudio();
    if (generatedAudioRef.current) {
      generatedAudioRef.current.pause();
    }

    const audio = await astutelyPlayAudio(audioUrl);
    generatedAudioRef.current = audio;
    setIsPlayingGeneratedAudio(true);
    setActiveAudioUrl(audioUrl);
    audio.onended = () => setIsPlayingGeneratedAudio(false);
    audio.onpause = () => setIsPlayingGeneratedAudio(false);
    audio.onplay = () => setIsPlayingGeneratedAudio(true);
    return audio;
  }, []);

  const stopGeneratedAudio = useCallback(() => {
    stopActiveAstutelyAudio();
    stopAstutelyPreview();
    if (generatedAudioRef.current) {
      generatedAudioRef.current.pause();
      generatedAudioRef.current.currentTime = 0;
      generatedAudioRef.current = null;
    }
    setIsPlayingGeneratedAudio(false);
    setActiveAudioUrl(null);
  }, []);

  // ═══════════════════════════════════════════════════════════════════════════
  // TRACK MANAGEMENT
  // ═══════════════════════════════════════════════════════════════════════════

  const addGeneratedTracks = useCallback((result: AstutelyResult) => {
    const notes = astutelyToNotes(result);
    const trackTypes: Array<'drums' | 'bass' | 'chords' | 'melody'> = ['drums', 'bass', 'chords', 'melody'];

    for (const type of trackTypes) {
      const typeNotes = notes.filter(n => n.trackType === type);
      if (typeNotes.length > 0) {
        const trackData: TrackClip = {
          id: `ai-${type}-${Date.now()}`,
          name: `Astutely ${type.charAt(0).toUpperCase() + type.slice(1)}`,
          kind: type === 'drums' ? 'beat' : 'piano',
          lengthBars: 4,
          startBar: 0,
          payload: {
            type: type === 'drums' ? 'beat' : 'midi',
            notes: typeNotes,
            bpm: result.bpm,
            source: 'astutely',
            color: type === 'drums' ? '#ef4444' : type === 'bass' ? '#f59e0b' : type === 'chords' ? '#8b5cf6' : '#3b82f6',
            volume: 0.8,
            pan: 0,
          },
        };
        trackStore.addTrack(trackData);
        trackStore.saveTrackToServer(trackData);
      }
    }
  }, [trackStore]);

  const addAudioTrack = useCallback((name: string, audioUrl: string, duration: number, provider: string, bpm: number) => {
    const track: TrackClip = {
      id: `audio-${Date.now()}`,
      name,
      kind: 'audio',
      lengthBars: Math.ceil((bpm / 60) * duration / 4),
      startBar: 0,
      payload: {
        type: 'audio',
        audioUrl,
        duration,
        bpm,
        source: provider,
        volume: 0.8,
        pan: 0,
        color: '#10b981',
        notes: [],
      },
    };
    trackStore.addTrack(track);
  }, [trackStore]);

  // ═══════════════════════════════════════════════════════════════════════════
  // RENDER PATTERN TO AUDIO STEMS
  // ═══════════════════════════════════════════════════════════════════════════

  const renderPatternToStems = useCallback(async (result: AstutelyResult): Promise<void> => {
    try {
      console.log('🎵 Rendering Astutely pattern to audio stems...');
      const stems = await renderAstutelyToStems(result);
      
      const stemColors: Record<string, string> = {
        drums: '#ef4444',
        bass: '#3b82f6',
        chords: '#10b981',
        melody: '#f59e0b',
      };

      // Convert each stem to WAV blob and create object URL
      for (const stem of stems) {
        const wavBlob = audioBufferToWav(stem.audioBuffer);
        const audioUrl = URL.createObjectURL(wavBlob);

        const track: TrackClip = {
          id: `stem-${stem.name}-${Date.now()}`,
          name: `${stem.name.charAt(0).toUpperCase() + stem.name.slice(1)} (Astutely)`,
          kind: 'audio',
          lengthBars: Math.ceil((result.bpm / 60) * stem.duration / 4),
          startBar: 0,
          payload: {
            type: 'audio',
            audioUrl,
            duration: stem.duration,
            bpm: result.bpm,
            source: 'astutely-render',
            volume: 0.8,
            pan: 0,
            color: stemColors[stem.name] || '#6366f1',
            notes: [],
          },
        };
        
        trackStore.addTrack(track);
      }

      console.log('✅ Astutely stems rendered and imported to Multi-Track');
      
      // Dispatch event for UI feedback
      window.dispatchEvent(new CustomEvent('astutely:stemsRendered', {
        detail: { stemCount: stems.length, bpm: result.bpm },
      }));
    } catch (error) {
      console.error('❌ Failed to render Astutely stems:', error);
      throw error;
    }
  }, [trackStore]);

  const muteTrack = useCallback((trackId: string, muted: boolean) => {
    updateStudioTrack(trackId, { muted });
  }, [updateStudioTrack]);

  const removeTrack = useCallback((trackId: string) => {
    trackStore.removeTrack(trackId);
  }, [trackStore]);

  // ═══════════════════════════════════════════════════════════════════════════
  // NAVIGATION
  // ═══════════════════════════════════════════════════════════════════════════

  const navigateTo = useCallback((target: NavigationTarget, detail?: Record<string, unknown>) => {
    window.dispatchEvent(new CustomEvent('navigateToTab', { detail: target }));
    dispatchAstutelyCommand('navigate', { target, ...detail });
  }, []);


  // ═══════════════════════════════════════════════════════════════════════════
  // SONG LIBRARY ROUTING
  // ═══════════════════════════════════════════════════════════════════════════

  const routeToStems = useCallback((songName: string, songUrl: string) => {
    sessionStorage.setItem('stem_separator_url', songUrl);
    sessionStorage.setItem('stem_separator_name', songName);
    dispatchAstutelyCommand('navigate-stem-separator', { songName, songUrl });
    window.dispatchEvent(new CustomEvent('navigate-to-stem-separator'));
  }, []);

  const routeToMixer = useCallback((songId?: number, songName?: string) => {
    if (songId || songName) {
      sessionStorage.setItem('astutely_mixer_song', JSON.stringify({ id: songId, name: songName }));
    }
    dispatchAstutelyCommand('open-mixer', {
      route: '/mixer?tab=ai-mix',
      songId,
      songName,
    });
    window.location.href = '/mixer?tab=ai-mix';
  }, []);

  const importAudioTrack = useCallback((name: string, audioUrl: string) => {
    dispatchAstutelyCommand('import-audio-track', { name, audioUrl });
    sendToProject({ kind: 'audio', trackId: `imported-${Date.now()}`, name, audioUrl, source: 'imported' });
  }, []);

  // ═══════════════════════════════════════════════════════════════════════════
  // EVENTS
  // ═══════════════════════════════════════════════════════════════════════════

  const emitEvent = useCallback((name: string, detail?: Record<string, unknown>) => {
    dispatchAstutelyEvent(name, detail);
  }, []);

  const emitCommand = useCallback((command: string, detail?: Record<string, unknown>) => {
    dispatchAstutelyCommand(command, detail);
  }, []);

  // ═══════════════════════════════════════════════════════════════════════════
  // DOWNLOAD
  // ═══════════════════════════════════════════════════════════════════════════

  const downloadAudio = useCallback((audioUrl: string, filename: string) => {
    const a = document.createElement('a');
    a.href = audioUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }, []);

  // ═══════════════════════════════════════════════════════════════════════════
  // ORGANISM CONTROL
  // ═══════════════════════════════════════════════════════════════════════════

  const [organismMode, setOrganismMode] = useState(false);
  const [melodyOnlyMode, setMelodyOnlyState] = useState(false);

  const startOrganism = useCallback((inputSource?: string) => {
    setOrganismMode(true);
    window.dispatchEvent(new CustomEvent('organism:command', {
      detail: { action: 'start', inputSource: inputSource ?? 'mic' },
    }));
    // Astutely is the single source of truth — starting the organism also
    // starts the DAW transport so the whole studio moves as one.
    if (!transport.isPlaying) {
      try { transport.play(); } catch { /* non-critical */ }
    }
    dispatchAstutelyEvent('organism-started', {});
  }, [transport]);

  const stopOrganism = useCallback(() => {
    setOrganismMode(false);
    window.dispatchEvent(new CustomEvent('organism:command', {
      detail: { action: 'stop' },
    }));
    dispatchAstutelyEvent('organism-stopped', {});
  }, []);

  const setMelodyOnlyMode = useCallback((enabled: boolean) => {
    setMelodyOnlyState(enabled);
    astutelyOrganismBridge.setMelodyOnly(enabled);
  }, []);

  const captureOrganism = useCallback(() => {
    window.dispatchEvent(new CustomEvent('organism:command', {
      detail: { action: 'capture' },
    }));
  }, []);

  // ═══════════════════════════════════════════════════════════════════════════
  // ORGANISM BRAIN BRIDGE — Bidirectional event bridge for full control
  // ═══════════════════════════════════════════════════════════════════════════

  const [organismPhysicsState, setOrganismPhysicsState] = useState<PhysicsState | null>(null);
  const [organismCurrentState, setOrganismCurrentState] = useState<OrganismStateSnapshot | null>(null);
  const [organismIsRunning, setOrganismIsRunning] = useState(false);
  const [latestAudioReport, setLatestAudioReport] = useState<SelfListenReport | null>(null);

  // Throttle bridge → React updates to ~4fps (250ms) to prevent main-thread
  // overload that starves the audio thread and causes crackling.
  // The bridge already receives data at ~15fps from OrganismProvider, but even
  // 15fps of 4× setState batches is too much for the heavy Astutely UI tree.
  // Audit 2026-04-30 fix: dep array reverted from [organismIsRunning] to [].
  // With the previous deps, the bridge connect/disconnect cycled on every
  // play/stop transition, losing any state update that arrived between
  // disconnect and the next connect. A ref tracks the last-flushed running
  // state so the transition check stays accurate without re-running the effect.
  const lastFlushedRunningRef = useRef(false);
  useEffect(() => {
    astutelyOrganismBridge.connect();
    // Audit 2026-04-30 fix: pending was incorrectly typed as
    // OrganismStateSnapshot, but the bridge subscriber receives the full
    // AstutelyOrganismBridgeState. The WIP commit also wrote `setOrganismCurrentState(s)`
    // (the bridge state) into a slot typed OrganismStateSnapshot — wrong shape.
    // Restored: state goes from `s.organismState` (the snapshot field).
    let pending: AstutelyOrganismBridgeState | null = null;
    let rafId: number | null = null;
    let lastFlush = 0;
    const FLUSH_INTERVAL = 250; // ms — ~4fps, plenty for meters/indicators

    const flush = () => {
      rafId = null;
      if (!pending) return;
      const s = pending;
      // Batch into a single React commit via unstable_batchedUpdates-like
      // grouping (React 18 auto-batches inside rAF callbacks)
      setOrganismPhysicsState(s.physicsState);
      setOrganismCurrentState(s.organismState);
      setOrganismIsRunning(s.isRunning);
      setLatestAudioReport(s.selfListenReport);
      lastFlushedRunningRef.current = s.isRunning;
      lastFlush = performance.now();
    };

    const unsub = astutelyOrganismBridge.subscribe((bridgeState) => {
      pending = bridgeState;
      const now = performance.now();
      // Immediately flush running/stopped transitions so the UI reacts fast
      if (bridgeState.isRunning !== lastFlushedRunningRef.current) {
        flush();
        return;
      }
      if (now - lastFlush >= FLUSH_INTERVAL && rafId === null) {
        rafId = requestAnimationFrame(flush);
      }
    });
    return () => {
      unsub();
      if (rafId !== null) cancelAnimationFrame(rafId);
      astutelyOrganismBridge.disconnect();
    };
  }, []);  

  // ── User-track awareness: Organism backs off on competing roles ───────────
  // If the user drops a bass/drum/melody/chord clip onto the timeline while
  // the Organism is running, the matching generator silences itself. When
  // that track is removed (or muted), the generator restores.
  const previousUserRolesRef = useRef<Set<OrganismRole>>(new Set());
  useEffect(() => {
    if (!organismIsRunning) {
      // Fresh start gets a fresh diff — otherwise stale state would mis-attribute
      // on the next run.
      previousUserRolesRef.current = new Set();
      return;
    }

    // Debounce: clip drag/resize can churn the tracks array many times per
    // second. Wait for the dust to settle before committing a backoff change.
    const handle = window.setTimeout(() => {
      const roles = detectUserRoles(trackStore.tracks);
      const prev = previousUserRolesRef.current;

      const added: OrganismRole[] = [];
      const removed: OrganismRole[] = [];
      for (const r of roles) if (!prev.has(r)) added.push(r);
      for (const r of prev) if (!roles.has(r)) removed.push(r);

      for (const role of added) applyOrganismBackoff(role, true);
      for (const role of removed) applyOrganismBackoff(role, false);

      previousUserRolesRef.current = roles;
    }, 200);

    return () => window.clearTimeout(handle);
  }, [trackStore.tracks, organismIsRunning]);

  const organismLockMode = useCallback((mode: OrganismMode) => {
    astutelyOrganismBridge.lockMode(mode);
  }, []);

  const organismUnlockMode = useCallback(() => {
    astutelyOrganismBridge.unlockMode();
  }, []);

  const organismSetBpm = useCallback((bpm: number) => {
    astutelyOrganismBridge.setBpm(bpm);
  }, []);

  const organismForceState = useCallback((state: string) => {
    astutelyOrganismBridge.forceState(state);
  }, []);

  const organismSetGeneratorVolume = useCallback((generator: 'bass' | 'melody' | 'hatDensity' | 'kickVelocity' | 'texture', volume: number) => {
    astutelyOrganismBridge.setGeneratorVolume(generator, volume);
  }, []);

  const organismSetTextureEnabled = useCallback((enabled: boolean) => {
    astutelyOrganismBridge.setTextureEnabled(enabled);
  }, []);

  const organismSetMelodyOnly = useCallback((enabled: boolean) => {
    setMelodyOnlyMode(enabled);
  }, [setMelodyOnlyMode]);

  const organismQuickStart = useCallback((presetId: string) => {
    astutelyOrganismBridge.quickStart(presetId);
  }, []);

  const organismSetChordTechnique = useCallback((techniqueId: string) => {
    astutelyOrganismBridge.setChordTechnique(techniqueId);
  }, []);

  const organismSetMelodyArticulation = useCallback((articulationId: string) => {
    astutelyOrganismBridge.setMelodyArticulation(articulationId);
  }, []);

  const organismSetBassArticulation = useCallback((articulationId: string) => {
    astutelyOrganismBridge.setBassArticulation(articulationId);
  }, []);

  const organismSetGrooveLocked = useCallback((locked: boolean) => {
    astutelyOrganismBridge.setGrooveLocked(locked);
  }, []);

  const organismResetMelodyArticulationOverride = useCallback(() => {
    astutelyOrganismBridge.resetMelodyArticulationOverride();
  }, []);

  const organismResetBassArticulationOverride = useCallback(() => {
    astutelyOrganismBridge.resetBassArticulationOverride();
  }, []);

  const organismResetChordTechniqueOverride = useCallback(() => {
    astutelyOrganismBridge.resetChordTechniqueOverride();
  }, []);

  const organismSetStyleShiftsEnabled = useCallback((enabled: boolean) => {
    astutelyOrganismBridge.setStyleShiftsEnabled(enabled);
  }, []);

  // ═══════════════════════════════════════════════════════════════════════════
  // MIXER CONTROL
  // ═══════════════════════════════════════════════════════════════════════════

  const getMixerSnapshot = useCallback(() => {
    return astutelyMixerBridge.getSnapshot();
  }, []);

  const setMixerChannelVolume = useCallback((channelId: string, volume: number) => {
    astutelyMixerBridge.setChannelVolume(channelId, volume);
  }, []);

  const setMixerChannelPan = useCallback((channelId: string, pan: number) => {
    astutelyMixerBridge.setChannelPan(channelId, pan);
  }, []);

  const setMixerChannelEQ = useCallback((channelId: string, band: EQBand, gain: number) => {
    astutelyMixerBridge.setChannelEQ(channelId, band, gain);
  }, []);

  const setMixerMasterLevel = useCallback((level: number) => {
    astutelyMixerBridge.setMasterLevel(level);
  }, []);

  const applyMixerPreset = useCallback((preset: GenreMixPreset) => {
    astutelyMixerBridge.applyGenrePreset(preset);
  }, []);

  // ═══════════════════════════════════════════════════════════════════════════
  // AUTO-MIX DECISION LOOP
  // ═══════════════════════════════════════════════════════════════════════════

  const decisionLoopRef = useRef(new AstutelyDecisionLoop());
  const [autoMixEnabled, setAutoMixEnabledState] = useState(false);
  const [lastDecisionResult, setLastDecisionResult] = useState<DecisionResult | null>(null);

  const setAutoMixEnabled = useCallback((enabled: boolean) => {
    setAutoMixEnabledState(enabled);
    if (enabled) {
      decisionLoopRef.current.enable();
    } else {
      decisionLoopRef.current.disable();
    }
  }, []);

  // React to SelfListenReport changes — feed the decision loop
  useEffect(() => {
    if (!latestAudioReport || !autoMixEnabled) return;
    const result = decisionLoopRef.current.evaluate(latestAudioReport, organismPhysicsState);
    if (result.log.length > 0) {
      setLastDecisionResult(result);
    }
  }, [latestAudioReport, autoMixEnabled, organismPhysicsState]);

  // ═══════════════════════════════════════════════════════════════════════════
  // GENRE ENFORCEMENT
  // ═══════════════════════════════════════════════════════════════════════════

  const [activeGenre, setActiveGenreState] = useState<GenreProfile | null>(null);
  const availableGenres = useMemo(() => astutelyGenreEnforcer.getAvailableGenres(), []);

  const setGenre = useCallback((genreId: string) => {
    const plan = astutelyGenreEnforcer.enforce(genreId);
    if (!plan) return;

    // 1. Apply organism commands
    for (const cmd of plan.organismCommands) {
      switch (cmd.action) {
        case 'lockMode':
          astutelyOrganismBridge.lockMode(cmd.value as OrganismMode);
          break;
        case 'setBpm':
          astutelyOrganismBridge.setBpm(cmd.value as number);
          break;
        case 'setTextureEnabled':
          astutelyOrganismBridge.setTextureEnabled(cmd.value as boolean);
          break;
        case 'setGeneratorVolume':
          if (cmd.generator) {
            astutelyOrganismBridge.setGeneratorVolume(
              cmd.generator as 'bass' | 'melody' | 'hatDensity' | 'kickVelocity' | 'texture',
              cmd.value as number,
            );
          }
          break;
      }
    }

    // 2. Apply mixer preset
    for (const cmd of plan.mixerCommands) {
      astutelyMixerBridge.applyGenrePreset(cmd.args[0]);
    }

    // 3. Tell decision loop about genre
    decisionLoopRef.current.setGenre(genreId);

    // 4. Update state
    setActiveGenreState(plan.genre);

    // FIX: Ensure AudioContext resumes after loading new configuration
    resumeAudioContext().catch(console.error);

    dispatchAstutelyEvent('genre-enforced', { genreId, genre: plan.genre.label });
  }, []);

  const clearGenre = useCallback(() => {
    astutelyGenreEnforcer.clearGenre();
    astutelyOrganismBridge.unlockMode();
    decisionLoopRef.current.setGenre(null);
    setActiveGenreState(null);
    dispatchAstutelyEvent('genre-cleared', {});
  }, []);

  // ═══════════════════════════════════════════════════════════════════════════
  // CONTEXT VALUE
  // ═══════════════════════════════════════════════════════════════════════════

  const value = useMemo<AstutelyCoreValue>(() => ({
    // Status
    isGeneratingPattern,
    isGeneratingAudio,
    lastGeneratedPattern,
    lastGeneratedAudio,
    audioError,

    // Pattern Generation
    generatePattern,

    // Real Audio Generation
    generateRealAudio,

    // Unified Generation (Pattern + Audio)
    generateComplete,

    // Audio Playback
    playGeneratedAudio,
    stopGeneratedAudio,
    isPlayingGeneratedAudio,
    activeAudioUrl,

    // Transport Control
    transportPlay,
    transportPause,
    transportStop,
    transportSetTempo,
    transportSeek,
    transportToggle,
    getTransportState,

    // Track Management
    getProjectStatus,
    addGeneratedTracks,
    addAudioTrack,
    renderPatternToStems,
    muteTrack,
    removeTrack,

    // Navigation
    navigateTo,

    // Song Library
    routeToStems,
    routeToMixer,
    importAudioTrack,

    // Events
    emitEvent,
    emitCommand,

    // Download
    downloadAudio,

    // Organism Control
    organismMode,
    startOrganism,
    stopOrganism,
    captureOrganism,
    melodyOnlyMode,
    setMelodyOnlyMode,

    // Audio Intelligence
    latestAudioReport,

    // Organism Brain Control
    organismPhysicsState,
    organismCurrentState,
    organismIsRunning,
    organismLockMode,
    organismUnlockMode,
    organismSetBpm,
    organismForceState,
    organismSetGeneratorVolume,
    organismSetTextureEnabled,
    organismSetMelodyOnly,
    organismQuickStart,
    organismSetChordTechnique,
    organismSetMelodyArticulation,
    organismSetBassArticulation,
    organismSetGrooveLocked,
    organismResetMelodyArticulationOverride,
    organismResetBassArticulationOverride,
    organismResetChordTechniqueOverride,
    organismSetStyleShiftsEnabled,

    // Mixer Control
    getMixerSnapshot,
    setMixerChannelVolume,
    setMixerChannelPan,
    setMixerChannelEQ,
    setMixerMasterLevel,
    applyMixerPreset,

    // Auto-Mix
    autoMixEnabled,
    setAutoMixEnabled,
    lastDecisionResult,

    // Genre Enforcement
    activeGenre,
    availableGenres,
    setGenre,
    clearGenre,
  }), [
    isGeneratingPattern,
    isGeneratingAudio,
    lastGeneratedPattern,
    lastGeneratedAudio,
    audioError,
    generatePattern,
    generateRealAudio,
    generateComplete,
    playGeneratedAudio,
    stopGeneratedAudio,
    isPlayingGeneratedAudio,
    activeAudioUrl,
    transportPlay,
    transportPause,
    transportStop,
    transportSetTempo,
    transportSeek,
    transportToggle,
    getTransportState,
    getProjectStatus,
    addGeneratedTracks,
    addAudioTrack,
    renderPatternToStems,
    muteTrack,
    removeTrack,
    navigateTo,
    routeToStems,
    routeToMixer,
    importAudioTrack,
    emitEvent,
    emitCommand,
    downloadAudio,
    organismMode,
    startOrganism,
    stopOrganism,
    captureOrganism,
    melodyOnlyMode,
    setMelodyOnlyMode,
    latestAudioReport,
    organismPhysicsState,
    organismCurrentState,
    organismIsRunning,
    organismLockMode,
    organismUnlockMode,
    organismSetBpm,
    organismForceState,
    organismSetGeneratorVolume,
    organismSetTextureEnabled,
    organismSetMelodyOnly,
    organismQuickStart,
    organismSetChordTechnique,
    organismSetMelodyArticulation,
    organismSetBassArticulation,
    organismSetGrooveLocked,
    organismResetMelodyArticulationOverride,
    organismResetBassArticulationOverride,
    organismResetChordTechniqueOverride,
    organismSetStyleShiftsEnabled,
    getMixerSnapshot,
    setMixerChannelVolume,
    setMixerChannelPan,
    setMixerChannelEQ,
    setMixerMasterLevel,
    applyMixerPreset,
    autoMixEnabled,
    setAutoMixEnabled,
    lastDecisionResult,
    activeGenre,
    availableGenres,
    setGenre,
    clearGenre,
  ]);

  return (
    <AstutelyCoreContext.Provider value={value}>
      {children}
    </AstutelyCoreContext.Provider>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// HOOK
// ═══════════════════════════════════════════════════════════════════════════════

export function useAstutelyCore(): AstutelyCoreValue {
  const context = useContext(AstutelyCoreContext);
  if (!context) {
    throw new Error('useAstutelyCore must be used within an AstutelyCoreProvider');
  }
  return context;
}
