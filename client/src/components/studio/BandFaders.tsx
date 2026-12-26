/** The transport bar's faders for the live band: the same settings the Organism mixer shows. */
import { Drum, Layers, Music, Piano, Waves } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Slider } from '@/components/ui/slider';
import { cn } from '@/lib/utils';
import { useOrganismSafe } from '@/features/organism/GlobalOrganismWrapper';
import { setLiveLevel, setLiveMute, setLiveSolo, useLiveSession } from '@/features/organism/live/liveSession';
import type { PerfRole } from '@/organism/performance/performanceStream';

const STRIPS: Array<{ role: PerfRole; label: string; icon: typeof Drum; color: string }> = [
  { role: 'drum', label: 'Drums', icon: Drum, color: 'bg-orange-500' },
  { role: 'bass', label: 'Bass', icon: Music, color: 'bg-purple-500' },
  { role: 'chord', label: 'Chords', icon: Layers, color: 'bg-cyan-500' },
  { role: 'melody', label: 'Melody', icon: Piano, color: 'bg-blue-500' },
  { role: 'texture', label: 'Texture', icon: Waves, color: 'bg-green-500' },
];

// The `organism-live` class keeps the studio theme's !important button colors off these.
const LIT = {
  mute: { background: '#dc2626', color: '#fff' },
  solo: { background: '#facc15', color: '#020617' },
};

export function BandFaders() {
  const organism = useOrganismSafe();
  const { levels, muted, solo } = useLiveSession((s) => s.settings);

  if (!organism?.isRunning) {
    return (
      <p className="self-center text-xs text-gray-400 max-w-xs">
        Wake the Organism to mix the band here. Tracks in your project have their own faders in the MIX mixer.
      </p>
    );
  }

  return (
    <>
      {STRIPS.map(({ role, label, icon: Icon, color }) => {
        const isMuted = Boolean(muted[role]);
        const isSolo = solo === role;
        return (
          <div key={role} className="flex flex-col items-center gap-1 w-16">
            <div className="h-16 flex items-center">
              <Slider
                aria-label={`${label} level`}
                value={[Math.round(levels[role] * 100)]}
                onValueChange={([v]) => setLiveLevel(organism, role, v / 100)}
                max={100}
                step={1}
                orientation="vertical"
                className="h-full"
              />
            </div>
            <div className="organism-live flex gap-0.5">
              <Button
                size="sm"
                variant="ghost"
                aria-label={`Mute ${label}`}
                aria-pressed={isMuted}
                onClick={() => setLiveMute(organism, role, !isMuted)}
                className="h-5 w-5 p-0 text-[10px]"
                style={isMuted ? LIT.mute : undefined}
              >
                M
              </Button>
              <Button
                size="sm"
                variant="ghost"
                aria-label={`Solo ${label}`}
                aria-pressed={isSolo}
                onClick={() => setLiveSolo(organism, isSolo ? null : role)}
                className="h-5 w-5 p-0 text-[10px]"
                style={isSolo ? LIT.solo : undefined}
              >
                S
              </Button>
            </div>
            <div className={cn('w-full h-1 rounded', color)} />
            <div className="flex items-center gap-1 text-[10px] text-gray-400">
              <Icon className="w-3 h-3" />
              <span className="truncate">{label}</span>
            </div>
          </div>
        );
      })}
    </>
  );
}
