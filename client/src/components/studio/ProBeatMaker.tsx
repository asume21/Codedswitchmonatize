/**
 * ProBeatMaker - Professional Beat Maker
 * Ableton/Logic-level features merged from all beat makers
 * 
 * Features:
 * - Step sequencer (8-64 steps)
 * - Velocity, probability, flam per step
 * - Multiple drum kits (808, 909, Acoustic, Lo-Fi)
 * - Swing, groove, humanize
 * - MIDI controller support
 * - Undo/redo history
 * - AI beat generation
 * - Pattern chaining
 * - Copy/paste steps
 * - Tap tempo
 * - Metronome
 * - Classic sample library
 * - Export to WAV/MIDI
 */

import { useState, useRef, useEffect, useCallback } from 'react';
import { useStudioStore } from '@/stores/useStudioStore';
import { getAudioContext } from '@/lib/audioContext';
import { Button } from '@/components/ui/button';
import { Slider } from '@/components/ui/slider';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useToast } from '@/hooks/use-toast';
import { useTransport } from '@/contexts/TransportContext';
// useMutation removed — AI beat generation moved to Astutely Create tab
import { apiRequest } from '@/lib/queryClient';
import { useTrackStore } from '@/contexts/TrackStoreContext';
import { AstutelyFader, AstutelyKnob, AstutelyMeter } from '@/components/astutely/AstutelyControls';
// AIProviderSelector removed — AI beat generation moved to Astutely Create tab
import { realisticAudio } from '@/lib/realisticAudio';
import { professionalAudio } from '@/lib/professionalAudio';
import { useAstutelyCore } from '@/contexts/AstutelyCoreContext';
import { audioBufferToWav } from '@/lib/stemExport';
import { useMIDI, useMidiActiveNotes } from '@/hooks/use-midi';
import { useMidiKeyboard } from '@/lib/midi/midiKeyboard';
import {
  Play, Square, RotateCcw, Undo2, Redo2, Shuffle, Send, ChevronDown,
  Copy, Clipboard, Volume2, Disc, Zap, Timer, Settings, X, Music, Drum, Check, Edit2, Save, DownloadCloud, Download
} from 'lucide-react';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuTrigger, DropdownMenuSeparator, DropdownMenuLabel,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { emptyStep, packBeatLab, patternForMix, patternHits, unpackBeatLab, type DrumStep, type DrumTrack } from './beatLabPattern';

const BEAT_STORAGE_KEY = 'probeat-pattern-state';

// ── Sample-based drum playback ──────────────────────────────────────
// Maps drum types to actual WAV samples served from /assets/drums/cymatics/
const DRUM_SAMPLE_MAP: Record<string, string[]> = {
  kick:    ['/assets/drums/cymatics/kick.wav', '/assets/drums/cymatics/kick-2.wav', '/assets/drums/cymatics/kick-3.wav'],
  snare:   ['/assets/drums/cymatics/snare.wav', '/assets/drums/cymatics/snare-2.wav', '/assets/drums/cymatics/snare-3.wav'],
  clap:    ['/assets/drums/cymatics/clap.wav', '/assets/drums/cymatics/clap-2.wav', '/assets/drums/cymatics/clap-3.wav'],
  hihat:   ['/assets/drums/cymatics/hat-closed.wav', '/assets/drums/cymatics/hat-closed-2.wav', '/assets/drums/cymatics/hat-closed-3.wav'],
  openhat: ['/assets/drums/cymatics/hat-open.wav', '/assets/drums/cymatics/hat-open-2.wav'],
  perc:    ['/assets/drums/cymatics/perc.wav', '/assets/drums/cymatics/perc-2.wav', '/assets/drums/cymatics/perc-3.wav'],
  rim:     ['/assets/drums/cymatics/rim-1.wav'],
  // Types that share samples
  cowbell: ['/assets/drums/cymatics/perc-2.wav'],
  conga:   ['/assets/drums/cymatics/perc-3.wav'],
  tom:     ['/assets/drums/cymatics/kick-2.wav'],
  tom_hi:  ['/assets/drums/cymatics/perc.wav'],
  tom_mid: ['/assets/drums/cymatics/kick-2.wav'],
  tom_lo:  ['/assets/drums/cymatics/kick-3.wav'],
  crash:   ['/assets/drums/cymatics/hat-open-2.wav'],
  ride:    ['/assets/drums/cymatics/hat-open.wav'],
  shaker:  ['/assets/drums/cymatics/hat-closed-3.wav'],
  fx:      ['/assets/drums/cymatics/perc-2.wav'],
  foley:   ['/assets/drums/cymatics/perc-3.wav'],
  bell:    ['/assets/drums/cymatics/perc.wav'],
};

// Global sample buffer cache — shared across all ProBeatMaker instances
const sampleBufferCache = new Map<string, AudioBuffer>();
const sampleLoadPromises = new Map<string, Promise<AudioBuffer | null>>();

async function loadSample(ctx: AudioContext, url: string): Promise<AudioBuffer | null> {
  if (sampleBufferCache.has(url)) return sampleBufferCache.get(url)!;
  if (sampleLoadPromises.has(url)) return sampleLoadPromises.get(url)!;

  const promise = fetch(url)
    .then(r => { if (!r.ok) throw new Error(`${r.status}`); return r.arrayBuffer(); })
    .then(buf => ctx.decodeAudioData(buf))
    .then(decoded => { sampleBufferCache.set(url, decoded); return decoded; })
    .catch(() => null);

  sampleLoadPromises.set(url, promise);
  return promise;
}

function playSampleBuffer(ctx: BaseAudioContext, buffer: AudioBuffer, level: number, destination: AudioNode, when = 0, pan = 0, pitch = 0) {
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.playbackRate.value = 2 ** (pitch / 12);
  const gain = ctx.createGain();
  gain.gain.value = level;
  source.connect(gain);
  if (pan) {
    const panner = ctx.createStereoPanner();
    panner.pan.value = Math.max(-1, Math.min(1, pan / 50));
    gain.connect(panner).connect(destination);
  } else {
    gain.connect(destination);
  }
  source.start(when);
}

function playClick(ctx: AudioContext, when: number, first: boolean, level: number) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.frequency.value = first ? 1200 : 800;
  gain.gain.setValueAtTime(Math.max(0.001, level * 0.6), when);
  gain.gain.exponentialRampToValueAtTime(0.001, when + 0.04);
  osc.connect(gain).connect(ctx.destination);
  osc.start(when);
  osc.stop(when + 0.05);
}

// Deterministic white-noise fill for synthesized drum voices (hats, claps,
// cymbals). Uses an xorshift32 PRNG rather than Math.random so noise is
// reproducible across live playback and offline export. `shape` controls the
// decay exponent of the amplitude envelope applied across the buffer.
let noiseSeed = 0x9e3779b9;
function nextNoise(): number {
  noiseSeed ^= noiseSeed << 13;
  noiseSeed ^= noiseSeed >>> 17;
  noiseSeed ^= noiseSeed << 5;
  // Map the 32-bit int into [-1, 1)
  return (noiseSeed >>> 0) / 0xffffffff * 2 - 1;
}
function fillNoise(data: Float32Array, shape: number): void {
  const n = data.length;
  for (let i = 0; i < n; i++) data[i] = nextNoise() * Math.pow(1 - i / n, shape);
}

// Default MIDI note number to drum type mapping (General MIDI standard + extended)
const DEFAULT_MIDI_NOTE_TO_DRUM: Record<number, DrumEngineType> = {
  36: 'kick',      // C1 - Bass Drum 1
  35: 'kick',      // B0 - Acoustic Bass Drum
  38: 'snare',     // D1 - Acoustic Snare
  40: 'snare',     // E1 - Electric Snare
  37: 'rim',       // C#1 - Side Stick
  39: 'clap',      // D#1 - Hand Clap
  42: 'hihat',     // F#1 - Closed Hi-Hat
  44: 'hihat',     // G#1 - Pedal Hi-Hat
  46: 'openhat',   // A#1 - Open Hi-Hat
  45: 'tom',       // A1 - Low Tom
  47: 'tom',       // B1 - Low-Mid Tom
  48: 'tom_hi',    // C2 - Hi-Mid Tom
  50: 'tom_hi',    // D2 - High Tom
  49: 'crash',     // C#2 - Crash Cymbal 1
  51: 'crash',     // D#2 - Ride Cymbal 1
  52: 'crash',     // E2 - Chinese Cymbal
  53: 'crash',     // F2 - Ride Bell
  54: 'perc',      // F#2 - Tambourine
  56: 'cowbell',   // G#2 - Cowbell
  60: 'conga',     // C3 - Hi Bongo
  61: 'conga',     // C#3 - Low Bongo
  62: 'conga',     // D3 - Mute Hi Conga
  63: 'conga',     // D#3 - Open Hi Conga
  64: 'conga',     // E3 - Low Conga
};

// MIDI note names for display
const MIDI_NOTE_NAMES: Record<number, string> = {};
const NOTE_LETTERS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
for (let i = 0; i <= 127; i++) {
  const octave = Math.floor(i / 12) - 1;
  const note = NOTE_LETTERS[i % 12];
  MIDI_NOTE_NAMES[i] = `${note}${octave}`;
}

// Logical drum engine types – expanded so different rows can sound distinct
type DrumEngineType =
  | 'kick' | 'snare' | 'clap' | 'hihat' | 'openhat' | 'ride' | 'tom' | 'tom_hi' | 'tom_mid' | 'tom_lo' | 'conga' | 'perc' | 'rim' | 'crash' | 'cowbell';

type DrumGrooveMode = 'tight' | 'balanced' | 'busy';

// Normalize drum ids to sound engine types
const DRUM_ID_TO_TYPE: Record<string, DrumEngineType> = {
  kick: 'kick',
  '808 kick': 'kick',
  snare: 'snare',
  'trap snare': 'snare',
  clap: 'clap',
  vox: 'perc',
  hihat: 'hihat',
  'closed hh': 'hihat',
  'soft hat': 'hihat',
  shaker: 'hihat',
  openhat: 'openhat',
  'open hh': 'openhat',
  ride: 'ride',
  crash: 'crash',
  cowbell: 'cowbell',
  fx: 'perc',
  foley: 'perc',
  bell: 'perc',
  'vinyl fx': 'perc',
  perc: 'perc',
  rim: 'rim',
  tom: 'tom_mid',
  tom1: 'tom_hi',
  tom2: 'tom_mid',
  tom3: 'tom_lo',
  conga: 'conga',
  tom_hi: 'tom_hi',
  tom_mid: 'tom_mid',
  tom_lo: 'tom_lo',
};

const createSeededRandom = (seed: number) => {
  let state = (seed >>> 0) || 1;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 4294967296;
  };
};

const applyGrooveModeToRow = (
  row: Array<number | boolean>,
  lane: 'kick' | 'snare' | 'hihat' | 'percussion',
  mode: DrumGrooveMode,
  totalSteps: number,
  seed: number,
): number[] => {
  const normalized = Array.from({ length: totalSteps }, (_, i) => (row[i] ? 1 : 0));
  if (mode === 'balanced') return normalized;

  const random = createSeededRandom(seed);
  const next = [...normalized];

  if (mode === 'tight') {
    for (let i = 0; i < next.length; i++) {
      const stepInBar = i % 16;
      const isKickAnchor = stepInBar === 0 || stepInBar === 8;
      const isSnareAnchor = stepInBar === 4 || stepInBar === 12;
      const isHatAnchor = stepInBar % 2 === 0;

      if (lane === 'kick' && next[i] === 1 && !isKickAnchor && random() < 0.45) next[i] = 0;
      if (lane === 'snare' && next[i] === 1 && !isSnareAnchor && random() < 0.6) next[i] = 0;
      if (lane === 'hihat' && next[i] === 1 && !isHatAnchor && random() < 0.45) next[i] = 0;
      if (lane === 'percussion' && next[i] === 1 && random() < 0.55) next[i] = 0;
    }
    return next;
  }

  for (let i = 0; i < next.length; i++) {
    const stepInBar = i % 16;

    if (lane === 'kick' && (stepInBar === 6 || stepInBar === 10 || stepInBar === 14) && random() < 0.24) {
      next[i] = 1;
    }
    if (lane === 'snare' && (stepInBar === 3 || stepInBar === 15) && random() < 0.2) {
      next[i] = 1;
    }
    if (lane === 'hihat' && stepInBar % 2 === 1 && random() < 0.45) {
      next[i] = 1;
    }
    if (lane === 'percussion' && (stepInBar === 7 || stepInBar === 11 || stepInBar === 15) && random() < 0.35) {
      next[i] = 1;
    }
  }

  return next;
};

