/**
 * DawArrangementView — CodedSwitch professional DAW timeline (v2)
 *
 * Features:
 *  • Clip drag (move along timeline with pointer capture)
 *  • Clip resize (right-edge drag)
 *  • Track rename (double-click name label)
 *  • Track color (click swatch → native color picker)
 *  • Per-track volume fader + pan in header
 *  • Expandable FX strip (volume, pan, send A, send B)
 *  • Mini MIDI note canvas in clips
 *  • Playhead follows TransportContext.position
 *  • Auto-scroll during playback
 */

import React, {
  memo, useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo,
} from 'react';
import { useTracks, type StudioTrack } from '@/hooks/useTracks';
import { useTransport } from '@/contexts/TransportContext';
import { useStudioStore } from '@/stores/useStudioStore';
import { canvasWidthFor } from '@/lib/canvasWidth';
import { arrangementScheduler } from '@/lib/arrangementScheduler';
import { getCopiedClip, setCopiedClip } from '@/lib/copiedClip';
import {
  addEmptyClip, clampFades, clipsOf, crossfadeClip, deleteClip, fadeClip, moveClip, pasteClip, piecesOf, resizeClip, gridBeatsFor, gridLineBeats, onGrid, splitClip, trackAudioUrl, trimClipStart,
  MIN_CLIP_BEATS, type ClipTime, type Piece, type TrackEdit, type Grid,
} from '@/lib/trackClips';
import { groupOf } from '@/lib/trackGroups';
import {
  Plus, ChevronRight, ChevronDown, ZoomIn, ZoomOut, Mic2, Piano,
  Layers, Music2, Drum, Trash2, Settings2, GripVertical, Sliders, Repeat, Download,
  X, Maximize2, Upload, Blend,
} from 'lucide-react';
import { SectionMarkers, type SectionEdit } from './SectionMarkers';
import { AutomationLane, AUTO_LANE_H, EFFECT_AUTO_PARAMS, type AutoParam } from './AutomationLane';
import type { AutoPoint } from '@/lib/mixAutomation';
import { exportStemsZip } from '@/lib/exportStems';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { onPinch } from '@/lib/pinchZoom';
import type { ArrangementClip } from '@/types/studioTracks';
import UndoRedoControls from './UndoRedoControls';
import { Scissors, Copy, ClipboardPaste, Trash, CopyPlus } from 'lucide-react';
import { useRenderCounter } from '@/lib/perf/useRenderCounter';
import { giveFile } from '@/lib/giveFile';

// ── Layout ────────────────────────────────────────────────────────────────────
const FULL_HEADER_W = 260;   // widened from 212 so track names aren't truncated
const FULL_ROW_H  = 78;      // collapsed track height
/** On a phone: the name, mute, solo and open. Everything else waits for the wide header. */
const SLIM_HEADER_W = 96;
const SLIM_ROW_H  = 52;
const FX_H        = 84;      // extra height when FX strip is open
const RULER_H     = 32;
const BASE_PX_BAR = 112;
const BEATS_PER_BAR = 4;
/** Far enough out for a whole song, far enough in to cut inside a word (about 3 px per millisecond). */
const MIN_ZOOM    = 0.05;
const MAX_ZOOM    = 64;
const ZOOM_STEP   = 1.4;
/** Drawn past each side of the screen, so scrolling only redraws now and then. */
const VIEW_MARGIN = 1200;

// ── Colour palette ────────────────────────────────────────────────────────────
const PALETTE = [
  { base: '#06b6d4', dim: 'rgba(6,182,212,0.16)',  glow: 'rgba(6,182,212,0.5)'  },
  { base: '#8b5cf6', dim: 'rgba(139,92,246,0.16)', glow: 'rgba(139,92,246,0.5)' },
  { base: '#ec4899', dim: 'rgba(236,72,153,0.16)', glow: 'rgba(236,72,153,0.5)' },
  { base: '#22c55e', dim: 'rgba(34,197,94,0.16)',  glow: 'rgba(34,197,94,0.5)'  },
  { base: '#f59e0b', dim: 'rgba(245,158,11,0.16)', glow: 'rgba(245,158,11,0.5)' },
  { base: '#f97316', dim: 'rgba(249,115,22,0.16)', glow: 'rgba(249,115,22,0.5)' },
  { base: '#3b82f6', dim: 'rgba(59,130,246,0.16)', glow: 'rgba(59,130,246,0.5)' },
  { base: '#14b8a6', dim: 'rgba(20,184,166,0.16)', glow: 'rgba(20,184,166,0.5)' },
];

interface Swatch { base: string; dim: string; glow: string; }

function resolveColor(track: StudioTrack, idx: number): Swatch {
  const userColor = (track as any).color as string | undefined;
  if (userColor) return { base: userColor, dim: `${userColor}28`, glow: `${userColor}70` };
  const kind = (track as any).kind as string;
  if (kind === 'beat')  return PALETTE[5];
  if (kind === 'vocal') return PALETTE[2];
  if (kind === 'piano') return PALETTE[0];
  return PALETTE[idx % PALETTE.length];
}

// ── KindIcon ──────────────────────────────────────────────────────────────────
function KindIcon({ kind }: { kind: string }) {
  if (kind === 'beat')  return <Drum   className="w-3 h-3" />;
  if (kind === 'vocal') return <Mic2   className="w-3 h-3" />;
  if (kind === 'piano') return <Piano  className="w-3 h-3" />;
  if (kind === 'midi')  return <Music2 className="w-3 h-3" />;
  return <Layers className="w-3 h-3" />;
}

/** The stretch of the timeline worth drawing, in px from bar 1. */
interface View { from: number; to: number }

// ── Mini MIDI notes ───────────────────────────────────────────────────────────
// Shapes, not a canvas: a long beat zoomed in is wider than any canvas may be.
const MiniNotes = memo(function MiniNotes({
  piece, view, pxPerBeat, height, color,
}: { piece: Piece; view: View; pxPerBeat: number; height: number; color: string }) {
  const { clip, notes } = piece;
  const octs = notes.map((n) => (n.octave as number) ?? 4);
  const minO = Math.min(...octs);
  const maxO = Math.max(...octs);
  const pxPerStep = pxPerBeat / 4;
  const left = clip.startBeat * pxPerBeat;

  return (
    <svg data-clip-notes width={(clip.endBeat - clip.startBeat) * pxPerBeat} height={height} style={{ display: 'block' }} fill={color} fillOpacity={0.88}>
      {notes.map((n, i) => {
        const x = (n.step ?? 0) * pxPerStep;
        const width = Math.max(2, (n.length ?? 1) * pxPerStep - 1);
        if (left + x > view.to || left + x + width < view.from) return null;
        const yF = maxO === minO ? 0.5 : 1 - (((n.octave as number) ?? 4) - minO) / (maxO - minO + 1);
        return <rect key={n.id ?? i} x={x} y={yF * (height - 5) + 2} width={width} height={3} />;
      })}
    </svg>
  );
});

// ── Clip waveform (audio tracks) ──────────────────────────────────────────────
// Drawn in real time: what is under the mouse is what a cut there will hit.
function ClipWaveform({
  clip, view, pxPerBeat, beatSec, height, color,
}: { clip: ArrangementClip; view: View; pxPerBeat: number; beatSec: number; height: number; color: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [audio, setAudio] = useState<AudioBuffer | null>(null);
  const { audioUrl, startBeat, endBeat, offsetBeat } = clip;

  useEffect(() => {
    if (!audioUrl) return;
    let current = true;
    void arrangementScheduler.loadAudioBuffer(audioUrl).then((buffer) => { if (current) setAudio(buffer); });
    return () => { current = false; };
  }, [audioUrl]);

  const clipLeft = startBeat * pxPerBeat;
  const from = Math.max(0, Math.floor(view.from - clipLeft));
  const width = Math.ceil(Math.min((endBeat - startBeat) * pxPerBeat, view.to - clipLeft)) - from;

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !audio || width < 1 || height < 2) return;
    const columns = canvasWidthFor(width);
    canvas.width  = columns;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const samples = audio.getChannelData(0);
    const perPx = (beatSec / pxPerBeat) * audio.sampleRate;
    const start = offsetBeat * beatSec * audio.sampleRate + from * perPx;
    const step  = perPx * (width / columns);
    const mid   = height / 2;
    ctx.strokeStyle  = color;
    ctx.globalAlpha  = 0.65;
    ctx.lineWidth    = 1;
    ctx.beginPath();
    for (let x = 0; x < columns; x++) {
      const first = Math.floor(start + x * step);
      if (first >= samples.length) break;
      let mn = 0, mx = 0;
      for (let i = first; i <= start + (x + 1) * step; i++) {
        const v = samples[i] ?? 0;
        if (v < mn) mn = v;
        if (v > mx) mx = v;
      }
      ctx.moveTo(x + 0.5, mid - mx * mid);
      ctx.lineTo(x + 0.5, mid - mn * mid + 0.5);
    }
    ctx.stroke();
  }, [audio, from, width, height, color, pxPerBeat, beatSec, offsetBeat]);

  if (width < 1) return null;
  return <canvas ref={ref} data-clip-wave style={{ position: 'absolute', left: from, top: 0, width, height, display: 'block' }} />;
}

