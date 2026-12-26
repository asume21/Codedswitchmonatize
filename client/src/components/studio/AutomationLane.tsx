/**
 * AutomationLane — per-track parameter automation editor
 *
 * Renders a horizontal canvas strip below a DAW track. Users can:
 *  • Click empty area to add a point
 *  • Drag an existing point to move it
 *  • Right-click a point to delete it
 *
 * Value is stored 0–1 normalised; the parent maps to the real param range.
 * Export `valueAt` for playback interpolation.
 */

import React, { useRef, useEffect, useCallback } from 'react';
import { canvasWidthFor } from '@/lib/canvasWidth';

export const AUTO_LANE_H = 52;
const POINT_R = 5;

export interface AutoPoint {
  id: string;
  bar: number;
  value: number; // 0 = min, 1 = max
  curve?: 'linear' | 'exponential' | 'step';  // interpolation to next point (default: linear)
}

// Built-in parameters + effect parameters (dot-notation: 'reverb.mix', 'filter.cutoff', etc.)
export type AutoParam = 'volume' | 'pan' | (string & {});

/**
 * Parameters the dropdown offers. Each must map to something the mixer engine
 * (professionalAudio) can actually set — see resolveAutomationParam. Filter,
 * distortion, compressor, delay time/feedback and reverb decay used to be
 * offered too; the engine has no per-channel control for them, so drawing
 * them did nothing (product review M6).
 */
export const EFFECT_AUTO_PARAMS: { value: string; label: string }[] = [
  { value: 'volume',     label: 'Volume' },
  { value: 'pan',        label: 'Pan' },
  { value: 'reverb.mix', label: 'Reverb Send' },
  { value: 'delay.mix',  label: 'Delay Send' },
  { value: 'eq.low',     label: 'EQ Low' },
  { value: 'eq.mid',     label: 'EQ Mid' },
  { value: 'eq.high',    label: 'EQ High' },
];

export type AutomationAction =
  | { kind: 'volume'; value: number }
  | { kind: 'pan'; value: number }
  | { kind: 'eq'; bands: Array<'low' | 'lowMid' | 'highMid' | 'high'>; gainDb: number }
  | { kind: 'send'; sendId: string; level: number };

const EQ_RANGE_DB = 12;

/** Lane value (0–1) → what to set on the mixer engine. null = unsupported. */
export function resolveAutomationParam(param: string, v: number): AutomationAction | null {
  const value = Math.max(0, Math.min(1, v));
  const db = Math.round((value * 2 - 1) * EQ_RANGE_DB * 100) / 100;
  switch (param) {
    case 'volume': return { kind: 'volume', value };
    case 'pan': return { kind: 'pan', value: value * 2 - 1 };
    case 'eq.low': return { kind: 'eq', bands: ['low'], gainDb: db };
    case 'eq.mid': return { kind: 'eq', bands: ['lowMid', 'highMid'], gainDb: db };
    case 'eq.high': return { kind: 'eq', bands: ['high'], gainDb: db };
    case 'reverb.mix': return { kind: 'send', sendId: 'hall', level: value };
    case 'delay.mix': return { kind: 'send', sendId: 'delay', level: value };
    default: return null;
  }
}

// ── Interpolation helper (exported for playback) ──────────────────────────────
export function valueAt(points: AutoPoint[], bar: number, fallback = 0.75): number {
  if (!points.length) return fallback;
  const s = [...points].sort((a, b) => a.bar - b.bar);
  if (bar <= s[0].bar) return s[0].value;
  if (bar >= s[s.length - 1].bar) return s[s.length - 1].value;
  for (let i = 0; i < s.length - 1; i++) {
    const a = s[i], b = s[i + 1];
    if (bar >= a.bar && bar <= b.bar) {
      const curve = a.curve ?? 'linear';

      if (curve === 'step') {
        // Hold value until next point
        return a.value;
      }

      const t = (bar - a.bar) / (b.bar - a.bar);

      if (curve === 'exponential') {
        // Exponential interpolation (clamped to avoid log(0))
        const safeA = Math.max(0.001, a.value);
        const safeB = Math.max(0.001, b.value);
        return safeA * Math.pow(safeB / safeA, t);
      }

      // Default: linear
      return a.value + t * (b.value - a.value);
    }
  }
  return fallback;
}

