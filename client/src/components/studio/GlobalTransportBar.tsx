import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Slider } from '@/components/ui/slider';
import { Badge } from '@/components/ui/badge';
import {
  Play, Pause, Square, SkipBack, SkipForward,
  Volume2, VolumeX, Repeat, ChevronUp, ChevronDown, Circle
} from 'lucide-react';
import { useStudioStore, type MusicalKey } from '@/stores/useStudioStore';
import { getUploadedSongAudio } from '@/stores/useStudioStore';
import { useTransport } from '@/contexts/TransportContext';
import { useAudio } from '@/hooks/use-audio';
import { cn } from '@/lib/utils';
import { getTimelineRecorder, type RecorderState, type RecordingResult } from '@/lib/timelineRecorder';
import { getCurrentProject } from '@/lib/projectManager';
import { useToast } from '@/hooks/use-toast';
import { getOutputLevel, setOutputLevel } from '@/lib/outputLevel';
import { BandFaders } from './BandFaders';
import { pianoRollScheduler } from '@/lib/pianoRollScheduler';
import { useRenderCounter } from '@/lib/perf/useRenderCounter';
import { useIsMobile } from '@/hooks/use-media-query';
import { sendToProject } from '@/lib/projectInbox';
import { uploadAudioBlob } from '@/lib/uploadAudio';

interface GlobalTransportBarProps {
  variant?: 'fixed' | 'inline';
}

