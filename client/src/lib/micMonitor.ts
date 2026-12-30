/**
 * micMonitor — "hear yourself" monitoring, without feeding the mic back into the mix.
 *
 * Extracted from FloatingAudioMonitor.tsx, where it lived as module-level globals
 * inside a UI file and could not be tested. It is audio plumbing, not UI.
 *
 * WHY THIS EXISTS IN THIS SHAPE
 *
 * The monitor connects mic -> gain -> the SHARED context destination. That is the
 * point of it. But as written it also opened its OWN getUserMedia with
 * echoCancellation, noiseSuppression and autoGainControl all FALSE, and the user
 * heard the whole mix distort the moment monitoring came on:
 *
 *   1. It opened a SECOND, COMPETING mic stream. AudioAnalysisEngine.getStream()
 *      exists specifically so callers do not do this — its docstring says as much.
 *      Two opens with OPPOSITE processing constraints make the device reconcile
 *      them, and on Windows input and output share one WASAPI session, so the
 *      renegotiation hits playback too. That is why EVERYTHING distorted rather
 *      than just the vocal.
 *   2. Echo cancellation was off on a path that ends at the speakers — disabling
 *      the one browser feature whose whole job is preventing that loop.
 *
 * So: prefer the stream the analyser already has (it is a single device open).
 *
 * 2026-12-27, on headphones: "it starts making all kinds of weird noises". The
 * voice went through the shared context, buffered deep so the beat never drops
 * out, and came back as an echo. A plain audio element plays a mic stream with
 * the device's own short delay, and keeps the one-AudioContext rule. The mic is
 * RAW: echo cancellation hears the monitored voice as echo and can warble it.
 * A mic that carries the beat (a mixer, a leaky headset: micLeak.ts) is never
 * played back at all: it would go round and round. MAX_LEVEL leaves the beat room, since nothing limits the two together.
 *
 * CAVEAT: raw means headphones. On open speakers this can feed back; MAX_LEVEL
 * only bounds how loud. Tracked in docs/product-review.md "Target vs. Shipped".
 */

import { getAudioContext, resumeAudioContext } from './audioContext'
import { openLiveMic, watchForLeak } from './micLeak'

const MAX_LEVEL = 0.6
export const MONITOR_WOULD_LOOP = 'Monitor stays off with this mic: the beat comes in with your voice, so playing it back would loop. A mixer already lets you hear yourself.'
const level = (volume: number) => Math.max(0, Math.min(MAX_LEVEL, volume))

let monitorStream: MediaStream | null = null
let player: HTMLAudioElement | null = null
let stopWatching = () => {}
/** False when we are borrowing the analyser's stream — see stopMicMonitor. */
let ownsStream = false

/** True while the monitor is riding the analyser's existing mic stream. */
export function isMonitorUsingSharedStream(): boolean {
  return monitorStream !== null && !ownsStream
}

/**
 * @param shared the Organism analyser's live stream, when there is one.
 *   Pass `organism?.analysisEngine?.getStream() ?? null`.
 * @param onBlocked the mic carries the beat, so it is not played: see MONITOR_WOULD_LOOP.
 */
export async function startMicMonitor(
  volume: number,
  shared: MediaStream | null = null,
  onBlocked: () => void = () => {},
): Promise<void> {
  if (player) return // already running or opening

  const mine = new Audio() // not createElement: Kill All only knows these
  mine.volume = level(volume)
  player = mine

  void resumeAudioContext() // the headset check needs sound; this is still the tap
  const stream = shared ?? await openLiveMic()
  if (player !== mine) { // turned off while the permission prompt was up
    if (!shared) stream.getTracks().forEach((t) => t.stop())
    return
  }
  monitorStream = stream
  ownsStream = !shared
  mine.srcObject = stream

  // Silent until we know the headset does not leak: played back, a leak howls.
  await new Promise<void>((resolve, reject) => {
    const stop = watchForLeak(stream, getAudioContext(), (state) => {
      if (player !== mine) return
      if (state === 'clean') { mine.play().then(resolve, reject); return }
      mine.pause()
      if (state === 'checking') return
      stopMicMonitor()
      onBlocked()
      resolve()
    })
    stopWatching = () => { stop(); resolve() }
    if (player !== mine) stopWatching() // it was known to carry the beat
  })
}

export function stopMicMonitor(): void {
  stopWatching()
  stopWatching = () => {}
  if (player) {
    player.pause()
    player.srcObject = null
  }
  // Only stop tracks we opened. Stopping a borrowed stream would kill the
  // Organism's own mic input as a side effect of closing the monitor.
  if (ownsStream) monitorStream?.getTracks().forEach((t) => t.stop())
  player = null
  monitorStream = null
  ownsStream = false
}

export function setMonitorVolume(volume: number): void {
  if (player) player.volume = level(volume)
}
