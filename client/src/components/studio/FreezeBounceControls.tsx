import { FileAudio, Loader2, Snowflake, Sun } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { StudioTrack } from '@/hooks/useTracks';
import { trackAudioUrl } from '@/lib/trackClips';
import { isFrozen } from '@/lib/trackCommands';

interface FreezeBounceControlsProps {
  tracks: StudioTrack[];
  busy: boolean;
  onFreeze: (trackId: string) => void;
  onBounce: (trackId: string) => void;
}

/** The Mix menu's Freeze and Bounce, with every track in one list. */
export default function FreezeBounceControls({ tracks, busy, onFreeze, onBounce }: FreezeBounceControlsProps) {
  const sounding = tracks.filter((t) => t.notes?.length || trackAudioUrl(t));
  return (
    <div className="flex flex-col gap-3 p-4 text-zinc-200">
      <p className="text-xs text-zinc-400">
        Freeze swaps a track for a recording of itself, to spare your computer. Unfreeze brings the original back.
        Bounce puts the recording on a new track and mutes the original.
      </p>
      {busy && <p className="flex items-center gap-2 text-xs text-cyan-300"><Loader2 className="w-3 h-3 animate-spin" /> Rendering…</p>}
      {sounding.length === 0 && <p className="text-sm text-zinc-500">No track has anything on it yet.</p>}
      {sounding.map((track) => {
        const frozen = isFrozen(track);
        return (
          <div key={track.id} className="flex items-center gap-2">
            <span className="flex-1 truncate text-sm">{track.name}</span>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => onFreeze(track.id)}
              aria-label={`${frozen ? 'Unfreeze' : 'Freeze'} ${track.name}`} className="h-7 gap-1 text-xs">
              {frozen ? <Sun className="w-3 h-3 text-amber-400" /> : <Snowflake className="w-3 h-3 text-cyan-400" />}
              {frozen ? 'Unfreeze' : 'Freeze'}
            </Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => onBounce(track.id)}
              aria-label={`Bounce ${track.name}`} className="h-7 gap-1 text-xs">
              <FileAudio className="w-3 h-3" /> Bounce
            </Button>
          </div>
        );
      })}
    </div>
  );
}
