/** Hear yourself in headphones: the mic, dry, straight to the output. */
import { useCallback, useEffect, useState, type CSSProperties } from 'react'
import { MONITOR_WOULD_LOOP, startMicMonitor, stopMicMonitor } from '../../../lib/micMonitor'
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

  // It may be borrowing the Band listens button's mic, which has just changed.
  const inputSource = organism?.inputSource
  useEffect(() => stop, [inputSource, stop])

  // Another mic was picked: what is open is the old one.
  useEffect(() => onMicChosen(stop), [stop])

  const start = useCallback(async () => {
    try {
      setOn(true)
      await startMicMonitor(MONITOR_LEVEL, organism?.analysisEngine?.getStream() ?? null, () => {
        setOn(false)
        onError(MONITOR_WOULD_LOOP)
      })
    } catch (err) {
      stop()
      onError(micErrorMessage(err))
    }
  }, [organism?.analysisEngine, onError, stop])

  // Another mic was picked, so the Organism reopened its own.
  const engine = organism?.analysisEngine
  useEffect(() => {
    if (!on) return
    return engine?.onReopened(() => { stopMicMonitor(); void start() })
  }, [on, start, engine])

  return (
    <button
      type="button"
      aria-pressed={on}
      title="Hear your own mic in your headphones. Leave it off if your mixer already lets you hear yourself."
      onClick={() => (on ? stop() : void start())}
      style={style(on)}
    >
      {on ? 'Monitoring' : 'Monitor'}
    </button>
  )
}
