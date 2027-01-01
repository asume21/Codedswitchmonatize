import { useEffect } from 'react';
import { Piano } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Slider } from '@/components/ui/slider';
import { Switch } from '@/components/ui/switch';
import { useInstrumentOptional } from '@/contexts/InstrumentContext';
import { connectMidi, midiNoteName, useMidiDevices } from '@/lib/midi/midiInput';
import { changeMidiSettings, useMidiKeyboard } from '@/lib/midi/midiKeyboard';
import { MIDI_TARGETS, forgetKnob, knobName, learnKnob, useMidiLearn } from '@/lib/midi/midiLearn';
import { cn } from '@/lib/utils';
import { AVAILABLE_INSTRUMENTS } from '../types/pianoRollTypes';

const KEYS = 25;
const BLACK = new Set([1, 3, 6, 8, 10]);
const FIRST_PADS = [36, 37, 38, 39, 40, 41, 42, 43];

/** Two octaves from C, moved to where the player is. */
export function keyboardStart(lastNote: number | null): number {
  if (lastNote === null || (lastNote >= 48 && lastNote < 48 + KEYS)) return 48;
  return Math.max(0, Math.min(127 - KEYS, Math.floor(lastNote / 12) * 12 - (lastNote >= 48 + KEYS ? 12 : 0)));
}

export default function MidiOverlay({ open, onClose }: { open: boolean; onClose: () => void }) {
  // Closing while it waits for a knob must not leave it waiting.
  useEffect(() => { if (!open) learnKnob(null); }, [open]);
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent data-testid="studio-shell-overlay-midi" className="max-w-3xl w-[94vw] max-h-[88vh] overflow-y-auto">
        <DialogTitle className="flex items-center gap-2"><Piano className="w-5 h-5" /> MIDI keyboard</DialogTitle>
        <DialogDescription>Play the studio from your keyboard, and let its knobs move the band and the mixer.</DialogDescription>
        {open && <MidiScreen />}
      </DialogContent>
    </Dialog>
  );
}

function MidiScreen() {
  const { supported, status, inputs } = useMidiDevices();
  if (!supported) {
    return <p className="text-sm">This browser can't use MIDI keyboards. Open the site in Chrome, Edge or Firefox on a computer or an Android phone. iPhones don't allow it in any browser.</p>;
  }
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <span className={cn('w-2.5 h-2.5 rounded-full', inputs.length ? 'bg-green-500' : 'bg-muted-foreground/50')} />
        <span role="status">
          {inputs.length ? inputs.map((device) => device.name).join(', ')
            : status === 'ready' ? 'No keyboard found. Plug it in and it shows up here by itself.'
            : status === 'blocked' ? 'The browser is blocking MIDI. Allow it from the icon next to the address, then connect again.'
            : 'Not connected yet.'}
        </span>
        {status !== 'ready' && (
          <Button size="sm" disabled={status === 'asking'} onClick={() => connectMidi().catch(() => {})}>
            {status === 'asking' ? 'Waiting for the browser…' : 'Connect'}
          </Button>
        )}
      </div>
      <LiveKeys />
      <KnobJobs />
      <KeySound />
    </div>
  );
}

function LiveKeys() {
  const { activeNotes, activePads, pads } = useMidiKeyboard();
  const lastNote = useMidiDevices((s) => s.lastNote);
  const start = keyboardStart(activePads.has(lastNote ?? -1) || pads.includes(lastNote ?? -1) ? null : lastNote);
  const notes = Array.from({ length: KEYS }, (_, i) => start + i);
  const white = notes.filter((n) => !BLACK.has(n % 12));
  const shownPads = [...FIRST_PADS, ...pads.filter((p) => !FIRST_PADS.includes(p))].slice(0, 16);
  return (
    <section className="space-y-3" aria-label="What you are playing">
      <div className="relative h-24 flex">
        {white.map((note) => (
          <div key={note} data-note={note} className={cn('flex-1 border border-black/40 rounded-b flex items-end justify-center pb-1 text-[9px] text-black/60', activeNotes.has(note) ? 'bg-cyan-400' : 'bg-zinc-100')}>
            {note % 12 === 0 ? midiNoteName(note) : ''}
          </div>
        ))}
        {notes.filter((n) => BLACK.has(n % 12)).map((note) => (
          <div
            key={note}
            data-note={note}
            className={cn('absolute top-0 h-14 rounded-b border border-black', activeNotes.has(note) ? 'bg-cyan-500' : 'bg-zinc-900')}
            style={{ width: `${60 / white.length}%`, left: `${(white.filter((n) => n < note).length * 100 - 30) / white.length}%` }}
          />
        ))}
      </div>
      <div className="grid grid-cols-8 gap-2">
        {shownPads.map((pad) => (
          <div key={pad} data-pad={pad} className={cn('h-10 rounded border text-[10px] flex items-center justify-center', activePads.has(pad) ? 'bg-pink-500 text-white border-pink-400' : 'bg-muted text-muted-foreground')}>
            {midiNoteName(pad)}
          </div>
        ))}
      </div>
    </section>
  );
}

