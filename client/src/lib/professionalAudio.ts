/**
 * The MIX mixer while it plays: one channel per track, into one output stage.
 *
 * Channels follow the project's tracks (syncTracks) and live as long as those
 * do, whether or not a mixer is on screen. The sound of a channel is Strip's.
 */
import * as Tone from 'tone';
import { getAudioContext } from './audioContext';
import type { AutomationMove } from './mixAutomation';
import { useMixMaster } from './mixMaster';
import { buildReturn, MasterStage, Strip, stripSettings, type EffectReturn, type SendId, type StripSettings, type TrackMixFields } from './mixStrip';

export interface MixerChannel {
  id: string;
  name: string;
  /** Connect a sound here to put it on this channel. */
  input: GainNode;
  volume: number;
  muted: boolean;
  solo: boolean;
  strip: Strip;
  settings: StripSettings;
}

export interface MixerTrack extends TrackMixFields { id: string; name?: string; volume?: number; muted?: boolean; solo?: boolean }

/** Notes and clips are already played at the track's volume, so the fader only carries the difference. */
export const automatedLevel = (value: number, trackVolume: number): number => Math.max(0, value) / Math.max(0.01, trackVolume);

interface Graph { ctx: AudioContext; master: MasterStage; bus: GainNode; meter: AnalyserNode; returns: Map<SendId, EffectReturn> }

const SILENT = { peak: 0, rms: 0 };

export class ProfessionalAudioEngine {
  /** Null until a sound needs it: the kill switch looks here without starting audio. */
  private audioContext: AudioContext | null = null;
  private graph: Graph | null = null;
  private readonly channels = new Map<string, MixerChannel>();
  private readonly synced = new Set<string>();
  private readonly automated = new Map<string, Set<string>>();
  private readonly meters = new Map<string, AnalyserNode>();
  private readonly samples = new Float32Array(new ArrayBuffer(1024 * 4));

  private build(): Graph {
    if (this.graph) return this.graph;
    const ctx = this.audioContext = getAudioContext();
    const settings = useMixMaster.getState();
    const bus = ctx.createGain();
    const meter = ctx.createAnalyser();
    meter.fftSize = 2048;
    // Tone's destination carries the transport bar's master volume.
    const master = new MasterStage(ctx, bus, settings);
    Tone.connect(bus, Tone.getDestination());
    bus.connect(meter);
    const returns = new Map<SendId, EffectReturn>();
    this.graph = { ctx, master, bus, meter, returns };
    useMixMaster.subscribe((next) => {
      master.set(next);
      for (const [id, r] of returns) r.output.gain.setTargetAtTime(next.returns[id], ctx.currentTime, 0.015);
    });
    return this.graph;
  }

  private sendInput = (id: SendId): AudioNode => {
    const { ctx, master, returns } = this.build();
    let r = returns.get(id);
    if (!r) {
      r = buildReturn(ctx, id, master.input, useMixMaster.getState().returns[id]);
      returns.set(id, r);
    }
    return r.input;
  };

  async initialize(): Promise<void> {
    this.build();
  }

  getAudioContext(): AudioContext | null { return this.audioContext; }
  getMasterBus(): GainNode | null { return this.graph?.master.input ?? null; }

  /** Plug in something that isn't a track of its own (the live band's effect sends). */
  effectInput(id: SendId): AudioNode { return this.sendInput(id); }

  // ── Channels ───────────────────────────────────────────────────────────────

  createMixerChannel(id: string, name: string): MixerChannel {
    const existing = this.channels.get(id);
    if (existing) return existing;
    const { ctx, master } = this.build();
    const strip = new Strip(ctx, master.input, this.sendInput);
    const channel: MixerChannel = { id, name, input: strip.input, volume: 1, muted: false, solo: false, strip, settings: stripSettings({}) };
    this.channels.set(id, channel);
    return channel;
  }

  removeMixerChannel(id: string): void {
    this.channels.get(id)?.strip.dispose();
    this.meters.get(id)?.disconnect();
    this.meters.delete(id);
    this.channels.delete(id);
    this.synced.delete(id);
    this.automated.delete(id);
    this.updateSolo();
  }

  /** Make the channels match the project. Called on every change to it. */
  syncTracks(tracks: MixerTrack[]): void {
    const ids = new Set(tracks.map((t) => t.id));
    for (const id of [...this.synced]) if (!ids.has(id)) this.removeMixerChannel(id);
    for (const track of tracks) {
      const channel = this.createMixerChannel(track.id, track.name ?? 'Track');
      this.synced.add(track.id);
      channel.name = track.name ?? channel.name;
      channel.volume = track.volume ?? 0.8;
      channel.muted = Boolean(track.muted);
      channel.solo = Boolean(track.solo);
      const settings = stripSettings(track);
      if (JSON.stringify(settings) !== JSON.stringify(channel.settings)) {
        channel.settings = settings;
        const lanes = this.automated.get(track.id);
        channel.strip.apply(settings, (param) => lanes?.has(param) ?? false);
      }
    }
    this.updateSolo();
  }

