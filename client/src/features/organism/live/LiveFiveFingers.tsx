import type { FiveFingersView } from './fiveFingers'
import { LIVE_TOKENS } from './liveTokens'

interface Props {
  view: FiveFingersView | null
  disabled: boolean
  onStart: () => void
  onStop: () => void
}

const artist = (label: string) => label.replace(/ type beat$/, '')

/** The challenge strip: one button at rest, five rounds and a countdown while on. */
export function LiveFiveFingers({ view, disabled, onStart, onStop }: Props) {
  const next = view?.fingers[view.index + 1]
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', borderBottom: LIVE_TOKENS.border }}>
      <button
        type="button"
        aria-pressed={view !== null}
        disabled={disabled}
        onClick={view ? onStop : onStart}
        style={{
          flex: '1 1 220px',
          padding: '12px 16px',
          border: 'none',
          borderRight: LIVE_TOKENS.border,
          borderRadius: 0,
          background: view ? LIVE_TOKENS.record : 'transparent',
          color: view ? LIVE_TOKENS.onFill : LIVE_TOKENS.ink,
          fontSize: 15,
          fontWeight: 700,
          textAlign: 'left',
        }}
      >
        {view ? 'Stop Five Fingers' : 'Five Fingers of Death'}
      </button>

      {view ? (
        <>
          <ol
            aria-label="Rounds"
            style={{
              flex: '3 1 360px',
              display: 'grid',
              gridTemplateColumns: 'repeat(5, minmax(0, 1fr))',
              margin: 0,
              padding: 0,
              listStyle: 'none',
            }}
          >
            {view.fingers.map((finger, i) => {
              const current = i === view.index
              return (
                <li
                  key={finger.id}
                  aria-current={current ? 'step' : undefined}
                  style={{
                    padding: '10px 12px',
                    borderRight: LIVE_TOKENS.border,
                    background: current ? LIVE_TOKENS.accent : i < view.index ? LIVE_TOKENS.track : 'transparent',
                    color: current ? LIVE_TOKENS.onFill : LIVE_TOKENS.ink,
                    fontSize: 13,
                    fontWeight: 600,
                    overflowWrap: 'anywhere',
                  }}
                >
                  {/* Only the next one is announced; the rest stay a surprise. */}
                  {i + 1}. {i <= view.index + 1 ? artist(finger.label) : '?'}
                </li>
              )
            })}
          </ol>
          <div style={{ flex: '1 1 220px', padding: '10px 16px', fontSize: 13, fontWeight: 600 }}>
            <span style={{ fontSize: 18, fontWeight: 800, color: view.barsLeft <= 2 ? LIVE_TOKENS.record : LIVE_TOKENS.ink }}>
              {view.barsLeft} {view.barsLeft === 1 ? 'bar' : 'bars'} left
            </span>
            <div style={{ color: LIVE_TOKENS.muted }}>
              {next ? `Next: ${artist(next.label)}, ${next.defaultBpm} BPM` : 'Last one'}
            </div>
          </div>
        </>
      ) : (
        <div style={{ flex: '3 1 360px', padding: '14px 16px', fontSize: 13, color: LIVE_TOKENS.muted }}>
          Five different beats back to back. Keep rapping through every switch.
        </div>
      )}
    </div>
  )
}
