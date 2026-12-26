/**
 * pianoRollScheduler — Global Web Audio lookahead scheduler
 *
 * This is the single audio clock for the entire studio. All components
 * that need step-accurate timing subscribe here instead of running their
 * own setInterval/setTimeout timers.
 *
 * Architecture:
 *   TransportContext.play()
 *     → pianoRollScheduler.start()   (this file)
 *     → Tone.Transport.start()       (for Tone.js generators)
 *   Both anchored to the same AudioContext.currentTime → zero drift.
 *
 *   Any component subscribes:
 *     const unsub = pianoRollScheduler.subscribe((step, audioTime) => { ... })
 *
 * Based on "A Tale of Two Clocks" (Chris Wilson).
 */

import { getAudioContext } from './audioContext';

// How far ahead to schedule audio (seconds). Generous headroom so a long React
// re-render on the studio page can't stall the audio clock past the horizon —
// notes carry an absolute `when`, so more lookahead only means "scheduled
// earlier", never "plays at a different time".
const LOOK_AHEAD_SECS = 0.3;
// How often to run the scheduler loop (ms) — must be << LOOK_AHEAD_SECS * 1000
const SCHEDULE_INTERVAL_MS = 25;

export type StepCallback = (
  step: number,       // 0-based step within the pattern (wraps at patternSteps)
  audioTime: number,  // AudioContext.currentTime when this step fires
  rawStep: number,    // Step on the timeline: wraps only at a loop region, jumps on a seek — use for beat math
) => void;

/** A stretch of the timeline that repeats, in 16th steps. */
export interface StepLoop { start: number; end: number }

export type VisualStepCallback = (step: number) => void;

class PianoRollScheduler {
  // ─── Pub/sub ───────────────────────────────────────────────────────────────
  private stepSubscribers = new Set<StepCallback>();
  private visualSubscribers = new Set<VisualStepCallback>();

  // ─── Internal state ────────────────────────────────────────────────────────
  private timerID: ReturnType<typeof setTimeout> | null = null;
  private rafID: number | null = null;

  private _isRunning = false;
  private _bpm = 120;
  private _patternSteps = 64;

  // `currentStep` = the NEXT step to be scheduled (0-based, wraps at patternSteps)
  // `rawStep`     = same but never wraps
  private currentStep = 0;
  private rawStep = 0;
  private nextStepAudioTime = 0;
  /** Never show a step before the one playback began on. */
  private startedAtStep = 0;
  /** When the loop region last went back to its start. */
  private jumpedAt: number | null = null;
  // Step duration (secs) as it was when `nextStepAudioTime` was last advanced.
  // A mid-flight BPM change must not retroactively skew the visual interpolation.
  private _pendingStepDuration = 60 / 120 / 4;
  private loop: StepLoop | null = null;

  // ─── Public getters ────────────────────────────────────────────────────────

  get isRunning() { return this._isRunning; }
  get bpm() { return this._bpm; }
  get patternSteps() { return this._patternSteps; }

  /** Duration of one 1/16th-note in seconds */
  get stepDuration() { return 60 / this._bpm / 4; }

  /**
   * Current visual step, smoothly interpolated from AudioContext.currentTime.
   * Use this for the playhead position — it's always accurate to the hardware clock.
   */
  get visualStep(): number {
    const ctx = getAudioContext();
    if (!ctx || !this._isRunning || this._patternSteps <= 0) return this.currentStep;
    return Math.floor(this.timelineStepAt(ctx.currentTime)) % this._patternSteps;
  }

  /**
   * The step sounding at a moment, with its fraction. Steps are scheduled up to
   * LOOK_AHEAD_SECS early, so this counts back from the next one to be scheduled.
   */
  timelineStepAt(audioTime: number): number {
    const dur = this._pendingStepDuration || this.stepDuration;
    const step = this.rawStep - (this.nextStepAudioTime - audioTime) / dur;
    if (this.loop && this.jumpedAt !== null && audioTime < this.jumpedAt && step < this.loop.start) {
      return step + this.loop.end - this.loop.start; // still finishing the last round
    }
    return Math.max(this.startedAtStep, step, 0);
  }

  // ─── Subscription API ──────────────────────────────────────────────────────

  /**
   * Subscribe to step events. The callback fires ahead of time (by LOOK_AHEAD_SECS)
   * with the exact AudioContext timestamp — use `audioTime` to schedule Web Audio
   * nodes for sample-accurate playback.
   *
   * Returns an unsubscribe function.
   */
  subscribe(cb: StepCallback): () => void {
    this.stepSubscribers.add(cb);
    return () => this.stepSubscribers.delete(cb);
  }

  /**
   * Subscribe to visual step updates (fired via RAF — ~60fps).
   * Use this for UI elements like the playhead, step highlights.
   * Returns an unsubscribe function.
   */
  subscribeVisual(cb: VisualStepCallback): () => void {
    this.visualSubscribers.add(cb);
    return () => this.visualSubscribers.delete(cb);
  }

  // ─── Control ───────────────────────────────────────────────────────────────