type AiNote = {
  time?: number;
  duration?: number;
  pitch?: string | number;
  velocity?: number;
};

function parsePitch(pitch: unknown): { note: string; octave: number } {
  if (typeof pitch === 'number' && Number.isFinite(pitch)) {
    const noteNames = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
    const octave = Math.floor(pitch / 12) - 1;
    const noteIndex = ((pitch % 12) + 12) % 12;
    return { note: noteNames[noteIndex] ?? 'C', octave };
  }

  if (typeof pitch === 'string') {
    const match = pitch.trim().match(/^([A-G][#b]?)(-?\d)$/i);
    if (match) {
      const [, noteRaw, octaveRaw] = match;
      const octave = parseInt(octaveRaw, 10);
      return { note: noteRaw.toUpperCase(), octave: Number.isNaN(octave) ? 4 : octave };
    }
  }

  return { note: 'C', octave: 4 };
}

function normalizeVelocity(raw: unknown): number {
  const fallback = 96;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return fallback;
  if (raw <= 1) return Math.max(0, Math.min(127, Math.round(raw * 127)));
  return Math.max(0, Math.min(127, Math.round(raw)));
}

// Drum Kit Definitions
const DRUM_KITS: Record<string, { name: string; description: string; tracks: { id: string; name: string; color: string }[] }> = {
  '808': {
    name: 'TR-808', description: 'Classic Roland 808 - Hip-Hop, Trap',
    tracks: [
      { id: 'kick', name: 'Kick', color: 'bg-red-500' },
      { id: 'snare', name: 'Snare', color: 'bg-blue-500' },
      { id: 'clap', name: 'Clap', color: 'bg-purple-500' },
      { id: 'hihat', name: 'Hi-Hat', color: 'bg-yellow-500' },
      { id: 'openhat', name: 'Open Hat', color: 'bg-green-500' },
      { id: 'cowbell', name: 'Cowbell', color: 'bg-orange-500' },
      { id: 'tom', name: 'Tom', color: 'bg-pink-500' },
      { id: 'conga', name: 'Conga', color: 'bg-cyan-500' },
    ],
  },
  '909': {
    name: 'TR-909', description: 'Classic Roland 909 - House, Techno',
    tracks: [
      { id: 'kick', name: 'Kick', color: 'bg-red-600' },
      { id: 'snare', name: 'Snare', color: 'bg-blue-600' },
      { id: 'clap', name: 'Clap', color: 'bg-purple-600' },
      { id: 'hihat', name: 'Closed HH', color: 'bg-yellow-600' },
      { id: 'openhat', name: 'Open HH', color: 'bg-green-600' },
      { id: 'ride', name: 'Ride', color: 'bg-orange-600' },
      { id: 'tom', name: 'Tom', color: 'bg-pink-600' },
      { id: 'crash', name: 'Crash', color: 'bg-cyan-600' },
    ],
  },
  'acoustic': {
    name: 'Acoustic Kit', description: 'Natural drum kit - Rock, Pop',
    tracks: [
      { id: 'kick', name: 'Kick', color: 'bg-amber-700' },
      { id: 'snare', name: 'Snare', color: 'bg-stone-500' },
      { id: 'hihat', name: 'Hi-Hat', color: 'bg-zinc-400' },
      { id: 'openhat', name: 'Open HH', color: 'bg-zinc-500' },
      { id: 'tom1', name: 'Tom Hi', color: 'bg-amber-600' },
      { id: 'tom2', name: 'Tom Mid', color: 'bg-amber-700' },
      { id: 'tom3', name: 'Tom Lo', color: 'bg-amber-800' },
      { id: 'crash', name: 'Crash', color: 'bg-yellow-300' },
    ],
  },
  'lofi': {
    name: 'Lo-Fi Kit', description: 'Dusty, vintage sounds - Lo-Fi Hip-Hop',
    tracks: [
      { id: 'kick', name: 'Dusty Kick', color: 'bg-rose-800' },
      { id: 'snare', name: 'Vinyl Snare', color: 'bg-slate-600' },
      { id: 'hihat', name: 'Soft Hat', color: 'bg-amber-400' },
      { id: 'shaker', name: 'Shaker', color: 'bg-lime-600' },
      { id: 'rim', name: 'Rim Shot', color: 'bg-violet-500' },
      { id: 'perc', name: 'Perc', color: 'bg-teal-500' },
      { id: 'fx', name: 'Vinyl FX', color: 'bg-gray-500' },
      { id: 'foley', name: 'Foley', color: 'bg-emerald-600' },
    ],
  },
  'trap': {
    name: 'Trap Kit', description: 'Modern trap sounds - 808s, hi-hat rolls',
    tracks: [
      { id: 'kick', name: '808 Kick', color: 'bg-red-700' },
      { id: 'snare', name: 'Trap Snare', color: 'bg-blue-700' },
      { id: 'clap', name: 'Clap', color: 'bg-purple-700' },
      { id: 'hihat', name: 'Hi-Hat', color: 'bg-yellow-500' },
      { id: 'openhat', name: 'Open Hat', color: 'bg-green-500' },
      { id: 'perc', name: 'Perc', color: 'bg-orange-500' },
      { id: 'bell', name: 'Bell', color: 'bg-pink-400' },
      { id: 'vox', name: 'Vox Chop', color: 'bg-indigo-500' },
    ],
  },
};

const KIT_SOUND_ALIASES: Record<string, string> = {
  trap: '808',
};

const CLASSIC_KIT_PROFILES: Record<string, any> = {
  default: {
    kick: { start: 65, end: 40, sweep: 0.15, decay: 0.32, vol: 1 },
    snare: { tone: 200, toneEnd: 170, noiseDecay: 0.15, toneDecay: 0.15, noiseVol: 1, toneVol: 0.6 },
    hihat: { decay: 0.05, hp: 9000 },
    openhat: { decay: 0.24, hp: 8000 },
    tom: { start: 220, end: 140, decay: 0.35 },
    tomHi: { start: 260, end: 170, decay: 0.32 },
    tomMid: { start: 220, end: 140, decay: 0.35 },
    tomLo: { start: 180, end: 110, decay: 0.38 },
    perc: { decay: 0.12, bp: 6500, noiseVol: 0.8 },
    cowbell: { f1: 560, f2: 830, decay: 0.18, vol: 0.9 },
    rim: { freq: 1800, decay: 0.05, vol: 0.7 },
    conga: { start: 340, end: 160, decay: 0.32 },
  },
  '808': {
    kick: { start: 55, end: 32, sweep: 0.18, decay: 0.42, vol: 1.1 },
    snare: { tone: 180, toneEnd: 140, noiseDecay: 0.16, toneDecay: 0.14, noiseVol: 0.95, toneVol: 0.55 },
    hihat: { decay: 0.06, hp: 9500 },
    openhat: { decay: 0.32, hp: 8500 },
    tom: { start: 210, end: 130, decay: 0.4 },
    tomHi: { start: 240, end: 150, decay: 0.36 },
    tomMid: { start: 210, end: 130, decay: 0.4 },
    tomLo: { start: 170, end: 100, decay: 0.42 },
    perc: { decay: 0.14, bp: 7000, noiseVol: 0.9 },
    cowbell: { f1: 540, f2: 800, decay: 0.22, vol: 1.0 },
    rim: { freq: 2000, decay: 0.05, vol: 0.75 },
    conga: { start: 360, end: 170, decay: 0.36 },
  },
};

// Velocity-aware step: true = default velocity, number = custom velocity (1-127)
type PresetStep = boolean | number;

function presetToPattern(steps: PresetStep[]): boolean[] {
  return steps.map(s => !!s);
}

function presetToVelocities(steps: PresetStep[]): number[] {
  return steps.map(s => {
    if (typeof s === 'number') return s;
    return s ? 100 : 0;
  });
}

const PRESETS: Record<string, Record<string, PresetStep[]>> = {
  'Hip-Hop': {
    kick:   [1,0,0,0,0,0,1,0,1,0,0,0,0,0,1,0].map(Boolean),
    snare:  [0,0,0,0,1,0,0,0,0,0,0,0,1,0,0,0].map(Boolean),
    hihat:  [1,0,1,0,1,0,1,0,1,0,1,0,1,0,1,0].map(Boolean),
  },
  'Boom-Bap': {
    kick:   [110,0,0,0,0,0,85,0,105,0,0,0,0,0,75,0],
    snare:  [0,0,0,40,110,0,0,0,0,0,0,35,105,0,0,0],
    hihat:  [90,0,55,0,80,0,50,0,90,0,55,0,80,0,50,0],
    clap:   [0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,70],
  },
  'Trap': {
    kick:   [1,0,0,0,0,0,0,1,0,0,1,0,0,0,0,0].map(Boolean),
    snare:  [0,0,0,0,1,0,0,0,0,0,0,0,1,0,0,0].map(Boolean),
    hihat:  [1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1].map(Boolean),
    openhat:[0,0,0,1,0,0,0,1,0,0,0,1,0,0,0,1].map(Boolean),
  },
  'Drill': {
    kick:   [0,0,110,0,0,95,0,0,0,0,0,100,0,0,0,0],
    snare:  [0,0,0,0,0,0,0,0,110,0,0,0,0,0,0,0],
    hihat:  [90,80,90,80,90,80,90,80,90,80,90,80,90,80,90,80],
    openhat:[0,0,0,0,0,0,75,0,0,0,0,0,0,0,80,0],
  },
  'Lo-Fi': {
    kick:   [100,0,0,0,0,0,0,0,90,0,0,0,0,0,0,0],
    snare:  [0,0,0,0,85,0,0,0,0,0,0,0,80,0,0,40],
    hihat:  [0,0,65,0,0,0,60,0,0,0,65,0,0,0,55,0],
    rim:    [0,0,0,0,0,35,0,0,0,0,0,0,0,30,0,0],
  },
  'Dirty South': {
    kick:   [120,0,120,0,0,0,0,0,115,0,110,0,0,0,0,0],
    snare:  [0,0,0,0,120,0,0,0,0,0,0,0,115,0,0,0],
    hihat:  [80,0,0,0,80,0,0,0,80,0,0,0,80,0,0,0],
    cowbell: [90,0,85,0,90,0,85,0,90,0,85,0,90,0,85,0],
  },
  'West Coast': {
    kick:   [105,0,0,0,0,0,75,0,100,0,0,0,0,0,0,0],
    snare:  [0,0,0,0,100,0,0,0,0,0,0,0,100,0,0,0],
    hihat:  [80,0,55,0,80,45,55,0,80,0,55,0,80,45,55,0],
    clap:   [0,0,0,30,0,0,0,0,0,0,0,25,0,0,0,0],
  },
  'Afrobeat': {
    kick:   [100,0,0,70,0,0,90,0,0,0,0,85,0,0,80,0],
    snare:  [0,0,0,0,95,0,0,0,0,0,0,0,95,0,0,0],
    hihat:  [90,0,60,0,80,55,60,0,90,0,60,0,80,55,60,0],
    perc:   [0,65,0,0,0,0,0,70,0,60,0,0,0,0,0,65],
  },
  'Phonk': {
    kick:   [115,0,0,0,0,70,0,0,110,0,0,0,0,0,80,0],
    snare:  [0,0,0,0,110,0,0,0,0,0,0,0,105,0,0,55],
    hihat:  [100,85,100,85,100,85,100,85,100,85,100,85,100,85,100,85],
    cowbell: [0,0,0,0,0,0,0,75,0,0,0,0,0,0,0,70],
  },
  'House': {
    kick:   [1,0,0,0,1,0,0,0,1,0,0,0,1,0,0,0].map(Boolean),
    clap:   [0,0,0,0,1,0,0,0,0,0,0,0,1,0,0,0].map(Boolean),
    hihat:  [0,0,1,0,0,0,1,0,0,0,1,0,0,0,1,0].map(Boolean),
  },
  'Techno': {
    kick:   [1,0,0,0,1,0,0,0,1,0,0,0,1,0,0,0].map(Boolean),
    hihat:  [1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1].map(Boolean),
    openhat:[0,0,1,0,0,0,1,0,0,0,1,0,0,0,1,0].map(Boolean),
  },
  'D&B': {
    kick:   [1,0,0,0,0,0,0,0,0,0,1,0,0,0,0,0].map(Boolean),
    snare:  [0,0,0,0,1,0,0,0,0,0,0,0,1,0,1,0].map(Boolean),
    hihat:  [1,0,1,0,1,0,1,0,1,0,1,0,1,0,1,0].map(Boolean),
  },
  'Reggaeton': {
    kick:   [110,0,0,0,0,0,100,0,0,0,0,0,110,0,0,0],
    snare:  [0,0,0,100,0,0,0,95,0,0,0,100,0,0,0,95],
    hihat:  [80,0,0,0,80,0,0,0,80,0,0,0,80,0,0,0],
    clap:   [0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,80],
  },
  'Jersey Club': {
    kick:   [110,0,0,100,0,0,110,0,0,100,0,0,110,0,0,100],
    snare:  [0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0],
    clap:   [0,0,105,0,0,100,0,0,105,0,0,100,0,0,105,0],
    hihat:  [90,70,90,70,90,70,90,70,90,70,90,70,90,70,90,70],
  },
};

const createEmptyStep = emptyStep;

const createPattern = (len: number) => Array(len).fill(null).map(() => createEmptyStep());

const initTracks = (len: number, kitId: string = '808'): DrumTrack[] => {
  const kit = DRUM_KITS[kitId] || DRUM_KITS['808'];
  return kit.tracks.map(t => ({
    ...t, 
    pattern: createPattern(len), 
    volume: 80, 
    pan: 0, 
    muted: false, 
    solo: false,
  }));
};

/** Rows by kit, and the recording each kit plays for a drum. */
const blankKit = (kit: string, length: number) => (KIT_ORDER.includes(kit) ? initTracks(length, kit) : null);
const KIT_ORDER = Object.keys(DRUM_KITS);
function soundFor(rowId: string, kit: string): string | undefined {
  const urls = DRUM_SAMPLE_MAP[DRUM_ID_TO_TYPE[rowId.toLowerCase()] ?? rowId.toLowerCase()];
  return urls?.[Math.max(0, KIT_ORDER.indexOf(kit)) % urls.length];
}

function readSaved() {
  try { return unpackBeatLab(localStorage.getItem(BEAT_STORAGE_KEY), blankKit); } catch { return null; }
}

/** A pattern on its way to MIX. */
export interface PatternForMix extends ReturnType<typeof patternForMix> { bpm: number; bars: number }

interface Props {
  onSendToMix?: (pattern: PatternForMix) => void;
  /** True when Beat Lab tab is the active view — controls MIDI drum mode routing */
  isActive?: boolean;
}

type ExternalBeatPatternEvent = {
  tracks: Array<{ id: string; name: string; pattern: Array<{ active: boolean; velocity: number }> }>;
  bpm: number;
  source?: string;
  silent?: boolean;
};

export default function ProBeatMaker({ onSendToMix, isActive = false }: Props) {
  const { toast } = useToast();
  const { tempo } = useTransport();
  const keysDown = useMidiActiveNotes();
  const padsDown = useMidiKeyboard((s) => s.activePads);
  const activeNotes = new Set([...keysDown, ...padsDown]);
  const playPadRef = useRef<(note: number, velocity: number) => void>(() => {});
  const { isConnected: midiConnected, setDrumMode } = useMIDI({ onNoteOn: (note, velocity) => playPadRef.current(note, velocity) });
  const { generateRealAudio, playGeneratedAudio } = useAstutelyCore();
  const pendingBeatGrid = useStudioStore((s) => s.pendingBeatGrid);
  const consumePendingBeatGrid = useStudioStore((s) => s.consumePendingBeatGrid);
  const pendingExternalPatternRef = useRef<ExternalBeatPatternEvent | null>(null);

  // Switch drum mode on/off based on whether Beat Lab is the visible tab.
  // Previously used mount/unmount but Beat Lab is now always-mounted (CSS hidden),
  // so we watch the isActive prop instead.
  useEffect(() => {
    setDrumMode(isActive);
    return () => setDrumMode(false);
  }, [isActive, setDrumMode]);

  const applyExternalBeatPattern = useCallback((detail: ExternalBeatPatternEvent) => {
    const { tracks: aiTracks, bpm: aiBpm, silent } = detail;
    if (!aiTracks || aiTracks.length === 0) return false;

    const incomingSig = aiTracks
      .map(t => `${t.id}:${t.pattern.map((s, i) => s.active ? `${i}@${s.velocity || 100}` : '').filter(Boolean).join(',')}`)
      .join('|');

    let changed = false;
    setTracks(prev => {
      const prevSig = prev
        .map(t => {
          const ai = aiTracks.find(at => at.id === t.id);
          if (!ai) return '';
          return `${t.id}:${t.pattern.map((s, i) => s.active ? `${i}@${s.velocity || 100}` : '').filter(Boolean).join(',')}`;
        })
        .filter(Boolean)
        .join('|');
      if (prevSig === incomingSig) return prev;
      changed = true;
      return prev.map(track => {
        const aiTrack = aiTracks.find(at => at.id === track.id);
        if (!aiTrack) return track;
        return {
          ...track,
          pattern: track.pattern.map((step, i) => {
            const aiStep = aiTrack.pattern[i];
            if (!aiStep) return step;
            return { ...step, active: aiStep.active, velocity: aiStep.velocity || 100 };
          }),
        };
      });
    });

    if (!changed) return false;
    setBpm(aiBpm || 90);
    if (!silent) {
      toast({ title: '🤖 AI Beat Loaded', description: `AI-generated drum pattern loaded into Beat Lab at ${aiBpm} BPM` });
    }
    return true;
  }, [toast]);

  useEffect(() => {
    if (!isActive || !pendingExternalPatternRef.current) return;
    const pending = pendingExternalPatternRef.current;
    pendingExternalPatternRef.current = null;
    applyExternalBeatPattern(pending);
  }, [applyExternalBeatPattern, isActive]);

  // Consume pending beat grid from Astutely Create tab
  useEffect(() => {
    const pending = pendingBeatGrid;
    if (!pending?.grid) return;

    const grid = pending.grid;
    // Consume it so we don't re-apply on next render
    consumePendingBeatGrid();

    const pickGridRow = (trackId: string): Array<number | boolean> => {
      const drumType = DRUM_ID_TO_TYPE[trackId.toLowerCase()] || 'perc';
      if (drumType === 'kick') return grid.kick || [];
      if (drumType === 'snare' || drumType === 'clap' || drumType === 'rim') return grid.snare || [];
      if (drumType === 'hihat' || drumType === 'openhat' || drumType === 'ride' || drumType === 'crash') return grid.hihat || [];
      return grid.percussion || [];
    };

    const seed = Date.now();
    setTracks(prev => prev.map(track => {
      const row = pickGridRow(track.id);
      const drumType = DRUM_ID_TO_TYPE[track.id.toLowerCase()] || 'perc';
      const lane: 'kick' | 'snare' | 'hihat' | 'percussion' =
        drumType === 'kick' ? 'kick'
        : (drumType === 'snare' || drumType === 'clap' || drumType === 'rim') ? 'snare'
        : (drumType === 'hihat' || drumType === 'openhat' || drumType === 'ride' || drumType === 'crash') ? 'hihat'
        : 'percussion';
      const grooveRow = applyGrooveModeToRow(row, lane, pending.groove || 'balanced', track.pattern.length, seed + track.id.length);
      return {
        ...track,
        pattern: track.pattern.map((step, i) => ({
          ...step,
          active: !!grooveRow[i],
        })),
      };
    }));

    toast({ title: 'Beat Grid Applied', description: `${pending.genre} pattern loaded into step sequencer` });
  }, [pendingBeatGrid]);

  // 🔄 Listen for loop loading from Loop Library
  useEffect(() => {
    const handleLoadLoop = (e: CustomEvent<{ loopId: string; name: string; audioUrl: string; bpm?: number }>) => {
      const { name, bpm: loopBpm } = e.detail;
      
      // Update BPM if provided
      if (loopBpm) {
        setBpm(loopBpm);
      }
      
      // Generate a random pattern based on the loop name
      // In a real implementation, you'd analyze the audio
      const isKick = name.toLowerCase().includes('kick') || name.toLowerCase().includes('bass');
      const isSnare = name.toLowerCase().includes('snare') || name.toLowerCase().includes('clap');
      const isHihat = name.toLowerCase().includes('hat') || name.toLowerCase().includes('hi-hat');
      
      setTracks(prev => prev.map(track => {
        // Auto-activate steps based on loop type
        if ((isKick && track.id === 'kick') || 
            (isSnare && track.id === 'snare') || 
            (isHihat && track.id === 'hihat')) {
          return {
            ...track,
            pattern: track.pattern.map((step, i) => ({
              ...step,
              active: i % 4 === 0 || (track.id === 'hihat' && i % 2 === 0),
            })),
          };
        }
        return track;
      }));
      
      toast({ 
        title: "🥁 Loop Pattern Applied", 
        description: `${name} pattern loaded into Beat Lab` 
      });
    };
    
    // Listen for AI-generated beat patterns (from aiToEditorBridge or astutely)
    const handleAIBeatPattern = (e: CustomEvent<ExternalBeatPatternEvent>) => {
      const detail = e.detail;
      if (!detail?.tracks?.length) return;

      // When Beat Lab is hidden, keep only the latest external pattern and defer
      // the heavy state update until the user actually opens the tab.
      if (!isActive) {
        pendingExternalPatternRef.current = detail;
        return;
      }

      applyExternalBeatPattern(detail);
    };

    // Listen for astutely:generated and extract drum data for Beat Lab
    const handleAstutelyForBeats = (e: CustomEvent<{ notes?: any[]; bpm?: number }>) => {
      const { notes, bpm: aiBpm } = e.detail || {};
      if (!notes || notes.length === 0) return;

      const drumNotes = notes.filter((n: any) => n.trackType === 'drums');
      if (drumNotes.length === 0) return;

      if (aiBpm) setBpm(aiBpm);

      // Convert astutely drum notes to step pattern
      const pitchToTrack: Record<number, string> = { 36: 'kick', 38: 'snare', 42: 'hihat', 46: 'perc' };
      setTracks(prev => {
        const newTracks = prev.map(t => ({
          ...t,
          pattern: t.pattern.map(s => ({ ...s, active: false })),
        }));
        for (const dn of drumNotes) {
          const trackId = pitchToTrack[dn.pitch] || dn.drumType;
          if (!trackId) continue;
          const trackIdx = newTracks.findIndex(t => t.id === trackId);
          if (trackIdx === -1) continue;
          const stepIdx = (dn.startStep ?? dn.step ?? 0) % newTracks[trackIdx].pattern.length;
          newTracks[trackIdx].pattern[stepIdx] = {
            ...newTracks[trackIdx].pattern[stepIdx],
            active: true,
            velocity: dn.velocity || 100,
          };
        }
        return newTracks;
      });

      toast({ title: '🤖 AI Drums Loaded', description: `${drumNotes.length} drum hits loaded from AI generation` });
    };

    window.addEventListener('load-loop-to-beat-lab', handleLoadLoop as EventListener);
    window.addEventListener('ai:loadBeatPattern', handleAIBeatPattern as EventListener);
    window.addEventListener('astutely:generated', handleAstutelyForBeats as EventListener);

    // Pick up any pending drum pattern that was stored while Beat Maker wasn't mounted
    // (e.g. user clicked "Edit in Piano Roll" from AI Studio, which stores the drum
    // pattern in localStorage so it survives the tab switch)
    try {
      const stored = localStorage.getItem('ast-beat-pattern-pending');
      if (stored) {
        const data = JSON.parse(stored);
        if (Date.now() - data.timestamp < 5 * 60 * 1000) {
          handleAIBeatPattern(new CustomEvent('ai:loadBeatPattern', { detail: data }) as any);
        }
        localStorage.removeItem('ast-beat-pattern-pending');
      }
    } catch { /* corrupt storage — ignore */ }

    return () => {
      window.removeEventListener('load-loop-to-beat-lab', handleLoadLoop as EventListener);
      window.removeEventListener('ai:loadBeatPattern', handleAIBeatPattern as EventListener);
      window.removeEventListener('astutely:generated', handleAstutelyForBeats as EventListener);
    };
  }, [applyExternalBeatPattern, isActive, toast]);
  
  const [saved] = useState(readSaved);
  const [tracks, setTracks] = useState<DrumTrack[]>(() => {
    if (saved) return saved.rows;
    const initial = initTracks(16);
    const preset = PRESETS['Hip-Hop'];
    return initial.map(t => {
      const presetPattern = preset[t.id];
      if (!presetPattern) return t;
      const boolPattern = presetToPattern(presetPattern);
      const velPattern = presetToVelocities(presetPattern);
      return {
        ...t,
        pattern: t.pattern.map((step, i) => ({
          ...step,
          active: boolPattern[i % boolPattern.length] ?? false,
          velocity: velPattern[i % velPattern.length] || step.velocity,
        })),
      };
    });
  });
  const [bpm, setBpm] = useState(saved?.bpm ?? 90);
  const [patternLength, setPatternLength] = useState(saved?.length ?? 16);
  const [swing, setSwing] = useState(saved?.swing ?? 0);
  const [groove, setGroove] = useState(saved?.groove ?? 0);
  const [humanize, setHumanize] = useState(saved?.humanize ?? 0);
  const [masterVol, setMasterVol] = useState(saved?.masterVol ?? 80);
  const [useRealisticDrums, setUseRealisticDrums] = useState(true);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentStep, setCurrentStep] = useState(0);
  const [selectedStep, setSelectedStep] = useState<{t: number, s: number} | null>(null);
  const [past, setPast] = useState<DrumTrack[][]>([]);
  const [future, setFuture] = useState<DrumTrack[][]>([]);
  const [selectedKit, setSelectedKit] = useState(saved?.kit ?? '808');
  const [metronomeOn, setMetronomeOn] = useState(false);
  const [metronomeVol, setMetronomeVol] = useState(30);
  const [copiedTrack, setCopiedTrack] = useState<DrumStep[] | null>(null);
  const [patternVariation, setPatternVariation] = useState<'A' | 'B'>(saved?.variation ?? 'A');
  const [variationB, setVariationB] = useState<DrumTrack[] | null>(saved?.other ?? null);
  const [tapTimes, setTapTimes] = useState<number[]>([]);
  const [tapCount, setTapCount] = useState(0);
  const [showMidiMappingPanel, setShowMidiMappingPanel] = useState(false);
  const [midiDrumMapping, setMidiDrumMapping] = useState<Record<number, string>>(() => {
    const defaultMapping: Record<number, string> = {};
    Object.entries(DEFAULT_MIDI_NOTE_TO_DRUM).forEach(([noteStr, drumType]) => {
      defaultMapping[Number(noteStr)] = drumType;
    });
    return defaultMapping;
  });
  const [midiLearnMode, setMidiLearnMode] = useState(false);
  const [midiLearnTarget, setMidiLearnTarget] = useState<string | null>(null);
  const [selectedGenre, setSelectedGenre] = useState(saved && Object.keys(PRESETS).includes(saved.genre) ? saved.genre : 'Hip-Hop');
  
  const audioCtx = useRef<AudioContext | null>(null);
  const tapTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    audioCtx.current = getAudioContext();
    // Preload all drum samples so playback is instant
    const ctx = audioCtx.current;
    if (ctx) {
      const urls = new Set<string>();
      Object.values(DRUM_SAMPLE_MAP).forEach(arr => arr.forEach(u => urls.add(u)));
      urls.forEach(url => loadSample(ctx, url));
    }
  }, []);

  // The project's tempo leads, except over one you set here since it last changed.
  const projectBpm = Math.round(tempo) || 0;
  const followedBpm = useRef(saved?.projectBpm ?? 0);
  useEffect(() => {
    if (!projectBpm || followedBpm.current === projectBpm) return;
    followedBpm.current = projectBpm;
    setBpm(projectBpm);
  }, [projectBpm]);

  // Written on every change, never on the way out: signing out must stay erased.
  const openedAsRef = useRef<string | null>(null);
  useEffect(() => {
    const now = {
      kit: selectedKit, length: patternLength, rows: tracks, other: variationB, variation: patternVariation,
      bpm, projectBpm: followedBpm.current, swing, groove, humanize, masterVol, genre: selectedGenre,
    };
    // Following the project's tempo is not an edit, so an untouched starter pattern is never kept as yours.
    const made = packBeatLab({ ...now, bpm: 0, projectBpm: 0 });
    if (openedAsRef.current === null) { openedAsRef.current = made; return; }
    if (made === openedAsRef.current && bpm === followedBpm.current && !localStorage.getItem(BEAT_STORAGE_KEY)) return;
    try {
      localStorage.setItem(BEAT_STORAGE_KEY, packBeatLab(now));
    } catch { /* browser storage full */ }
  }, [selectedKit, patternLength, tracks, variationB, patternVariation, bpm, swing, groove, humanize, masterVol, selectedGenre]);

  const saveHistory = useCallback(() => {
    const copy = JSON.parse(JSON.stringify(tracks));
    setPast(h => [...h, copy].slice(-30));
    setFuture([]);
  }, [tracks]);

  /** A step in the history may have another kit's rows or another length. */
  const restoreRows = (rows: DrumTrack[]) => {
    const kit = KIT_ORDER.find((id) => DRUM_KITS[id].tracks.length === rows.length && DRUM_KITS[id].tracks.every((t, i) => t.name === rows[i].name));
    if (kit) setSelectedKit(kit);
    setPatternLength(rows[0]?.pattern.length ?? patternLength);
    setTracks(rows);
  };

  const undo = () => {
    const before = past[past.length - 1];
    if (!before) return;
    setPast(h => h.slice(0, -1));
    setFuture(h => [tracks, ...h]);
    restoreRows(before);
  };

  const redo = () => {
    const next = future[0];
    if (!next) return;
    setFuture(h => h.slice(1));
    setPast(h => [...h, tracks]);
    restoreRows(next);
  };

  const playSound = useCallback(async (id: string, vel: number, vol: number, when = 0, pan = 0, pitch = 0) => {
    const normalizedId = id.toLowerCase();
    const drumType = DRUM_ID_TO_TYPE[normalizedId] || 'snare';
    const kitKey = selectedKit.toLowerCase();
    const mixerChannel = professionalAudio.getChannels().find(ch => ch.id === 'drums' || ch.name.toLowerCase() === 'drums');

    if (!audioCtx.current) return;
    const ctx = audioCtx.current;
    if (ctx.state === 'suspended') await ctx.resume();

    // Try sample-based playback first (producer-grade Cymatics WAVs)
    const buffer = sampleBufferCache.get(soundFor(normalizedId, selectedKit) ?? '');
    if (buffer) {
      playSampleBuffer(ctx, buffer, (vel / 127) * (vol / 100) * (masterVol / 100), mixerChannel?.input || ctx.destination, when, pan, pitch);
      return;
    }
    // The built sounds below start the moment they are called.
    if (when > ctx.currentTime) await new Promise((r) => setTimeout(r, (when - ctx.currentTime) * 1000));

    // Fall back to realisticAudio synthesis if samples not loaded
    if (useRealisticDrums) {
      const baseVelocity = (vel / 127) * (vol / 100) * (masterVol / 100);
      await realisticAudio.playDrumSound(drumType, baseVelocity, kitKey, mixerChannel?.input);
      return;
    }
    const gain = ctx.createGain();
    gain.gain.value = (vel / 127) * (vol / 100) * (masterVol / 100);
    gain.connect(mixerChannel?.input || ctx.destination);
    
    // Simple synth fallback based on kit profiles
    const kitProfile = CLASSIC_KIT_PROFILES[kitKey] || CLASSIC_KIT_PROFILES.default;
    
    switch (drumType) {
      case 'kick': {
        const now = ctx.currentTime;
        
        // Body oscillator - deep sine
        const bodyOsc = ctx.createOscillator();
        bodyOsc.type = 'sine';
        bodyOsc.frequency.setValueAtTime(65, now);
        bodyOsc.frequency.exponentialRampToValueAtTime(35, now + 0.12);
        
        const bodyGain = ctx.createGain();
        bodyGain.gain.setValueAtTime(0.001, now);
        bodyGain.gain.linearRampToValueAtTime(0.9, now + 0.005);
        bodyGain.gain.exponentialRampToValueAtTime(0.5, now + 0.06);
        bodyGain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
        
        // Punch layer - adds attack definition
        const punchOsc = ctx.createOscillator();
        punchOsc.type = 'sine';
        punchOsc.frequency.setValueAtTime(150, now);
        punchOsc.frequency.exponentialRampToValueAtTime(50, now + 0.03);
        
        const punchGain = ctx.createGain();
        punchGain.gain.setValueAtTime(0.001, now);
        punchGain.gain.linearRampToValueAtTime(0.4, now + 0.003);
        punchGain.gain.exponentialRampToValueAtTime(0.001, now + 0.04);
        
        // Connect
        bodyOsc.connect(bodyGain);
        bodyGain.connect(gain);
        punchOsc.connect(punchGain);
        punchGain.connect(gain);
        
        bodyOsc.start(now);
        punchOsc.start(now);
        bodyOsc.stop(now + 0.4);
        punchOsc.stop(now + 0.05);
        break;
      }
      case 'snare':
      case 'clap': {
        const buf = ctx.createBuffer(1, ctx.sampleRate * 0.1, ctx.sampleRate);
        const d = buf.getChannelData(0);
        fillNoise(d, 2);
        const s = ctx.createBufferSource(); s.buffer = buf;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.6, ctx.currentTime);
        g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.1);
        s.connect(g); g.connect(gain); s.start(); s.stop(ctx.currentTime + 0.1);
        break;
      }
      case 'hihat': {
        const buf = ctx.createBuffer(1, ctx.sampleRate * 0.05, ctx.sampleRate);
        const d = buf.getChannelData(0);
        fillNoise(d, 3);
        const s = ctx.createBufferSource(); s.buffer = buf;
        const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 8000;
        s.connect(f); f.connect(gain); s.start(); s.stop(ctx.currentTime + 0.05);
        break;
      }
      case 'openhat': {
        const now = ctx.currentTime;
        const dur = 0.22;
        const buf = ctx.createBuffer(1, ctx.sampleRate * dur, ctx.sampleRate);
        const d = buf.getChannelData(0);
        fillNoise(d, 1.5);
        const s = ctx.createBufferSource(); s.buffer = buf;
        const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 7000;
        const peak = ctx.createBiquadFilter(); peak.type = 'peaking'; peak.frequency.value = 10000; peak.Q.value = 2; peak.gain.value = 4;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.5, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + dur);
        s.connect(hp); hp.connect(peak); peak.connect(g); g.connect(gain);
        s.start(now); s.stop(now + dur);
        break;
      }
      case 'ride': {
        const now = ctx.currentTime;
        const dur = 0.35;
        const buf = ctx.createBuffer(1, ctx.sampleRate * dur, ctx.sampleRate);
        const d = buf.getChannelData(0);
        fillNoise(d, 1.2);
        const s = ctx.createBufferSource(); s.buffer = buf;
        const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 5500; bp.Q.value = 1.2;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.4, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + dur);
        s.connect(bp); bp.connect(g); g.connect(gain);
        s.start(now); s.stop(now + dur);
        break;
      }
      case 'crash': {
        const now = ctx.currentTime;
        const dur = 0.6;
        const buf = ctx.createBuffer(1, ctx.sampleRate * dur, ctx.sampleRate);
        const d = buf.getChannelData(0);
        fillNoise(d, 0.8);
        const s = ctx.createBufferSource(); s.buffer = buf;
        const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 4000;
        const peak = ctx.createBiquadFilter(); peak.type = 'peaking'; peak.frequency.value = 8000; peak.Q.value = 0.8; peak.gain.value = 6;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.6, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + dur);
        s.connect(hp); hp.connect(peak); peak.connect(g); g.connect(gain);
        s.start(now); s.stop(now + dur);
        break;
      }
      case 'tom':
      case 'tom_hi':
      case 'tom_mid':
      case 'tom_lo': {
        const now = ctx.currentTime;
        const freqMap = { tom: 180, tom_hi: 220, tom_mid: 180, tom_lo: 130 };
        const startFreq = freqMap[drumType] ?? 180;
        const endFreq = startFreq * 0.5;
        const dur = 0.3;
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(startFreq, now);
        osc.frequency.exponentialRampToValueAtTime(endFreq, now + dur);
        const bodyGain = ctx.createGain();
        bodyGain.gain.setValueAtTime(0.001, now);
        bodyGain.gain.linearRampToValueAtTime(0.7, now + 0.004);
        bodyGain.gain.exponentialRampToValueAtTime(0.001, now + dur);
        const noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 0.03, ctx.sampleRate);
        const nd = noiseBuf.getChannelData(0);
        fillNoise(nd, 4);
        const ns = ctx.createBufferSource(); ns.buffer = noiseBuf;
        const nGain = ctx.createGain(); nGain.gain.value = 0.25;
        osc.connect(bodyGain); bodyGain.connect(gain);
        ns.connect(nGain); nGain.connect(gain);
        osc.start(now); osc.stop(now + dur);
        ns.start(now); ns.stop(now + 0.03);
        break;
      }
      case 'cowbell': {
        const now = ctx.currentTime;
        const dur = 0.18;
        const osc1 = ctx.createOscillator(); osc1.type = 'square'; osc1.frequency.value = 560;
        const osc2 = ctx.createOscillator(); osc2.type = 'square'; osc2.frequency.value = 845;
        const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 700; bp.Q.value = 3;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.5, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + dur);
        osc1.connect(bp); osc2.connect(bp); bp.connect(g); g.connect(gain);
        osc1.start(now); osc2.start(now);
        osc1.stop(now + dur); osc2.stop(now + dur);
        break;
      }
      case 'conga': {
        const now = ctx.currentTime;
        const dur = 0.28;
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(340, now);
        osc.frequency.exponentialRampToValueAtTime(160, now + dur);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, now);
        g.gain.linearRampToValueAtTime(0.6, now + 0.003);
        g.gain.exponentialRampToValueAtTime(0.001, now + dur);
        osc.connect(g); g.connect(gain);
        osc.start(now); osc.stop(now + dur);
        break;
      }
      case 'rim': {
        const now = ctx.currentTime;
        const dur = 0.04;
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(1800, now);
        osc.frequency.exponentialRampToValueAtTime(800, now + dur);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, now);
        g.gain.linearRampToValueAtTime(0.5, now + 0.001);
        g.gain.exponentialRampToValueAtTime(0.001, now + dur);
        const noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 0.015, ctx.sampleRate);
        const nd = noiseBuf.getChannelData(0);
        fillNoise(nd, 6);
        const ns = ctx.createBufferSource(); ns.buffer = noiseBuf;
        const nGain = ctx.createGain(); nGain.gain.value = 0.3;
        const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 2000;
        osc.connect(g); g.connect(gain);
        ns.connect(hp); hp.connect(nGain); nGain.connect(gain);
        osc.start(now); osc.stop(now + dur);
        ns.start(now); ns.stop(now + 0.015);
        break;
      }
      case 'perc':
      default: {
        const now = ctx.currentTime;
        const dur = 0.1;
        const buf = ctx.createBuffer(1, ctx.sampleRate * dur, ctx.sampleRate);
        const d = buf.getChannelData(0);
        fillNoise(d, 3);
        const s = ctx.createBufferSource(); s.buffer = buf;
        const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 6500; bp.Q.value = 1.5;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.45, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + dur);
        s.connect(bp); bp.connect(g); g.connect(gain);
        s.start(now); s.stop(now + dur);
        break;
      }
    }
  }, [masterVol, useRealisticDrums, selectedKit]);

  /** What the player reads: always the latest, so an edit never restarts the beat. */
  const liveRef = useRef({ tracks, patternLength, bpm, swing, groove, metronomeOn, metronomeVol, playSound });
  liveRef.current = { tracks, patternLength, bpm, swing, groove, metronomeOn, metronomeVol, playSound };

  // Hits are placed on the audio clock a little ahead of time, so a busy page
  // can delay the drawing but never the beat.
  useEffect(() => {
    const ctx = audioCtx.current;
    if (!isPlaying || !ctx) return;
    void ctx.resume();
    let step = 0;
    let at = ctx.currentTime + 0.06;
    const drawings = new Set<ReturnType<typeof setTimeout>>();
    const tick = () => {
      const live = liveRef.current;
      const stepSec = 60 / Math.max(20, live.bpm) / 4;
      if (at < ctx.currentTime) at = ctx.currentTime + 0.02; // the tab was asleep
      while (at < ctx.currentTime + 0.12) {
        const now = step % live.patternLength;
        for (const h of patternHits(live.tracks, now, { ...live, bpm: Math.max(20, live.bpm) })) {
          void live.playSound(h.row.id, h.velocity, h.row.volume, at + h.at * stepSec, h.row.pan, h.pitch);
        }
        if (live.metronomeOn && now % 4 === 0) playClick(ctx, at, now % 16 === 0, live.metronomeVol / 100);
        const drawing = setTimeout(() => { drawings.delete(drawing); setCurrentStep(now); }, Math.max(0, (at - ctx.currentTime) * 1000));
        drawings.add(drawing);
        step = now + 1;
        at += stepSec;
      }
    };
    tick();
    const timer = setInterval(tick, 25);
    return () => { clearInterval(timer); drawings.forEach(clearTimeout); };
  }, [isPlaying]);

  const toggleStep = (ti: number, si: number) => {
    saveHistory();
    setTracks(prev => {
      const copy = [...prev];
      copy[ti] = { ...copy[ti], pattern: [...copy[ti].pattern] };
      copy[ti].pattern[si] = { ...copy[ti].pattern[si], active: !copy[ti].pattern[si].active };
      if (copy[ti].pattern[si].active) playSound(copy[ti].id, 100, copy[ti].volume);
      return copy;
    });
    setSelectedStep({ t: ti, s: si });
  };

  const handleTapTempo = () => {
    const now = Date.now();
    const newTaps = tapTimes.length > 0 && now - tapTimes[tapTimes.length - 1] > 2000 ? [now] : [...tapTimes, now].slice(-8);
    setTapTimes(newTaps);
    setTapCount(newTaps.length);
    if (newTaps.length >= 2) {
      const intervals = [];
      for (let i = 1; i < newTaps.length; i++) intervals.push(newTaps[i] - newTaps[i - 1]);
      const avg = intervals.reduce((a, b) => a + b, 0) / intervals.length;
      setBpm(Math.round(60000 / avg));
    }
    if (tapTimeoutRef.current) clearTimeout(tapTimeoutRef.current);
    tapTimeoutRef.current = setTimeout(() => { setTapTimes([]); setTapCount(0); }, 2000);
  };

  const switchVariation = (v: 'A' | 'B') => {
    if (v === patternVariation) return;
    const current = JSON.parse(JSON.stringify(tracks));
    if (variationB) setTracks(variationB);
    setVariationB(current);
    setPatternVariation(v);
    toast({ title: `Variation ${v} Loaded` });
  };

  const applyRateLimitFallbackPattern = useCallback(() => {
    const genre = selectedGenre.toLowerCase();
    const fallbackPresetName =
      PRESETS[selectedGenre] ? selectedGenre
      : genre.includes('trap') ? 'Trap'
      : genre.includes('house') ? 'House'
      : genre.includes('techno') ? 'Techno'
      : genre.includes('dnb') || genre.includes('drum') ? 'D&B'
      : 'Hip-Hop';

    const preset = PRESETS[fallbackPresetName] || PRESETS['Hip-Hop'];
    if (!preset) return;

    saveHistory();
    setTracks(prev => prev.map(t => {
      const presetPattern = preset[t.id];
      if (!presetPattern) return t;
      return {
        ...t,
        pattern: t.pattern.map((step, i) => ({
          ...step,
          active: !!presetPattern[i % presetPattern.length],
        })),
      };
    }));

    toast({
      title: 'AI Rate Limited — Fallback Loaded',
      description: `Applied local ${fallbackPresetName} preset so you can keep producing.`,
    });
  }, [selectedGenre, saveHistory, toast]);

  // generateBeatMutation removed — AI beat generation moved to Astutely Create tab

  const changeKit = (id: string) => {
    saveHistory();
    setSelectedKit(id);
    // The beat stays; only the rows the new kit doesn't have go.
    const onto = (rows: DrumTrack[]) => initTracks(patternLength, id).map(row => {
      const same = rows.find(t => t.id === row.id);
      return same ? { ...same, name: row.name, color: row.color } : row;
    });
    setTracks(onto);
    setVariationB(b => b && onto(b));
    toast({ title: `${DRUM_KITS[id].name} Kit Loaded` });
  };

  const changeLength = (len: number) => {
    saveHistory();
    setPatternLength(len);
    const resize = (rows: DrumTrack[]) => rows.map(t => ({
      ...t, pattern: Array(len).fill(null).map((_, i) => t.pattern[i] || createEmptyStep())
    }));
    setTracks(resize);
    setVariationB(b => b && resize(b));
  };

  const randomize = () => {
    saveHistory();
    setTracks(prev => prev.map(t => ({
      ...t, pattern: t.pattern.map(() => ({ ...createEmptyStep(), active: Math.random() < 0.25 }))
    })));
    toast({ title: 'Pattern Entropy Randomized' });
  };

  const clearAll = () => { saveHistory(); setTracks(initTracks(patternLength, selectedKit)); toast({ title: 'Pattern Reset' }); };

  const copyTrackPattern = (i: number) => { setCopiedTrack([...tracks[i].pattern]); toast({ title: 'Pattern Copied to Clipboard' }); };
  const pasteTrackPattern = (i: number) => {
    if (!copiedTrack) return;
    saveHistory();
    setTracks(prev => {
      const copy = [...prev];
      copy[i] = { ...copy[i], pattern: copiedTrack.slice(0, patternLength).map(s => ({...s})) };
      return copy;
    });
    toast({ title: 'Pattern Injected from Clipboard' });
  };

  const applyHumanize = () => {
    if (humanize === 0) return;
    saveHistory();
    setTracks(prev => prev.map(t => ({
      ...t, pattern: t.pattern.map(s => ({ ...s, velocity: s.active ? Math.max(1, Math.min(127, s.velocity + (Math.random() - 0.5) * humanize)) : s.velocity }))
    })));
    toast({ title: `Humanize Injection: ${humanize}%` });
  };

  const applyAccentPattern = () => {
    saveHistory();
    setTracks(prev => prev.map(t => ({
      ...t, pattern: t.pattern.map((s, i) => ({ ...s, velocity: s.active && i % 4 === 0 ? Math.min(127, s.velocity + 20) : s.velocity }))
    })));
    toast({ title: 'Downbeat Accents Synthesized' });
  };

  const loadPreset = (presetName: string) => {
    const preset = PRESETS[presetName];
    if (!preset) return;
    saveHistory();
    setTracks(prev => prev.map(t => {
      const presetPattern = preset[t.id];
      if (!presetPattern) return t;
      const boolPattern = presetToPattern(presetPattern);
      const velPattern = presetToVelocities(presetPattern);
      return {
        ...t,
        pattern: t.pattern.map((step, i) => ({
          ...step,
          active: boolPattern[i % boolPattern.length] ?? false,
          velocity: velPattern[i % velPattern.length] || step.velocity,
        }))
      };
    }));
    toast({ title: `${presetName} Preset Loaded` });
  };

  const generateFill = () => {
    saveHistory();
    const fillStart = Math.max(0, patternLength - 4);
    setTracks(prev => prev.map(t => ({
      ...t,
      pattern: t.pattern.map((step, i) => {
        if (i < fillStart) return step;
        // Generate fill pattern - more hits towards the end
        const fillIntensity = (i - fillStart) / 4;
        const shouldHit = Math.random() < (0.3 + fillIntensity * 0.5);
        return {
          ...step,
          active: shouldHit,
          velocity: shouldHit ? Math.floor(80 + Math.random() * 47) : step.velocity
        };
      })
    })));
    toast({ title: 'Drum Fill Generated' });
  };

  const exportBeatAsAudio = async () => {
    toast({ title: '🎬 Rendering Audio Signal...', description: 'Rendering with samples...' });
    
    try {
      const sampleRate = 44100;
      const secondsPerStep = 60 / bpm / 4;
      const totalDuration = patternLength * secondsPerStep + 1; // +1s for tail
      
      const offlineCtx = new OfflineAudioContext(2, Math.ceil(totalDuration * sampleRate), sampleRate);
      
      for (let stepIdx = 0; stepIdx < patternLength; stepIdx++) {
        for (const h of patternHits(tracks, stepIdx, { bpm, swing, groove })) {
          const time = (stepIdx + h.at) * secondsPerStep;
          const level = (h.velocity / 127) * (h.row.volume / 100) * (masterVol / 100);
          const sample = sampleBufferCache.get(soundFor(h.row.id, selectedKit) ?? '');
          if (sample) playSampleBuffer(offlineCtx, sample, level, offlineCtx.destination, time, h.row.pan, h.pitch);
          else renderOfflineDrum(offlineCtx, DRUM_ID_TO_TYPE[h.row.id.toLowerCase()] || 'snare', time, level);
        }
      }

      const renderedBuffer = await offlineCtx.startRendering();
      const wavBlob = audioBufferToWav(renderedBuffer);
      
      const url = URL.createObjectURL(wavBlob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `CodedSwitch_Beat_${selectedGenre}_${bpm}BPM.wav`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      
      toast({ title: '✅ Signal Export Complete', description: 'WAV file ready for production' });
    } catch (error) {
      console.error('Export failed:', error);
      toast({ title: '❌ Export Failed', description: 'Neural rendering pipeline error', variant: 'destructive' });
    }
  };
  

  // Helper for offline drum synthesis (fallback when samples not available)
  const renderOfflineDrum = (ctx: OfflineAudioContext, type: DrumEngineType, time: number, gainValue: number) => {
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(gainValue, time);
    gain.connect(ctx.destination);
    
    switch (type) {
      case 'kick': {
        const bodyOsc = ctx.createOscillator();
        bodyOsc.type = 'sine';
        bodyOsc.frequency.setValueAtTime(65, time);
        bodyOsc.frequency.exponentialRampToValueAtTime(35, time + 0.12);
        const bodyGain = ctx.createGain();
        bodyGain.gain.setValueAtTime(0.001, time);
        bodyGain.gain.linearRampToValueAtTime(0.9, time + 0.005);
        bodyGain.gain.exponentialRampToValueAtTime(0.001, time + 0.35);
        const punchOsc = ctx.createOscillator();
        punchOsc.type = 'sine';
        punchOsc.frequency.setValueAtTime(150, time);
        punchOsc.frequency.exponentialRampToValueAtTime(50, time + 0.03);
        const punchGain = ctx.createGain();
        punchGain.gain.setValueAtTime(0.001, time);
        punchGain.gain.linearRampToValueAtTime(0.4, time + 0.003);
        punchGain.gain.exponentialRampToValueAtTime(0.001, time + 0.04);
        bodyOsc.connect(bodyGain); bodyGain.connect(gain);
        punchOsc.connect(punchGain); punchGain.connect(gain);
        bodyOsc.start(time); punchOsc.start(time);
        bodyOsc.stop(time + 0.4); punchOsc.stop(time + 0.05);
        break;
      }
      case 'snare':
      case 'clap': {
        const buf = ctx.createBuffer(1, ctx.sampleRate * 0.1, ctx.sampleRate);
        const d = buf.getChannelData(0);
        fillNoise(d, 2);
        const s = ctx.createBufferSource(); s.buffer = buf;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.6, time);
        g.gain.exponentialRampToValueAtTime(0.001, time + 0.1);
        s.connect(g); g.connect(gain); s.start(time); s.stop(time + 0.1);
        break;
      }
      case 'hihat': {
        const dur = 0.05;
        const buf = ctx.createBuffer(1, ctx.sampleRate * dur, ctx.sampleRate);
        const d = buf.getChannelData(0);
        fillNoise(d, 3);
        const s = ctx.createBufferSource(); s.buffer = buf;
        const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 8000;
        s.connect(f); f.connect(gain); s.start(time); s.stop(time + dur);
        break;
      }
      case 'openhat': {
        const dur = 0.22;
        const buf = ctx.createBuffer(1, ctx.sampleRate * dur, ctx.sampleRate);
        const d = buf.getChannelData(0);
        fillNoise(d, 1.5);
        const s = ctx.createBufferSource(); s.buffer = buf;
        const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 7000;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.5, time);
        g.gain.exponentialRampToValueAtTime(0.001, time + dur);
        s.connect(hp); hp.connect(g); g.connect(gain);
        s.start(time); s.stop(time + dur);
        break;
      }
      case 'tom':
      case 'tom_hi':
      case 'tom_mid':
      case 'tom_lo': {
        const freqMap: Record<string, number> = { tom: 180, tom_hi: 220, tom_mid: 180, tom_lo: 130 };
        const startFreq = freqMap[type] ?? 180;
        const dur = 0.3;
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(startFreq, time);
        osc.frequency.exponentialRampToValueAtTime(startFreq * 0.5, time + dur);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, time);
        g.gain.linearRampToValueAtTime(0.7, time + 0.004);
        g.gain.exponentialRampToValueAtTime(0.001, time + dur);
        osc.connect(g); g.connect(gain);
        osc.start(time); osc.stop(time + dur);
        break;
      }
      case 'cowbell': {
        const dur = 0.18;
        const osc1 = ctx.createOscillator(); osc1.type = 'square'; osc1.frequency.value = 560;
        const osc2 = ctx.createOscillator(); osc2.type = 'square'; osc2.frequency.value = 845;
        const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 700; bp.Q.value = 3;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.5, time);
        g.gain.exponentialRampToValueAtTime(0.001, time + dur);
        osc1.connect(bp); osc2.connect(bp); bp.connect(g); g.connect(gain);
        osc1.start(time); osc2.start(time);
        osc1.stop(time + dur); osc2.stop(time + dur);
        break;
      }
      case 'conga': {
        const dur = 0.28;
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(340, time);
        osc.frequency.exponentialRampToValueAtTime(160, time + dur);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, time);
        g.gain.linearRampToValueAtTime(0.6, time + 0.003);
        g.gain.exponentialRampToValueAtTime(0.001, time + dur);
        osc.connect(g); g.connect(gain);
        osc.start(time); osc.stop(time + dur);
        break;
      }
      case 'rim': {
        const dur = 0.04;
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(1800, time);
        osc.frequency.exponentialRampToValueAtTime(800, time + dur);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, time);
        g.gain.linearRampToValueAtTime(0.5, time + 0.001);
        g.gain.exponentialRampToValueAtTime(0.001, time + dur);
        osc.connect(g); g.connect(gain);
        osc.start(time); osc.stop(time + dur);
        break;
      }
      case 'crash':
      case 'ride': {
        const dur = type === 'crash' ? 0.6 : 0.35;
        const buf = ctx.createBuffer(1, ctx.sampleRate * dur, ctx.sampleRate);
        const d = buf.getChannelData(0);
        fillNoise(d, type === 'crash' ? 0.8 : 1.2);
        const s = ctx.createBufferSource(); s.buffer = buf;
        const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = type === 'crash' ? 4000 : 5500;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.5, time);
        g.gain.exponentialRampToValueAtTime(0.001, time + dur);
        s.connect(hp); hp.connect(g); g.connect(gain);
        s.start(time); s.stop(time + dur);
        break;
      }
      case 'perc':
      default: {
        const dur = 0.1;
        const buf = ctx.createBuffer(1, ctx.sampleRate * dur, ctx.sampleRate);
        const d = buf.getChannelData(0);
        fillNoise(d, 3);
        const s = ctx.createBufferSource(); s.buffer = buf;
        const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 6500; bp.Q.value = 1.5;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.45, time);
        g.gain.exponentialRampToValueAtTime(0.001, time + dur);
        s.connect(bp); bp.connect(g); g.connect(gain);
        s.start(time); s.stop(time + dur);
        break;
      }
    }
  };

  // Pads: learn one, or play it. A hit is an event, so two at once both sound.
  playPadRef.current = (note, velocity) => {
    if (!isActive) return;
    if (midiLearnMode && midiLearnTarget) {
      setMidiDrumMapping(prev => ({ ...prev, [note]: midiLearnTarget }));
      setMidiLearnMode(false);
      setMidiLearnTarget(null);
      toast({ title: 'MIDI Command Captured', description: `${MIDI_NOTE_NAMES[note]} mapped to ${midiLearnTarget}` });
      return;
    }
    const drumId = midiLearnMode ? undefined : midiDrumMapping[note];
    if (drumId) playSound(drumId, velocity, tracks.find(t => t.id === drumId)?.volume ?? 80);
  };

  return (
    <Card className="bg-white/5 border-white/10 backdrop-blur-xl rounded-3xl relative overflow-hidden shadow-2xl group p-6">
      <div className="absolute inset-0 bg-gradient-to-br from-purple-500/5 via-blue-500/5 to-emerald-500/5 pointer-events-none" />
      
      {/* Header Section */}
      <div className="flex flex-col md:flex-row items-center justify-between mb-8 gap-4 relative z-10 border-b border-white/5 pb-6">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 bg-gradient-to-br from-purple-600 to-blue-600 rounded-xl flex items-center justify-center shadow-[0_0_20px_rgba(168,85,247,0.3)] border border-white/20">
            <Drum className="text-white h-6 w-6 drop-shadow-[0_0_8px_white]" />
          </div>
          <div>
            <h2 className="text-2xl font-black font-heading text-transparent bg-clip-text bg-gradient-to-r from-purple-400 to-blue-400 uppercase tracking-tighter drop-shadow-[0_0_10px_rgba(168,85,247,0.5)]">
              Pro Beat Maker
            </h2>
            <div className="flex items-center gap-2 mt-1">
              <Badge variant="outline" className="bg-purple-500/10 text-purple-400 border-purple-500/30 text-[10px] font-black tracking-widest uppercase px-2 py-0">{bpm} BPM</Badge>
              <Badge variant="outline" className="bg-blue-500/10 text-blue-400 border-blue-500/30 text-[10px] font-black tracking-widest uppercase px-2 py-0">Step {currentStep + 1}/{patternLength}</Badge>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex p-1 bg-black/40 rounded-xl border border-white/10 shadow-inner">
            <Button size="sm" variant="ghost" onClick={() => switchVariation('A')} className={`h-8 w-10 rounded-lg font-black text-xs transition-all ${patternVariation === 'A' ? 'bg-blue-500/20 text-blue-400 border border-blue-500/30' : 'text-white/20 hover:text-white'}`}>A</Button>
            <Button size="sm" variant="ghost" onClick={() => switchVariation('B')} className={`h-8 w-10 rounded-lg font-black text-xs transition-all ${patternVariation === 'B' ? 'bg-purple-500/20 text-purple-400 border border-purple-500/30' : 'text-white/20 hover:text-white'}`}>B</Button>
          </div>
        </div>
      </div>

      {/* Main Controls Console */}
      <div className="flex flex-wrap items-center gap-3 mb-6 relative z-10 bg-white/5 p-4 rounded-2xl border border-white/5 shadow-xl">
        <Button onClick={() => { setIsPlaying(!isPlaying); if (isPlaying) setCurrentStep(0); }} className={`h-12 px-6 rounded-xl font-black uppercase text-xs tracking-widest transition-all border-2 ${isPlaying ? 'bg-red-500/10 border-red-500/50 text-red-400 animate-pulse' : 'bg-green-500/10 border-green-500/50 text-green-400 hover:bg-green-500/20'}`}>
          {isPlaying ? <Square className="w-4 h-4 mr-2 fill-current" /> : <Play className="w-4 h-4 mr-2 fill-current" />} {isPlaying ? 'Stop' : 'Play'}
        </Button>
        
        <div className="flex items-center gap-2 bg-black/20 p-1.5 rounded-xl border border-white/5">
          <Button variant="ghost" onClick={() => setMetronomeOn(!metronomeOn)} className={`h-9 px-4 rounded-lg font-black uppercase text-[10px] tracking-widest transition-all ${metronomeOn ? 'bg-amber-500/20 text-amber-400 border border-amber-500/30' : 'text-white/40'}`}><Timer className="w-4 h-4 mr-2" />Click</Button>
          {metronomeOn && <Slider aria-label="Metronome volume" value={[metronomeVol]} onValueChange={v => setMetronomeVol(v[0])} max={100} className="w-20 px-2" />}
        </div>
        
        <Button variant="outline" onClick={handleTapTempo} className="h-12 px-5 bg-white/5 border-white/10 text-white/60 hover:bg-blue-500/20 hover:text-blue-400 rounded-xl font-black uppercase text-[10px] tracking-widest relative">
          <Zap className="w-4 h-4 mr-2" />Tap {tapCount > 0 && <span className="absolute -top-2 -right-2 bg-blue-500 text-white text-[10px] font-black rounded-full w-5 h-5 flex items-center justify-center border-2 border-gray-900 shadow-lg">{tapCount}</span>}
        </Button>
        
        <Select value={selectedKit} onValueChange={changeKit}>
          <SelectTrigger className="h-12 w-44 bg-black/20 border-white/10 rounded-xl font-bold text-xs"><Disc className="w-4 h-4 mr-2 text-purple-400" /><SelectValue /></SelectTrigger>
          <SelectContent className="bg-gray-900/95 border-white/10 backdrop-blur-2xl rounded-xl">
            {Object.entries(DRUM_KITS).map(([id, kit]) => (
              <SelectItem key={id} value={id} className="focus:bg-purple-500/20 py-2"><div className="flex flex-col"><span className="font-bold">{kit.name}</span><span className="text-[9px] text-white/30 uppercase tracking-tighter mt-0.5">{kit.description}</span></div></SelectItem>
            ))}
          </SelectContent>
        </Select>
        
        {/* AI Beat Generation moved to Astutely Create tab */}
        <div className="flex items-center gap-2 ml-auto">
          <Select value={selectedGenre} onValueChange={setSelectedGenre}>
            <SelectTrigger className="h-12 w-32 bg-black/20 border-white/10 rounded-xl font-bold text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="bg-gray-900/95 border-white/10 backdrop-blur-2xl rounded-xl">
              {Object.keys(PRESETS).map(g => (
                <SelectItem key={g} value={g} className="focus:bg-blue-500/20">{g}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 mb-6 relative z-10 bg-white/5 p-4 rounded-2xl border border-white/5 shadow-xl">
        <div className="flex items-center gap-2 bg-black/20 p-1.5 rounded-xl border border-white/5">
          <span className="text-[9px] font-black text-white/30 uppercase tracking-widest ml-2">Seq Length</span>
          <Select value={String(patternLength)} onValueChange={v => changeLength(Number(v))}>
            <SelectTrigger className="h-10 w-28 bg-white/5 border-white/10 rounded-xl font-bold text-xs px-4">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="bg-gray-900/95 border-white/10 backdrop-blur-2xl rounded-xl">
              {[8, 16, 32, 64].map(n => (
                <SelectItem key={n} value={String(n)} className="text-xs font-medium focus:bg-blue-500/20">{n} Steps</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="h-6 w-px bg-white/10 mx-1" />

        <Button variant="ghost" onClick={randomize} className="h-10 bg-white/5 border border-white/10 text-white/60 hover:bg-emerald-500/10 hover:text-emerald-400 rounded-xl font-black uppercase text-[10px] tracking-widest px-4"><Shuffle className="w-4 h-4 mr-2" />Random</Button>
        <Button variant="ghost" onClick={clearAll} className="h-10 bg-white/5 border border-white/10 text-white/60 hover:bg-red-500/10 hover:text-red-400 rounded-xl font-black uppercase text-[10px] tracking-widest px-4"><RotateCcw className="w-4 h-4 mr-2" />Clear</Button>
        
        <div className="flex gap-1.5 ml-1">
          <Button variant="ghost" onClick={undo} disabled={past.length === 0} aria-label="Undo" className="h-10 w-10 p-0 bg-white/5 border border-white/10 text-white/40 hover:text-white rounded-xl disabled:opacity-20 transition-all"><Undo2 className="w-4 h-4" /></Button>
          <Button variant="ghost" onClick={redo} disabled={future.length === 0} aria-label="Redo" className="h-10 w-10 p-0 bg-white/5 border border-white/10 text-white/40 hover:text-white rounded-xl disabled:opacity-20 transition-all"><Redo2 className="w-4 h-4" /></Button>
        </div>
        
        <Button variant="ghost" onClick={() => generateFill()} title="Generate drum fill (F)" className="h-10 bg-white/5 border border-white/10 text-white/60 hover:bg-blue-500/10 hover:text-blue-400 rounded-xl font-black uppercase text-[10px] tracking-widest px-4">🥁 Fill</Button>
        <Button variant="ghost" onClick={applyAccentPattern} title="Emphasize beats 2 & 4" className="h-10 bg-white/5 border border-white/10 text-white/60 hover:bg-purple-500/10 hover:text-purple-400 rounded-xl font-black uppercase text-[10px] tracking-widest px-4">🎯 Accent</Button>
        
        <div className="h-6 w-px bg-white/10 mx-1" />

        <Button variant="ghost" onClick={exportBeatAsAudio} className="h-10 bg-green-500/10 border border-green-500/30 text-green-400 hover:bg-green-500/20 rounded-xl font-black uppercase text-[10px] tracking-widest px-5 shadow-sm">📥 Export WAV</Button>
        
        <div className="flex items-center gap-3 bg-black/20 p-1.5 rounded-xl border border-white/5 ml-auto">
          <span className="text-[9px] font-black text-white/30 uppercase tracking-widest ml-2">Humanize</span>
          <Slider aria-label="Humanize" value={[humanize]} onValueChange={v => setHumanize(v[0])} max={100} className="w-20 px-2" />
          <Button variant="ghost" size="sm" onClick={applyHumanize} disabled={humanize === 0} className="h-7 bg-white/5 border border-white/10 text-white/40 hover:text-white rounded-lg text-[9px] font-black uppercase px-3">Inject</Button>
        </div>
      </div>

      {/* Global Processing Lane */}
      <div className="flex flex-wrap items-center gap-8 mb-8 p-5 bg-black/40 rounded-3xl border border-white/10 shadow-2xl relative z-10">
        <div className="flex items-center gap-4">
          <AstutelyKnob
            label="Master Gain"
            value={masterVol}
            onValueChange={setMasterVol}
            min={0}
            max={100}
            step={1}
            tone="cyan"
            size={56}
          />
          <AstutelyMeter value={masterVol} tone="cyan" className="h-14" />
          <AstutelyFader
            label="Master Trim"
            value={masterVol}
            onValueChange={setMasterVol}
            min={0}
            max={100}
            step={1}
            tone="cyan"
            className="min-w-[240px]"
            sliderClassName="w-40"
          />
        </div>
        <div className="h-12 w-px bg-white/10" />
        <div className="flex flex-col gap-2 flex-1 min-w-[200px]"><div className="flex justify-between items-center"><span className="text-[10px] font-black text-cyan-300/60 uppercase tracking-widest">Temporal Swing</span><span className="text-xs font-black text-cyan-400">{swing}%</span></div><Slider aria-label="Swing" value={[swing]} onValueChange={v => setSwing(v[0])} max={100} className="w-full" /></div>
        <div className="h-12 w-px bg-white/10" />
        <div className="flex flex-col gap-2 flex-1 min-w-[200px]"><div className="flex justify-between items-center"><span className="text-[10px] font-black text-pink-300/60 uppercase tracking-widest">Backbeat Groove</span><span className="text-xs font-black text-pink-400">{groove}%</span></div><Slider aria-label="Groove" value={[groove]} onValueChange={v => setGroove(v[0])} max={100} className="w-full" /></div>
        <div className="h-12 w-px bg-white/10" />
        <div className="flex flex-col gap-2"><span className="text-[10px] font-black text-emerald-300/60 uppercase tracking-widest">Global Tempo</span><div className="flex items-center gap-2 bg-black/40 rounded-xl border border-white/10 p-1.5"><input type="number" value={bpm} onChange={e => setBpm(Number(e.target.value))} className="w-14 bg-transparent border-none text-center font-black text-emerald-400 text-sm focus:ring-0 focus:outline-none" min={40} max={240} /><span className="text-[8px] font-black text-white/20 uppercase tracking-tighter mr-1">BPM</span></div></div>
        <div className="h-12 w-px bg-white/10" />
        <Button variant="ghost" onClick={() => setShowMidiMappingPanel(prev => !prev)} className={`h-12 px-5 rounded-2xl font-black uppercase text-[10px] tracking-widest transition-all border-2 ${showMidiMappingPanel ? 'bg-blue-500/20 border-blue-500/50 text-blue-400 shadow-[0_0_15px_rgba(59,130,246,0.3)]' : 'bg-white/5 border-white/10 text-white/40 hover:text-white'}`}><Music className="w-4 h-4 mr-2" />MIDI Interface</Button>
      </div>

      {/* MIDI Interface Panel */}
      {showMidiMappingPanel && (
        <div className="mb-8 p-5 bg-black/60 backdrop-blur-2xl rounded-3xl border border-blue-500/30 shadow-2xl relative z-10 animate-in zoom-in-95 duration-200">
          <div className="flex items-center justify-between mb-6">
            <div className="flex items-center gap-3">
              <h3 className="text-sm font-black text-white uppercase tracking-[0.2em]">MIDI Interface</h3>
              <div className={`px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-widest ${midiConnected ? 'bg-green-500/20 text-green-400 border border-green-500/50' : 'bg-red-500/20 text-red-400 border border-red-500/50'}`}>
                {midiConnected ? '● Connected' : '○ Disconnected'}
              </div>
            </div>
            <Button variant="ghost" onClick={() => setShowMidiMappingPanel(false)} className="h-8 w-8 p-0 text-white/20 hover:text-white bg-white/5 rounded-lg border border-white/10"><X className="w-4 h-4" /></Button>
          </div>
          
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* MIDI Learn Section */}
            <div className="space-y-4">
              <h4 className="text-[10px] font-black text-blue-300/60 uppercase tracking-widest">MIDI Learn Mode</h4>
              <p className="text-[10px] text-white/40">Click a drum below, then press a key on your MIDI controller to map it.</p>
              <div className="grid grid-cols-4 gap-2">
                {tracks.map(track => (
                  <Button
                    key={track.id}
                    onClick={() => {
                      setMidiLearnMode(true);
                      setMidiLearnTarget(track.id);
                      toast({ title: 'MIDI Learn Active', description: `Press a key to map to ${track.name}` });
                    }}
                    className={`h-12 rounded-xl font-black uppercase text-[8px] tracking-widest transition-all border-2 ${
                      midiLearnMode && midiLearnTarget === track.id 
                        ? 'bg-blue-500/30 border-blue-500 text-blue-300 animate-pulse' 
                        : 'bg-white/5 border-white/10 text-white/60 hover:text-white hover:border-white/30'
                    }`}
                  >
                    <div className={`w-2 h-2 rounded-full ${track.color} mr-2`} />
                    {track.name}
                  </Button>
                ))}
              </div>
              {midiLearnMode && (
                <Button 
                  onClick={() => { setMidiLearnMode(false); setMidiLearnTarget(null); }}
                  className="w-full h-10 bg-red-500/20 border border-red-500/50 text-red-400 rounded-xl font-black uppercase text-[10px]"
                >
                  Cancel Learn Mode
                </Button>
              )}
            </div>
            
            {/* Current Mappings */}
            <div className="space-y-4">
              <h4 className="text-[10px] font-black text-purple-300/60 uppercase tracking-widest">Current Mappings</h4>
              <div className="space-y-2 max-h-48 overflow-y-auto custom-scrollbar">
                {Object.entries(midiDrumMapping).slice(0, 12).map(([noteNum, drumId]) => {
                  const track = tracks.find(t => t.id === drumId);
                  if (!track) return null;
                  return (
                    <div key={noteNum} className="flex items-center justify-between p-2 bg-white/5 rounded-lg border border-white/10">
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] font-black text-cyan-400 bg-cyan-500/20 px-2 py-0.5 rounded">{MIDI_NOTE_NAMES[Number(noteNum)]}</span>
                        <span className="text-[10px] text-white/40">→</span>
                        <div className={`w-2 h-2 rounded-full ${track.color}`} />
                        <span className="text-[10px] font-black text-white/80">{track.name}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
          
          {/* Active Notes Display */}
          {activeNotes.size > 0 && (
            <div className="mt-4 pt-4 border-t border-white/10">
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-black text-green-300/60 uppercase tracking-widest">Active Notes:</span>
                <div className="flex gap-1 flex-wrap">
                  {Array.from(activeNotes).map(note => (
                    <span key={note} className="px-2 py-0.5 bg-green-500/20 text-green-400 text-[10px] font-black rounded border border-green-500/50">
                      {MIDI_NOTE_NAMES[note]}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Selected Step Editor Popup */}
      {selectedStep && (
        <div className="mb-8 p-5 bg-black/60 backdrop-blur-2xl rounded-3xl border border-white/10 shadow-2xl relative z-10 animate-in zoom-in-95 duration-200">
          <div className="flex items-center justify-between mb-6">
            <h3 className="text-sm font-black text-white uppercase tracking-[0.2em]">Step Unit Parameters: {tracks[selectedStep.t].name}</h3>
            <Button variant="ghost" onClick={() => setSelectedStep(null)} className="h-8 w-8 p-0 text-white/20 hover:text-white bg-white/5 rounded-lg border border-white/10"><X className="w-4 h-4" /></Button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-8">
            <div className="space-y-3"><span className="text-[10px] font-black text-blue-300/60 uppercase tracking-widest">Velocity</span><Slider aria-label="Step velocity" value={[tracks[selectedStep.t].pattern[selectedStep.s].velocity]} onValueChange={v => setTracks(prev => { const c = JSON.parse(JSON.stringify(prev)); c[selectedStep.t].pattern[selectedStep.s].velocity = v[0]; return c; })} max={127} className="py-2" /></div>
            <div className="space-y-3"><span className="text-[10px] font-black text-purple-300/60 uppercase tracking-widest">Probability</span><Slider aria-label="Step probability" value={[tracks[selectedStep.t].pattern[selectedStep.s].probability]} onValueChange={v => setTracks(prev => { const c = JSON.parse(JSON.stringify(prev)); c[selectedStep.t].pattern[selectedStep.s].probability = v[0]; return c; })} max={100} className="py-2" /></div>
            <div className="space-y-3"><span className="text-[10px] font-black text-orange-300/60 uppercase tracking-widest mb-1">Flam Unit</span><Button className={`w-full h-10 rounded-xl font-black uppercase text-[10px] tracking-widest border-2 ${tracks[selectedStep.t].pattern[selectedStep.s].flam ? 'bg-orange-500/20 border-orange-500/50 text-orange-400' : 'bg-white/5 border-white/10 text-white/20'}`} onClick={() => setTracks(prev => { const c = JSON.parse(JSON.stringify(prev)); c[selectedStep.t].pattern[selectedStep.s].flam = !c[selectedStep.t].pattern[selectedStep.s].flam; return c; })}>{tracks[selectedStep.t].pattern[selectedStep.s].flam ? 'ACTIVE' : 'BYPASS'}</Button></div>
            <div className="space-y-3"><span className="text-[10px] font-black text-cyan-300/60 uppercase tracking-widest">Burst Roll</span><Select value={String(tracks[selectedStep.t].pattern[selectedStep.s].roll)} onValueChange={v => setTracks(prev => { const c = JSON.parse(JSON.stringify(prev)); c[selectedStep.t].pattern[selectedStep.s].roll = Number(v); return c; })}><SelectTrigger className="h-10 bg-white/5 border-white/10 rounded-xl font-black text-[10px] px-4"><SelectValue /></SelectTrigger><SelectContent className="bg-gray-900/95 border-white/10 backdrop-blur-2xl rounded-xl"><SelectItem value="0">LINEAR</SelectItem><SelectItem value="2">2X</SelectItem><SelectItem value="3">3X</SelectItem><SelectItem value="4">4X</SelectItem></SelectContent></Select></div>
            <div className="space-y-3"><span className="text-[10px] font-black text-emerald-300/60 uppercase tracking-widest">Shift Pitch</span><Slider aria-label="Step pitch" value={[tracks[selectedStep.t].pattern[selectedStep.s].pitch + 12]} onValueChange={v => setTracks(prev => { const c = JSON.parse(JSON.stringify(prev)); c[selectedStep.t].pattern[selectedStep.s].pitch = v[0] - 12; return c; })} max={24} className="py-2" /></div>
          </div>
        </div>
      )}

      {/* Sequencer Grid Area */}
      <div className="space-y-2 overflow-x-auto pb-6 custom-scrollbar relative z-10">
        {tracks.map((track, ti) => (
          <div key={track.id} className="flex items-center gap-3 min-w-max p-1 group/row">
            <div className="flex items-center gap-3 w-64 flex-shrink-0 bg-white/5 p-2 rounded-xl border border-white/5 group-hover/row:bg-white/10 transition-all">
              <div className={`w-3 h-10 rounded-full ${track.color} shadow-[0_0_15px_currentColor] opacity-60 group-hover/row:opacity-100 transition-opacity`} />
              <div className="flex flex-col flex-1 min-w-0">
                <span className="text-[10px] font-black text-white uppercase tracking-tight truncate">{track.name}</span>
                <div className="flex items-center gap-2 mt-1"><span className="text-[8px] font-black text-white/20 uppercase tracking-tighter">Pan</span><Slider aria-label={`${track.name} pan`} value={[track.pan + 50]} onValueChange={v => setTracks(p => { const c = [...p]; c[ti] = {...c[ti], pan: v[0] - 50}; return c; })} max={100} className="w-16 h-1" /></div>
              </div>
              <div className="flex gap-1">
                <Button size="sm" variant="ghost" onClick={() => { const c = [...tracks]; c[ti] = {...c[ti], muted: !c[ti].muted}; setTracks(c); }} className={`h-8 w-8 p-0 rounded-lg font-black text-[9px] transition-all border ${track.muted ? 'bg-red-500/20 border-red-500/50 text-red-400' : 'bg-white/5 border-white/5 text-white/20'}`}>M</Button>
                <Button size="sm" variant="ghost" onClick={() => { const c = [...tracks]; c[ti] = {...c[ti], solo: !c[ti].solo}; setTracks(c); }} className={`h-8 w-8 p-0 rounded-lg font-black text-[9px] transition-all border ${track.solo ? 'bg-amber-500/20 border-amber-500/50 text-amber-400 shadow-[0_0_10px_rgba(245,158,11,0.2)]' : 'bg-white/5 border-white/5 text-white/20'}`}>S</Button>
              </div>
              <div className="flex flex-col gap-1"><span className="text-[8px] font-black text-white/20 uppercase text-center">Gain</span><Slider aria-label={`${track.name} volume`} value={[track.volume]} onValueChange={v => setTracks(p => { const c = [...p]; c[ti] = {...c[ti], volume: v[0]}; return c; })} max={100} className="w-12 h-1" /></div>
            </div>
            <div className="flex gap-1 p-1 bg-black/20 rounded-xl border border-white/5">
              {track.pattern.map((step, si) => {
                const isPlayingStep = currentStep === si && isPlaying;
                return (
                  <div key={si} onClick={() => toggleStep(ti, si)} onContextMenu={(e) => { e.preventDefault(); setSelectedStep({ t: ti, s: si }); }}
                    className={`w-10 h-10 rounded-lg cursor-pointer transition-all duration-100 flex items-center justify-center relative group/step ${step.active ? `${track.color} border-white/20` : si % 4 === 0 ? 'bg-white/10 border-white/10' : 'bg-white/5 border-transparent'} ${selectedStep?.t === ti && selectedStep?.s === si ? 'ring-2 ring-white scale-110 z-10' : 'hover:scale-105'} ${isPlayingStep ? 'brightness-150 shadow-[0_0_20px_white]' : ''} border`}>
                    {step.active && <div className="w-2 h-2 rounded-full bg-white shadow-[0_0_8px_white]" />}
                    {step.flam && <div className="absolute top-0.5 right-0.5 w-1.5 h-1.5 rounded-full bg-orange-400 shadow-[0_0_5px_rgba(251,146,60,0.8)]" />}
                    {step.roll > 0 && <div className="absolute bottom-2 right-0.5 text-[6px] font-black text-white/60">x{step.roll}</div>}
                    {/* Velocity bar */}
                    {step.active && (
                      <div className="absolute bottom-0 left-0.5 right-0.5 h-[3px] rounded-b-md overflow-hidden bg-black/30">
                        <div className="h-full rounded-full bg-white/70" style={{ width: `${(step.velocity / 127) * 100}%` }} />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            <div className="flex gap-1 opacity-0 group-hover/row:opacity-100 transition-opacity">
              <Button size="icon" variant="ghost" onClick={() => copyTrackPattern(ti)} className="h-10 w-10 bg-white/5 border border-white/10 text-white/40 hover:text-white rounded-xl"><Copy className="w-4 h-4" /></Button>
              <Button size="icon" variant="ghost" onClick={() => pasteTrackPattern(ti)} className="h-10 w-10 bg-white/5 border border-white/10 text-white/40 hover:text-white rounded-xl"><Clipboard className="w-4 h-4" /></Button>
            </div>
          </div>
        ))}
      </div>

      {/* Commit & Route */}
      <div className="mt-8 flex gap-3 relative z-10">
        <Button disabled={!onSendToMix} className="h-14 flex-1 bg-green-600 hover:bg-green-500 text-white font-black uppercase tracking-widest rounded-2xl shadow-[0_0_20px_rgba(34,197,94,0.3)] transition-all border border-white/20" onClick={() => {
          onSendToMix?.({
            ...patternForMix(tracks, patternLength, { bpm, swing, groove }, masterVol, (id) => soundFor(id, selectedKit)),
            bpm,
            bars: Math.max(1, Math.ceil(patternLength / 16)),
          });
        }}>
          <Send className="w-5 h-5 mr-3 drop-shadow-[0_0_5px_white]" />Send to MIX
        </Button>
        <Button className="h-14 flex-1 bg-blue-600/20 hover:bg-blue-600/30 text-blue-400 font-black uppercase tracking-widest rounded-2xl border-2 border-blue-500/50 transition-all" onClick={() => { window.dispatchEvent(new CustomEvent('navigateToTab', { detail: 'mixer' })); toast({ title: 'SIGNAL ROUTED', description: 'Monitoring output via Mix Studio' }); }}>
          <RotateCcw className="w-5 h-5 mr-3" />CROSS-ROUTE TO MIXER
        </Button>
      </div>

      <div className="mt-8 pt-6 border-t border-white/5 flex items-center justify-between relative z-10">
        <p className="text-[9px] font-black text-white/20 uppercase tracking-[0.4em]">Multi-Core Drum Synthesis Engine // Phase 3 Matrix Ready</p>
        <div className="flex gap-6 opacity-30">
          <div className="flex items-center gap-2"><div className="w-2 h-2 rounded-full bg-blue-500 animate-pulse" /><span className="text-[8px] font-black text-white uppercase tracking-widest text-xs">MIDI SIGNAL</span></div>
          <div className="flex items-center gap-2"><div className="w-2 h-2 rounded-full bg-purple-500 animate-pulse" /><span className="text-[8px] font-black text-white uppercase tracking-widest text-xs">AI CORE</span></div>
        </div>
      </div>
    </Card>
  );
}