// ── Canvas drawing ────────────────────────────────────────────────────────────
function draw(
  canvas: HTMLCanvasElement,
  points: AutoPoint[],
  totalBars: number,
  pxPerBar: number,
  playheadBar: number,
  color: string,
  from: number,
) {
  const w = totalBars * pxPerBar;
  const h = canvas.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(1, 0, 0, 1, -from, 0); // the canvas is the part of the lane on screen

  ctx.clearRect(0, 0, w, h);

  // Background
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.fillRect(0, 0, w, h);

  // Bar grid lines
  ctx.strokeStyle = 'rgba(255,255,255,0.05)';
  ctx.lineWidth = 1;
  for (let b = 0; b <= totalBars; b++) {
    const x = b * pxPerBar;
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
  }

  // 50% guideline
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.setLineDash([4, 4]);
  ctx.beginPath(); ctx.moveTo(0, h * 0.5); ctx.lineTo(w, h * 0.5); ctx.stroke();
  ctx.setLineDash([]);

  const sorted = [...points].sort((a, b) => a.bar - b.bar);

  if (sorted.length) {
    // Build full path including left/right edges
    const allX = [0, ...sorted.map(p => p.bar * pxPerBar), w];
    const allY = [
      h - sorted[0].value * h,
      ...sorted.map(p => h - p.value * h),
      h - sorted[sorted.length - 1].value * h,
    ];

    // Fill under curve
    ctx.beginPath();
    ctx.moveTo(allX[0], h);
    for (let i = 0; i < allX.length; i++) ctx.lineTo(allX[i], allY[i]);
    ctx.lineTo(allX[allX.length - 1], h);
    ctx.closePath();
    ctx.fillStyle = `${color}22`;
    ctx.fill();

    // Curve line
    ctx.beginPath();
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.8;
    ctx.lineWidth = 1.5;
    for (let i = 0; i < allX.length; i++) {
      i === 0 ? ctx.moveTo(allX[i], allY[i]) : ctx.lineTo(allX[i], allY[i]);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;

    // Points
    for (const p of sorted) {
      const px = p.bar * pxPerBar;
      const py = h - p.value * h;
      ctx.beginPath();
      ctx.arc(px, py, POINT_R, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  // Playhead
  const phX = playheadBar * pxPerBar;
  ctx.strokeStyle = 'rgba(6,182,212,0.8)';
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(phX, 0); ctx.lineTo(phX, h); ctx.stroke();
}

// ── Component ─────────────────────────────────────────────────────────────────
interface AutomationLaneProps {
  points: AutoPoint[];
  param: AutoParam;
  pxPerBar: number;
  totalBars: number;
  playheadBar?: number;
  color?: string;
  onChange: (pts: AutoPoint[]) => void;
  /** The part on screen, in px from bar 1. A whole lane, zoomed in, is wider than a canvas may be. */
  view: { from: number; to: number };
}

export function AutomationLane({
  points, param, pxPerBar, totalBars, playheadBar = 0, color = '#06b6d4', onChange, view,
}: AutomationLaneProps) {
  const canvasRef   = useRef<HTMLCanvasElement>(null);
  const laneRef     = useRef<HTMLDivElement>(null);
  const dragRef     = useRef<{ id: string; startY: number; origValue: number; startX: number; origBar: number } | null>(null);
  const width       = totalBars * pxPerBar;
  const from        = Math.min(Math.floor(view.from), width);
  const shown       = canvasWidthFor(Math.min(width, view.to) - from);

  // Redraw whenever inputs change
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width  = shown;
    canvas.height = AUTO_LANE_H;
    draw(canvas, points, totalBars, pxPerBar, playheadBar, color, from);
  }, [points, totalBars, pxPerBar, playheadBar, color, from, shown]);

  // Hit-test: returns point id within POINT_R, or null
  const hitPoint = useCallback((clientX: number, clientY: number): string | null => {
    const rect = laneRef.current?.getBoundingClientRect();
    if (!rect) return null;
    const lx = clientX - rect.left;
    const ly = clientY - rect.top;
    for (const p of points) {
      const px = p.bar * pxPerBar;
      const py = AUTO_LANE_H - p.value * AUTO_LANE_H;
      const dist = Math.sqrt((lx - px) ** 2 + (ly - py) ** 2);
      if (dist <= POINT_R + 3) return p.id;
    }
    return null;
  }, [points, pxPerBar]);

  const clientToBarValue = useCallback((clientX: number, clientY: number) => {
    const rect = laneRef.current?.getBoundingClientRect();
    if (!rect) return { bar: 0, value: 0.75 };
    const bar   = Math.max(0, Math.min(totalBars, (clientX - rect.left) / pxPerBar));
    const value = Math.max(0, Math.min(1, 1 - (clientY - rect.top) / AUTO_LANE_H));
    return { bar, value };
  }, [pxPerBar, totalBars]);

  const onPointerDown = useCallback((e: React.PointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const hit = hitPoint(e.clientX, e.clientY);
    if (hit) {
      const p = points.find(x => x.id === hit)!;
      dragRef.current = { id: hit, startY: e.clientY, origValue: p.value, startX: e.clientX, origBar: p.bar };
    } else {
      // Add point
      const { bar, value } = clientToBarValue(e.clientX, e.clientY);
      const newPt: AutoPoint = { id: `ap-${Date.now()}`, bar: Math.round(bar * 4) / 4, value: +value.toFixed(3) };
      onChange([...points, newPt]);
    }
  }, [hitPoint, clientToBarValue, points, onChange]);

  const onPointerMove = useCallback((e: React.PointerEvent) => {
    if (!dragRef.current) return;
    const drag = dragRef.current;
    const rect = laneRef.current?.getBoundingClientRect();
    if (!rect) return;
    const newBar   = Math.max(0, Math.min(totalBars, drag.origBar + (e.clientX - drag.startX) / pxPerBar));
    const newValue = Math.max(0, Math.min(1, drag.origValue - (e.clientY - drag.startY) / AUTO_LANE_H));
    onChange(points.map(p => p.id === drag.id
      ? { ...p, bar: Math.round(newBar * 4) / 4, value: +newValue.toFixed(3) }
      : p
    ));
  }, [points, onChange, pxPerBar, totalBars]);

  const onPointerUp = useCallback(() => { dragRef.current = null; }, []);

  const onContextMenu = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    const hit = hitPoint(e.clientX, e.clientY);
    if (hit) onChange(points.filter(p => p.id !== hit));
  }, [hitPoint, points, onChange]);

  const paramLabel = EFFECT_AUTO_PARAMS.find(p => p.value === param)?.label
    ?? param.split('.').pop() ?? param;

  return (
    <div className="relative flex-shrink-0 border-t border-white/[0.04]" ref={laneRef} style={{ height: AUTO_LANE_H, width }}>
      <canvas
        ref={canvasRef}
        style={{ display: 'block', position: 'absolute', left: from, cursor: 'crosshair', width: shown, height: AUTO_LANE_H }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onContextMenu={onContextMenu}
      />
      {/* Label */}
      <div className="absolute top-1 right-2 text-[9px] font-mono text-gray-700 pointer-events-none uppercase tracking-widest">
        Auto / {paramLabel}
      </div>
    </div>
  );
}

export default AutomationLane;
