// @vitest-environment jsdom
import { changeMixMaster, recordMasterEdits, useMixMaster } from '../mixMaster';
import { isMastered } from '../mixStrip';
import { describe, expect, it, vi } from 'vitest';
import type { StudioTrack } from '@/hooks/useTracks';
import { readBandMix, mixForProject } from '@/features/organism/live/bandMix';
import { defaultLiveSettings } from '@/features/organism/live/liveSession';
import { DEFAULT_MIX_CONFIG } from '@/organism/mix/types';
import { DEFAULT_MASTER, readMixMaster, sendDb, Strip, stripSettings } from '../mixStrip';
import { planProject } from '../renderProject';

const param = (value: number) => ({ value, setTargetAtTime: vi.fn(), cancelScheduledValues: vi.fn() });
const made: any[] = [];
const node = (kind: string) => () => {
  const n: any = { kind, connect: vi.fn(), disconnect: vi.fn(), gain: param(1), frequency: param(350), pan: param(0) };
  made.push(n);
  return n;
};
const ctx = (currentTime: number) => ({
  currentTime, createGain: node('gain'), createBiquadFilter: node('eq'), createStereoPanner: node('pan'),
}) as unknown as BaseAudioContext;
const out = {} as AudioNode;
const flat = { pan: 0, eq: { low: 0, lowMid: 0, highMid: 0, high: 0 }, sends: { hall: 0, delay: 0, chorus: 0, room: 0 }, duck: null };

describe('a mixer channel', () => {
  it('leaves an untouched track exactly as it is, and asks for no effects', () => {
    made.length = 0;
    const send = vi.fn();
    new Strip(ctx(0), out, send).apply(stripSettings({ sendA: -60, sendB: -60, pan: 0 }));
    expect(made.filter((n) => n.kind === 'eq').map((n) => n.gain.value)).toEqual([0, 0, 0, 0]);
    expect(made.filter((n) => n.kind === 'gain').every((n) => n.gain.value === 1)).toBe(true);
    expect(made.find((n) => n.kind === 'pan')).toMatchObject({ channelCount: 2, channelCountMode: 'explicit' });
    expect(send).not.toHaveBeenCalled();
  });

  it('reads settings from a file without letting anything wild reach the speakers', () => {
    const wild = { pan: 9, lowEq: 1e9, highEq: NaN, sendA: 400, sendB: '0', sendLevels: { chorus: Infinity }, duck: { source: '<img>', depthDb: 80 } };
    const s = stripSettings(wild as never);
    expect(s.pan).toBe(1);
    expect(s.eq).toEqual({ low: 12, lowMid: 0, highMid: 0, high: 0 });
    expect(s.sends).toEqual({ hall: 1, delay: 0, chorus: 0, room: 0 });
    expect(s.duck).toMatchObject({ source: 'kick', depthDb: 0 });
    expect(stripSettings({ duck: null })).toEqual(flat);
    expect(readMixMaster({ level: 50, ceiling: 'x', returns: [] })).toEqual({ ...DEFAULT_MASTER, level: 1 });
  });

  it('keeps a send where the fader was put', () => {
    for (const level of [0.05, 0.4, 1]) expect(stripSettings({ sendA: sendDb(level) }).sends.hall).toBeCloseTo(level, 2);
    expect(stripSettings({ sendA: sendDb(0) }).sends.hall).toBe(0);
  });
});

describe('the exported song has the mix', () => {
  const track = (id: string, more = {}) =>
    ({ id, name: id, instrument: 'piano', volume: 0.8, notes: [{ note: 'C', octave: 4, step: 0, length: 4 }], ...more }) as unknown as StudioTrack;

  it('carries pan, EQ, effects, automation and the master, and leaves room for the reverb', () => {
    const lane = { volume: [{ id: 'a', bar: 0, value: 0.2 }] };
    const master = { ...DEFAULT_MASTER, ratio: 4 };
    const plan = planProject([track('a', { pan: -0.5, lowEq: 3, sendA: 0, automation: lane })], 120, 16, {}, master);
    expect(plan.mix.a).toMatchObject({ settings: { pan: -0.5, eq: { low: 3 }, sends: { hall: 1 } }, automation: lane });
    expect(plan.master).toBe(master);
    expect(plan.durationSec - planProject([track('a')], 120, 16).durationSec).toBe(2);
  });
});

describe('the live band in the mixer', () => {
  it('starts as tuned, and forgets anything that is not a setting', () => {
    expect(Object.values(readBandMix(null)).flatMap((p) => Object.values(p)).every((v) => v === 0)).toBe(true);
    expect(readBandMix({ bass: { low: 6, high: 99, hall: '1', constructor: 1 } }).bass).toEqual({ pan: 0, low: 6, high: 0, hall: 0, echo: 0 });
  });

  it('a beat sent to MIX sits where the band had it', () => {
    const mix = mixForProject(defaultLiveSettings());
    expect(mix.chord).toMatchObject({ volume: 0.8, pan: DEFAULT_MIX_CONFIG.channels.chord.pan, lowEq: 0 });
    const sends = (role: keyof typeof mix, m = mix) => stripSettings(m[role]).sends;
    // Reverb beside the dry sound, as each part's generator is wired.
    expect(sends('chord').room).toBeCloseTo(0.24 / 0.72, 3);
    expect(sends('melody').room).toBeCloseTo(0.08, 3);
    expect(sends('drum').room).toBe(0);
    expect(sends('chord').hall).toBe(0);
    const settings = defaultLiveSettings();
    // Louder than a MIX track goes: the whole band comes down together, so drums stay 6 dB over their tuned level.
    const loud = mixForProject({ ...settings, levels: { ...settings.levels, drum: 1 } });
    expect(loud.drum.volume).toBeCloseTo(1, 5);
    expect(loud.drum.volume / loud.bass.volume).toBeCloseTo(10 ** (6 / 20), 5);
    const dry = mixForProject({ ...settings, fx: { ...settings.fx, reverb: 0 } });
    expect(sends('chord', dry).room).toBe(0);
    expect(sends('texture', dry).room).toBe(sends('texture').room); // the slider never moves the pad
  });
});

describe('the output stage', () => {
  it('counts as touched only by its own controls', () => {
    expect(isMastered(DEFAULT_MASTER)).toBe(false);
    expect(isMastered({ ...DEFAULT_MASTER, returns: { ...DEFAULT_MASTER.returns, hall: 0 } })).toBe(false);
    expect(isMastered({ ...DEFAULT_MASTER, ratio: 4 })).toBe(true);
  });
  it('tells the undo history before it changes', () => {
    const heard: Array<[string, number]> = [];
    recordMasterEdits((what) => heard.push([what, useMixMaster.getState().level]));
    changeMixMaster({ level: 0.5 });
    recordMasterEdits(null);
    changeMixMaster({ level: 1 });
    expect(heard).toEqual([['level', 1]]);
  });
});
