import type { LoadableSampler } from '../instruments/SamplerUtils'

/** Long enough for notes already scheduled on the old voice to start. */
const LET_GO_MS = 2_500
const TAIL_MS = 1_500

/**
 * The instrument that goes on playing while a newly picked one loads.
 *
 * A pick used to play on a plain backup synth until its recordings arrived. Now
 * the band keeps the old instrument and changes over once the new one is ready.
 */
export class HeldVoice<V extends { releaseAll?: () => unknown }> {
  private held: { voice: V; drop: () => void } | null = null

  get voice(): V | null {
    return this.held?.voice ?? null
  }

  /** `voice` is what was sounding, or null if that had not loaded either: then an earlier one stays. */
  keep(voice: V | null, drop: () => void, next: LoadableSampler): void {
    if (voice && voice !== this.held?.voice) {
      this.letGo()
      this.held = { voice, drop }
    }
    // Picked back before the change happened: it is the real voice again.
    if ((this.held?.voice as unknown) === next) this.held = null
    const mine = this.held
    void next.loadedPromise?.then(() => {
      if (mine && this.held === mine && next.isLoaded) this.letGo()
    })
  }

  releaseAll(): void {
    try { this.held?.voice.releaseAll?.() } catch { /* */ }
  }

  letGo(atOnce = false): void {
    const old = this.held
    this.held = null
    if (!old) return
    if (atOnce) { old.drop(); return }
    setTimeout(() => {
      try { old.voice.releaseAll?.() } catch { /* */ }
      setTimeout(old.drop, TAIL_MS)
    }, LET_GO_MS)
  }
}
