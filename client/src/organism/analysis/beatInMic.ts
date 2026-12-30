/**
 * Tells a voice from the beat when the mic input carries both, as a USB mixer's
 * does. The mic itself stays raw: the browser's echo cancellation puts Windows
 * in call processing, which ruined the live voice AND the music in his
 * headphones (2026-10-10, and again 2026-12-29).
 *
 * It learns how loud the beat comes back compared with how loud it plays.
 * Anything clearly above that is a voice.
 */
const LEARN_FRAMES = 60 // ~1.3 s of beat
const DELAY_FRAMES = 20 // ~0.4 s: the beat comes back late
const MARGIN = 1.5
const PLAYING = 0.003

export class BeatInMic {
  private readonly recent: number[] = []
  private back = 0
  private learned = 0

  reset(): void {
    this.recent.length = 0
    this.back = 0
    this.learned = 0
  }

  /** Is there more in the mic than the beat explains? Levels are RMS. */
  hearsVoice(mic: number, beat: number): boolean {
    this.recent.push(beat)
    if (this.recent.length > DELAY_FRAMES) this.recent.shift()
    const playing = Math.max(...this.recent)
    if (playing < PLAYING) return true // no beat to confuse it with

    const ratio = mic / playing
    if (this.learned < LEARN_FRAMES) {
      this.learned++
      this.back = Math.max(this.back, ratio)
      return false
    }
    const voice = ratio > this.back * MARGIN
    // A fader moved: follow it, too slowly for a verse to pass for the beat.
    this.back += (ratio - this.back) * (voice ? 0.0001 : 0.001)
    return voice
  }
}