  /**
   * Start the scheduler. Called by TransportContext — do NOT call from
   * individual components (they should subscribe instead).
   *
   * @param startAudioTime Optional AudioContext.currentTime to anchor the start
   *                       (pass Tone.Transport's start time to sync clocks).
   */
  start(bpm: number, patternSteps: number, startAudioTime?: number, fromStep = 0) {
    if (this._isRunning) this.stop();

    const ctx = getAudioContext();
    if (!ctx) { console.warn('[Scheduler] No AudioContext'); return; }
    if (ctx.state === 'suspended') ctx.resume();

    this._bpm = bpm > 0 ? bpm : 120;
    this._patternSteps = patternSteps >= 1 ? Math.floor(patternSteps) : 64;
    this.rawStep = Math.max(0, Math.floor(fromStep));
    this.currentStep = this.rawStep % this._patternSteps;
    this.startedAtStep = this.rawStep;
    this.jumpedAt = null;
    this.nextStepAudioTime = startAudioTime ?? (ctx.currentTime + 0.05);
    this._pendingStepDuration = this.stepDuration;
    this._isRunning = true;

    this.scheduleLoop();
    this.rafLoop();
  }

  stop() {
    this._isRunning = false;
    if (this.timerID !== null) { clearTimeout(this.timerID); this.timerID = null; }
    if (this.rafID !== null) { cancelAnimationFrame(this.rafID); this.rafID = null; }
    this.currentStep = 0;
    this.rawStep = 0;
    // Notify visual subscribers so playhead snaps to 0
    this.visualSubscribers.forEach(cb => cb(0));
  }

  setBpm(bpm: number) {
    this._bpm = bpm;
    // nextStepAudioTime stays put — new tempo takes effect from next scheduled step
  }

  /** Null: play straight through. */
  setLoop(loop: StepLoop | null) {
    this.loop = loop && loop.end - loop.start >= 1 ? { start: Math.max(0, Math.round(loop.start)), end: Math.round(loop.end) } : null;
  }

  setPatternSteps(steps: number) {
    if (!(steps >= 1)) return; // ignore 0 / NaN / negative — would divide-by-zero
    this._patternSteps = Math.floor(steps);
    this.currentStep = this.rawStep % this._patternSteps; // stay on the timeline
  }

  seekToStep(step: number) {
    const ctx = getAudioContext();
    if (!ctx || this._patternSteps <= 0) return;
    this.rawStep = Math.max(0, Math.round(step));
    this.currentStep = this.rawStep % this._patternSteps;
    this.startedAtStep = this.rawStep;
    this.jumpedAt = null;
    this.nextStepAudioTime = ctx.currentTime + 0.05;
  }

  /**
   * Convert an AudioContext timestamp to the pattern step it falls on.
   * Keeps the fraction, so a note recorded a hair early or late stays that way.
   */
  audioTimeToStep(audioTime: number): number {
    if (!this._isRunning || this._patternSteps <= 0) return -1;
    return this.timelineStepAt(audioTime) % this._patternSteps;
  }

  // ─── Internal loops ────────────────────────────────────────────────────────

  private scheduleLoop() {
    if (!this._isRunning) return;
    const ctx = getAudioContext();
    if (!ctx) return;

    const horizon = ctx.currentTime + LOOK_AHEAD_SECS;

    // Catch-up guard: if the loop was starved (tab backgrounded, multi-hundred-ms
    // jank) `nextStepAudioTime` can fall far behind the clock. Firing the whole
    // backlog synchronously freezes the thread and machine-guns every missed note
    // at once. Skip the backlog and re-anchor to the live clock instead.
    if (ctx.currentTime - this.nextStepAudioTime > 0.5) {
      const missed = Math.floor((ctx.currentTime - this.nextStepAudioTime) / this.stepDuration);
      this.rawStep += missed;
      if (this.loop && this.rawStep >= this.loop.end) this.rawStep = this.loop.start;
      this.currentStep = this.rawStep % this._patternSteps;
      this.nextStepAudioTime = ctx.currentTime;
    }

    while (this.nextStepAudioTime < horizon) {
      const step = this.currentStep;
      const audioTime = this.nextStepAudioTime;
      const raw = this.rawStep;

      // Broadcast to all subscribers
      this.stepSubscribers.forEach(cb => {
        try { cb(step, audioTime, raw); } catch (e) { console.error('[Scheduler] subscriber error', e); }
      });

      this._pendingStepDuration = this.stepDuration;
      this.nextStepAudioTime += this.stepDuration;
      this.rawStep++;
      if (this.loop && this.rawStep >= this.loop.end) {
        this.rawStep = this.loop.start;
        this.startedAtStep = this.loop.start;
        this.jumpedAt = this.nextStepAudioTime;
      }
      this.currentStep = this.rawStep % this._patternSteps;
    }

    this.timerID = setTimeout(() => this.scheduleLoop(), SCHEDULE_INTERVAL_MS);
  }

  private rafLoop() {
    if (!this._isRunning) return;
    const vs = this.visualStep;
    this.visualSubscribers.forEach(cb => { try { cb(vs); } catch {} });
    this.rafID = requestAnimationFrame(() => this.rafLoop());
  }
}

// Singleton — one clock for the whole app
export const pianoRollScheduler = new PianoRollScheduler();
