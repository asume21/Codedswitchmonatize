/** A MIX drum track as boxes, one bar at a time. It edits the track itself, so there is no copy to fall out of step. */
import { memo, useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useTransport } from '@/contexts/TransportContext';
import { useStudioStore } from '@/stores/useStudioStore';
import { cellNotes, gridKeys, keyName, toggleCell } from './beatLabPattern';

const STEPS = 16;

interface Props {
  name: string;
  notes: any[];
  onNotesChange: (notes: any[]) => void;
}

/** Only this follows the playhead, so the grid is not redrawn sixty times a second. */
function PlayheadStep({ bar, onBar }: { bar: number; onBar: (bar: number) => void }) {
  const step = useStudioStore((s) => Math.floor(s.position * 4));
  const isPlaying = useStudioStore((s) => s.isPlaying);
  const at = Math.floor(step / STEPS);
  useEffect(() => { if (isPlaying) onBar(at); }, [at, isPlaying, onBar]);
  return (
    <div className="flex gap-1 h-1.5" aria-hidden="true">
      {Array.from({ length: STEPS }, (_, i) => (
        <span key={i} className={cn('flex-1 rounded-full', isPlaying && at === bar && step % STEPS === i ? 'bg-cyan-300' : i % 4 === 0 ? 'bg-white/20' : 'bg-white/5')} />
      ))}
    </div>
  );
}

export const TrackDrumGrid = memo(function TrackDrumGrid({ name, notes, onNotesChange }: Props) {
  const { isPlaying, play, pause, seek } = useTransport();
  const [bar, setBar] = useState(0);
  const keys = useMemo(() => gridKeys(notes), [notes]);
  const bars = useMemo(() => Math.max(1, ...notes.map((n) => Math.floor((n.step ?? 0) / STEPS) + 1)), [notes]);
  const shown = Math.min(bar, bars - 1);
  const from = shown * STEPS;

  return (
    <section aria-label={`${name}, bar ${shown + 1}`} className="space-y-4 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={() => { if (isPlaying) pause(); else { seek(shown * 4); void play(); } }}>
          {isPlaying ? <Pause className="w-4 h-4 mr-2" /> : <Play className="w-4 h-4 mr-2" />}
          {isPlaying ? 'Pause' : 'Play from this bar'}
        </Button>
        <div className="flex items-center gap-1">
          <Button size="icon" variant="ghost" aria-label="Previous bar" disabled={shown === 0} onClick={() => setBar(shown - 1)}><ChevronLeft className="w-4 h-4" /></Button>
          <span className="text-sm text-white/80 tabular-nums w-28 text-center">Bar {shown + 1} of {bars}</span>
          <Button size="icon" variant="ghost" aria-label="Next bar" disabled={shown >= bars - 1} onClick={() => setBar(shown + 1)}><ChevronRight className="w-4 h-4" /></Button>
        </div>
        <p className="text-xs text-white/50">You are editing the track in MIX. Undo is Ctrl+Z.</p>
      </div>
      <div className="overflow-x-auto pb-2">
        <div className="min-w-[640px] space-y-1.5">
          <div className="grid grid-cols-[88px_1fr] gap-3"><span /><PlayheadStep bar={shown} onBar={setBar} /></div>
          {keys.map((key) => (
            <div key={key} className="grid grid-cols-[88px_1fr] gap-3 items-center">
              <span className="text-xs text-white/70 truncate">{keyName(key)}</span>
              <div className="flex gap-1">
                {Array.from({ length: STEPS }, (_, i) => {
                  const hits = cellNotes(notes, key, from + i);
                  const loudest = Math.max(0, ...hits.map((h) => h.velocity ?? 100));
                  return (
                    <button
                      key={i}
                      type="button"
                      aria-pressed={hits.length > 0}
                      aria-label={`${keyName(key)}, step ${i + 1}`}
                      onClick={() => onNotesChange(toggleCell(notes, key, from + i))}
                      className={cn('flex-1 h-10 rounded-md border text-[10px] font-bold text-black',
                        hits.length ? 'border-cyan-200/60' : i % 4 === 0 ? 'bg-white/10 border-white/15' : 'bg-white/5 border-white/5')}
                      style={hits.length ? { backgroundColor: `rgba(34, 211, 238, ${0.35 + 0.65 * (loudest / 127)})` } : undefined}
                    >
                      {hits.length > 1 ? hits.length : ''}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
});