// ── Drag state (kept in a ref to avoid re-renders during drag) ────────────────
interface DragState {
  type: 'move' | 'resize' | 'trim' | 'fadeIn' | 'fadeOut';
  trackId: string;
  clipId: string;
  startClientX: number;
  originalBeat: number;   // the edge being dragged, or the fade's length
}

// ── Props ─────────────────────────────────────────────────────────────────────
export type TimelineZoom = (how: 'in' | 'out' | 'fit') => void;
export interface DawArrangementViewProps {
  /** MIX's selected track: its menus act on the one highlighted here. */
  /** A phone: slim track headers, and the whole song in view. */
  compact?: boolean;
  selectedTrackId: string | null;
  onSelectTrack: (trackId: string) => void;
  /** Filled while the timeline is on screen, for the View menu. */
  zoomRef: React.MutableRefObject<TimelineZoom | null>;
  grid: Grid;
  onOpenEditor?: (trackId: string, view: 'piano-roll' | 'beat-lab' | 'lyrics') => void;
  onAddTrack?: (name: string, type: string) => void;
  /** Goes through MIX's one undo history. */
  onEditTrack: (trackId: string, edit: TrackEdit) => void;
  /** From one label on the ruler to the next, on every track. */
  onEditSection: SectionEdit;
  /** Puts a track where another one is. */
  onMoveTrack: (trackId: string, targetId: string) => void;
  onImportFiles: (files: File[]) => void;
  importing: boolean;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  snap: boolean;
  /** The piano roll, on this track, for the bottom pane. */
  renderEditor: (trackId: string) => React.ReactNode;
}

