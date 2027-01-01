import React from 'react';
import { Play, Pause, Square, Download, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';

export const MOBILE_VIEWS = [
  ['arrangement', 'Timeline'],
  ['piano-roll', 'Notes'],
  ['beat-lab', 'Beats'],
  ['mixer', 'Mixer'],
  ['lyrics', 'Lyrics'],
  ['audio-tools', 'Tools'],
  ['ai-studio', 'Assistant'],
] as const;

interface MobileStudioLayoutProps {
  children?: React.ReactNode;
  view: string;
  onView: (view: (typeof MOBILE_VIEWS)[number][0]) => void;
  isPlaying: boolean;
  onPlay: () => void;
  onStop: () => void;
  bpm: number;
  /** Left out while there is nothing to save. */
  onSaveBeat?: () => void;
  saving?: boolean;
}

/** MIX on a phone: one thin bar, and the rest of the screen for the music. */
export default function MobileStudioLayout({
  children, view, onView, isPlaying, onPlay, onStop, bpm, onSaveBeat, saving,
}: MobileStudioLayoutProps) {
  const round = 'no-touch-expand h-9 w-9 flex-shrink-0 rounded-full flex items-center justify-center text-white';
  return (
    <div className="h-full w-full flex flex-col bg-gray-900 text-white">
      <div className="flex flex-wrap [@media(max-height:500px)]:flex-nowrap items-center gap-x-2 px-2 bg-gray-800 border-b border-gray-700 flex-shrink-0">
        <div className="flex items-center gap-2 py-1 flex-shrink-0 w-full [@media(max-height:500px)]:w-auto">
          <button type="button" aria-label={isPlaying ? 'Pause' : 'Play'} onClick={onPlay}
            className={cn(round, isPlaying ? 'bg-orange-600' : 'bg-green-600')}>
            {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
          </button>
          <button type="button" aria-label="Stop" onClick={onStop} className={cn(round, 'bg-gray-700')}>
            <Square className="w-4 h-4" />
          </button>
          <span className="text-xs font-mono">{Math.round(bpm)} <span className="text-gray-400">BPM</span></span>
          {onSaveBeat && (
            <button type="button" onClick={onSaveBeat} disabled={saving}
              className="no-touch-expand ml-auto h-9 px-3 flex items-center gap-1.5 rounded bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-xs font-bold">
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              {saving ? 'Mixing…' : 'Save Beat'}
            </button>
          )}
        </div>
        <nav aria-label="MIX views" className="flex gap-1 overflow-x-auto scrollbar-none min-w-0 flex-1 pb-1 [@media(max-height:500px)]:py-1">
          {MOBILE_VIEWS.map(([id, label]) => (
            <button key={id} type="button" onClick={() => onView(id)} aria-current={view === id ? 'page' : undefined}
              className={cn('no-touch-expand h-9 px-3 flex-shrink-0 rounded text-xs font-semibold',
                view === id ? '!bg-cyan-600 !text-white' : 'bg-gray-700/60 text-gray-300')}>
              {label}
            </button>
          ))}
        </nav>
      </div>
      <div className="flex-1 min-h-0 overflow-hidden">{children}</div>
    </div>
  );
}
