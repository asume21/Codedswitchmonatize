/**
 * A MIX track's channel: EQ, ducking, pan, fader and effect sends.
 *
 * Playback and export both build theirs here, from the settings saved on the
 * track, so the exported song is the mix you heard. Untouched, a strip changes
 * nothing about the sound.
 */

export type EqBand = 'low' | 'lowMid' | 'highMid' | 'high';
export const EQ_BANDS: readonly EqBand[] = ['low', 'lowMid', 'highMid', 'high'];
export const EQ_RANGE_DB = 12;

export type SendId = 'hall' | 'delay' | 'chorus' | 'room';
export const SENDS: ReadonlyArray<{ id: SendId; name: string }> = [
  { id: 'hall', name: 'Hall reverb' },
  { id: 'delay', name: 'Echo' },
  { id: 'chorus', name: 'Chorus' },
  { id: 'room', name: 'Band room' },
];

/** Turn a track down for a moment whenever this drum hits. */
export interface Duck { source: 'kick' | 'snare'; depthDb: number; attackMs: number; holdMs: number; releaseMs: number }
export const DEFAULT_DUCK: Duck = { source: 'kick', depthDb: -6, attackMs: 2, holdMs: 30, releaseMs: 120 };

export interface StripSettings {
  pan: number;
  eq: Record<EqBand, number>;
  sends: Record<SendId, number>;
  duck: Duck | null;
}

/** The settings as they are saved on a track. */
export interface TrackMixFields {
  pan?: number;
  lowEq?: number;
  lowMidEq?: number;
  highMidEq?: number;
  highEq?: number;
  /** Hall, in dB; -60 is off. */
  sendA?: number;
  /** Echo, in dB; -60 is off. */
  sendB?: number;
  sendLevels?: Record<string, number>;
  duck?: Partial<Duck> | null;
}

export const SEND_OFF_DB = -60;
export const EQ_FIELD: Record<EqBand, 'lowEq' | 'lowMidEq' | 'highMidEq' | 'highEq'> = {
  low: 'lowEq', lowMid: 'lowMidEq', highMid: 'highMidEq', high: 'highEq',
};

