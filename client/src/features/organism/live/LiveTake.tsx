/** What Record made: a clock while it runs, then the take itself, right under the buttons. */
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { SavedSession } from '../OrganismContext'
import { LIVE_TOKENS } from './liveTokens'

const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** Mounted only while recording, so it counts from the moment Record took. */
export function RecordClock() {
  const [startedAt] = useState(() => Date.now())
  const [now, setNow] = useState(startedAt)
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(id)
  }, [])
  return <>{clock(now - startedAt)}</>
}

const buttonStyle: CSSProperties = {
  padding: '10px 14px',
  border: LIVE_TOKENS.border,
  borderRadius: 0,
  background: 'transparent',
  color: LIVE_TOKENS.ink,
  fontSize: 14,
  fontWeight: 600,
}

export interface LiveTakeProps {
  take: SavedSession
  sendingToMix: boolean
  sharing: boolean
  sharedUrl: string | null
  /** The band stops first, or the take would play on top of it. */
  onBeforePlay: () => void
  onSendToMix: () => void
  onDownload: () => void
  onDownloadMidi: () => void
  onShare: () => void
  onError: (message: string) => void
}

export function LiveTake(props: LiveTakeProps) {
  const { take, sendingToMix, sharing, sharedUrl, onBeforePlay, onError } = props
  const [playing, setPlaying] = useState(false)
  const players = useRef<HTMLAudioElement[]>([])

  const stop = useCallback(() => {
    for (const p of players.current) {
      p.onended = null
      p.pause()
      URL.revokeObjectURL(p.src)
    }
    players.current = []
    setPlaying(false)
  }, [])
  useEffect(() => stop, [take, stop])

  const play = async () => {
    onBeforePlay()
    // Voice and beat are separate recordings of the same moment: play both,
    // unless a mixer put the beat in the voice recording as well.
    players.current = [take.vocalBlob && take.voiceHasBeat ? null : take.beatBlob, take.vocalBlob]
      .filter((blob): blob is Blob => blob !== null)
      .map((blob) => new Audio(URL.createObjectURL(blob)))
    let left = players.current.length
    for (const p of players.current) p.onended = () => { if (--left === 0) stop() }
    setPlaying(true)
    try {
      await Promise.all(players.current.map((p) => p.play()))
    } catch (err) {
      // Stopping while it loads also lands here; that is not a failure.
      if ((err as Error)?.name === 'AbortError') return
      stop()
      onError('This take would not play. Download it or send it to MIX instead.')
    }
  }

  const caught = take.vocalBlob && take.voiceHasBeat ? 'Your voice and the beat together, the way your mixer sends them'
    : take.vocalBlob && take.beatBlob ? 'Your voice and the beat'
    : take.vocalBlob ? 'Your voice only, no beat'
      : take.beatBlob ? 'The beat only. Your voice was not recorded.'
        : 'Nothing was recorded. Check the microphone and try again.'
  const hasSound = Boolean(take.vocalBlob || take.beatBlob)
  const button = (label: string, onClick: () => void, disabled = false): ReactNode => (
    <button type="button" onClick={onClick} disabled={disabled} style={{ ...buttonStyle, opacity: disabled ? 0.5 : 1 }}>
      {label}
    </button>
  )

  return (
    <section
      aria-label="Your last take"
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: 10,
        padding: '12px 20px',
        borderBottom: LIVE_TOKENS.border,
        background: LIVE_TOKENS.hover,
      }}
    >
      <div role="status" style={{ marginRight: 'auto' }}>
        <div style={{ fontSize: 15, fontWeight: 700 }}>Your last take · {clock(take.durationMs)}</div>
        <div style={{ fontSize: 13, color: LIVE_TOKENS.muted }}>{caught}</div>
      </div>
      {hasSound && button(playing ? 'Stop take' : 'Play take', playing ? stop : () => void play())}
      {hasSound && button(sendingToMix ? 'Sending…' : 'Send to MIX', props.onSendToMix, sendingToMix)}
      {hasSound && button('Download', props.onDownload)}
      {take.midiBlob && button('Export MIDI', props.onDownloadMidi)}
      {hasSound && button(sharing ? 'Sharing…' : 'Share', props.onShare, sharing)}
      {sharedUrl && (
        <a href={sharedUrl} style={{ fontSize: 13, fontWeight: 600, color: LIVE_TOKENS.accentDeep }}>
          Shared link: {sharedUrl}
        </a>
      )}
    </section>
  )
}
