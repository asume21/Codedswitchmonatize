/**
 * A track's automation lanes, as moves on its mixer channel. Playback and export
 * both read them here.
 */
import type { SendId } from './mixStrip';

export interface AutoPoint {
  id: string;
  bar: number;
  value: number; // 0 = min, 1 = max
  curve?: 'linear' | 'exponential' | 'step';  // interpolation to next point (default: linear)
}

/** What an automation lane moves. */
export type AutomationMove =
  | { kind: 'volume'; value: number }
  | { kind: 'pan'; value: number }
  | { kind: 'eq'; bands: Array<'low' | 'lowMid' | 'highMid' | 'high'>; gainDb: number }
  | { kind: 'send'; sendId: SendId; level: number };

const EQ_RANGE_DB = 12;

/** Lane value (0–1) → what to set on the mixer channel. null = unsupported. */
export function resolveAutomationParam(param: string, v: number): AutomationMove | null {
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

/** The lane's value at a bar. */
export function valueAt(points: AutoPoint[], bar: number, fallback = 0.75): number {
  if (!points.length) return fallback;
  const s = [...points].sort((a, b) => a.bar - b.bar);
  if (bar <= s[0].bar) return s[0].value;
  if (bar >= s[s.length - 1].bar) return s[s.length - 1].value;
  const next = s.findIndex((p) => p.bar > bar);
  const a = s[next - 1];
  const b = s[next];
  if (a.curve === 'step') return a.value;
  const t = (bar - a.bar) / (b.bar - a.bar);
  if (a.curve === 'exponential') {
    // Clamped to avoid log(0).
    const from = Math.max(0.001, a.value);
    return from * (Math.max(0.001, b.value) / from) ** t;
  }
  return a.value + t * (b.value - a.value);
}

type Automated = { volume?: number; automation?: Record<string, unknown[]> };

export function automationMoves(track: Automated, bar: number): AutomationMove[] {
  return Object.entries(track.automation ?? {}).flatMap(([param, points]) => {
    if (!Array.isArray(points) || !points.length) return [];
    const move = resolveAutomationParam(param, valueAt(points as AutoPoint[], bar, param === 'volume' ? track.volume ?? 0.8 : 0.5));
    return move ? [move] : [];
  });
}