// ── Component ─────────────────────────────────────────────────────────────────
export function DawArrangementView({
  compact = false, selectedTrackId: selectedId, onSelectTrack: setSelectedId, zoomRef: menuZoomRef, grid,
  onOpenEditor, onAddTrack, onEditTrack, onEditSection, onMoveTrack, onImportFiles, importing, onUndo, onRedo, canUndo, canRedo, snap, renderEditor,
}: DawArrangementViewProps) {
  useRenderCounter('DawArrangementView');
  const { tracks, updateTrack, removeTrack } = useTracks();
  const tracksRef = useRef(tracks);
  tracksRef.current = tracks;
  const { tempo, isPlaying, setLoop, clearLoop, seek } = useTransport();
  // Playhead: subscribed directly from the store so only this component
  // re-renders at 60fps during playback (not the entire studio tree).
  const position = useStudioStore(s => s.position);
  const loop    = useStudioStore(s => s.loop);
  // Loop region in BARS (4 beats per bar)
  const loopStartBar = loop.enabled ? loop.start / 4 : null;
  const loopEndBar   = loop.enabled ? loop.end   / 4 : null;

  const [zoom,       setZoom]       = useState(1);
  const [playheadBar, setPlayheadBar] = useState(0);
  const [expandedFx,  setExpandedFx]  = useState<Set<string>>(new Set());
  const [showAutoIds, setShowAutoIds] = useState<Set<string>>(new Set());
  const [autoParams,  setAutoParams]  = useState<Record<string, AutoParam>>({});
  const [editingId,   setEditingId]   = useState<string | null>(null);
  const [editName,    setEditName]    = useState('');
  // ── Multi-clip selection + context menu ──
  const [selectedClipIds, setSelectedClipIds] = useState<Set<string>>(new Set());
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; trackId: string; clipId: string; beat: number } | null>(null);
  // ── Inline editor (Ableton-style bottom split pane) ────────────────────────
  const [editorTrackId, setEditorTrackId]   = useState<string | null>(null);
  const [splitPercent,  setSplitPercent]     = useState(35);  // % of height for arrangement (smaller = more room for piano roll)
  const splitDragRef  = useRef<{ startY: number; startPercent: number } | null>(null);
  const containerRef  = useRef<HTMLDivElement>(null);
  const editorTrack   = editorTrackId ? tracks.find(t => t.id === editorTrackId) : null;

  // Drag handler for split resize
  useEffect(() => {
    if (!splitDragRef.current) return;
    const onMove = (e: PointerEvent) => {
      if (!splitDragRef.current || !containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      const dy = e.clientY - splitDragRef.current.startY;
      const pctDelta = (dy / rect.height) * 100;
      setSplitPercent(Math.max(25, Math.min(80, splitDragRef.current.startPercent + pctDelta)));
    };
    const onUp = () => { splitDragRef.current = null; };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); };
  });

  // The track being dragged by its icon, and the one it is over
  const [carried, setCarried] = useState<{ id: string; over: string | null } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Loop region drag on ruler
  const loopDragRef = useRef<{ startClientX: number; startBar: number } | null>(null);

  // Where a clip is while it is being dragged, not yet committed
  const [localPos, setLocalPos] = useState<Record<string, Partial<ArrangementClip>>>({});
  const dragRef = useRef<DragState | null>(null);
  const colorInputRef = useRef<HTMLInputElement>(null);
  const colorTargetId = useRef<string | null>(null);

  const [slim, setSlim] = useState(compact);
  const HEADER_W = slim ? SLIM_HEADER_W : FULL_HEADER_W;
  const ROW_H = slim ? SLIM_ROW_H : FULL_ROW_H;

  const outerRef = useRef<HTMLDivElement>(null);
  const pxPerBar = BASE_PX_BAR * zoom;
  const pxPerBeat = pxPerBar / BEATS_PER_BAR;
  const gridBeats = gridBeatsFor(grid, pxPerBeat);
  const lineBeats = gridLineBeats(gridBeats, pxPerBeat);
  /** Alt goes anywhere, as does turning Snap off. */
  const snapBeat = useCallback((beat: number, free = false) =>
    Math.max(0, snap && !free ? Math.round(beat / gridBeats) * gridBeats : beat), [snap, gridBeats]);

  // ── What is on screen, and zooming around a point that stays put ───────────
  const [view, setView] = useState<View>({ from: 0, to: 3000 });
  const measureView = useCallback(() => {
    const el = outerRef.current;
    if (!el) return;
    const left = el.scrollLeft;
    const right = left + el.clientWidth;
    setView((prev) => (prev.from <= Math.max(0, left - 100) && prev.to >= right + 100 && prev.to - prev.from <= right - left + VIEW_MARGIN * 2.5
      ? prev
      : { from: Math.max(0, left - VIEW_MARGIN), to: right + VIEW_MARGIN }));
  }, []);
  const anchorRef = useRef<{ beat: number; x: number } | null>(null);
  const zoomTo = useCallback((next: number, clientX?: number) => {
    const el = outerRef.current;
    const clamped = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, next));
    if (el) {
      const playheadX = (useStudioStore.getState().position * pxPerBeat) - el.scrollLeft;
      const width = el.clientWidth - HEADER_W;
      const x = clientX !== undefined ? Math.max(0, clientX - el.getBoundingClientRect().left - HEADER_W)
        : playheadX >= 0 && playheadX <= width ? playheadX : width / 2;
      anchorRef.current = { beat: (el.scrollLeft + x) / pxPerBeat, x };
    }
    setZoom(clamped);
  }, [pxPerBeat, HEADER_W]);
  useLayoutEffect(() => {
    const el = outerRef.current;
    const anchor = anchorRef.current;
    if (el && anchor) el.scrollLeft = anchor.beat * pxPerBeat - anchor.x;
    anchorRef.current = null;
    if (el) setView({ from: Math.max(0, el.scrollLeft - VIEW_MARGIN), to: el.scrollLeft + el.clientWidth + VIEW_MARGIN });
  }, [pxPerBeat]);
  useEffect(() => {
    window.addEventListener('resize', measureView);
    return () => window.removeEventListener('resize', measureView);
  }, [measureView]);
  // Ctrl + wheel (a trackpad pinch sends the same). Not passive, or the whole page zooms.
  const zoomToRef = useRef(zoomTo);
  zoomToRef.current = zoomTo;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  useEffect(() => {
    const el = outerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      zoomToRef.current(zoomRef.current * Math.exp(-Math.max(-100, Math.min(100, e.deltaY)) * 0.004), e.clientX);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    const stopPinch = onPinch(el, (factor, x) => zoomToRef.current(zoomRef.current * factor, x),
      () => { dragRef.current = null; setLocalPos({}); });
    return () => { stopPinch(); el.removeEventListener('wheel', onWheel); };
  }, []);

  // ── Stems export ──────────────────────────────────────────────────────────
  // One zip: a WAV of every audible track, plus the notes as MIDI.
  const { toast } = useToast();
  const [exportingStems, setExportingStems] = useState(false);
  const exportStems = useCallback(async () => {
    if (exportingStems) return;
    setExportingStems(true);
    try {
      const zip = await exportStemsZip(tracks as any, tempo);
      if (!zip) {
        toast({ title: 'Nothing to export', description: 'Add notes or audio first, or unmute a track.' });
        return;
      }
      if (!giveFile(new Blob([new Uint8Array(zip.data)], { type: 'application/zip' }), `codedswitch-stems-${Date.now()}.zip`)) return;
      if (zip.missing.length) {
        toast({ title: 'Some sounds are missing', description: `Could not load: ${zip.missing.join(', ')}`, variant: 'destructive' });
      }
    } catch (err) {
      console.error('Stems export failed', err);
      toast({ title: 'Stems export failed', description: String((err as Error)?.message ?? err), variant: 'destructive' });
    } finally {
      setExportingStems(false);
    }
  }, [tracks, tempo, exportingStems, toast]);

  // Transport position → bars (4/4 assumed)
  useEffect(() => { setPlayheadBar(position / 4); }, [position]);

  // Auto-scroll playhead
  useEffect(() => {
    if (!isPlaying || !outerRef.current) return;
    const el = outerRef.current;
    const phPx = HEADER_W + playheadBar * pxPerBar;
    if (phPx > el.scrollLeft + el.clientWidth - 80) {
      el.scrollLeft = phPx - el.clientWidth * 0.25;
    }
  }, [isPlaying, playheadBar, pxPerBar]);

  // Imported audio does not always know its own length; the file does.
  const [audioSeconds, setAudioSeconds] = useState<Record<string, number>>({});
  useEffect(() => {
    let current = true;
    for (const t of tracks) {
      const url = trackAudioUrl(t);
      if (!url || !t.data?.lengthUnknown) continue;
      void arrangementScheduler.loadAudioBuffer(url).then((buffer) => {
        if (current && buffer) setAudioSeconds((prev) => (prev[url] ? prev : { ...prev, [url]: buffer.duration }));
      });
    }
    return () => { current = false; };
  }, [tracks]);
  const timeOf = useCallback((t: StudioTrack): ClipTime => {
    const seconds = t.data?.lengthUnknown ? audioSeconds[trackAudioUrl(t) ?? ''] : undefined;
    return { bpm: tempo, audioBeats: seconds === undefined ? undefined : (seconds * tempo) / 60 };
  }, [audioSeconds, tempo]);

  const songBars = useMemo(() => {
    let end = 0;
    for (const t of tracks) for (const c of clipsOf(t, timeOf(t))) end = Math.max(end, c.endBeat);
    return Math.ceil(end / BEATS_PER_BAR);
  }, [tracks, timeOf]);
  const totalBars = Math.max(32, songBars + 16);

  useEffect(() => {
    menuZoomRef.current = (how) => {
      if (how !== 'fit') return zoomTo(how === 'in' ? zoom * ZOOM_STEP : zoom / ZOOM_STEP);
      const width = (outerRef.current?.clientWidth ?? 0) - HEADER_W - 24;
      zoomTo(width / (Math.max(4, songBars) * BASE_PX_BAR), 0);
      requestAnimationFrame(() => { if (outerRef.current) outerRef.current.scrollLeft = 0; });
    };
    return () => { menuZoomRef.current = null; };
  }, [menuZoomRef, zoomTo, zoom, songBars, HEADER_W]);

  // A phone opens on the whole song, once there is one.
  const fittedRef = useRef(!compact);
  useEffect(() => {
    if (fittedRef.current || !songBars) return;
    fittedRef.current = true;
    menuZoomRef.current?.('fit');
  }, [songBars, menuZoomRef]);

  const totalW = totalBars * pxPerBar;

  // Row height helper (expanded FX / automation lane adds height)
  const rowH = useCallback((id: string) => {
    let h = ROW_H;
    if (expandedFx.has(id))  h += FX_H;
    if (showAutoIds.has(id)) h += AUTO_LANE_H;
    return h;
  }, [expandedFx, showAutoIds]);

  const piecesByTrack = useMemo(
    () => new Map(tracks.map((t) => [t.id, piecesOf(t, timeOf(t))])),
    [tracks, timeOf],
  );
  const findClip = useCallback((clipId: string) => {
    for (const track of tracks) {
      const piece = piecesByTrack.get(track.id)?.find((p) => p.clip.id === clipId);
      if (piece) return { track, piece };
    }
    return null;
  }, [tracks, piecesByTrack]);
  const placeOf = (clip: ArrangementClip): ArrangementClip => ({ ...clip, ...localPos[clip.id] });

  // ── Drag handlers ────────────────────────────────────────────────────────────
  const startDrag = (e: React.PointerEvent, type: DragState['type'], track: StudioTrack, clip: ArrangementClip) => {
    if (e.button !== 0) return; // the right button opens the menu
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      type, trackId: track.id, clipId: clip.id, startClientX: e.clientX,
      originalBeat: type === 'resize' ? clip.endBeat : type === 'fadeIn' ? clip.fadeInBeats : type === 'fadeOut' ? clip.fadeOutBeats : clip.startBeat,
    };
  };

  const onDragMove = (e: React.PointerEvent, clip: ArrangementClip) => {
    const drag = dragRef.current;
    if (!drag || drag.clipId !== clip.id) return;
    if (Math.abs(e.clientX - drag.startClientX) < 3 && !localPos[clip.id]) return; // a click, not a drag
    const by = (e.clientX - drag.startClientX) / pxPerBeat;
    const beat = snapBeat(drag.originalBeat + by, e.altKey);
    const least = Math.max(MIN_CLIP_BEATS, snap && !e.altKey ? gridBeats : 0);
    const { startBeat, endBeat, offsetBeat } = clip;
    let place: Partial<ArrangementClip>;
    if (drag.type === 'move') place = { startBeat: beat, endBeat: beat + endBeat - startBeat };
    else if (drag.type === 'resize') place = { endBeat: Math.max(startBeat + least, beat) };
    else if (drag.type === 'fadeIn') place = clampFades(clip, { fadeInBeats: drag.originalBeat + by });
    else if (drag.type === 'fadeOut') place = clampFades(clip, { fadeOutBeats: drag.originalBeat - by });
    else {
      const earliest = clip.type === 'audio' ? Math.max(0, startBeat - offsetBeat) : 0;
      const start = Math.min(Math.max(startBeat, endBeat - least), Math.max(earliest, beat));
      place = { startBeat: start, offsetBeat: offsetBeat + start - startBeat };
    }
    setLocalPos({ [clip.id]: place });
  };

  const applyEdit = useCallback((track: StudioTrack, edit: TrackEdit | null) => {
    if (edit) onEditTrack(track.id, edit);
    return edit !== null;
  }, [onEditTrack]);

  const onDragEnd = (track: StudioTrack, clip: ArrangementClip) => {
    const drag = dragRef.current;
    if (!drag || drag.clipId !== clip.id) return;
    dragRef.current = null;
    const place = localPos[clip.id];
    setLocalPos({});
    if (!place) return;
    const to = { ...clip, ...place };
    const time = timeOf(track);
    if (drag.type === 'fadeIn') applyEdit(track, fadeClip(track, clip.id, { fadeInBeats: to.fadeInBeats }, time));
    else if (drag.type === 'fadeOut') applyEdit(track, fadeClip(track, clip.id, { fadeOutBeats: to.fadeOutBeats }, time));
    else if (to.startBeat === clip.startBeat && to.endBeat === clip.endBeat) return;
    else if (drag.type === 'move') applyEdit(track, moveClip(track, clip.id, to.startBeat, time));
    else if (drag.type === 'trim') applyEdit(track, trimClipStart(track, clip.id, to.startBeat, time));
    else applyEdit(track, resizeClip(track, clip.id, to.endBeat, time));
  };

  // ── Automation helpers ────────────────────────────────────────────────────────
  const getAutoPoints = useCallback((track: StudioTrack, param: AutoParam): AutoPoint[] => {
    return ((track as any).automation?.[param] ?? []) as AutoPoint[];
  }, []);

  const setAutoPoints = useCallback((track: StudioTrack, param: AutoParam, pts: AutoPoint[]) => {
    const prev = (track as any).automation ?? {};
    updateTrack(track.id, { automation: { ...prev, [param]: pts } } as any);
  }, [updateTrack]);

  // ── Rename ──────────────────────────────────────────────────────────────────
  const startRename = useCallback((track: StudioTrack) => {
    setEditingId(track.id);
    setEditName(track.name);
  }, []);

  const commitRename = useCallback((track: StudioTrack) => {
    if (editName.trim()) updateTrack(track.id, { name: editName.trim() } as any);
    setEditingId(null);
  }, [editName, updateTrack]);

  // ── Clip operations ──────────────────────────────────────────────────────────
  const handlePaste = useCallback((track: StudioTrack, beat: number) => {
    const copied = getCopiedClip();
    if (!copied) return;
    if (!applyEdit(track, pasteClip(track, copied, beat, timeOf(track)))) {
      toast({ title: 'That clip does not fit on this track', description: 'Audio goes on audio tracks, notes on instrument tracks.' });
    }
  }, [applyEdit, timeOf, toast]);

  const handleDuplicate = useCallback((track: StudioTrack, piece: Piece) => {
    applyEdit(track, pasteClip(track, piece, piece.clip.endBeat, timeOf(track)));
  }, [applyEdit, timeOf]);

  const handleSplit = useCallback((track: StudioTrack, clipId: string, beat: number) => {
    if (!applyEdit(track, splitClip(track, clipId, beat, timeOf(track)))) {
      toast({ title: 'Nothing to cut there', description: 'Click the ruler to put the playhead inside the clip, or right-click the clip and choose Cut here.' });
    }
  }, [applyEdit, timeOf, toast]);

  const handleCrossfade = async (track: StudioTrack, clip: ArrangementClip) => {
    const buffer = clip.audioUrl ? await arrangementScheduler.loadAudioBuffer(clip.audioUrl) : null;
    const now = tracksRef.current.find((t) => t.id === track.id); // it may have changed while the file loaded
    if (!now) return;
    if (!buffer || !applyEdit(now, crossfadeClip(now, clip.id, (buffer.duration * tempo) / 60, timeOf(now)))) {
      toast({ title: 'No crossfade here', description: 'It joins two different pieces of audio that touch. Drag the next clip up against this one first. One of them also needs some trimmed-off sound to blend with.' });
    }
  };

  const handleDelete = useCallback((clipId: string) => {
    const found = findClip(clipId);
    if (found) applyEdit(found.track, deleteClip(found.track, clipId, timeOf(found.track)));
    setSelectedClipIds((prev) => { const next = new Set(prev); next.delete(clipId); return next; });
  }, [findClip, applyEdit, timeOf]);

  // Shortcuts belong to whatever was clicked last: the piano roll below has its own.
  const activeRef = useRef(true);
  useEffect(() => {
    const onDown = (e: PointerEvent) => { activeRef.current = !!outerRef.current?.contains(e.target as Node); };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, []);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (!activeRef.current || e.altKey) return;
      if ((e.target as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable="true"], [role="dialog"]')) return;
      const id: string | undefined = selectedClipIds.values().next().value;
      const found = id ? findClip(id) : null;
      if (!found) return;
      const { track, piece } = found;
      const key = e.key.toLowerCase();
      const ctrl = e.ctrlKey || e.metaKey;
      const playhead = useStudioStore.getState().position;
      if (key === 'delete' || key === 'backspace') selectedClipIds.forEach(handleDelete);
      else if (ctrl && key === 'd') handleDuplicate(track, piece);
      else if (ctrl && key === 'c') setCopiedClip(piece);
      else if (ctrl && key === 'v') handlePaste(track, snapBeat(playhead));
      else if (!ctrl && key === 's') handleSplit(track, piece.clip.id, playhead);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [selectedClipIds, findClip, snapBeat, handleDelete, handleDuplicate, handlePaste, handleSplit]);

  // Close context menu on click outside
  useEffect(() => {
    if (!contextMenu) return;
    const handler = () => setContextMenu(null);
    window.addEventListener('click', handler);
    return () => window.removeEventListener('click', handler);
  }, [contextMenu]);

  // ── Color picker ─────────────────────────────────────────────────────────────
  const openColorPicker = useCallback((trackId: string) => {
    colorTargetId.current = trackId;
    colorInputRef.current?.click();
  }, []);

  const onColorChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const id = colorTargetId.current;
    if (!id) return;
    updateTrack(id, { color: e.target.value } as any);
  }, [updateTrack]);

  // ── Open editor ─────────────────────────────────────────────────────────────
  const trackBtn = slim ? 'w-7 h-6' : 'w-5 h-5';
  const openEditor = useCallback((track: StudioTrack) => {
    if (compact && onOpenEditor) { // no room for two panes
      const kind = (track as { kind?: string }).kind;
      onOpenEditor(track.id, kind === 'beat' ? 'beat-lab' : kind === 'vocal' ? 'lyrics' : 'piano-roll');
      return;
    }
    const kind = (track as any).kind as string;
    // Beat and vocal tracks still open in their dedicated tabs
    if (kind === 'beat' || kind === 'vocal') {
      onOpenEditor?.(track.id, kind === 'beat' ? 'beat-lab' : 'lyrics');
      return;
    }
    // MIDI/piano tracks open inline in the Ableton-style bottom pane
    setEditorTrackId(track.id);
    setSelectedId(track.id);
  }, [compact, onOpenEditor, setSelectedId]);

  // ── Ruler: only what is on screen, with finer lines the closer you are ───────
  const rulerMarks = useMemo(() => {
    const marks: React.ReactNode[] = [];
    const every = Math.max(1, 2 ** Math.ceil(Math.log2(36 / pxPerBar))); // room for the numbers
    const lines = lineBeats < BEATS_PER_BAR ? lineBeats : BEATS_PER_BAR * every;
    const last = Math.min(totalBars * BEATS_PER_BAR, view.to / pxPerBeat);
    for (let i = Math.floor(view.from / pxPerBeat / lines); i * lines < last; i++) {
      const beat = i * lines;
      const bar = onGrid(beat, BEATS_PER_BAR);
      const wholeBeat = onGrid(beat, 1);
      const sixteenth = onGrid(beat, 0.25);
      marks.push(
        <div key={i} className="absolute bottom-0 w-px pointer-events-none"
          style={{ left: beat * pxPerBeat, height: bar ? '100%' : wholeBeat ? 10 : sixteenth ? 6 : 3, backgroundColor: bar ? 'rgba(6,182,212,0.3)' : 'rgba(255,255,255,0.22)' }}
        />,
      );
      if (bar || (wholeBeat && pxPerBeat > 60) || (sixteenth && pxPerBeat > 300)) {
        const inBar = beat % BEATS_PER_BAR;
        marks.push(
          <span key={`n${i}`} className={cn('absolute bottom-1 ml-1 text-[10px] font-mono select-none pointer-events-none', bar ? 'text-cyan-400/80 font-semibold' : 'text-gray-500')}
            style={{ left: beat * pxPerBeat }}
          >
            {Math.floor(beat / BEATS_PER_BAR + 1e-6) + 1}{!bar && `.${Math.floor(inBar) + 1}`}{!wholeBeat && `.${(inBar % 1) * 4 + 1}`}
          </span>,
        );
      }
    }
    return marks;
  }, [totalBars, pxPerBar, pxPerBeat, lineBeats, view]);
  const laneGrid = useMemo(() => {
    const line = (every: number, alpha: number) => `repeating-linear-gradient(90deg, rgba(6,182,212,${alpha}) 0 1px, transparent 1px ${every}px)`;
    return [line(pxPerBar * 4, 0.12), ...(pxPerBar >= 20 ? [line(pxPerBar, 0.06)] : []), ...(lineBeats < BEATS_PER_BAR ? [line(lineBeats * pxPerBeat, 0.04)] : [])].join(', ');
  }, [pxPerBar, pxPerBeat, lineBeats]);

  const playheadLeft = HEADER_W + playheadBar * pxPerBar;

  return (
    <div ref={containerRef} className="flex flex-col h-full bg-[#06080f] overflow-hidden phone-dense">

      {/* ── Arrangement pane (top) ──────────────────────────────────────────── */}
      <div className="flex flex-col overflow-hidden min-h-0" style={{ flex: editorTrackId ? `0 0 ${splitPercent}%` : '1 1 100%' }}>

      {/* ── Toolbar ───────────────────────────────────────────────────────────── */}
      <div className={cn('flex-shrink-0 flex items-center gap-2 px-3 border-b border-white/[0.06]', compact ? 'py-1 overflow-x-auto whitespace-nowrap phone-bar [&>*]:flex-shrink-0' : 'py-1.5')}>
        {!compact && <span className="text-[10px] font-mono uppercase tracking-[0.25em] text-cyan-500/40">Timeline</span>}

        <div className="flex items-center gap-1">
          <button onClick={() => zoomTo(zoom / ZOOM_STEP)}
            className="p-1 rounded hover:bg-white/10 text-gray-600 hover:text-white transition-colors" title="Zoom out">
            <ZoomOut className="w-3 h-3" />
          </button>
          <input type="range" aria-label="Zoom" min={Math.log2(MIN_ZOOM)} max={Math.log2(MAX_ZOOM)} step="any" value={Math.log2(zoom)}
            title="Zoom (Ctrl + mouse wheel zooms where you point)"
            onChange={e => zoomTo(2 ** Number(e.target.value))}
            className="w-28 h-1 accent-cyan-400 cursor-pointer" />
          <button onClick={() => zoomTo(zoom * ZOOM_STEP)}
            className="p-1 rounded hover:bg-white/10 text-gray-600 hover:text-white transition-colors" title="Zoom in">
            <ZoomIn className="w-3 h-3" />
          </button>
        </div>

        <div className="w-px h-4 bg-white/10 mx-1" />

        <UndoRedoControls onUndo={onUndo} onRedo={onRedo} canUndo={canUndo} canRedo={canRedo} />

        <div className="w-px h-4 bg-white/10 mx-1" />

        <button onClick={() => onAddTrack?.('New Track', 'midi')}
          className="flex items-center gap-1 px-2.5 py-1 rounded border border-cyan-500/20 bg-cyan-500/8 hover:bg-cyan-500/20 hover:border-cyan-400/40 text-[11px] text-cyan-400/70 hover:text-cyan-100 transition-all">
          <Plus className="w-3 h-3" /> Add Track
        </button>
        <button onClick={() => fileInputRef.current?.click()} disabled={importing}
          title="Add audio files from your computer. You can also drop them on the timeline."
          className="flex items-center gap-1 px-2.5 py-1 rounded border border-cyan-500/20 bg-cyan-500/8 hover:bg-cyan-500/20 hover:border-cyan-400/40 text-[11px] text-cyan-400/70 hover:text-cyan-100 transition-all disabled:opacity-50">
          <Upload className="w-3 h-3" /> {importing ? 'Adding…' : 'Add audio'}
        </button>
        <input ref={fileInputRef} type="file" accept="audio/*" multiple aria-label="Add audio files" className="hidden"
          onChange={e => { onImportFiles(Array.from(e.target.files ?? [])); e.target.value = ''; }} />

        {/* Loop toggle */}
        <button
          onClick={() => loop.enabled ? clearLoop() : setLoop({ enabled: true, start: 0, end: 8 })}
          className={cn(
            'flex items-center gap-1 px-2.5 py-1 rounded border text-[11px] transition-all',
            loop.enabled
              ? 'border-green-500/50 bg-green-500/20 text-green-300 hover:bg-green-500/30'
              : 'border-white/10 bg-white/5 text-gray-600 hover:text-green-400 hover:border-green-500/30'
          )}
          title={loop.enabled ? 'Disable loop (drag on ruler to set region)' : 'Enable loop — then drag on the ruler to set region'}
        >
          <Repeat className="w-3 h-3" />
          {loop.enabled ? `Loop ${loopStartBar?.toFixed(1)}–${loopEndBar?.toFixed(1)} bars` : 'Loop'}
        </button>

        <div className="ml-auto flex items-center gap-2">
          <button
            onClick={exportStems}
            className="flex items-center gap-1 px-2.5 py-1 rounded border border-violet-500/20 bg-violet-500/8 hover:bg-violet-500/20 hover:border-violet-400/40 text-[11px] text-violet-400/70 hover:text-violet-100 transition-all"
            title="Download every track as its own file (audio as WAV, instruments as MIDI) in one zip"
            disabled={exportingStems}
          >
            <Download className="w-3 h-3" /> {exportingStems ? 'Rendering…' : 'Export Stems'}
          </button>
          <span className="font-mono text-[10px] text-gray-700">
            {tracks.length} track{tracks.length !== 1 ? 's' : ''} · {tempo} BPM
          </span>
        </div>
      </div>

      {/* Hidden color input — triggered programmatically */}
      <input ref={colorInputRef} type="color" aria-label="Track colour" className="sr-only" onChange={onColorChange} />

      {/* ── Main scrollable viewport ──────────────────────────────────────────── */}
      <div ref={outerRef} className="flex-1 overflow-auto relative touch-pan-x touch-pan-y" onScroll={measureView}
        onDragOver={e => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); }}
        onDrop={e => {
          if (!e.dataTransfer.files.length) return;
          e.preventDefault();
          onImportFiles(Array.from(e.dataTransfer.files));
        }}>
        {/* Inner logical canvas */}
        <div className="relative" style={{ width: HEADER_W + totalW, minHeight: 200 }}>

          {/* ── Sticky ruler row ────────────────────────────────────────────────── */}
          <div className="sticky top-0 z-30 flex flex-shrink-0" style={{ height: RULER_H }}>
            <div className="sticky left-0 z-10 flex-shrink-0 flex items-end pb-1 px-3 border-r border-b border-white/[0.06]"
              style={{ width: HEADER_W, backgroundColor: '#06080f' }}>
              {compact ? (
                <button type="button" onClick={() => setSlim((on) => !on)} aria-expanded={!slim}
                  className="text-[10px] font-semibold text-cyan-300 w-full text-left">
                  {slim ? 'Tracks ▸' : '◂ Less'}
                </button>
              ) : <span className="text-[9px] font-mono text-gray-800 uppercase tracking-widest">Bars</span>}
            </div>
            <div className="relative flex-1 border-b border-white/[0.06] overflow-hidden"
              style={{ width: totalW, backgroundColor: '#07090e', cursor: 'crosshair' }}
              onPointerDown={e => {
                if (e.button !== 0) return;
                const x = e.clientX - e.currentTarget.getBoundingClientRect().left;
                // A click moves the playhead. With Loop on, a drag draws the region.
                seek(snapBeat(x / pxPerBeat, e.altKey));
                if (!loop.enabled) return;
                loopDragRef.current = { startClientX: e.clientX, startBar: Math.max(0, Math.floor(x / pxPerBar)) };
                e.currentTarget.setPointerCapture(e.pointerId);
              }}
              onPointerMove={e => {
                if (!loopDragRef.current || !loop.enabled) return;
                const dx = e.clientX - loopDragRef.current.startClientX;
                if (Math.abs(dx) < 4) return;
                const deltaBars = dx / pxPerBar;
                const s = loopDragRef.current.startBar;
                const endBar = Math.max(s + 1, Math.round(s + deltaBars));
                setLoop({ enabled: true, start: s * 4, end: endBar * 4 });
              }}
              onPointerUp={() => { loopDragRef.current = null; }}
            >
              {rulerMarks}
              {/* Section markers */}
              <SectionMarkers
                pxPerBar={pxPerBar}
                headerWidth={0}
                rulerHeight={RULER_H}
                onEditSection={onEditSection}
              />
              {/* Loop region highlight on ruler */}
              {loop.enabled && loopStartBar !== null && loopEndBar !== null && (
                <div
                  className="absolute top-0 bottom-0 pointer-events-none"
                  style={{
                    left:            loopStartBar * pxPerBar,
                    width:           (loopEndBar - loopStartBar) * pxPerBar,
                    backgroundColor: 'rgba(34,197,94,0.15)',
                    borderLeft:      '2px solid rgba(34,197,94,0.6)',
                    borderRight:     '2px solid rgba(34,197,94,0.6)',
                  }}
                />
              )}
            </div>
          </div>

          {/* ── Track rows ────────────────────────────────────────────────────────── */}
          {tracks.map((track, i) => {
            const color      = resolveColor(track, i);
            const isSelected = selectedId === track.id;
            const isFxOpen   = expandedFx.has(track.id);
            const isAutoOpen = showAutoIds.has(track.id);
            const rh         = rowH(track.id);
            const innerH     = ROW_H - 14;
            const vol        = (track as any).volume ?? 0.8;
            const pan        = (track as any).pan    ?? 0;
            const sendA      = (track as any).sendA  ?? -60;
            const sendB      = (track as any).sendB  ?? -60;
            const lowEq      = (track as any).lowEq  ?? 0;
            const highEq     = (track as any).highEq ?? 0;
            const pieces     = piecesByTrack.get(track.id) ?? [];
            const autoParam  = autoParams[track.id] ?? 'volume';

            return (
              <div key={track.id} className="flex" data-track={track.id}
                style={{ height: rh, borderBottom: '1px solid rgba(255,255,255,0.04)', boxShadow: carried && carried.over === track.id && carried.id !== track.id ? 'inset 0 0 0 1px #22d3ee' : undefined }}
                onDragOver={e => {
                  if (!carried) return;
                  e.preventDefault();
                  if (carried.over !== track.id) setCarried({ ...carried, over: track.id });
                }}
                onDrop={e => {
                  if (!carried) return;
                  e.preventDefault();
                  onMoveTrack(carried.id, track.id);
                  setCarried(null);
                }}
                onClick={() => setSelectedId(track.id)}
              >

                {/* ── Sticky track header ───────────────────────────────────────── */}
                <div
                  className={cn(
                    'sticky left-0 z-20 flex-shrink-0 flex flex-col group cursor-pointer transition-colors',
                    isSelected ? 'bg-[#12141b]' : 'bg-[#06080f] hover:bg-[#0c0e15]'
                  )}
                  style={{ width: HEADER_W, height: rh, borderRight: '1px solid rgba(255,255,255,0.06)' }}
                >
                  {/* ── Main header row (ROW_H tall) ─────────────────────────── */}
                  <div className={cn('flex relative px-2', slim ? 'flex-col justify-center gap-1' : 'items-center gap-1.5')} style={{ height: ROW_H }}>
                    {/* Track color strip — click to change color */}
                    <button
                      className="absolute left-0 top-2 bottom-2 w-[3px] rounded-full hover:w-[5px] transition-all"
                      style={{ backgroundColor: color.base }}
                      onClick={e => { e.stopPropagation(); openColorPicker(track.id); }}
                      title="Change track color"
                    />

                    {/* Kind icon */}
                    {!slim && <div className="ml-2 w-6 h-6 rounded flex items-center justify-center flex-shrink-0 cursor-grab active:cursor-grabbing"
                      style={{ backgroundColor: color.dim, border: `1px solid ${color.base}45`, color: color.base }}
                      role="button" tabIndex={0} draggable
                      aria-label={`Move ${track.name}: up and down arrow keys`}
                      title="Drag up or down to move this track"
                      onDragStart={e => {
                        e.dataTransfer.effectAllowed = 'move';
                        e.dataTransfer.setData('text/plain', track.id); // Firefox drags nothing without it
                        setCarried({ id: track.id, over: null });
                      }}
                      onDragEnd={() => setCarried(null)}
                      onKeyDown={e => {
                        const target = tracks[i + ({ ArrowUp: -1, ArrowDown: 1 }[e.key] ?? NaN)];
                        if (!target) return;
                        e.preventDefault();
                        onMoveTrack(track.id, target.id);
                      }}>
                      <KindIcon kind={(track as any).kind ?? 'midi'} />
                    </div>}

                    {/* Name (editable) */}
                    <div className={slim ? 'w-full min-w-0' : 'flex-1 min-w-0'}>
                      {editingId === track.id ? (
                        <input
                          autoFocus
                          value={editName}
                          onChange={e => setEditName(e.target.value)}
                          onBlur={() => commitRename(track)}
                          onKeyDown={e => {
                            if (e.key === 'Enter') commitRename(track);
                            if (e.key === 'Escape') setEditingId(null);
                          }}
                          onClick={e => e.stopPropagation()}
                          className="w-full bg-transparent border-b border-cyan-400 text-xs text-cyan-100 outline-none font-medium"
                        />
                      ) : (
                        <div
                          className="text-xs font-medium text-gray-200 truncate leading-tight"
                          onDoubleClick={e => { e.stopPropagation(); startRename(track); }}
                          title="Double-click to rename"
                        >
                          {track.name}
                        </div>
                      )}
                      {!slim && (track as any).instrument && (
                        <div className="text-[10px] text-gray-500 truncate">{(track as any).instrument}</div>
                      )}
                      {!slim && groupOf(track) && (
                        <div className="text-[10px] font-semibold truncate" style={{ color: groupOf(track)!.color }} title="Mute, solo and volume move this whole group">
                          ● {groupOf(track)!.name}
                        </div>
                      )}
                    </div>

                    {/* Control buttons (visible on hover) */}
                    <div className={cn("flex items-center gap-0.5 group-hover:opacity-100 focus-within:opacity-100 transition-opacity flex-shrink-0", track.muted || track.solo ? "opacity-100" : "opacity-0", compact && 'opacity-100')}>
                      <button
                        onClick={e => { e.stopPropagation(); updateTrack(track.id, { muted: !(track as any).muted } as any); }}
                        className={cn(trackBtn, 'rounded text-[9px] font-bold flex items-center justify-center transition-colors',
                          (track as any).muted ? 'bg-red-600 text-white' : 'bg-white/10 text-gray-500 hover:text-white')}
                        title="Mute"
                      >M</button>
                      <button
                        onClick={e => { e.stopPropagation(); updateTrack(track.id, { solo: !(track as any).solo } as any); }}
                        className={cn(trackBtn, 'rounded text-[9px] font-bold flex items-center justify-center transition-colors',
                          (track as any).solo ? 'bg-yellow-400 text-black' : 'bg-white/10 text-gray-500 hover:text-white')}
                        title="Solo"
                      >S</button>
                      <button
                        onClick={e => { e.stopPropagation(); openEditor(track); }}
                        className={cn(trackBtn, "rounded bg-white/10 text-gray-500 hover:text-cyan-400 flex items-center justify-center transition-colors")}
                        title="Open in editor"
                      ><ChevronRight className="w-3 h-3" /></button>
                      {!slim && <>
                      <button
                        onClick={e => { e.stopPropagation(); setExpandedFx(s => { const n = new Set(s); n.has(track.id) ? n.delete(track.id) : n.add(track.id); return n; }); }}
                        className={cn(trackBtn, 'rounded flex items-center justify-center transition-colors',
                          isFxOpen ? 'bg-cyan-500/30 text-cyan-300' : 'bg-white/10 text-gray-500 hover:text-cyan-400')}
                        title="FX / EQ strip"
                      ><Sliders className="w-2.5 h-2.5" /></button>
                      <button
                        onClick={e => { e.stopPropagation(); setShowAutoIds(s => { const n = new Set(s); n.has(track.id) ? n.delete(track.id) : n.add(track.id); return n; }); }}
                        className={cn(trackBtn, 'rounded flex items-center justify-center transition-colors text-[8px] font-black',
                          isAutoOpen ? 'bg-amber-500/30 text-amber-300' : 'bg-white/10 text-gray-500 hover:text-amber-400')}
                        title="Automation lane"
                      >A</button>
                      <button
                        onClick={e => { e.stopPropagation(); removeTrack(track.id); }}
                        className={cn(trackBtn, "rounded bg-white/10 text-gray-600 hover:text-red-400 flex items-center justify-center transition-colors")}
                        title="Delete"
                      ><Trash2 className="w-2.5 h-2.5" /></button>
                      </>}
                    </div>
                  </div>

                  {/* ── FX strip (expanded) ─────────────────────────────────── */}
                  {isFxOpen && (
                    <div className="px-3 py-2 border-t border-white/[0.06] bg-black/40"
                      style={{ height: FX_H }}
                      onClick={e => e.stopPropagation()}
                    >
                      <div className="grid grid-cols-2 gap-2 h-full">
                        {/* Volume */}
                        <div className="flex flex-col gap-0.5">
                          <label className="text-[9px] text-gray-600 uppercase tracking-widest">Vol</label>
                          <input type="range" aria-label={`${track.name} volume`} min={0} max={1} step={0.01} value={vol}
                            onChange={e => updateTrack(track.id, { volume: Number(e.target.value) } as any)}
                            className="w-full h-1 accent-cyan-400 cursor-pointer" />
                          <span className="text-[9px] font-mono text-gray-600">{Math.round(vol * 100)}%</span>
                        </div>
                        {/* Pan */}
                        <div className="flex flex-col gap-0.5">
                          <label className="text-[9px] text-gray-600 uppercase tracking-widest">Pan</label>
                          <input type="range" aria-label={`${track.name} pan`} min={-1} max={1} step={0.01} value={pan}
                            onChange={e => updateTrack(track.id, { pan: Number(e.target.value) } as any)}
                            className="w-full h-1 accent-violet-400 cursor-pointer" />
                          <span className="text-[9px] font-mono text-gray-600">
                            {pan === 0 ? 'C' : pan > 0 ? `R${Math.round(pan * 100)}` : `L${Math.round(-pan * 100)}`}
                          </span>
                        </div>
                        {/* Send A */}
                        <div className="flex flex-col gap-0.5">
                          <label className="text-[9px] text-gray-600 uppercase tracking-widest">Hall</label>
                          <input type="range" aria-label={`${track.name} hall`} min={-60} max={0} step={1} value={sendA}
                            onChange={e => updateTrack(track.id, { sendA: Number(e.target.value) } as any)}
                            className="w-full h-1 accent-blue-400 cursor-pointer" />
                          <span className="text-[9px] font-mono text-gray-600">{sendA <= -60 ? '—' : `${sendA}dB`}</span>
                        </div>
                        {/* Send B */}
                        <div className="flex flex-col gap-0.5">
                          <label className="text-[9px] text-gray-600 uppercase tracking-widest">Delay</label>
                          <input type="range" aria-label={`${track.name} delay`} min={-60} max={0} step={1} value={sendB}
                            onChange={e => updateTrack(track.id, { sendB: Number(e.target.value) } as any)}
                            className="w-full h-1 accent-purple-400 cursor-pointer" />
                          <span className="text-[9px] font-mono text-gray-600">{sendB <= -60 ? '—' : `${sendB}dB`}</span>
                        </div>
                        {/* Low EQ */}
                        <div className="flex flex-col gap-0.5">
                          <label className="text-[9px] text-gray-600 uppercase tracking-widest">Lo EQ</label>
                          <input type="range" aria-label={`${track.name} low EQ`} min={-12} max={12} step={0.5} value={lowEq}
                            onChange={e => {
                              const v = Number(e.target.value);
                              updateTrack(track.id, { lowEq: v } as any);
                            }}
                            className="w-full h-1 accent-green-400 cursor-pointer" />
                          <span className="text-[9px] font-mono text-gray-600">{lowEq > 0 ? `+${lowEq}` : lowEq}dB</span>
                        </div>
                        {/* High EQ */}
                        <div className="flex flex-col gap-0.5">
                          <label className="text-[9px] text-gray-600 uppercase tracking-widest">Hi EQ</label>
                          <input type="range" aria-label={`${track.name} high EQ`} min={-12} max={12} step={0.5} value={highEq}
                            onChange={e => {
                              const v = Number(e.target.value);
                              updateTrack(track.id, { highEq: v } as any);
                            }}
                            className="w-full h-1 accent-orange-400 cursor-pointer" />
                          <span className="text-[9px] font-mono text-gray-600">{highEq > 0 ? `+${highEq}` : highEq}dB</span>
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* ── Clip lane ─────────────────────────────────────────────────── */}
                <div className="relative flex-shrink-0 flex flex-col"
                  style={{ width: totalW, height: rh, backgroundColor: isSelected ? 'rgba(255,255,255,0.008)' : 'transparent' }}
                  onDoubleClick={e => {
                    // Double-click on empty lane area → add new clip
                    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                    const bar = Math.floor((e.clientX - rect.left) / pxPerBar);
                    applyEdit(track, addEmptyClip(track, bar * BEATS_PER_BAR, 4 * BEATS_PER_BAR));
                  }}
                >
                  {/* Row area (ROW_H) */}
                  <div className="relative" style={{ height: ROW_H, flexShrink: 0, backgroundImage: laneGrid }}>
                    {/* ── Clips (multiple) ───────────────────────────────────────── */}
                    {pieces.map(piece => {
                      const { clip } = piece;
                      const shown = placeOf(clip);
                      const { startBeat, endBeat } = shown;
                      // While the left edge is dragged, the notes stay where they are.
                      const noteShift = dragRef.current?.type === 'trim' ? (clip.startBeat - startBeat) * pxPerBeat : 0;
                      const drags = (type: DragState['type']) => ({
                        onPointerDown: (e: React.PointerEvent) => { if (e.pointerType === 'touch' && !selectedClipIds.has(clip.id)) return; setSelectedClipIds(new Set([clip.id])); startDrag(e, type, track, clip); },
                        onPointerMove: (e: React.PointerEvent) => { e.stopPropagation(); onDragMove(e, clip); },
                        onPointerUp: (e: React.PointerEvent) => { e.stopPropagation(); onDragEnd(track, clip); },
                      });
                      const left = startBeat * pxPerBeat;
                      const cW   = Math.max(4, (endBeat - startBeat) * pxPerBeat);
                      if (left > view.to || left + cW < view.from) return null;
                      return (
                        <div
                          key={clip.id}
                          data-clip={clip.id}
                          className={cn('group/clip absolute rounded overflow-hidden select-none hover:brightness-110 active:cursor-grabbing', selectedClipIds.has(clip.id) && 'touch-none')}
                          style={{
                            left,
                            width:           cW,
                            height:          innerH,
                            top:             6,
                            backgroundColor: color.dim,
                            border:          `1px solid ${color.base}50`,
                            boxShadow:       (isSelected || selectedClipIds.has(clip.id)) ? `0 0 0 1px ${color.base}, 0 0 14px ${color.glow}` : undefined,
                            cursor:          dragRef.current?.clipId === clip.id && dragRef.current?.type === 'move' ? 'grabbing' : 'grab',
                          }}
                          onPointerDown={e => {
                            // Shift-click for multi-select
                            if (e.shiftKey) {
                              setSelectedClipIds(prev => {
                                const next = new Set(prev);
                                if (next.has(clip.id)) next.delete(clip.id);
                                else next.add(clip.id);
                                return next;
                              });
                              return;
                            }
                            // A finger may be scrolling: a tap selects the clip, and only then does it drag.
                            if (e.pointerType === 'touch' && !selectedClipIds.has(clip.id)) return;
                            setSelectedClipIds(new Set([clip.id]));
                            startDrag(e, 'move', track, clip);
                          }}
                          onClick={() => { if (!selectedClipIds.has(clip.id)) setSelectedClipIds(new Set([clip.id])); }}
                          onPointerMove={e => onDragMove(e, clip)}
                          onPointerUp={() => onDragEnd(track, clip)}
                          onPointerCancel={() => { dragRef.current = null; setLocalPos({}); }}
                          onDoubleClick={e => { e.stopPropagation(); openEditor(track); }}
                          onContextMenu={e => {
                            e.preventDefault();
                            e.stopPropagation();
                            setSelectedClipIds(new Set([clip.id]));
                            const beat = clip.startBeat + (e.clientX - e.currentTarget.getBoundingClientRect().left) / pxPerBeat;
                            setContextMenu({ x: e.clientX, y: e.clientY, trackId: track.id, clipId: clip.id, beat: snapBeat(beat, e.altKey) });
                          }}
                        >
                          <div className="absolute top-0 left-0 right-0 h-[2px]" style={{ backgroundColor: color.base }} />
                          <div className="absolute top-1.5 text-xs font-semibold pointer-events-none truncate"
                            style={{ left: 8, color: color.base, maxWidth: cW - 30, opacity: 0.9 }}>
                            {clip.section ?? track.name}
                          </div>
                          {piece.notes.length > 0 && cW > 16 && (
                            <div className="absolute bottom-1 pointer-events-none" style={{ top: 20, left: noteShift }}>
                              <MiniNotes piece={piece} view={view} pxPerBeat={pxPerBeat} height={Math.max(8, innerH - 24)} color={color.base} />
                            </div>
                          )}
                          {clip.audioUrl && (
                            <div className="absolute left-0 right-0 bottom-1 pointer-events-none" style={{ top: 20 }}>
                              <ClipWaveform clip={shown} view={view} pxPerBeat={pxPerBeat} beatSec={60 / tempo} height={Math.max(8, innerH - 24)} color={color.base} />
                            </div>
                          )}
                          {piece.notes.length === 0 && !clip.audioUrl && cW > 60 && (
                            <div className="absolute inset-0 top-5 flex items-center justify-center text-[9px] pointer-events-none"
                              style={{ color: color.base, opacity: 0.22 }}>
                              double-click to edit
                            </div>
                          )}
                          {clip.type === 'audio' && cW > 44 && (() => {
                            const fadeIn = shown.fadeInBeats * pxPerBeat;
                            const fadeOut = shown.fadeOutBeats * pxPerBeat;
                            const dot = cn('absolute top-0.5 w-3 h-3 -ml-1.5 rounded-full border border-white/80 bg-black/70 cursor-ew-resize group-hover/clip:opacity-100',
                              selectedClipIds.has(clip.id) ? 'opacity-100' : 'opacity-0');
                            return (
                              <>
                                <svg className="absolute inset-0 pointer-events-none" width={cW} height={innerH} fill="rgba(0,0,0,0.45)" stroke={color.base}>
                                  {fadeIn > 2 && <path d={`M0 ${innerH}L${fadeIn} 0L0 0Z`} />}
                                  {fadeOut > 2 && <path d={`M${cW} ${innerH}L${cW - fadeOut} 0L${cW} 0Z`} />}
                                </svg>
                                <div className={dot} title="Drag to fade in" data-fade="in" {...drags('fadeIn')}
                                  style={{ left: Math.min(cW - 20, Math.max(18, fadeIn)) }} />
                                <div className={dot} title="Drag to fade out" data-fade="out" {...drags('fadeOut')}
                                  style={{ left: Math.max(20, Math.min(cW - 20, cW - fadeOut)) }} />
                              </>
                            );
                          })()}
                          {/* Edges: trim the start, trim the end */}
                          {cW > 24 && (
                            <div className="absolute left-0 top-0 bottom-0 w-2 cursor-ew-resize" data-edge="start" title="Drag to trim the start"
                              style={{ backgroundColor: `${color.base}18` }} {...drags('trim')} />
                          )}
                          <div
                            className="absolute right-0 top-0 bottom-0 w-3 flex items-center justify-center cursor-ew-resize"
                            style={{ backgroundColor: `${color.base}18` }}
                            data-edge="end" title="Drag to trim the end" {...drags('resize')}
                          >
                            <GripVertical className="w-2 h-2 rotate-90 opacity-40" style={{ color: color.base }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* ── Automation lane (below clips) ─────────────────────────── */}
                  {isAutoOpen && (
                    <div className="flex flex-shrink-0">
                      {/* Param selector (sticky left) */}
                      <div className="sticky z-10 flex-shrink-0 flex flex-col items-center justify-center gap-1 px-1 border-r border-white/[0.06] bg-[#06080f]"
                        style={{ left: HEADER_W, width: 96, marginRight: -96, height: AUTO_LANE_H }}>
                        <span className="text-[8px] font-mono text-gray-700 uppercase tracking-wider">Auto</span>
                        <select
                          value={autoParam}
                          onChange={e => setAutoParams(p => ({ ...p, [track.id]: e.target.value as AutoParam }))}
                          className="bg-transparent text-[9px] text-gray-500 border border-white/10 rounded px-1 py-0.5 cursor-pointer"
                          onClick={e => e.stopPropagation()}
                        >
                          {EFFECT_AUTO_PARAMS.map(p => (
                            <option key={p.value} value={p.value}>{p.label}</option>
                          ))}
                        </select>
                      </div>
                      <AutomationLane
                        points={getAutoPoints(track, autoParam)}
                        param={autoParam}
                        pxPerBar={pxPerBar}
                        totalBars={totalBars}
                        playheadBar={playheadBar}
                        color={color.base}
                        view={view}
                        onChange={pts => setAutoPoints(track, autoParam, pts)}
                      />
                    </div>
                  )}
                </div>
              </div>
            );
          })}

          {/* ── Add track row ────────────────────────────────────────────────────── */}
          <div
            onClick={() => onAddTrack?.('New Track', 'midi')}
            className="sticky left-0 flex items-center gap-2 px-4 py-2.5 cursor-pointer hover:bg-cyan-500/5 border-t border-cyan-500/10 transition-colors"
            style={{ width: HEADER_W, backgroundColor: '#06080f' }}
          >
            <Plus className="w-3 h-3 text-cyan-500/40" />
            <span className="text-[11px] text-cyan-500/40 hover:text-cyan-400 transition-colors">Add Track</span>
          </div>

          {/* ── Empty state ───────────────────────────────────────────────────────── */}
          {tracks.length === 0 && (
            <div className="absolute flex flex-col items-center justify-center gap-5 px-6"
              style={{ left: HEADER_W, right: 0, top: RULER_H, bottom: 0 }}>
              <div className="w-14 h-14 rounded-xl flex items-center justify-center"
                style={{ background: 'rgba(6,182,212,0.08)', border: '1px solid rgba(6,182,212,0.18)' }}>
                <Layers className="w-7 h-7 text-cyan-400/60" />
              </div>
              <div className="text-center max-w-md">
                <p className="text-[13px] font-semibold text-cyan-300/90 mb-1">
                  This is your song.
                </p>
                <p className="text-[11px] text-cyan-200/50 leading-relaxed">
                  Every beat, melody, vocal, and AI-generated part lands here as a clip you can drag, trim, loop, and mix.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button onClick={() => onAddTrack?.('Drums', 'beat')}
                  className="px-3 py-1.5 rounded border border-orange-500/30 bg-orange-500/10 hover:bg-orange-500/20 text-[11px] text-orange-300 hover:text-orange-100 transition-all flex items-center gap-1.5">
                  <Drum className="w-3 h-3" /> Add Beat
                </button>
                <button onClick={() => onAddTrack?.('Melody', 'midi')}
                  className="px-3 py-1.5 rounded border border-cyan-500/30 bg-cyan-500/10 hover:bg-cyan-500/20 text-[11px] text-cyan-300 hover:text-cyan-100 transition-all flex items-center gap-1.5">
                  <Piano className="w-3 h-3" /> Add Melody
                </button>
                <button onClick={() => onAddTrack?.('Vocals', 'vocal')}
                  className="px-3 py-1.5 rounded border border-pink-500/30 bg-pink-500/10 hover:bg-pink-500/20 text-[11px] text-pink-300 hover:text-pink-100 transition-all flex items-center gap-1.5">
                  <Mic2 className="w-3 h-3" /> Record Vocal
                </button>
              </div>
              <p className="text-[10px] text-cyan-200/30 text-center">
                Tip: play a beat with the Organism on MAKE and press Beat to MIX, or ask Astutely. It lands here.
              </p>
            </div>
          )}

          {/* ── Loop region shading over track lanes ────────────────────────────── */}
          {loop.enabled && loopStartBar !== null && loopEndBar !== null && (
            <div
              className="absolute pointer-events-none z-10"
              style={{
                left:   HEADER_W + loopStartBar * pxPerBar,
                width:  (loopEndBar - loopStartBar) * pxPerBar,
                top:    RULER_H,
                bottom: 0,
                backgroundColor: 'rgba(34,197,94,0.06)',
                borderLeft:  '1px solid rgba(34,197,94,0.35)',
                borderRight: '1px solid rgba(34,197,94,0.35)',
              }}
            />
          )}

          {/* ── Playhead ─────────────────────────────────────────────────────────── */}
          <div className="absolute top-0 bottom-0 pointer-events-none z-40"
            style={{
              left:            playheadLeft,
              width:           1,
              backgroundColor: '#06b6d4',
              boxShadow:       '0 0 6px rgba(6,182,212,0.9), 0 0 18px rgba(6,182,212,0.35)',
            }}
          >
            <div className="absolute -top-0.5 -translate-x-1/2"
              style={{ width: 0, height: 0, borderLeft: '5px solid transparent', borderRight: '5px solid transparent', borderTop: '7px solid #06b6d4', filter: 'drop-shadow(0 0 4px rgba(6,182,212,0.9))' }}
            />
          </div>
        </div>
      </div>

      </div>{/* end arrangement pane */}

      {/* ── Resize handle + Inline editor pane (bottom) ─────────────────────── */}
      {editorTrackId && editorTrack && (
        <>
          {/* Drag handle */}
          <div
            className="flex-shrink-0 h-[5px] cursor-row-resize bg-white/[0.04] hover:bg-cyan-500/20 active:bg-cyan-500/40 transition-colors relative group"
            onPointerDown={e => {
              e.preventDefault();
              splitDragRef.current = { startY: e.clientY, startPercent: splitPercent };
            }}
          >
            <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-px bg-white/10 group-hover:bg-cyan-400/40" />
          </div>

          {/* Editor pane — uses flex-1 to fill remaining space after arrangement */}
          <div className="flex flex-col min-h-0 overflow-hidden bg-gray-900" style={{ flex: `1 1 ${100 - splitPercent}%` }}>
            {/* Piano Roll fills the entire editor pane — it has its own toolbar */}
            <div className="flex-1 min-h-0 relative">
              {/* Close / maximize overlay buttons */}
              <div className="absolute top-2 right-2 z-50 flex items-center gap-1">
                <button
                  onClick={() => {
                    onOpenEditor?.(editorTrackId!, 'piano-roll');
                    setEditorTrackId(null);
                  }}
                  className="p-1.5 rounded bg-black/60 hover:bg-white/10 text-gray-400 hover:text-cyan-400 transition-colors backdrop-blur-sm"
                  title="Open in full tab"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => setEditorTrackId(null)}
                  className="p-1.5 rounded bg-black/60 hover:bg-white/10 text-gray-400 hover:text-white transition-colors backdrop-blur-sm"
                  title="Close editor"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              {renderEditor(editorTrackId)}
            </div>
          </div>
        </>
      )}

      {/* ── Clip Context Menu ──────────────────────────────────────────────── */}
      {contextMenu && (() => {
        const cmTrack = tracks.find(t => t.id === contextMenu.trackId);
        const cmPiece = piecesByTrack.get(contextMenu.trackId)?.find(p => p.clip.id === contextMenu.clipId);
        if (!cmTrack || !cmPiece) return null;
        return (
          <div
            className="fixed z-[999] bg-[#0a0e17] border border-cyan-500/20 rounded-lg shadow-2xl py-1 min-w-[160px]"
            style={{ left: contextMenu.x, top: contextMenu.y }}
            onClick={e => e.stopPropagation()}
          >
            <button
              onClick={() => { setCopiedClip(cmPiece ?? null); setContextMenu(null); }}
              className="flex items-center gap-2 w-full px-3 py-1.5 text-xs text-gray-300 hover:bg-cyan-500/10 hover:text-cyan-300 transition-colors"
            >
              <Copy className="w-3 h-3" /> Copy <span className="ml-auto text-gray-600 text-[10px]">Ctrl+C</span>
            </button>
            <button
              onClick={() => { handlePaste(cmTrack, snapBeat(position)); setContextMenu(null); }}
              disabled={!getCopiedClip()}
              className="flex items-center gap-2 w-full px-3 py-1.5 text-xs text-gray-300 hover:bg-cyan-500/10 hover:text-cyan-300 transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
            >
              <ClipboardPaste className="w-3 h-3" /> Paste at Playhead <span className="ml-auto text-gray-600 text-[10px]">Ctrl+V</span>
            </button>
            <button
              onClick={() => { handleDuplicate(cmTrack, cmPiece); setContextMenu(null); }}
              className="flex items-center gap-2 w-full px-3 py-1.5 text-xs text-gray-300 hover:bg-cyan-500/10 hover:text-cyan-300 transition-colors"
            >
              <CopyPlus className="w-3 h-3" /> Duplicate <span className="ml-auto text-gray-600 text-[10px]">Ctrl+D</span>
            </button>
            <div className="border-t border-white/[0.06] my-0.5" />
            <button
              onClick={() => { handleSplit(cmTrack, cmPiece.clip.id, contextMenu.beat); setContextMenu(null); }}
              className="flex items-center gap-2 w-full px-3 py-1.5 text-xs text-gray-300 hover:bg-cyan-500/10 hover:text-cyan-300 transition-colors"
            >
              <Scissors className="w-3 h-3" /> Cut here
            </button>
            <button
              onClick={() => { handleSplit(cmTrack, cmPiece.clip.id, position); setContextMenu(null); }}
              className="flex items-center gap-2 w-full px-3 py-1.5 text-xs text-gray-300 hover:bg-cyan-500/10 hover:text-cyan-300 transition-colors"
            >
              <Scissors className="w-3 h-3" /> Cut at Playhead <span className="ml-auto text-gray-600 text-[10px]">S</span>
            </button>
            {cmPiece.clip.type === 'audio' && (
              <button
                onClick={() => { void handleCrossfade(cmTrack, cmPiece.clip); setContextMenu(null); }}
                className="flex items-center gap-2 w-full px-3 py-1.5 text-xs text-gray-300 hover:bg-cyan-500/10 hover:text-cyan-300 transition-colors"
              >
                <Blend className="w-3 h-3" /> Crossfade into the next clip
              </button>
            )}
            <div className="border-t border-white/[0.06] my-0.5" />
            <button
              onClick={() => { handleDelete(cmPiece.clip.id); setContextMenu(null); }}
              className="flex items-center gap-2 w-full px-3 py-1.5 text-xs text-red-400 hover:bg-red-500/10 transition-colors"
            >
              <Trash className="w-3 h-3" /> Delete <span className="ml-auto text-gray-600 text-[10px]">Del</span>
            </button>
          </div>
        );
      })()}
    </div>
  );
}

export default DawArrangementView;
