/**
 * Recording Engine — Real-time audio recording with multi-take,
 * punch-in/out, latency compensation, and input monitoring.
 */

import { getAudioContext, resumeAudioContext } from '@/lib/audioContext';
import { recorderFormat } from '@/lib/micRecording';
import { openLiveMic } from '@/lib/micLeak';
import { setMonitorVolume, startMicMonitor, stopMicMonitor } from '@/lib/micMonitor';

export interface RecordingConfig {
  sampleRate: number;
  channels: 1 | 2;
  latencyCompensationMs: number;
  monitorInput: boolean;
  monitorVolume: number;
  punchInBeat: number | null;
  punchOutBeat: number | null;
}

export interface RecordingTake {
  id: string;
  trackId: string;
  audioBlob: Blob;
  audioUrl: string;
  startBeat: number;
  endBeat: number;
  durationMs: number;
  timestamp: number;
  selected: boolean;
}

export interface CompRegion {
  takeId: string;
  startBeat: number;
  endBeat: number;
}

const DEFAULT_CONFIG: RecordingConfig = {
  sampleRate: 48000,
  channels: 2,
  latencyCompensationMs: 0,
  monitorInput: false,
  monitorVolume: 0.8,
  punchInBeat: null,
  punchOutBeat: null,
};

let audioContext: AudioContext | null = null;
let mediaStream: MediaStream | null = null;
let mediaRecorder: MediaRecorder | null = null;
let sourceNode: MediaStreamAudioSourceNode | null = null;
let monitoring = false;

/** Hearing yourself goes through the one monitor that checks the headset and has a ceiling. */
function followMonitor(): void {
  const wanted = Boolean(mediaStream && currentConfig.monitorInput);
  if (wanted && !monitoring) void startMicMonitor(currentConfig.monitorVolume, mediaStream).catch(() => { /* recording goes on */ });
  else if (wanted) setMonitorVolume(currentConfig.monitorVolume);
  else if (monitoring) stopMicMonitor();
  monitoring = wanted;
}
let isRecording = false;
let isPaused = false;
/** Goes up when the account changes: a recording begun before that is nobody's here. */
let forgotten = 0;
let recordingStartTime = 0;
let currentConfig: RecordingConfig = { ...DEFAULT_CONFIG };
let takes: RecordingTake[] = [];
let listeners: Array<(state: RecordingState) => void> = [];

export interface RecordingState {
  isRecording: boolean;
  isPaused: boolean;
  isMonitoring: boolean;
  elapsedMs: number;
  inputLevel: number;
  takes: RecordingTake[];
  availableDevices: MediaDeviceInfo[];
  config: RecordingConfig;
}

function notify(state: Partial<RecordingState>) {
  const full: RecordingState = {
    isRecording,
    isPaused,
    isMonitoring: currentConfig.monitorInput && !!sourceNode,
    elapsedMs: isRecording ? Date.now() - recordingStartTime : 0,
    inputLevel: 0,
    takes,
    availableDevices: [],
    config: currentConfig,
    ...state,
  };
  listeners.forEach(fn => fn(full));
}

export function subscribeRecording(listener: (state: RecordingState) => void): () => void {
  listeners.push(listener);
  return () => { listeners = listeners.filter(l => l !== listener); };
}

/**
 * Measure input latency by analyzing round-trip time.
 */
export async function measureLatency(): Promise<number> {
  if (!audioContext) {
    audioContext = getAudioContext();
    currentConfig.sampleRate = audioContext.sampleRate;
  }
  // Estimate based on buffer size and sample rate
  const bufferSize = 256;
  const latencyMs = (bufferSize / audioContext.sampleRate) * 1000 * 2; // input + output
  return Math.round(latencyMs);
}

/**
 * Update recording configuration.
 */
export function setRecordingConfig(config: Partial<RecordingConfig>) {
  currentConfig = { ...currentConfig, ...config };
  followMonitor();
  notify({});
}

/**
 * Start input monitoring (hear yourself without recording).
 */
export async function startMonitoring(): Promise<void> {
  if (!audioContext) {
    audioContext = getAudioContext();
    currentConfig.sampleRate = audioContext.sampleRate;
  }
  await resumeAudioContext();

  mediaStream = await openLiveMic({ channelCount: currentConfig.channels });
  sourceNode = audioContext.createMediaStreamSource(mediaStream);
  followMonitor();
  notify({});
}

/**
 * Stop input monitoring.
 */
export function stopMonitoring() {
  if (monitoring) stopMicMonitor();
  monitoring = false;
  if (sourceNode) {
    sourceNode.disconnect();
    sourceNode = null;
  }
  if (mediaStream && !isRecording) {
    mediaStream.getTracks().forEach(t => t.stop());
    mediaStream = null;
  }
  notify({});
}

/**
 * Start recording a new take.
 */