const within = (value: unknown, min: number, max: number, otherwise: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : otherwise;

const sendGain = (db: unknown): number => {
  const level = within(db, SEND_OFF_DB, 0, SEND_OFF_DB);
  return level <= SEND_OFF_DB ? 0 : 10 ** (level / 20);
};
export const sendDb = (level01: number): number =>
  level01 <= 0.001 ? SEND_OFF_DB : Math.max(SEND_OFF_DB, Math.round(200 * Math.log10(Math.min(1, level01))) / 10);

/** Projects come from files and other browsers: nothing out of range reaches the audio. */
export function stripSettings(track: TrackMixFields): StripSettings {
  const eq = (band: EqBand) => within(track[EQ_FIELD[band]], -EQ_RANGE_DB, EQ_RANGE_DB, 0);
  const d = track.duck;
  return {
    pan: within(track.pan, -1, 1, 0),
    eq: { low: eq('low'), lowMid: eq('lowMid'), highMid: eq('highMid'), high: eq('high') },
    sends: { hall: sendGain(track.sendA), delay: sendGain(track.sendB), chorus: within(track.sendLevels?.chorus, 0, 1, 0), room: within(track.sendLevels?.room, 0, 1, 0) },
    duck: d && typeof d === 'object' ? {
      source: d.source === 'snare' ? 'snare' : 'kick',
      depthDb: within(d.depthDb, -24, 0, DEFAULT_DUCK.depthDb),
      attackMs: within(d.attackMs, 0.1, 100, DEFAULT_DUCK.attackMs),
      holdMs: within(d.holdMs, 0, 500, DEFAULT_DUCK.holdMs),
      releaseMs: within(d.releaseMs, 10, 2000, DEFAULT_DUCK.releaseMs),
    } : null,
  };
}

const GLIDE_SEC = 0.015;
const EQ_SHAPE: Record<EqBand, { type: BiquadFilterType; hz: number }> = {
  low: { type: 'lowshelf', hz: 100 },
  lowMid: { type: 'peaking', hz: 400 },
  highMid: { type: 'peaking', hz: 2500 },
  high: { type: 'highshelf', hz: 8000 },
};

export class Strip {
  readonly input: GainNode;
  readonly output: GainNode;
  private readonly eq = {} as Record<EqBand, BiquadFilterNode>;
  private readonly ducker: GainNode;
  private readonly panner: StereoPannerNode;
  private readonly sends: Partial<Record<SendId, GainNode>> = {};

  constructor(
    private readonly ctx: BaseAudioContext,
    out: AudioNode,
    /** Where a send goes. Only asked for once the track uses it. */
    private readonly sendInput: (id: SendId) => AudioNode,
  ) {
    this.input = ctx.createGain();
    let last: AudioNode = this.input;
    for (const band of EQ_BANDS) {
      const filter = ctx.createBiquadFilter();
      filter.type = EQ_SHAPE[band].type;
      filter.frequency.value = EQ_SHAPE[band].hz;
      filter.gain.value = 0;
      last.connect(filter);
      last = this.eq[band] = filter;
    }
    this.ducker = ctx.createGain();
    this.panner = ctx.createStereoPanner();
    // Fed mono, a centred panner turns the sound down 3 dB.
    this.panner.channelCount = 2;
    this.panner.channelCountMode = 'explicit';
    this.output = ctx.createGain();
    last.connect(this.ducker);
    this.ducker.connect(this.panner);
    this.panner.connect(this.output);
    this.output.connect(out);
  }

  /** `at` puts it on the audio clock; without it the change glides in now, or is simply set before a render. */
  private move(param: AudioParam, value: number, at?: number): void {
    const now = this.ctx.currentTime;
    if (at === undefined && now === 0) { param.value = value; return; }
    const when = Math.max(at ?? now, now);
    if (at === undefined) param.cancelScheduledValues(now);
    param.setTargetAtTime(value, when, GLIDE_SEC);
  }

  setPan(pan: number, at?: number): void { this.move(this.panner.pan, within(pan, -1, 1, 0), at); }
  setEq(band: EqBand, db: number, at?: number): void { this.move(this.eq[band].gain, within(db, -EQ_RANGE_DB, EQ_RANGE_DB, 0), at); }
  setLevel(level: number, at?: number): void { this.move(this.output.gain, Math.max(0, level), at); }

  setSend(id: SendId, level: number, at?: number): void {
    let send = this.sends[id];
    if (!send) {
      if (level <= 0) return;
      send = this.sends[id] = this.ctx.createGain();
      send.gain.value = 0;
      this.output.connect(send);
      send.connect(this.sendInput(id));
    }
    this.move(send.gain, within(level, 0, 1, 0), at);
  }

  apply(settings: StripSettings, skip: (param: string) => boolean = () => false): void {
    if (!skip('pan')) this.setPan(settings.pan);
    for (const band of EQ_BANDS) if (!skip(band)) this.setEq(band, settings.eq[band]);
    for (const { id } of SENDS) if (!skip(id)) this.setSend(id, settings.sends[id]);
  }

  /** Dip for one drum hit. */
  duck(at: number, duck: Duck): void {
    const gain = this.ducker.gain;
    const start = Math.max(at, this.ctx.currentTime);
    gain.cancelScheduledValues(start);
    gain.setTargetAtTime(10 ** (duck.depthDb / 20), start, duck.attackMs / 3000);
    gain.setTargetAtTime(1, start + (duck.attackMs + duck.holdMs) / 1000, duck.releaseMs / 3000);
  }

  dispose(): void {
    for (const node of [this.input, ...Object.values(this.eq), this.ducker, this.panner, this.output, ...Object.values(this.sends)]) {
      try { node.disconnect(); } catch { /* never connected */ }
    }
  }
}

// ── The shared effects the sends feed ────────────────────────────────────────

const HALL_SEC = 2;
/** Kept out of the reverb and echo so they don't muddy the bass. */
const WET_LOW_CUT_HZ = 250;

function hallImpulse(ctx: BaseAudioContext): AudioBuffer {
  const length = Math.round(ctx.sampleRate * HALL_SEC);
  const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let channel = 0; channel < 2; channel++) {
    const data = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      const t = i / length;
      // Silent for 15 ms: the note is heard before the room.
      if (i < 0.015 * ctx.sampleRate) continue;
      data[i] = (Math.random() * 2 - 1) * Math.exp(-6 * t) * (1 - t);
    }
    impulse.copyToChannel(data, channel);
  }
  return impulse;
}

/** The live band's own reverb (Tone.Reverb, decay 1.2 s), so a beat keeps its room in MIX. */
const ROOM_DECAY_SEC = 1.2;
const ROOM_PRE_DELAY_SEC = 0.01;
function roomImpulse(ctx: BaseAudioContext): AudioBuffer {
  const length = Math.round(ctx.sampleRate * (ROOM_DECAY_SEC + ROOM_PRE_DELAY_SEC));
  const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
  const fall = Math.log(ROOM_DECAY_SEC + 1) / Math.log(200); // the curve Tone.Reverb fades by
  for (let channel = 0; channel < 2; channel++) {
    const data = new Float32Array(length);
    for (let i = Math.round(ROOM_PRE_DELAY_SEC * ctx.sampleRate); i < length; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-(i / ctx.sampleRate - ROOM_PRE_DELAY_SEC) / fall);
    }
    impulse.copyToChannel(data, channel);
  }
  return impulse;
}

export interface EffectReturn { input: GainNode; output: GainNode; stop(): void }