  private updateSolo(): void {
    const channels = [...this.channels.values()];
    const solo = channels.some((c) => c.solo && !c.muted);
    for (const c of channels) {
      if (this.automated.get(c.id)?.has('volume') && !c.muted && (!solo || c.solo)) continue;
      c.strip.setLevel(c.muted || (solo && !c.solo) ? 0 : 1);
    }
  }

  getChannels(): MixerChannel[] { return [...this.channels.values()]; }

  /** Where this track's sounds go; null before MIX has made its channel. */
  inputFor(id: string): AudioNode | null { return this.channels.get(id)?.input ?? null; }

  muteChannel(id: string, muted: boolean): void {
    const channel = this.channels.get(id);
    if (!channel) return;
    channel.muted = muted;
    this.updateSolo();
  }

  soloChannel(id: string, solo: boolean): void {
    const channel = this.channels.get(id);
    if (!channel) return;
    channel.solo = solo;
    this.updateSolo();
  }

  setSendLevel(id: string, send: SendId, level: number): void {
    const channel = this.channels.get(id);
    if (!channel) return;
    channel.settings = { ...channel.settings, sends: { ...channel.settings.sends, [send]: level } };
    channel.strip.setSend(send, level);
  }

  // ── Automation and ducking, on the audio clock ─────────────────────────────

  automate(id: string, move: AutomationMove, at: number): void {
    const channel = this.channels.get(id);
    if (!channel) return;
    let lanes = this.automated.get(id);
    if (!lanes) this.automated.set(id, lanes = new Set());
    if (move.kind === 'volume') {
      lanes.add('volume');
      const solo = [...this.channels.values()].some((c) => c.solo && !c.muted);
      if (!channel.muted && (!solo || channel.solo)) channel.strip.setLevel(automatedLevel(move.value, channel.volume), at);
    } else if (move.kind === 'pan') {
      lanes.add('pan');
      channel.strip.setPan(move.value, at);
    } else if (move.kind === 'eq') {
      for (const band of move.bands) { lanes.add(band); channel.strip.setEq(band, move.gainDb, at); }
    } else {
      lanes.add(move.sendId);
      channel.strip.setSend(move.sendId, move.level, at);
    }
  }

  /** Playback stopped: every control goes back to where it is set. */
  endAutomation(): void {
    const ids = [...this.automated.keys()];
    this.automated.clear();
    for (const id of ids) { const c = this.channels.get(id); if (c) c.strip.apply(c.settings); }
    this.updateSolo();
  }

  triggerSidechain(source: string, at = this.audioContext?.currentTime ?? 0): void {
    for (const { settings, strip } of this.channels.values()) {
      if (settings.duck?.source === source) strip.duck(at, settings.duck);
    }
  }

  // ── Meters: what is really sounding ────────────────────────────────────────

  private level(meter: AnalyserNode): { peak: number; rms: number } {
    const data = this.samples.subarray(0, Math.min(meter.fftSize, this.samples.length));
    meter.getFloatTimeDomainData(data);
    let peak = 0;
    let sum = 0;
    for (const v of data) { peak = Math.max(peak, Math.abs(v)); sum += v * v; }
    return { peak: Math.min(1, peak), rms: Math.min(1, Math.sqrt(sum / data.length)) };
  }

  getChannelMeters(id: string): { peak: number; rms: number } {
    const channel = this.channels.get(id);
    if (!channel || !this.graph) return SILENT;
    let meter = this.meters.get(id);
    if (!meter) {
      // Only channels somebody looks at pay for a meter.
      meter = this.graph.ctx.createAnalyser();
      meter.fftSize = 1024;
      channel.strip.output.connect(meter);
      this.meters.set(id, meter);
    }
    return this.level(meter);
  }

  getMasterMeters(): { peak: number; rms: number } { return this.graph ? this.level(this.graph.meter) : SILENT; }

  getMasterSpectrum(): Uint8Array | null {
    if (!this.graph) return null;
    const data = new Uint8Array(this.graph.meter.frequencyBinCount);
    this.graph.meter.getByteFrequencyData(data);
    return data;
  }
}

export const professionalAudio = new ProfessionalAudioEngine();
