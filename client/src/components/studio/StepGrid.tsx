import React, { useCallback, useEffect, useMemo, forwardRef, CSSProperties, useState, useRef, memo } from 'react';
import { Note, Track, PianoKey } from './types/pianoRollTypes';
import type { TimeSignature } from '@/contexts/TransportContext';
import { cn } from "@/lib/utils";
import { onPinch } from '@/lib/pinchZoom';
import { readSlide } from '@/organism/performance/noteSound';

const KEY_COLUMN_WIDTH = 112; // Matches PianoKeys w-28
const GRID_SEPARATOR_COLOR = 'rgba(148, 163, 184, 0.35)';

/** Steps drawn beyond each side of the screen, so scrolling stays smooth. */
const WINDOW_STEPS = 64;
const MIN_NOTE_STEPS = 1 / 16;

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

function groupByKey(notes: Note[]): Map<string, Note[]> {
  const byKey = new Map<string, Note[]>();
  for (const note of notes) {
    const key = `${note.note}${note.octave}`;
    const row = byKey.get(key);
    if (row) row.push(note); else byKey.set(key, [note]);
  }
  return byKey;
}

type PianoRollTool = 'draw' | 'select' | 'erase' | 'slice';

interface StepGridProps {
  steps: number;
  pianoKeys: PianoKey[];
  selectedTrack: Track;
  currentStep: number;
  stepWidth: number;
  keyHeight: number;
  zoom: number;
  /** Length in steps: one cell of the snap grid. */
  onStepClick: (keyIndex: number, step: number, length: number) => void;
  onChordAdd: (step: number, length: number) => void;
  onNoteRemove: (noteId: string) => void;
  /** Edits sharing a gesture are one undo. */
  onEditNotes: (change: (notes: Note[]) => Note[], gesture?: string) => void;
  onSelectNotes: (ids: Set<string>) => void;
  chordMode: boolean;
  onScroll?: (e: React.UIEvent<HTMLDivElement>) => void;
  selectedNoteIds?: Set<string>;
  onPlayheadClick?: (step: number) => void;
  tracks?: Track[];
  selectedTrackIndex?: number;
  scrollRef?: React.RefObject<HTMLDivElement | null>;
  tool?: PianoRollTool;
  snapEnabled?: boolean;
  snapValue?: number;
  showGhostNotes?: boolean;
  onZoom?: (factor: number, clientX: number) => void;
  timeSignature?: TimeSignature;
}