export default function GlobalTransportBar({ variant = 'fixed' }: GlobalTransportBarProps) {
  const { toast } = useToast();
  useRenderCounter('GlobalTransportBar');
  const isMobile = useIsMobile();
  const isInline = variant === 'inline';

  // MobileStudioLayout provides its own transport bar. Keep the return after
  // all hooks so hook order stays stable when the media query changes.
  const hideOnMobile = isMobile && !isInline;
  const currentUploadedSong = useStudioStore((s) => s.currentUploadedSong);
  const {
    tempo, setTempo, isPlaying: transportPlaying,
    play: startTransport, pause: pauseTransport, stop: stopTransport,
    loop, setLoop, seek,
    timeSignature,
    setTimeSignature,
    isRecordArmed, toggleRecordArm
  } = useTransport();

  // Playhead: direct store subscription — only this component re-renders on tick.
  const position = useStudioStore((s) => s.position);
  const { initialize, isInitialized } = useAudio();

  const [expanded, setExpanded] = useState(false);
  const [masterVolume, setMasterVolumeState] = useState(() => Math.round(getOutputLevel() * 100) || 100);

  // ─── Visual metronome ─────────────────────────────────────────────
  const [beatFlash, setBeatFlash] = useState<'beat1' | 'beat' | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const unsub = pianoRollScheduler.subscribeVisual((step) => {
      if (step % 4 === 0) {
        setBeatFlash(step === 0 ? 'beat1' : 'beat');
        if (flashTimer.current) clearTimeout(flashTimer.current);
        flashTimer.current = setTimeout(() => setBeatFlash(null), 90);
      }
    });
    return () => { unsub(); if (flashTimer.current) clearTimeout(flashTimer.current); };
  }, []);
  const [isMuted, setIsMuted] = useState(() => getOutputLevel() === 0);
  const [isLooping, setIsLooping] = useState(false);

  // ─── Wall-clock transport timer (BPM-independent) ─────────────────
  // We track elapsed seconds with Date.now() rather than deriving them from
  // beats/tempo. That way a preset BPM change never makes the display jump.
  const wallClockRef = useRef<{ accum: number; startMs: number | null }>({ accum: 0, startMs: null });
  const [displaySeconds, setDisplaySeconds] = useState(0);
  const prevPositionRef = useRef(0);

  useEffect(() => {
    if (transportPlaying) {
      wallClockRef.current.startMs = Date.now();
      const id = setInterval(() => {
        const extra = (Date.now() - wallClockRef.current.startMs!) / 1000;
        setDisplaySeconds(wallClockRef.current.accum + extra);
      }, 100);
      return () => {
        clearInterval(id);
        if (wallClockRef.current.startMs !== null) {
          wallClockRef.current.accum += (Date.now() - wallClockRef.current.startMs) / 1000;
          wallClockRef.current.startMs = null;
        }
      };
    } else {
      setDisplaySeconds(wallClockRef.current.accum);
    }
  }, [transportPlaying]);

  // Reset the wall-clock accumulator whenever position is seeked backward
  // (skip-back, stop-to-zero, or loop restart). Convert the new beat position
  // to seconds at the current tempo so the display matches the playhead.
  useEffect(() => {
    if (position < prevPositionRef.current - 1) {
      const secs = (position / tempo) * 60;
      wallClockRef.current.accum = secs;
      wallClockRef.current.startMs = transportPlaying ? Date.now() : null;
      setDisplaySeconds(secs);
    }
    prevPositionRef.current = position;
  }, [position, tempo, transportPlaying]);

  const formatDisplayTime = (totalSeconds: number) => {
    const s = Math.max(0, totalSeconds);
    const minutes = Math.floor(s / 60);
    const seconds = Math.floor(s % 60);
    const cs = Math.floor((s % 1) * 100);
    return `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}.${cs.toString().padStart(2, '0')}`;
  };

  // ─── Recording State ──────────────────────────────────────────────
  const recorder = useRef(getTimelineRecorder()).current;
  const [recorderState, setRecorderState] = useState<RecorderState>(recorder.getState());

  useEffect(() => {
    return recorder.subscribe(setRecorderState);
  }, [recorder]);

  const isRecording = recorderState.isRecording;

  const handleRecord = async () => {
    await ensureAudioInit();
    
    // If not armed and not recording, check permissions
    if (!isRecordArmed && !isRecording) {
      if (!recorderState.hasPermission) {
        const granted = await recorder.requestPermission();
        if (!granted) return;
      }
    }

    toggleRecordArm();
  };

  // Recordings used to be pushed onto projectManager's currentProject, which
  // nothing ever sets — so every transport-bar recording was dropped. Now:
  // upload (blob: URLs die with the tab), then into the project at the bar
  // where recording started.
  const addRecordingToTimeline = async (result: RecordingResult) => {
    const beatsPerBar = Math.max(1, timeSignature.numerator);
    const startBar = Math.floor(result.startBeat / beatsPerBar);
    const durationBeats = (result.durationSeconds / 60) * tempo;
    const name = `Recording @ Bar ${startBar + 1}`;
    try {
      const audioUrl = await uploadAudioBlob(result.blob, name);
      sendToProject({
        kind: 'audio',
        trackId: `recording-${Date.now()}`,
        name,
        audioUrl,
        bpm: tempo,
        bars: Math.max(1, Math.ceil(durationBeats / beatsPerBar)),
        startBar,
        color: '#ef4444',
        source: 'recording',
      });
    } catch (err) {
      console.error('Recording upload failed', err);
      toast({
        title: 'Recording not saved',
        description: String((err as Error)?.message ?? err),
        variant: 'destructive',
      });
    }
  };

  // Format bar/beat display respecting time signature
  const formatBarBeat = (beats: number) => {
    const beatsPerBar = Math.max(1, timeSignature.numerator);
    const bar = Math.floor(beats / beatsPerBar) + 1;
    const beat = Math.floor(beats % beatsPerBar) + 1;
    return `${bar}.${beat}`;
  };

  // Initialize audio on first interaction
  const ensureAudioInit = async () => {
    if (!isInitialized) {
      await initialize();
    }
  };

  // Play or pause
  const handlePlay = async () => {
    await ensureAudioInit();
    
    if (transportPlaying) {
      pauseTransport();
      window.dispatchEvent(new CustomEvent('stopAllTools'));
      return;
    }

    startTransport();

    // Play uploaded song if available
    const uploadedAudio = getUploadedSongAudio();
    if (uploadedAudio && currentUploadedSong) {
      await uploadedAudio.play();
    }
  };

  // Stop handler
  const handleStop = async () => {
    // Stop recording if active
    if (isRecording) {
      const result = await recorder.stopRecording();
      if (result) addRecordingToTimeline(result);
    }

    stopTransport();
    window.dispatchEvent(new CustomEvent('stopAllTools'));
    seek(0);

    const uploadedAudio = getUploadedSongAudio();
    if (uploadedAudio) {
      uploadedAudio.pause();
      uploadedAudio.currentTime = 0;
    }
  };

  // Skip back/forward
  const handleSkipBack = () => seek(Math.max(0, position - 4));
  const handleSkipForward = () => seek(position + 4);

  // Toggle loop
  const handleToggleLoop = () => {
    const newLooping = !isLooping;
    setIsLooping(newLooping);
    setLoop({ enabled: newLooping, start: 0, end: 16 });
  };

  // Master volume change
  const handleMasterVolumeChange = (value: number[]) => {
    const vol = value[0];
    setMasterVolumeState(vol);
    setOutputLevel(vol / 100);
    setIsMuted(vol === 0);
  };

  // Toggle mute
  const handleToggleMute = () => {
    if (isMuted) {
      setOutputLevel(masterVolume / 100);
      setIsMuted(false);
    } else {
      setOutputLevel(0);
      setIsMuted(true);
    }
  };

  // Time signature change handler
  const handleTimeSignatureChange = (part: 'numerator' | 'denominator', value: string) => {
    const numValue = parseInt(value, 10);
    if (isNaN(numValue) || numValue < 1 || numValue > 16) return;
    setTimeSignature({
      ...timeSignature,
      [part]: numValue,
    });
  };

  // Safe to return now: every hook above has run unconditionally.
  if (hideOnMobile) return null;

  const containerClasses = cn(
    // Solid navy: the theme's `card` colour does not resolve here, which left the
    // page showing through the faders. z-40 = persistent chrome tier, below
    // modals (z-50) so dialogs cover the transport bar instead of tying with it.
    "bg-[#020617] border-border transition-all duration-300",
    isInline
      ? "relative w-full rounded-lg border px-4 py-3 flex flex-col gap-3"
      : "fixed bottom-0 left-0 right-0 z-40 border-t",
  );

  const mainRowClasses = cn(
    "flex items-center gap-4",
    isInline ? "flex-wrap" : "h-16 px-4"
  );

  return (
    <div className={containerClasses}>
      {/* Expand/Collapse Handle */}
      {!isInline && (
        <button
          onClick={() => setExpanded(!expanded)}
          className="absolute -top-6 left-1/2 -translate-x-1/2 bg-gray-800 border border-gray-700 border-b-0 rounded-t-lg px-4 py-1 hover:bg-gray-700 transition-colors"
        >
          {expanded ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
        </button>
      )}

      {/* Main Transport Bar */}
      <div className={mainRowClasses}>
        {/* Time Display */}
        <div className="flex flex-col items-center min-w-[100px] bg-gray-800 rounded px-3 py-1">
          <span className="text-lg font-mono text-green-400">{formatDisplayTime(displaySeconds)}</span>
          <span className="text-xs text-gray-400">Bar {formatBarBeat(position)}</span>
        </div>

        {/* Transport Controls */}
        <div className="flex items-center gap-1">
          <Button size="sm" variant="ghost" onClick={handleSkipBack} className="h-8 w-8 p-0">
            <SkipBack className="w-4 h-4" />
          </Button>
          
          <Button 
            size="sm" 
            onClick={() => void handlePlay()}
            className={cn(
              "h-10 w-10 p-0 rounded-full",
              transportPlaying ? "bg-green-600 hover:bg-green-500" : "bg-blue-600 hover:bg-blue-500"
            )}
            aria-label={transportPlaying ? 'Pause' : 'Play'}
          >
            {transportPlaying ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5 ml-0.5" />}
          </Button>
          
          <Button size="sm" variant="ghost" onClick={handleStop} className="h-8 w-8 p-0">
            <Square className="w-4 h-4" />
          </Button>
          
          <Button size="sm" variant="ghost" onClick={handleSkipForward} className="h-8 w-8 p-0">
            <SkipForward className="w-4 h-4" />
          </Button>
          
          <Button
            size="sm"
            variant="ghost"
            onClick={handleToggleLoop}
            className={cn("h-8 w-8 p-0", isLooping && "text-blue-400")}
          >
            <Repeat className="w-4 h-4" />
          </Button>

          {/* Metronome beat flash */}
          <div
            className="w-3 h-3 rounded-full flex-shrink-0 transition-all duration-75"
            style={{
              backgroundColor:
                beatFlash === 'beat1' ? '#ffffff' :
                beatFlash === 'beat'  ? '#06b6d4' :
                'rgba(255,255,255,0.08)',
              boxShadow:
                beatFlash === 'beat1' ? '0 0 8px #fff, 0 0 16px #fff' :
                beatFlash === 'beat'  ? '0 0 6px #06b6d4' :
                'none',
            }}
            title="Beat indicator"
          />

          {/* Record Button */}
          <Button
            size="sm"
            onClick={handleRecord}
            className={cn(
              "h-10 w-10 p-0 rounded-full transition-all",
              isRecording
                ? "bg-red-600 hover:bg-red-500 animate-pulse shadow-[0_0_12px_rgba(239,68,68,0.5)]"
                : isRecordArmed
                ? "bg-red-500/40 hover:bg-red-500/60 border-2 border-red-500 shadow-[0_0_8px_rgba(239,68,68,0.3)]"
                : "bg-gray-700 hover:bg-red-600/80"
            )}
            title={isRecording ? 'Stop Recording' : isRecordArmed ? 'Disarm' : 'Record'}
          >
            <Circle className={cn("w-5 h-5", (isRecording || isRecordArmed) ? "fill-red-500 text-red-500" : "fill-gray-400 text-gray-400")} />
          </Button>
        </div>

        {/* Recording Indicator */}
        {isRecording && recorderState && (
          <div className="flex items-center gap-2 border-l border-gray-700 pl-3">
            <div className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />
            <span className="text-red-400 text-xs font-mono font-bold">
              REC {recorderState.elapsedSeconds.toFixed(1)}s
            </span>
            {/* Input Level Meter */}
            <div className="w-16 h-2 bg-gray-800 rounded-full overflow-hidden">
              <div
                className={cn(
                  "h-full rounded-full transition-all duration-75",
                  recorderState.inputLevel > 0.8 ? "bg-red-500" :
                  recorderState.inputLevel > 0.5 ? "bg-yellow-500" : "bg-green-500"
                )}
                style={{ width: `${Math.min(100, recorderState.inputLevel * 100)}%` }}
              />
            </div>
          </div>
        )}

        {/* Tempo */}
        <div className="flex items-center gap-2 border-l border-gray-700 pl-4">
          <span className="text-xs text-gray-400">BPM</span>
          <input
            type="number"
            value={tempo}
            onChange={(e) => setTempo(parseInt(e.target.value) || 120)}
            className="w-14 h-8 bg-gray-800 border border-gray-700 rounded text-center text-sm"
            min={40}
            max={240}
          />
        </div>

        {/* Time Signature */}
        <div className="flex items-center gap-2 border-l border-gray-700 pl-4">
          <span className="text-xs text-gray-400">Time Sig</span>
          <input
            type="number"
            min={1}
            max={16}
            value={timeSignature.numerator}
            onChange={(e) => handleTimeSignatureChange('numerator', e.target.value)}
            className="w-12 h-8 bg-gray-800 border border-gray-700 rounded text-center text-sm"
          />
          <span className="text-xs text-gray-500">/</span>
          <input
            type="number"
            min={1}
            max={16}
            value={timeSignature.denominator}
            onChange={(e) => handleTimeSignatureChange('denominator', e.target.value)}
            className="w-12 h-8 bg-gray-800 border border-gray-700 rounded text-center text-sm"
          />
        </div>

        {/* Master Volume */}
        <div className="flex items-center gap-2 border-l border-gray-700 pl-4 ml-auto">
          <Button size="sm" variant="ghost" onClick={handleToggleMute} className="h-8 w-8 p-0">
            {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </Button>
          <Slider
            value={[isMuted ? 0 : masterVolume]}
            onValueChange={handleMasterVolumeChange}
            max={100}
            step={1}
            className="w-24"
          />
          <span className="text-xs text-gray-400 w-8">{isMuted ? 0 : masterVolume}%</span>
          {isInline && (
            <Button size="sm" variant="outline" onClick={() => setExpanded(!expanded)}>
              {expanded ? 'Hide Mixer' : 'Show Mixer'}
            </Button>
          )}
        </div>

        {/* Content Indicator */}
        <div className="flex items-center gap-1">
          {currentUploadedSong && (
            <Badge variant="outline" className="text-green-400 border-green-400/50">Song</Badge>
          )}
          {getCurrentProject()?.audioClips && getCurrentProject()!.audioClips.length > 0 && (
            <Badge variant="outline" className="text-red-400 border-red-400/50">
              {getCurrentProject()!.audioClips.length} Clip{getCurrentProject()!.audioClips.length > 1 ? 's' : ''}
            </Badge>
          )}
        </div>
      </div>

      {/* Expanded Channel Mixer */}
      {expanded && (
        <div className={cn(
          "px-4 py-2 border-t border-gray-800",
          isInline ? "rounded-b-lg bg-gray-900/80" : "h-32"
        )}>
          <div className="flex items-end gap-4 h-full">
            <BandFaders />

            {/* Master Channel */}
            <div className="flex flex-col items-center gap-1 w-16 border-l border-gray-700 pl-4">
              <div className="h-16 flex items-center">
                <Slider
                  value={[masterVolume]}
                  onValueChange={handleMasterVolumeChange}
                  max={100}
                  step={1}
                  orientation="vertical"
                  className="h-full"
                />
              </div>
              <div className="w-full h-1 rounded bg-white" />
              <span className="text-[10px] text-gray-400 font-semibold">MASTER</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
