import { useEffect, useRef } from 'react';
import { useOrganismSafe } from '@/features/organism/GlobalOrganismWrapper';
import { changeLive, setLiveLevel, setLiveMaster } from '@/features/organism/live/liveSession';
import { MAX_SWING } from '@/features/organism/live/liveModel';
import { useInstrumentOptional } from '@/contexts/InstrumentContext';
import { useTracks } from '@/hooks/useTracks';
import { changeMixMaster } from '@/lib/mixMaster';
import { onMidi } from '@/lib/midi/midiInput';
import { changeMidiSettings, startMidiKeyboard } from '@/lib/midi/midiKeyboard';
import { readKnob, type MidiTargetId } from '@/lib/midi/midiLearn';

/** A knob sends up to a hundred values a second; the ear needs far fewer. */
const EVERY_MS = 30;

/** The keyboard and its knobs, for the whole studio. Draws nothing: apart, so the
 *  band and the tracks changing does not redraw the shell. Mount once. */
export default function MidiKnobs(): null {
  const organism = useOrganismSafe();
  const { tracks, updateTrack } = useTracks();
  const instrument = useInstrumentOptional()?.currentInstrument;

  useEffect(() => { if (instrument) changeMidiSettings({ currentInstrument: instrument }); }, [instrument]);

  const turn = (target: MidiTargetId, value: number) => {
    if (target === 'mix-master') return changeMixMaster({ level: value });
    if (target.startsWith('mix-')) {
      const track = tracks[Number(target.slice(4)) - 1];
      if (track) updateTrack(track.id, { volume: value });
      return;
    }
    if (!organism) return;
    switch (target) {
      case 'band-drum': return setLiveLevel(organism, 'drum', value);
      case 'band-bass': return setLiveLevel(organism, 'bass', value);
      case 'band-chord': return setLiveLevel(organism, 'chord', value);
      case 'band-melody': return setLiveLevel(organism, 'melody', value);
      case 'band-texture': return setLiveLevel(organism, 'texture', value);
      case 'band-master': return setLiveMaster(organism, value);
      case 'density': return changeLive(organism, { density: value });
      case 'swing': return changeLive(organism, { swing: value * MAX_SWING });
      case 'reverb': return changeLive(organism, { fx: { reverb: value } });
      case 'delay': return changeLive(organism, { fx: { delay: value } });
      case 'filter': return changeLive(organism, { fx: { cutoff: value } });
    }
  };
  const latest = useRef(turn);
  latest.current = turn;

  useEffect(() => {
    const waiting = new Map<MidiTargetId, number>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const flush = () => {
      timer = undefined;
      waiting.forEach((value, target) => latest.current(target, value));
      waiting.clear();
    };
    const stopKeys = startMidiKeyboard();
    const stopKnobs = onMidi((event) => {
      const moved = readKnob(event);
      if (!moved) return;
      waiting.set(moved.target, moved.value);
      timer ??= setTimeout(flush, EVERY_MS);
    });
    return () => { clearTimeout(timer); stopKnobs(); stopKeys(); };
  }, []);
  return null;
}
