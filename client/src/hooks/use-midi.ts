import { useEffect, useRef } from 'react';
import { onMidi, useMidiDevices } from '@/lib/midi/midiInput';
import { changeMidiSettings, onChosenChannel, setMidiDrumMode, startMidiKeyboard, useMidiKeyboard } from '@/lib/midi/midiKeyboard';

interface MIDINoteHandlers {
  onNoteOn?: (midiNote: number, velocity: number) => void;
  onNoteOff?: (midiNote: number) => void;
}

/** The MIDI keyboard, for a screen: handlers get every note, even two at once. */
export function useMIDI(handlers?: MIDINoteHandlers) {
  const latest = useRef(handlers);
  latest.current = handlers;
  const isConnected = useMidiDevices((s) => s.inputs.length > 0);

  useEffect(() => {
    const stops = [startMidiKeyboard(), onMidi((event) => {
      if (event.type !== 'note' || !onChosenChannel(event)) return;
      if (event.on) latest.current?.onNoteOn?.(event.note, event.velocity);
      else latest.current?.onNoteOff?.(event.note);
    })];
    return () => stops.forEach((stop) => stop());
  }, []);

  return { isConnected, updateSettings: changeMidiSettings, setDrumMode: setMidiDrumMode };
}

export const useMidiActiveNotes = () => useMidiKeyboard((s) => s.activeNotes);
