/** One channel of the mixer: a project track, or a part of the live band. */
import { useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Slider } from '@/components/ui/slider';

export interface StripValues { volume: number; pan: number; low: number; high: number; hall: number; echo: number }

const KNOBS = [
  { key: 'pan', label: 'Pan', min: -1, max: 1, step: 0.02 },
  { key: 'high', label: 'High', min: -12, max: 12, step: 0.5 },
  { key: 'low', label: 'Low', min: -12, max: 12, step: 0.5 },
  { key: 'hall', label: 'Hall', min: 0, max: 1, step: 0.01 },
  { key: 'echo', label: 'Echo', min: 0, max: 1, step: 0.01 },
] as const;

function shown(key: (typeof KNOBS)[number]['key'], v: number): string {
  if (key === 'pan') return Math.abs(v) < 0.01 ? 'C' : `${v < 0 ? 'L' : 'R'}${Math.round(Math.abs(v) * 100)}`;
  if (key === 'high' || key === 'low') return `${v > 0 ? '+' : ''}${v}`;
  return `${Math.round(v * 100)}`;
}

/** Peak level 0-1 as a share of a 60 dB meter. */
const meterShare = (peak: number) => (peak <= 0.001 ? 0 : Math.max(0, Math.min(1, 1 + Math.log10(peak) / 3)));

/** Draws straight to the element: a meter must not re-render the mixer. */
export function LevelMeter({ read, className = '' }: { read: () => number; className?: string }) {
  const bar = useRef<HTMLDivElement>(null);
  const readRef = useRef(read);
  readRef.current = read;
  useEffect(() => {
    let held = 0;
    const timer = window.setInterval(() => {
      held = Math.max(meterShare(readRef.current()), held - 0.05);
      if (bar.current) bar.current.style.transform = `scaleY(${held})`;
    }, 50);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <div className={`w-2 rounded-sm bg-black/80 border border-cyan-500/20 overflow-hidden ${className}`} aria-hidden>
      <div ref={bar} className="h-full w-full origin-bottom" style={{ transform: 'scaleY(0)', background: 'linear-gradient(to top, #0891b2 60%, #facc15 85%, #ef4444)' }} />
    </div>
  );
}

// The `organism-live` class keeps the studio theme's !important button colors off these.
const LIT = { mute: { background: '#dc2626', color: '#fff' }, solo: { background: '#facc15', color: '#020617' } };

export function MixerStrip({ name, group, values, muted, solo, onChange, onMute, onSolo, readPeak }: {
  name: string;
  group?: { name: string; color: string } | null;
  values: StripValues;
  muted: boolean;
  solo: boolean;
  onChange: (key: keyof StripValues, value: number) => void;
  onMute: () => void;
  onSolo: () => void;
  readPeak: () => number;
}) {
  return (
    <div className="w-28 shrink-0 flex flex-col items-center gap-3 p-3 rounded-lg border border-cyan-500/20 bg-black/40" data-strip={name}>
      <div className="w-full truncate text-center text-xs font-semibold text-cyan-100" title={name}>{name}</div>
      {group && <div className="w-full truncate text-center text-[10px] font-semibold -mt-2" style={{ color: group.color }} title="Mute, solo and volume move this whole group">● {group.name}</div>}
      <div className="w-full space-y-2">
        {KNOBS.map(({ key, label, min, max, step }) => (
          <div key={key}>
            <div className="flex justify-between text-[10px] text-gray-400">
              <button type="button" className="bg-transparent border-none p-0 text-gray-400 hover:text-cyan-300" title={`Set ${label} back`}
                onClick={() => onChange(key, 0)}>
                {label}
              </button>
              <span className="tabular-nums text-cyan-300">{shown(key, values[key])}</span>
            </div>
            <Slider aria-label={`${name} ${label.toLowerCase()}`} value={[values[key]]} min={min} max={max} step={step}
              onValueChange={([v]) => onChange(key, v)} />
          </div>
        ))}
      </div>
      <div className="organism-live flex gap-1">
        <Button size="sm" variant="ghost" className="h-7 w-9 p-0 text-xs" aria-label={`Mute ${name}`} aria-pressed={muted} onClick={onMute} style={muted ? LIT.mute : undefined}>M</Button>
        <Button size="sm" variant="ghost" className="h-7 w-9 p-0 text-xs" aria-label={`Solo ${name}`} aria-pressed={solo} onClick={onSolo} style={solo ? LIT.solo : undefined}>S</Button>
      </div>
      <div className="flex h-40 items-stretch gap-3">
        <Slider aria-label={`${name} volume`} orientation="vertical" className="h-full" value={[Math.round(values.volume * 100)]} max={100} step={1}
          onValueChange={([v]) => onChange('volume', v / 100)} />
        <LevelMeter read={readPeak} />
      </div>
      <span className="text-xs tabular-nums text-cyan-200">{Math.round(values.volume * 100)}</span>
    </div>
  );
}
