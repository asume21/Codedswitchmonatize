/**
 * Some setups send what you hear back in as the mic: a USB mixer returns its
 * whole mix, a cheap headset leaks. Measured 2026-12-27 on his USB mixer with NO
 * mic plugged in: the beat came back 17 dB louder than it was playing (88%
 * match). Listen took it for a rapper, and Hear myself sent it round again:
 * +15 dB of bass.
 *
 * So a live mic is compared with the beat. If it is hearing the beat it is
 * reopened with the browser's echo cancellation, which removes it. Everyone
 * else keeps a raw mic: call processing hurts the sound on phones and interfaces.
 */
import * as Tone from 'tone'
import { getAudioContext } from './audioContext'
import { chosenMic, openMic, RAW_VOICE } from './micChoice'

const KEY = 'studio:leaky-mics'
const SAME_SOUND = 0.6
const AUDIBLE = 0.005
const WINDOW = 32768
/** Louder than any voice keeps up for 0.7 s: the mic is hearing itself. */
const HOWL = 0.45

const listeners = new Set<() => void>()
/** A mic in use turned out to leak: reopen it with openLiveMic(). */
export function onMicLeak(callback: () => void): () => void {
  listeners.add(callback)
  return () => { listeners.delete(callback) }
}

function leakyMics(): string[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(raw) ? raw.filter((l): l is string => typeof l === 'string').slice(-10) : []
  } catch { return [] }
}

const seen = new Set<string>()
const labelOf = (stream: MediaStream) => (stream.getAudioTracks()[0]?.label ?? '').slice(0, 200)
const isLeaky = (label: string) => seen.has(label) || leakyMics().includes(label)

export function reportLeak(stream: MediaStream): void {
  const label = labelOf(stream)
  if (isLeaky(label)) return
  seen.add(label)
  try { localStorage.setItem(KEY, JSON.stringify([...leakyMics(), label].slice(-10))) } catch { /* this page only */ }
  listeners.forEach((l) => l())
}

/** The mic about to open, by name. Browsers hide names until a mic was allowed once. */
async function nextMicLeaks(): Promise<boolean> {
  if (!seen.size && !leakyMics().length) return false
  const id = chosenMic()?.id ?? 'default'
  const devices = await navigator.mediaDevices?.enumerateDevices?.().catch(() => []) ?? []
  return devices.some((d) => d.kind === 'audioinput' && d.deviceId === id && isLeaky(d.label.slice(0, 200)))
}

/** The mic for anything live or recorded: raw, unless this one is known to leak. It is watched while open. */
export async function openLiveMic(extra: MediaTrackConstraints = {}): Promise<MediaStream> {
  // Asked for once: opening it raw first and then again makes the sound skip.
  if (await nextMicLeaks()) return openMic({ ...RAW_VOICE, ...extra, echoCancellation: true })
  const stream = await openMic({ ...RAW_VOICE, ...extra })
  if (!isLeaky(labelOf(stream))) {
    watchForLeak(stream, getAudioContext())
    return stream
  }
  stream.getTracks().forEach((t) => t.stop())
  return openMic({ ...RAW_VOICE, ...extra, echoCancellation: true })
}

const level = (x: Float32Array) => Math.sqrt(x.reduce((sum, v) => sum + v * v, 0) / (x.length || 1))

/** Smaller and brighter: a held 808 is one sine, and one sine matches any other. */
function prepare(x: Float32Array, step: number): Float32Array {
  const small = new Float32Array(Math.floor(x.length / step))
  for (let i = 0; i < small.length; i++) for (let k = 0; k < step; k++) small[i] += x[i * step + k] / step
  for (let i = small.length - 1; i > 0; i--) small[i] -= small[i - 1]
  small[0] = 0
  return small
}

/** How alike two recordings are (0 to 1) at the delay, up to 350 ms, where they fit best. */
export function matchSound(mic: Float32Array, beat: Float32Array, sampleRate: number): { match: number; delayMs: number } {
  const step = Math.max(1, Math.round(sampleRate / 6000))
  const rate = sampleRate / step
  const m = prepare(mic, step)
  const b = prepare(beat, step)
  const span = Math.floor(rate * 0.3)
  const from = m.length - span
  const found = { match: 0, delayMs: 0 }
  for (let lag = 0; lag <= Math.min(from, Math.floor(rate * 0.35)); lag++) {
    let both = 0, mm = 0, bb = 0
    for (let i = from; i < m.length; i++) {
      both += m[i] * b[i - lag]; mm += m[i] * m[i]; bb += b[i - lag] * b[i - lag]
    }
    const match = Math.abs(both) / Math.sqrt(mm * bb + 1e-20)
    if (match > found.match) { found.match = match; found.delayMs = (lag / rate) * 1000 }
  }
  return found
}