export async function startRecording(
  trackId: string,
  startBeat: number,
  config?: Partial<RecordingConfig>,
): Promise<void> {
  const begun = forgotten;
  if (config) setRecordingConfig(config);

  if (!audioContext) {
    audioContext = getAudioContext();
    currentConfig.sampleRate = audioContext.sampleRate;
  }
  await resumeAudioContext();

  if (!mediaStream) {
    mediaStream = await openLiveMic({ channelCount: currentConfig.channels });
  }

  // Set up monitoring if enabled
  if (currentConfig.monitorInput && !sourceNode) {
    sourceNode = audioContext.createMediaStreamSource(mediaStream);
    followMonitor();
  }

  if (begun !== forgotten) { stopMonitoring(); return; }
  const chunks: Blob[] = []; // this recording's own: a late stop must not pick up the next one's
  const recorder = new MediaRecorder(mediaStream, {
    ...recorderFormat(),
    audioBitsPerSecond: 256000,
  });
  mediaRecorder = recorder;

  mediaRecorder.ondataavailable = (e) => {
    if (e.data.size > 0) {
      chunks.push(e.data);
    }
  };

  mediaRecorder.onstop = () => {
    if (begun !== forgotten) return; // the account changed
    const blob = new Blob(chunks, { type: recorder.mimeType });
    const audioUrl = URL.createObjectURL(blob);
    const durationMs = Date.now() - recordingStartTime;

    const take: RecordingTake = {
      id: crypto.randomUUID(),
      trackId,
      audioBlob: blob,
      audioUrl,
      startBeat,
      endBeat: startBeat + (durationMs / 1000) * (120 / 60), // approximate, will be recalculated
      durationMs,
      timestamp: Date.now(),
      selected: true,
    };

    // Deselect previous takes for this track
    takes = takes.map(t => t.trackId === trackId ? { ...t, selected: false } : t);
    takes.push(take);
    notify({});
  };

  mediaRecorder.start(100); // collect data every 100ms
  isRecording = true;
  isPaused = false;
  recordingStartTime = Date.now();
  notify({});
}

/**
 * Stop recording the current take.
 */
export function stopRecording(): void {
  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    mediaRecorder.stop();
  }
  isRecording = false;
  isPaused = false;

  // Stop monitoring if it was only for recording
  if (!currentConfig.monitorInput) {
    stopMonitoring();
  }

  notify({});
}

/** Drop every take and any recording under way (sign-out / account switch). */
export function forgetRecordings(): void {
  forgotten++;
  if (isRecording) stopRecording();
  stopMonitoring(); // closes the mic
  for (const take of takes) URL.revokeObjectURL(take.audioUrl);
  takes = [];
  notify({});
}

/**
 * Pause recording (if supported).
 */
export function pauseRecording(): void {
  if (mediaRecorder && mediaRecorder.state === 'recording') {
    mediaRecorder.pause();
    isPaused = true;
    notify({});
  }
}

/**
 * Resume recording after pause.
 */
export function resumeRecording(): void {
  if (mediaRecorder && mediaRecorder.state === 'paused') {
    mediaRecorder.resume();
    isPaused = false;
    notify({});
  }
}

/**
 * Get all takes for a track.
 */
export function getTakesForTrack(trackId: string): RecordingTake[] {
  return takes.filter(t => t.trackId === trackId);
}

/**
 * Select a take (for comping).
 */
export function selectTake(takeId: string): void {
  const take = takes.find(t => t.id === takeId);
  if (!take) return;
  takes = takes.map(t => {
    if (t.trackId === take.trackId) {
      return { ...t, selected: t.id === takeId };
    }
    return t;
  });
  notify({});
}

/**
 * Delete a take.
 */
export function deleteTake(takeId: string): void {
  const take = takes.find(t => t.id === takeId);
  if (take) {
    URL.revokeObjectURL(take.audioUrl);
  }
  takes = takes.filter(t => t.id !== takeId);
  notify({});
}

/**
 * Comp multiple takes — select regions from different takes.
 * Returns a list of regions to stitch together.
 */
export function createComp(trackId: string, regions: CompRegion[]): CompRegion[] {
  // Sort by start beat and remove overlaps
  const sorted = [...regions].sort((a, b) => a.startBeat - b.startBeat);
  const result: CompRegion[] = [];

  for (const region of sorted) {
    if (result.length === 0) {
      result.push(region);
      continue;
    }
    const last = result[result.length - 1];
    if (region.startBeat < last.endBeat) {
      // Overlap — trim the previous region
      last.endBeat = region.startBeat;
    }
    result.push(region);
  }

  return result;
}

/**
 * Convert a take's blob to a WAV file for better compatibility.
 */
export async function takeToWav(take: RecordingTake): Promise<Blob> {
  if (!audioContext) {
    audioContext = getAudioContext();
    currentConfig.sampleRate = audioContext.sampleRate;
  }

  const arrayBuffer = await take.audioBlob.arrayBuffer();
  const audioBuffer = await audioContext.decodeAudioData(arrayBuffer);

  // Encode as WAV
  const numChannels = audioBuffer.numberOfChannels;
  const sampleRate = audioBuffer.sampleRate;
  const length = audioBuffer.length;
  const bytesPerSample = 2; // 16-bit
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = length * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  // WAV header
  writeString(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeString(view, 8, 'WAVE');
  writeString(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeString(view, 36, 'data');
  view.setUint32(40, dataSize, true);

  // Interleave channels
  let offset = 44;
  for (let i = 0; i < length; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const sample = Math.max(-1, Math.min(1, audioBuffer.getChannelData(ch)[i]));
      view.setInt16(offset, sample * 0x7FFF, true);
      offset += 2;
    }
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

function writeString(view: DataView, offset: number, str: string) {
  for (let i = 0; i < str.length; i++) {
    view.setUint8(offset + i, str.charCodeAt(i));
  }
}

/**
 * Clean up all resources.
 */
export function disposeRecording() {
  stopRecording();
  stopMonitoring();
  if (mediaStream) {
    mediaStream.getTracks().forEach(t => t.stop());
    mediaStream = null;
  }
  // Do not close the shared app AudioContext here. RecordingPanel does not own it.
  audioContext = null;
  takes.forEach(t => URL.revokeObjectURL(t.audioUrl));
  takes = [];
  listeners = [];
}
