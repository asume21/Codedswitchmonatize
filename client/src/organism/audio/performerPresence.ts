import type { AnalysisFrame } from '../analysis/types'

/** Long enough for a breath between bars and for the band to answer in the gap. */
const HOLD_MS = 4000

/**
 * Is someone performing? The performer's energy is measured against the loudest
 * thing the mic has heard, so steady room noise alone reads as full energy: it
 * made the kick 36% stronger the moment Listen went on (2026-12-27).
 */
export class PerformerPresence {
  private lastVoiceAt = Number.NEGATIVE_INFINITY

  hears({ voiceActive, timestamp }: Pick<AnalysisFrame, 'voiceActive' | 'timestamp'>): boolean {
    if (voiceActive) this.lastVoiceAt = timestamp
    return timestamp - this.lastVoiceAt <= HOLD_MS
  }
}
