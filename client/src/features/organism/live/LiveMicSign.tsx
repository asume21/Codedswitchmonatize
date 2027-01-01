/** Shown while recording: is the mic on, does it hear you, and is it too loud. */
import { useEffect, useState } from 'react'
import { getAudioContext } from '../../../lib/audioContext'
import { hearsTheBeat, onMicLeak } from '../../../lib/micLeak'
import { LIVE_TOKENS } from './liveTokens'

/** The top of the scale: a voice up here has been cut off, and stays that way in the take. */
const CLIPPED = 0.98
const SILENT = 0.003
const LOOK_MS = 100

export type MicState = 'off' | 'on' | 'loud' | 'silent' | 'stopped'

/** Reads one peak at a time and says how the mic is doing. */
export function micJudge() {
  let loudFor = 0
  let silentFor = 0
  return (peak: number): MicState => {
    loudFor = peak >= CLIPPED ? 2000 : Math.max(0, loudFor - LOOK_MS)
    silentFor = peak < SILENT ? silentFor + LOOK_MS : 0
    return loudFor > 0 ? 'loud' : silentFor >= 3000 ? 'silent' : 'on'
  }
}

const TEXT: Record<MicState, string> = {
  off: 'Mic off. Only the beat is being recorded.',
  on: 'Mic on',
  loud: 'Too loud. Turn your mic down, or your voice will sound blown.',
  silent: 'Mic on, but no sound is coming in.',
  stopped: 'The mic stopped. Your voice is not being recorded.',
}

/** A mixer sends the beat back in with the voice. Turning the mic down there buries the voice. */
const LOUD_WITH_BEAT = 'Too loud, and the beat is coming in with your voice. Leave your mic up and turn the USB (or PC) channel down on your mixer.'

export function LiveMicSign({ mic }: { mic: MediaStream | null }) {
  const [state, setState] = useState<MicState>(mic ? 'on' : 'off')
  const [level, setLevel] = useState(0)
  const [withBeat, setWithBeat] = useState(false)

  useEffect(() => {
    setState(mic ? 'on' : 'off')
    setLevel(0)
    if (!mic) return
    const ctx = getAudioContext()
    const source = ctx.createMediaStreamSource(mic)
    const analyser = ctx.createAnalyser()
    analyser.fftSize = 8192 // longer than the wait between looks, so no peak is missed
    source.connect(analyser) // and to nothing else: this never plays the mic
    const samples = new Float32Array(analyser.fftSize)
    const judge = micJudge()
    const id = setInterval(() => {
      if (mic.getAudioTracks()[0]?.readyState !== 'live') {
        setState('stopped')
        setLevel(0)
        return
      }
      analyser.getFloatTimeDomainData(samples)
      let peak = 0
      for (const v of samples) peak = Math.max(peak, Math.abs(v))
      setState(judge(peak))
      const now = Math.max(0, Math.min(1, 1 + (20 * Math.log10(peak + 1e-6)) / 60))
      setLevel((shown) => Math.max(now, shown - 0.05)) // jumps up, falls slowly enough to read
    }, LOOK_MS)
    return () => {
      clearInterval(id)
      source.disconnect()
    }
  }, [mic])

  useEffect(() => {
    const look = () => setWithBeat(mic !== null && hearsTheBeat(mic))
    look()
    return onMicLeak(look)
  }, [mic])

  const bad = state !== 'on'
  return (
    <div
      style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 14, padding: '12px 20px', borderBottom: LIVE_TOKENS.border, background: LIVE_TOKENS.hover }}
    >
      <div role="status" style={{ fontSize: 15, fontWeight: 700, color: bad ? LIVE_TOKENS.record : LIVE_TOKENS.ink }}>{state === 'loud' && withBeat ? LOUD_WITH_BEAT : TEXT[state]}</div>
      {mic && (
        <div
          role="meter"
          aria-label="Mic level"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(level * 100)}
          style={{ flex: '1 1 160px', maxWidth: 360, height: 10, border: LIVE_TOKENS.border }}
        >
          <div style={{ height: '100%', width: `${level * 100}%`, background: state === 'loud' ? LIVE_TOKENS.record : LIVE_TOKENS.accent }} />
        </div>
      )}
    </div>
  )
}