export type LeakState = 'checking' | 'clean' | 'leaks'

/** A soft, low hiss (-40 dB), long enough for two comparisons. Matched 97% on a leaky headset. */
function playHiss(ctx: AudioContext, output: Tone.InputNode): void {
  const length = Math.floor(ctx.sampleRate * 1.6)
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate)
  const data = buffer.getChannelData(0)
  const fade = ctx.sampleRate * 0.05
  const soften = 1 - Math.exp((-2 * Math.PI * 600) / ctx.sampleRate)
  let once = 0, twice = 0
  for (let i = 0; i < length; i++) {
    once += soften * (Math.random() * 2 - 1 - once)
    twice += soften * (once - twice)
    data[i] = twice
  }
  const gain = 0.01 / (level(data) || 1)
  for (let i = 0; i < length; i++) data[i] *= gain * Math.min(1, i / fade, (length - i) / fade)
  const hiss = ctx.createBufferSource()
  hiss.buffer = buffer
  Tone.connect(hiss, output)
  hiss.onended = () => hiss.disconnect()
  hiss.start()
}

/**
 * Compare a mic with the beat for as long as the mic is open. With no beat to
 * compare it is 'clean' for now; when one starts it is 'checking' again.
 *
 * Whoever plays the mic back passes `onState`, and cannot wait for a beat: a
 * leaky headset howls by itself (measured: 2.5 s at -6 dB). A soft hiss stands in.
 */
export function watchForLeak(stream: MediaStream, ctx: AudioContext, onState?: (state: LeakState) => void): () => void {
  const label = labelOf(stream)
  if (isLeaky(label)) { // opened with echo cancellation: see openLiveMic
    onState?.('clean')
    return () => {}
  }
  const tap = () => { const a = ctx.createAnalyser(); a.fftSize = WINDOW; return a }
  const micTap = tap()
  const beatTap = tap()
  const source = ctx.createMediaStreamSource(stream)
  const output = Tone.getDestination()
  source.connect(micTap)
  output.connect(beatTap)
  const mic = new Float32Array(WINDOW)
  const beat = new Float32Array(WINDOW)
  let timer: ReturnType<typeof setTimeout> | undefined
  let state: LeakState | null = null
  let lastDelay: number | null = null
  let different = 0
  let hisses = onState ? 2 : 0
  let waited = 0

  const enter = (next: LeakState) => {
    if (state !== next) onState?.(next)
    state = next
  }
  const stop = () => {
    clearTimeout(timer)
    source.disconnect()
    try { output.disconnect(beatTap) } catch { /* the audio was already torn down */ }
  }
  const compare = (): number => {
    micTap.getFloatTimeDomainData(mic)
    beatTap.getFloatTimeDomainData(beat)
    if (onState && level(mic) > HOWL) { reportLeak(stream); return 0 }
    // The newest tenth of a second: catch a beat as it starts.
    if (level(beat.subarray(Math.floor(WINDOW * 0.85))) < AUDIBLE && level(beat) < AUDIBLE) {
      different = 0
      if (hisses > 0) {
        enter('checking')
        // A mic gives pure silence while it wakes up, and would pass the test.
        const awake = ctx.state === 'running' && mic.some((v) => v !== 0)
        if (!awake && waited < 3000) { waited += 100; return 100 }
        hisses--
        playHiss(ctx, output)
        return 1000
      }
      enter('clean')
      return 100
    }
    if (different === 0 && state !== 'checking') {
      enter('checking')
      return 700 // let the window fill with this beat
    }
    const { match, delayMs } = level(mic) > AUDIBLE ? matchSound(mic, beat, ctx.sampleRate) : { match: 0, delayMs: 0 }
    if (match <= SAME_SOUND) {
      lastDelay = null
      if (++different >= 2) {
        hisses = 0
        enter('clean')
      }
      return different < 6 ? 300 : 4000
    }
    // Twice at the same delay: a leak has one, a coincidence does not.
    if (lastDelay !== null && Math.abs(delayMs - lastDelay) < 5) reportLeak(stream)
    lastDelay = delayMs
    return 300
  }
  const check = () => {
    if (stream.getAudioTracks()[0]?.readyState === 'ended') { stop(); return }
    const wait = isLeaky(label) ? 0 : compare()
    if (isLeaky(label)) { // found here, or by another watcher of this mic
      stop()
      enter('leaks')
      return
    }
    timer = setTimeout(check, wait)
  }
  timer = setTimeout(check, 100)
  return stop
}