function KnobJobs() {
  const { mapping, learning } = useMidiLearn();
  const { knobs, lastKnob } = useMidiKeyboard();
  return (
    <section className="space-y-3" aria-label="Knobs">
      <p className="text-sm text-muted-foreground" role="status">
        {learning
          ? `Now turn the knob you want for ${MIDI_TARGETS.find((t) => t.id === learning)?.label}.`
          : lastKnob ? `Last moved: ${knobName(lastKnob.id)}, at ${Math.round((lastKnob.value / 127) * 100)}%.`
          : 'Press Learn, then turn a knob on your keyboard.'}
      </p>
      {(['The band', 'MIX'] as const).map((group) => (
        <div key={group}>
          <h3 className="text-xs uppercase tracking-wider text-muted-foreground mb-1">{group}</h3>
          <div className="grid sm:grid-cols-2 gap-x-6 gap-y-1">
            {MIDI_TARGETS.filter((t) => t.group === group).map(({ id, label }) => {
              const knob = mapping[id];
              return (
                <div key={id} className="flex items-center gap-2 text-sm h-9">
                  <span className="w-24 shrink-0">{label}</span>
                  <div className="flex-1 h-1.5 rounded bg-muted overflow-hidden">
                    {knob !== undefined && <div className="h-full bg-cyan-500" style={{ width: `${((knobs[knob] ?? 0) / 127) * 100}%` }} />}
                  </div>
                  {knob !== undefined && (
                    <button type="button" className="text-xs text-muted-foreground hover:text-foreground" onClick={() => forgetKnob(id)} aria-label={`Remove the knob from ${label}`}>
                      {knobName(knob)} ✕
                    </button>
                  )}
                  <Button size="sm" variant={learning === id ? 'default' : 'outline'} className="h-7" onClick={() => learnKnob(learning === id ? null : id)} aria-label={learning === id ? 'Stop waiting' : `Learn ${label}`}>
                    {learning === id ? 'Turn it…' : 'Learn'}
                  </Button>
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </section>
  );
}

function KeySound() {
  const settings = useMidiKeyboard((s) => s.settings);
  const studio = useInstrumentOptional();
  const groups = [...new Set(AVAILABLE_INSTRUMENTS.map((i) => i.category))];
  return (
    <section className="grid sm:grid-cols-2 gap-4 text-sm" aria-label="Key sound">
      <label className="space-y-1 block">
        <span>Sound</span>
        <select
          className="w-full h-9 rounded border bg-background px-2"
          value={settings.currentInstrument}
          onChange={(e) => {
            changeMidiSettings({ currentInstrument: e.target.value });
            studio?.setCurrentInstrument(e.target.value);
          }}
        >
          {!AVAILABLE_INSTRUMENTS.some((i) => i.value === settings.currentInstrument) && <option value={settings.currentInstrument}>{settings.currentInstrument}</option>}
          {groups.map((group) => (
            <optgroup key={group} label={group}>
              {AVAILABLE_INSTRUMENTS.filter((i) => i.category === group).map((i) => <option key={i.value} value={i.value}>{i.label}</option>)}
            </optgroup>
          ))}
        </select>
      </label>
      <div className="space-y-3">
        <span>Key volume {Math.round(settings.volume * 100)}%</span>
        <Slider aria-label="Key volume" value={[settings.volume * 100]} max={100} step={1} onValueChange={([v]) => changeMidiSettings({ volume: v / 100 })} />
      </div>
      {([['sustain', 'Sustain pedal'], ['bend', 'Pitch wheel'], ['modulation', 'Mod wheel (vibrato)']] as const).map(([key, label]) => (
        <label key={key} className="flex items-center justify-between">
          {label}
          <Switch checked={settings[key]} onCheckedChange={(on) => changeMidiSettings({ [key]: on })} />
        </label>
      ))}
    </section>
  );
}