/** One shared effect, wet only: the dry sound already went out through the strip. */
export function buildReturn(ctx: BaseAudioContext, id: SendId, out: AudioNode, level: number): EffectReturn {
  const input = ctx.createGain();
  const output = ctx.createGain();
  output.gain.value = level;
  output.connect(out);
  const lowCut = ctx.createBiquadFilter();
  lowCut.type = 'highpass';
  lowCut.frequency.value = WET_LOW_CUT_HZ;
  input.connect(lowCut);
  const sources: OscillatorNode[] = [];

  if (id === 'hall' || id === 'room') {
    const room = ctx.createConvolver();
    room.buffer = id === 'hall' ? hallImpulse(ctx) : roomImpulse(ctx);
    lowCut.connect(room);
    room.connect(output);
  } else {
    const sides = ctx.createChannelMerger(2);
    sides.connect(output);
    const lfo = id === 'chorus' ? ctx.createOscillator() : null;
    [0, 1].forEach((side) => {
      const delay = ctx.createDelay(1);
      lowCut.connect(delay);
      delay.connect(sides, 0, side);
      if (lfo) {
        // The two sides drift opposite ways, which is what makes it wide.
        const depth = ctx.createGain();
        depth.gain.value = side ? -0.003 : 0.003;
        delay.delayTime.value = 0.015;
        lfo.connect(depth);
        depth.connect(delay.delayTime);
        return;
      }
      delay.delayTime.value = side ? 0.375 : 0.25;
      const highCut = ctx.createBiquadFilter();
      highCut.type = 'lowpass';
      highCut.frequency.value = 6000;
      const feedback = ctx.createGain();
      feedback.gain.value = 0.35;
      delay.connect(highCut);
      highCut.connect(feedback);
      feedback.connect(delay);
    });
    if (lfo) { lfo.frequency.value = 0.8; lfo.start(); sources.push(lfo); }
  }
  return {
    input,
    output,
    stop: () => { sources.forEach((s) => s.stop()); input.disconnect(); output.disconnect(); },
  };
}

// ── The mix's own output stage ───────────────────────────────────────────────

export interface MixMaster {
  level: number;
  /** Compressor; a ratio of 1 is off. */
  threshold: number;
  ratio: number;
  /** The limiter holds the loudest peaks here, in dB. */
  ceiling: number;
  returns: Record<SendId, number>;
}
export const DEFAULT_MASTER: MixMaster = { level: 1, threshold: -18, ratio: 1, ceiling: -1, returns: { hall: 0.8, delay: 0.8, chorus: 0.8, room: 1 } };

/** Has the output stage been touched? The shared effects' levels are not part of it. */
export function isMastered({ level, threshold, ratio, ceiling }: MixMaster): boolean {
  const d = DEFAULT_MASTER;
  return level !== d.level || threshold !== d.threshold || ratio !== d.ratio || ceiling !== d.ceiling;
}

export function readMixMaster(raw: unknown): MixMaster {
  const m = (raw && typeof raw === 'object' ? raw : {}) as Partial<MixMaster>;
  const r = (m.returns && typeof m.returns === 'object' ? m.returns : {}) as Partial<MixMaster['returns']>;
  const d = DEFAULT_MASTER;
  return {
    level: within(m.level, 0, 1, d.level),
    threshold: within(m.threshold, -60, 0, d.threshold),
    ratio: within(m.ratio, 1, 20, d.ratio),
    ceiling: within(m.ceiling, -12, 0, d.ceiling),
    returns: {
      hall: within(r.hall, 0, 1, d.returns.hall),
      delay: within(r.delay, 0, 1, d.returns.delay),
      chorus: within(r.chorus, 0, 1, d.returns.chorus),
      room: within(r.room, 0, 1, d.returns.room),
    },
  };
}

export class MasterStage {
  readonly input: GainNode;
  private readonly compressor: DynamicsCompressorNode;
  private readonly limiter: DynamicsCompressorNode;
  private compressing: boolean | null = null;

  constructor(private readonly ctx: BaseAudioContext, out: AudioNode, settings: MixMaster) {
    this.input = ctx.createGain();
    this.compressor = ctx.createDynamicsCompressor();
    this.compressor.knee.value = 12;
    this.compressor.attack.value = 0.008;
    this.compressor.release.value = 0.2;
    this.limiter = ctx.createDynamicsCompressor();
    this.limiter.knee.value = 0;
    this.limiter.ratio.value = 20;
    this.limiter.attack.value = 0.001;
    this.limiter.release.value = 0.05;
    this.compressor.connect(this.limiter);
    this.limiter.connect(out);
    this.set(settings);
  }

  set(settings: MixMaster): void {
    const move = (param: AudioParam, value: number) => {
      if (this.ctx.currentTime === 0) param.value = value;
      else { param.cancelScheduledValues(this.ctx.currentTime); param.setTargetAtTime(value, this.ctx.currentTime, 0.02); }
    };
    move(this.input.gain, settings.level);
    move(this.compressor.threshold, settings.threshold);
    move(this.compressor.ratio, settings.ratio);
    move(this.limiter.threshold, settings.ceiling);
    const compress = settings.ratio > 1;
    if (compress === this.compressing) return;
    this.compressing = compress;
    this.input.disconnect();
    this.input.connect(compress ? this.compressor : this.limiter);
  }
}
