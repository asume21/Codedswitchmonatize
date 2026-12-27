/**
 * Plays every track's notes with the transport. Mounted once by MIX: it used to
 * live inside the piano roll, so the beat went silent whenever that was not on
 * screen, and would have played twice with two of them open.
 */
import { useEffect, useRef } from 'react';
import type { StudioTrack } from '@/hooks/useTracks';
import { useStudioStore } from '@/stores/useStudioStore';
import { drumForNote, playTrackNote, prepareBeatKits, prepareEditorInstruments, stopEditorInstruments } from './editorInstrumentPlayer';
import { arrangementScheduler } from './arrangementScheduler';
import { isKitId } from './organismInstruments';
import { automationMoves } from './mixAutomation';
import { pianoRollScheduler } from './pianoRollScheduler';
import { professionalAudio } from './professionalAudio';
import { audibleTracks, gridStepsFor } from './renderProject';

export function useNotePlayback(tracks: StudioTrack[], isPlaying: boolean): void {
  const audibleRef = useRef<StudioTrack[]>([]);
  const tracksRef = useRef(tracks);
  tracksRef.current = tracks;
  audibleRef.current = audibleTracks(tracks).filter((t) => t.notes?.length);

  // Every track has its mixer channel, whether or not the mixer is open.
  useEffect(() => { professionalAudio.syncTracks(tracks); }, [tracks]);
  useEffect(() => { arrangementScheduler.trackOutput = (id) => professionalAudio.inputFor(id); }, []);
  useEffect(() => arrangementScheduler.onBeat((beat, audioTime) => {
    for (const track of tracksRef.current) {
      for (const move of automationMoves(track, beat / 4)) professionalAudio.automate(track.id, move, audioTime);
    }
  }), []);
  useEffect(() => { if (!isPlaying) professionalAudio.endAutomation(); }, [isPlaying]);

  // Load what the tracks play before Play is pressed, and don't let a held pad ring on after Stop.
  const instruments = [...new Set(tracks.map((t) => t.instrument || 'piano'))].sort().join('|');
  useEffect(() => { void prepareEditorInstruments(instruments.split('|')); }, [instruments]);
  const kits = JSON.stringify(tracks.map((t) => t.data?.kit).filter(Boolean));
  useEffect(() => { void prepareBeatKits(JSON.parse(kits)); }, [kits]);
  useEffect(() => { if (!isPlaying) stopEditorInstruments(); }, [isPlaying]);

  const steps = gridStepsFor(tracks, useStudioStore((s) => s.gridSteps));
  useEffect(() => { pianoRollScheduler.setPatternSteps(steps); }, [steps]);

  useEffect(() => pianoRollScheduler.subscribe((step, audioTime) => {
    const stepSec = pianoRollScheduler.stepDuration;
    for (const track of audibleRef.current) {
      const channel = professionalAudio.inputFor(track.id) ?? undefined;
      const volume = track.volume <= 1 ? track.volume : track.volume / 100;
      for (const n of track.notes) {
        // Swung and played notes start between steps; each belongs to the step it falls in.
        const late = n.step - step;
        if (late < 0 || late >= 1) continue;
        // 100 is a drawn note's velocity, so those stay at the track's level.
        const at = audioTime + late * stepSec;
        if (isKitId(track.instrument || '')) professionalAudio.triggerSidechain(drumForNote(n.note, n.octave), at);
        const level = volume * ((n.velocity ?? 100) / 100);
        void playTrackNote(n, (n.length ?? 1) * stepSec, track.instrument || 'piano', level, at, channel, track.data?.kit);
      }
    }
  }), []);
}
