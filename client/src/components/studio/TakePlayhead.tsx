/** The playhead over a take's waveform: it moves with the sound, and a press or drag jumps there. */
import { useEffect, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';

const clock = (seconds: number) => {
  const tenths = Math.floor(Math.max(0, seconds) * 10 + 0.001);
  return `${Math.floor(tenths / 600)}:${String(Math.floor((tenths % 600) / 10)).padStart(2, '0')}.${tenths % 10}`;
};

interface Props {
  label: string;
  /** Length of the take, in seconds. */
  length: number;
  playing: boolean;
  /** Where the sound is now, in seconds. */
  position: () => number;
  onSeek: (seconds: number) => void;
  disabled?: boolean;
  children: ReactNode;
}

export function TakePlayhead({ label, length, playing, position, onSeek, disabled, children }: Props) {
  const [at, setAt] = useState(position);

  useEffect(() => {
    setAt(position());
    if (!playing) return;
    let frame = requestAnimationFrame(function tick() {
      setAt(position());
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [playing, position]);

  const seek = (seconds: number) => {
    if (disabled) return;
    const to = Math.max(0, Math.min(length, seconds));
    onSeek(to);
    setAt(to);
  };
  const toPointer = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    if (box.width > 0) seek(((e.clientX - box.left) / box.width) * length);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: length }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    seek(to);
  };

  const shown = Math.min(at, length);
  const percent = `${length > 0 ? (shown / length) * 100 : 0}%`;
  return (
    <div>
      <div
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={label}
        aria-disabled={disabled}
        aria-valuemin={0}
        aria-valuemax={Math.round(length * 10) / 10}
        aria-valuenow={Math.round(shown * 10) / 10}
        aria-valuetext={`${clock(shown)} of ${clock(length)}`}
        className="relative cursor-pointer touch-none"
        onPointerDown={(e) => { e.currentTarget.setPointerCapture?.(e.pointerId); toPointer(e); }}
        onPointerMove={(e) => { if (e.buttons & 1) toPointer(e); }}
        onKeyDown={onKeyDown}
      >
        {children}
        <div className="pointer-events-none absolute inset-y-0 left-0 bg-white/10" style={{ width: percent }} />
        <div data-testid="playhead" className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-white" style={{ left: percent }} />
      </div>
      <div className="mt-1 flex justify-between font-mono text-[11px] text-white/70">
        <span>{clock(shown)}</span>
        <span>{clock(length)}</span>
      </div>
    </div>
  );
}