const StepGridComponent = forwardRef<HTMLDivElement, StepGridProps>(({ 
  steps,
  pianoKeys = [],
  selectedTrack,
  currentStep,
  stepWidth,
  keyHeight,
  zoom,
  onStepClick,
  onChordAdd,
  onNoteRemove,
  onEditNotes,
  onSelectNotes,
  chordMode,
  onScroll,
  selectedNoteIds,
  onPlayheadClick,
  tracks,
  selectedTrackIndex,
  scrollRef,
  tool,
  snapEnabled,
  snapValue,
  showGhostNotes,
  onZoom,
  timeSignature,
}, ref) => {
  const cellWidth = stepWidth * zoom;
  // True for one tick after a drag, so the click that trails it does nothing.
  const justDraggedRef = useRef(false);
  const [box, setBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const snap = snapEnabled ? (snapValue || 1) : 0;

  const beatsPerBar = useMemo(() => Math.max(1, timeSignature?.numerator ?? 4), [timeSignature?.numerator]);
  const stepsPerBeat = useMemo(() => {
    const denominator = timeSignature?.denominator ?? 4;
    const rawStepsPerBeat = (4 / denominator) * 4;
    return Math.max(1, Math.round(rawStepsPerBeat));
  }, [timeSignature?.denominator]);
  const stepsPerBarTotal = useMemo(() => Math.max(stepsPerBeat * beatsPerBar, stepsPerBeat), [stepsPerBeat, beatsPerBar]);

  /** An empty place on the grid: notes take their own clicks. */
  const handleCellClick = (keyIndex: number, x: number) => {
    if (justDraggedRef.current || !pianoKeys[keyIndex]) return;
    if (tool === 'erase' || tool === 'select') return;
    const length = snap || 1;
    const step = clamp(Math.floor(x / cellWidth / length) * length, 0, steps - length);
    if (chordMode) onChordAdd(step, length); else onStepClick(keyIndex, step, length);
  };

  /** Follows the pointer until it is let go, at most one update a frame, and never drops the last one. */
  const followPointer = (move: (e: PointerEvent) => void, end?: (e: PointerEvent) => void) => {
    let last: PointerEvent | null = null;
    let frame = 0;
    const flush = () => { frame = 0; if (last) { move(last); last = null; } };
    const onMove = (e: PointerEvent) => { last = e; if (!frame) frame = requestAnimationFrame(flush); };
    const onUp = (e: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      cancelAnimationFrame(frame);
      flush();
      end?.(e);
      setTimeout(() => { justDraggedRef.current = false; }, 0);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const rowOf = useMemo(() => new Map(pianoKeys.map((k, i) => [`${k.note}${k.octave}`, i])), [pianoKeys]);

  /** The notes a press on this one takes hold of. */
  const grab = (note: Note) => {
    const ids = selectedNoteIds?.has(note.id) ? selectedNoteIds : new Set([note.id]);
    return new Map(selectedTrack.notes.filter((n) => ids.has(n.id)).map((n) => [n.id, n]));
  };

  const startNoteDrag = (e: React.PointerEvent, note: Note) => {
    if (e.button !== 0 || tool === 'erase') return;
    // A finger on a note may be scrolling: a tap selects it, and only then does it drag.
    if (e.pointerType === 'touch' && !selectedNoteIds?.has(note.id)) return;
    e.stopPropagation();
    if (e.ctrlKey || e.metaKey || e.shiftKey) {
      const next = new Set(selectedNoteIds);
      if (!next.delete(note.id)) next.add(note.id);
      onSelectNotes(next);
      return;
    }
    const held = grab(note);
    const wasSelected = selectedNoteIds?.has(note.id);
    if (!wasSelected) onSelectNotes(new Set([note.id]));
    const gesture = `drag-${crypto.randomUUID()}`;
    const copies = e.altKey ? new Map([...held.keys()].map((id) => [id, crypto.randomUUID() as string])) : null;
    // Worked out from where the notes began, and held inside the grid together, so a chord keeps its shape.
    const all = [...held.values()];
    const rows = all.map((n) => rowOf.get(`${n.note}${n.octave}`) ?? 0);
    const minStep = -Math.min(...all.map((n) => n.step));
    const maxStep = Math.max(0, steps - Math.max(...all.map((n) => n.step + (n.length || 1))));
    const { clientX, clientY } = e;
    let moved = false;
    let first = true;

    followPointer((ev) => {
      if (!moved && Math.hypot(ev.clientX - clientX, ev.clientY - clientY) < 4) return;
      moved = true;
      justDraggedRef.current = true;
      const raw = (ev.clientX - clientX) / cellWidth;
      const byStep = clamp(snap ? Math.round(raw / snap) * snap : raw, minStep, maxStep);
      const byRow = clamp(Math.round((ev.clientY - clientY) / keyHeight), -Math.min(...rows), pianoKeys.length - 1 - Math.max(...rows));
      const place = (n: Note): Note => {
        const key = pianoKeys[(rowOf.get(`${n.note}${n.octave}`) ?? 0) + byRow];
        return { ...n, step: n.step + byStep, note: key.note, octave: key.octave };
      };
      if (!copies) {
        onEditNotes((notes) => notes.map((n) => (held.has(n.id) ? place(held.get(n.id)!) : n)), gesture);
        return;
      }
      const placed = all.map((n) => ({ ...place(n), id: copies.get(n.id)! }));
      const ids = new Set(copies.values());
      onEditNotes((notes) => [...notes.filter((n) => !ids.has(n.id)), ...placed], gesture);
      if (first) onSelectNotes(ids);
      first = false;
    }, () => { if (!moved && wasSelected) onSelectNotes(new Set([note.id])); });
  };

  const startNoteResize = (e: React.PointerEvent, note: Note) => {
    if (e.button !== 0 || tool === 'erase') return;
    // On a short note a finger always lands on this edge: move it instead, and zoom in to stretch it.
    if (e.pointerType === 'touch' && (!selectedNoteIds?.has(note.id) || (note.length || 1) * cellWidth < 40)) return;
    e.stopPropagation();
    const held = grab(note);
    const gesture = `resize-${crypto.randomUUID()}`;
    const { clientX } = e;
    followPointer((ev) => {
      justDraggedRef.current = true;
      const raw = (ev.clientX - clientX) / cellWidth;
      const by = snap && !ev.altKey ? Math.round(raw / snap) * snap : raw;
      const least = snap && !ev.altKey ? Math.min(snap, 1) : MIN_NOTE_STEPS;
      onEditNotes((notes) => notes.map((n) => {
        const from = held.get(n.id);
        if (!from) return n;
        const length = from.length || 1;
        return { ...n, length: clamp(length + by, Math.min(least, length), Math.max(length, steps - from.step)) };
      }), gesture);
    });
  };

  const startBox = (e: React.PointerEvent<HTMLDivElement>) => {
    if (tool !== 'select' || e.button !== 0) return;
    const area = e.currentTarget;
    const at = (ev: { clientX: number; clientY: number }) => {
      const rect = area.getBoundingClientRect();
      return { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
    };
    const from = at(e);
    const kept = e.shiftKey || e.ctrlKey || e.metaKey ? new Set(selectedNoteIds) : new Set<string>();
    onSelectNotes(kept);
    followPointer((ev) => {
      const to = at(ev);
      const next = { x0: Math.min(from.x, to.x), y0: Math.min(from.y, to.y), x1: Math.max(from.x, to.x), y1: Math.max(from.y, to.y) };
      setBox(next);
      const inside = selectedTrack.notes.filter((n) => {
        const row = rowOf.get(`${n.note}${n.octave}`);
        return row !== undefined
          && n.step * cellWidth < next.x1 && (n.step + (n.length || 1)) * cellWidth > next.x0
          && row * keyHeight < next.y1 && (row + 1) * keyHeight > next.y0;
      });
      onSelectNotes(new Set([...kept, ...inside.map((n) => n.id)]));
    }, () => setBox(null));
  };

  // Only what is on screen is drawn: a whole song is thousands of steps and notes.
  const localRef = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState({ from: 0, to: WINDOW_STEPS });
  const measureVisible = useCallback(() => {
    const el = localRef.current;
    if (!el) return;
    const from = Math.floor(el.scrollLeft / cellWidth);
    const to = Math.ceil((el.scrollLeft + el.clientWidth) / cellWidth);
    setVisible((prev) => {
      const covered = from >= prev.from && to <= prev.to;
      const snug = prev.to - prev.from <= to - from + WINDOW_STEPS * 2;
      if (covered && snug) return prev;
      return { from: Math.max(0, from - WINDOW_STEPS / 2), to: to + WINDOW_STEPS / 2 };
    });
  }, [cellWidth]);
  useEffect(() => {
    measureVisible();
    window.addEventListener('resize', measureVisible);
    return () => window.removeEventListener('resize', measureVisible);
  }, [measureVisible, steps]);
  const setScroller = useCallback((el: HTMLDivElement | null) => {
    localRef.current = el;
    const outer = scrollRef ?? ref;
    if (typeof outer === 'function') outer(el);
    else if (outer) (outer as React.MutableRefObject<HTMLDivElement | null>).current = el;
  }, [scrollRef, ref]);

  const inView = useCallback((note: Note) => (note.step || 0) < visible.to && (note.step || 0) + (note.length || 1) > visible.from, [visible]);
  const notesByKey = useMemo(() => groupByKey((selectedTrack?.notes ?? []).filter((n) => n && inView(n))), [selectedTrack?.notes, inView]);
  const ghostsByKey = useMemo(() => groupByKey(
    showGhostNotes ? (tracks ?? []).flatMap((t, i) => (i === selectedTrackIndex ? [] : (t?.notes ?? []).filter((n) => n && inView(n)))) : [],
  ), [showGhostNotes, tracks, selectedTrackIndex, inView]);

  // The grid lines are painted, not one element per cell.
  const gridLines = useMemo(() => {
    const line = (every: number, alpha: number) =>
      `repeating-linear-gradient(90deg, rgba(6,182,212,${alpha}) 0 1px, transparent 1px ${every * cellWidth}px)`;
    return [
      line(stepsPerBarTotal, 0.6), line(stepsPerBeat, 0.3),
      ...(cellWidth >= 5 ? [line(1, 0.1)] : []),
      ...(snap && snap % 1 !== 0 && snap * cellWidth >= 5 ? [line(snap, 0.06)] : []),
    ].join(', ');
  }, [cellWidth, stepsPerBarTotal, stepsPerBeat, snap]);

  const renderStepHeaders = useMemo(() => {
    const headers = [];
    const from = Math.min(visible.from, steps);
    headers.push(<div key="before" style={{ width: `${from * cellWidth}px`, flexShrink: 0 }} />);
    for (let step = from; step < Math.min(steps, visible.to); step++) {
      const isCurrentStep = currentStep === step;
      const isBeatStart = step % stepsPerBeat === 0;
      const isBarStart = step % stepsPerBarTotal === 0;
      headers.push(
        <div
          key={step}
          className={cn(
            "flex items-center justify-center text-xs font-mono border-r border-gray-600 cursor-pointer whitespace-nowrap",
            isCurrentStep ? 'bg-red-600 text-white' : 'text-gray-400 hover:bg-gray-600',
            isBarStart && !isCurrentStep ? 'bg-cyan-900/40 text-white' : isBeatStart && !isCurrentStep ? 'bg-gray-700/80' : undefined
          )}
          style={{
            width: `${stepWidth * zoom}px`,
            minWidth: `${stepWidth * zoom}px`,
            maxWidth: `${stepWidth * zoom}px`,
            height: '30px',
            boxSizing: 'border-box',
            padding: 0,
            margin: 0
          }}
          onClick={() => onPlayheadClick?.(step)}
          title={`Click to move playhead to step ${step + 1}`}
        >
          {cellWidth >= 24 || (isBarStart && cellWidth * stepsPerBarTotal >= 24) || (isBeatStart && cellWidth * stepsPerBeat >= 24) ? step + 1 : ''}
        </div>
      );
    }
    return headers;
  }, [steps, visible, cellWidth, currentStep, stepWidth, zoom, onPlayheadClick, stepsPerBeat, stepsPerBarTotal]);

  const gridBackdropStyle = {
    backgroundImage: `linear-gradient(180deg, rgba(15,23,42,0.95), rgba(15,23,42,0.75)), linear-gradient(180deg, rgba(59,130,246,0.08) 1px, transparent 1px)`,
    backgroundBlendMode: 'overlay',
    backgroundSize: '100% 100%, auto',
    boxShadow: 'inset 0 4px 20px rgba(0,0,0,0.6)',
  };

  const rowStyle: CSSProperties = useMemo(() => ({
    height: `${keyHeight}px`,
    minHeight: `${keyHeight}px`,
    maxHeight: `${keyHeight}px`,
    boxSizing: 'border-box',
    padding: 0,
    margin: 0,
    borderLeft: '1px solid #1a1a1a',
    borderRight: '1px solid #1a1a1a',
    borderTop: '1px solid #1a1a1a',
    borderBottom: 'none',
    position: 'relative' as const,
  }), [keyHeight]);

  // Ctrl + wheel zooms at the mouse. Not passive, or the whole page zooms.
  const onZoomRef = useRef(onZoom);
  onZoomRef.current = onZoom;
  useEffect(() => {
    const el = localRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if ((!e.ctrlKey && !e.metaKey) || !onZoomRef.current) return;
      e.preventDefault();
      onZoomRef.current(Math.exp(-clamp(e.deltaY, -100, 100) * 0.004), e.clientX);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    // A pinch also ends whatever the first finger was dragging.
    const stopPinch = onPinch(el, (factor, x) => onZoomRef.current?.(factor, x), () => window.dispatchEvent(new PointerEvent('pointercancel')));
    return () => { stopPinch(); el.removeEventListener('wheel', onWheel); };
  }, []);

  return (
    <div 
      ref={setScroller}
      className="flex-1 min-w-0 min-h-0 overflow-auto astutely-scrollbar touch-pan-x touch-pan-y"
      onScroll={(e) => { measureVisible(); onScroll?.(e); }}
    >
      <div className="relative bg-black" style={{...gridBackdropStyle, borderTop: 'none', width: `${steps * stepWidth * zoom}px`}}>
        {/* Step Headers */}
        <div className="flex sticky top-0 bg-black z-50 border-b border-cyan-500/30" style={{borderTop: 'none'}}>
          {renderStepHeaders}
        </div>

        {/* Grid - draw each row at the EXACT position of each piano key */}
        <div className="relative" style={{ height: `${pianoKeys.length * keyHeight}px`, backgroundImage: gridLines }} onPointerDown={startBox}>
          {box && (
            <div data-select-box className="absolute border border-cyan-300 bg-cyan-400/15 pointer-events-none"
              style={{ left: box.x0, top: box.y0, width: box.x1 - box.x0, height: box.y1 - box.y0, zIndex: 40 }} />
          )}
          {/* ═══ PLAYHEAD LINE — bright vertical cursor that moves across the grid ═══ */}
          <div
            style={{
              position: 'absolute',
              top: 0,
              bottom: 0,
              left: `${currentStep * stepWidth * zoom}px`,
              width: '2px',
              backgroundColor: '#ef4444',
              boxShadow: '0 0 8px 2px rgba(239, 68, 68, 0.6)',
              zIndex: 30,
              pointerEvents: 'none',
              transition: 'left 0.05s linear',
            }}
          />
          {pianoKeys.map((key, keyIndex) => {
            const yPosition = keyIndex * keyHeight;
            const thisRowStyle: CSSProperties = {
              position: 'absolute' as const,
              top: `${yPosition}px`,
              left: 0,
              width: `${steps * stepWidth * zoom}px`,
              height: `${keyHeight}px`,
              boxSizing: 'border-box',
              border: 'none',
            };
            
            return (
            <div
              key={key.key}
              className={cn("cursor-pointer transition-colors hover:bg-cyan-500/5", key.isBlack ? "bg-white/[0.02]" : "bg-transparent")}
              style={thisRowStyle}
              onClick={(e) => handleCellClick(keyIndex, e.clientX - e.currentTarget.getBoundingClientRect().left)}
            >
              {/* Horizontal separator line */}
              <div style={{
                position: 'absolute',
                bottom: 0,
                left: 0,
                right: 0,
                height: '1px',
                backgroundColor: 'rgba(6, 182, 212, 0.1)',
                pointerEvents: 'none',
                zIndex: 1
              }} />
              
              {/* Ghost notes from other tracks */}
              {ghostsByKey.get(`${key.note}${key.octave}`)?.map((note, i) => (
                <div
                  key={`ghost-${note.id}-${i}`}
                  className="absolute rounded-sm opacity-20 pointer-events-none border border-white/10"
                  style={{
                    left: `${(note.step || 0) * cellWidth}px`,
                    width: `${Math.max(2, (note.length || 1) * cellWidth - 2)}px`,
                    height: `${keyHeight - 6}px`,
                    top: '3px',
                    backgroundColor: 'rgba(255, 255, 255, 0.1)',
                    zIndex: 2
                  }}
                />
              ))}

              {/* Render notes as overlays - optimized */}
              {notesByKey.get(`${key.note}${key.octave}`)
                ?.map((note) => {
                  const isSelected = selectedNoteIds?.has(note.id);
                  const slide = readSlide((note as { slide?: unknown }).slide);
                  return (
                  <div
                    key={note.id}
                    className={cn(
                      "absolute group rounded-sm border cursor-grab active:cursor-grabbing transition-colors",
                      isSelected 
                        ? "bg-white border-white shadow-glow-white z-30" 
                        : "bg-cyan-500/80 border-cyan-400 shadow-glow-cyan z-20"
                    )}
                    style={{
                      left: `${note.step * stepWidth * zoom}px`,
                      width: `${Math.max(4, (note.length || 1) * stepWidth * zoom - 2)}px`,
                      height: `${keyHeight - 6}px`,
                      top: '3px',
                      touchAction: isSelected ? 'none' : undefined,
                    }}
                    data-note={note.id}
                    title={`${note.note}${note.octave} vel:${note.velocity ?? 100}${slide ? ' · slides here' : ''}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (tool === 'erase') onNoteRemove(note.id);
                      else if (!selectedNoteIds?.has(note.id) && !justDraggedRef.current) onSelectNotes(new Set([note.id]));
                    }}
                    onPointerDown={(e) => startNoteDrag(e, note)}
                  >
                    <div className="text-[8px] text-black font-black px-1 truncate pointer-events-none mix-blend-overlay">
                      {slide && '↗'}{note.note}{note.octave}
                    </div>

                    {/* Velocity stalk — height + color encode velocity 0-127 */}
                    <div
                      className="absolute bottom-0 left-0 right-0 pointer-events-none rounded-b-sm"
                      style={{
                        height: `${Math.max(2, ((note.velocity ?? 100) / 127) * 100)}%`,
                        background: `hsl(${Math.round(200 - ((note.velocity ?? 100) / 127) * 200)}, 90%, 55%)`,
                        opacity: 0.35,
                      }}
                    />
                    
                    <div
                      className="absolute right-0 top-0 bottom-0 bg-white/40 hover:bg-white/80 opacity-60 group-hover:opacity-100 rounded-r-sm border-r-2 border-white/60"
                      style={{ cursor: 'ew-resize', zIndex: 50, touchAction: isSelected ? 'none' : undefined, width: Math.min(8, ((note.length || 1) * cellWidth) / 3) }}
                      onPointerDown={(e) => startNoteResize(e, note)}
                    />
                  </div>
                );
                })}
            </div>
            );
          })}
        </div>
      </div>
    </div>
  );
});

// Export without custom memo comparison - let React handle re-renders naturally
// The custom memo was causing notes to disappear during resize/drag operations
export const StepGrid = memo(StepGridComponent);
