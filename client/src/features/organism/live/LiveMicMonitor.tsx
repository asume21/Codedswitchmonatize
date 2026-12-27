/** Hear yourself in headphones: the mic, dry, straight to the output. */
import { useCallback, useEffect, useState, type CSSProperties } from 'react'
import { startMicMonitor, stopMicMonitor } from '../../../lib/micMonitor'
import { micErrorMessage } from '../../../lib/micRecording'
import { onMicChosen } from '../../../lib/micChoice'
import { useOrganismSafe } from '../GlobalOrganismWrapper'

const MONITOR_LEVEL = 0.8

export function LiveMicMonitor({ style, onError }: { style: (on: boolean) => CSSProperties; onError: (message: string) => void }) {
  const organism = useOrganismSafe()
  const [on, setOn] = useState(false)
  const stop = useCallback(() => {
    stopMicMonitor()
    setOn(false)
  }, [])

  // It may be borrowing the Listen button's mic, which has just changed.
  const inputSource = organism?.inputSource
  useEffect(() => stop, [inputSource, stop])

  // Another mic was picked: what is open is the old one.
  useEffect(() => onMicChosen(stop), [stop])

  const start = async () => {
    try {
      await startMicMonitor(MONITOR_LEVEL, organism?.analysisEngine?.getStream() ?? null)
      setOn(true)
    } catch (err) {
      stopMicMonitor()
      onError(micErrorMessage(err))
    }
  }

  return (
    <button
      type="button"
      aria-pressed={on}
      title="Hear your own mic, dry. Use headphones: on speakers it can feed back."
      onClick={() => (on ? stop() : void start())}
      style={style(on)}
    >
      {on ? 'Hearing me' : 'Hear myself'}
    </button>
  )
}
