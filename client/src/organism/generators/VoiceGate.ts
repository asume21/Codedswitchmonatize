import * as Tone from 'tone'

interface Connectable {
  connect(destination: never): unknown
  disconnect(destination?: never): unknown
}

/**
 * Keeps a part of the audio graph unplugged until it has something to play.
 *
 * The browser computes every node that can reach the speakers, silent or not.
 * Measured 2026-12-24 with the band ASLEEP: the backup drum synths cost ~13% of
 * a core, the texture chains ~11%. A gain of 0 saves nothing; a disconnected
 * branch is not computed at all.
 *
 * Call open() BEFORE triggering the voice: a source started while unplugged
 * begins late, when the branch is next plugged in.
 */
export class VoiceGate {
  private connected = false
  private openUntil = 0
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly source: Connectable,
    private readonly destination: unknown,
  ) {}

  get isOpen(): boolean {
    return this.connected
  }

  /** Plug in now and stay plugged in until `untilSec` on the audio clock. */
  open(untilSec: number): void {
    if (untilSec > this.openUntil) this.openUntil = untilSec
    if (!this.connected) {
      this.source.connect(this.destination as never)
      this.connected = true
    }
    // Infinity = held open; a later closeAt() ends it.
    if (this.timer === null && Number.isFinite(this.openUntil)) this.arm()
  }

  /** Replace the current deadline, e.g. once a fade-out has been scheduled. */
  closeAt(atSec: number): void {
    if (!this.connected) return
    this.openUntil = atSec
    this.clearTimer()
    this.arm()
  }

  dispose(): void {
    this.clearTimer()
    this.connected = false
  }

  private arm(): void {
    const waitMs = Math.max(50, (this.openUntil - Tone.immediate()) * 1000 + 50)
    this.timer = setTimeout(() => {
      this.timer = null
      if (!this.connected || !Number.isFinite(this.openUntil)) return
      // The audio clock can run behind the wall clock (stall, suspended tab).
      if (Tone.immediate() < this.openUntil) {
        this.arm()
        return
      }
      this.source.disconnect(this.destination as never)
      this.connected = false
    }, waitMs)
  }

  private clearTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
  }
}
