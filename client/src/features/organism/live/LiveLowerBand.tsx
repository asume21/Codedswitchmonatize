import React from 'react'
import { LIVE_TOKENS } from './liveTokens'
import { LiveLeadRiff } from './LiveLeadRiff'
import { MAX_SWING, MODE_CELLS, filterCutoffKhzDisplay, type LiveScene } from './liveModel'
import type { SavedSession } from '../OrganismContext'

export interface LiveLowerBandProps {
  swing: number
  density: number
  mutation: number
  running: boolean
  fx: { reverb: number; delay: number; drive: number; cutoff: number }
  scenes: readonly LiveScene[]
  activeScene: number | null
  midiStatus: string
  midiOut: boolean
  lastSavedSession: SavedSession | null
  sendingToMix: boolean
  sharingSession: boolean
  lastSharedPostUrl: string | null
  onNewTake: () => void
  onFromTheTop: () => void
  onSwingChange: (v: number) => void
  onDensityChange: (v: number) => void
  onMutationChange: (v: number) => void
  onFxChange: (key: 'reverb' | 'delay' | 'drive' | 'cutoff', v: number) => void
  onRecallScene: (index: number) => void
  onStoreScene: (index: number) => void
  onConnectMidi: () => void
  onToggleMidiOut: () => void
  onDownloadLastTake: () => void
  onSendTakeToMix: () => void
  onDownloadMidi: () => void
  onShareSession: () => void
}

const SCENE_KEYS = ['A', 'B', 'C', 'D'] as const

export function LiveLowerBand({
  swing,
  density,
  mutation,
  running,
  fx,
  scenes,
  activeScene,
  midiStatus,
  midiOut,
  lastSavedSession,
  sendingToMix,
  sharingSession,
  lastSharedPostUrl,
  onNewTake,
  onFromTheTop,
  onSwingChange,
  onDensityChange,
  onMutationChange,
  onFxChange,
  onRecallScene,
  onStoreScene,
  onConnectMidi,
  onToggleMidiOut,
  onDownloadLastTake,
  onSendTakeToMix,
  onDownloadMidi,
  onShareSession,
}: LiveLowerBandProps) {
  const pct = (v: number) => `${Math.round(v * 100)}%`

  const genSliders = [
    { label: 'Swing', max: MAX_SWING, value: swing, display: pct(swing), onChange: onSwingChange },
    { label: 'Density', max: 1, value: density, display: pct(density), onChange: onDensityChange },
    { label: 'Mutation rate', max: 1, value: mutation, display: pct(mutation), onChange: onMutationChange },
  ]

  const fxSliders: Array<{
    key: 'reverb' | 'delay' | 'drive' | 'cutoff'
    label: string
    value: number
    display: string
  }> = [
    { key: 'reverb', label: 'Reverb', value: fx.reverb, display: pct(fx.reverb) },
    { key: 'delay', label: 'Delay', value: fx.delay, display: pct(fx.delay) },
    { key: 'drive', label: 'Drive', value: fx.drive, display: pct(fx.drive) },
    { key: 'cutoff', label: 'Filter', value: fx.cutoff, display: filterCutoffKhzDisplay(fx.cutoff) },
  ]

  const btnStyle: React.CSSProperties = {
    padding: '6px 12px',
    border: LIVE_TOKENS.border,
    borderRadius: 0,
    background: 'transparent',
    color: LIVE_TOKENS.ink,
    fontSize: 12,
    fontWeight: 600,
    textAlign: 'left',
  }

  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 280px), 1fr))',
        borderBottom: LIVE_TOKENS.border,
      }}
    >
      {/* Column 1: Generative rules */}
      <div
        style={{
          padding: '16px 20px',
          borderRight: LIVE_TOKENS.border,
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 }}>
          <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.08em', color: LIVE_TOKENS.muted }}>
            GENERATIVE RULES
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" onClick={onNewTake} title="Replaces this beat with a new one" style={btnStyle}>
              New take
            </button>
            <button
              type="button"
              onClick={onFromTheTop}
              disabled={!running}
              title="Plays this beat again from the start"
              style={{ ...btnStyle, opacity: running ? 1 : 0.5 }}
            >
              From the top
            </button>
          </div>
        </div>

        {genSliders.map((g) => (
          <label key={g.label} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, fontWeight: 600 }}>
              <span>{g.label}</span>
              <span style={{ fontWeight: 500, fontVariantNumeric: 'tabular-nums' }}>{g.display}</span>
            </span>
            <input
              type="range"
              aria-label={g.label}
              min={0}
              max={g.max}
              step={0.01}
              value={g.value}
              onChange={(e) => g.onChange(parseFloat(e.target.value))}
              style={{ width: '100%', accentColor: LIVE_TOKENS.accent }}
            />
          </label>
        ))}

        <LiveLeadRiff running={running} />
      </div>

      {/* Column 2: Effects */}
      <div
        style={{
          padding: '16px 20px',
          borderRight: LIVE_TOKENS.border,
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
        }}
      >
        <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.08em', color: LIVE_TOKENS.muted }}>
          EFFECTS
        </div>

        {fxSliders.map((g) => (
          <label key={g.key} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, fontWeight: 600 }}>
              <span>{g.label}</span>
              <span style={{ fontWeight: 500, fontVariantNumeric: 'tabular-nums' }}>{g.display}</span>
            </span>
            <input
              type="range"
              aria-label={g.label}
              min={0}
              max={1}
              step={0.01}
              value={g.value}
              onChange={(e) => onFxChange(g.key, parseFloat(e.target.value))}
              style={{ width: '100%', accentColor: LIVE_TOKENS.accent }}
            />
          </label>
        ))}
      </div>

      {/* Column 3: Scenes + MIDI · Recording */}
      <div style={{ display: 'flex', flexDirection: 'column' }}>
        <div
          style={{
            padding: '16px 20px',
            borderBottom: LIVE_TOKENS.border,
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.08em', color: LIVE_TOKENS.muted }}>
            SCENES
          </div>
          {scenes.map((sc, idx) => {
            const isActive = activeScene === idx
            const modeLabel = MODE_CELLS[sc.mode]?.label ?? sc.mode
            return (
              <div key={SCENE_KEYS[idx]} style={{ display: 'flex', border: LIVE_TOKENS.border }}>
                <button
                  type="button"
                  onClick={() => onRecallScene(idx)}
                  style={{
                    flex: 1,
                    padding: '8px 12px',
                    border: 'none',
                    borderRadius: 0,
                    background: isActive ? LIVE_TOKENS.accent : 'transparent',
                    color: isActive ? LIVE_TOKENS.onFill : LIVE_TOKENS.ink,
                    display: 'flex',
                    gap: 10,
                    alignItems: 'baseline',
                    textAlign: 'left',
                  }}
                >
                  <span style={{ fontSize: 13, fontWeight: 800 }}>{SCENE_KEYS[idx]}</span>
                  <span style={{ fontSize: 13, fontWeight: 600 }}>{sc.name}</span>
                  <span style={{ fontSize: 12, fontWeight: 500, opacity: 0.75 }}>
                    {modeLabel} {sc.bpm}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => onStoreScene(idx)}
                  style={{
                    padding: '8px 12px',
                    border: 'none',
                    borderLeft: LIVE_TOKENS.border,
                    borderRadius: 0,
                    background: 'transparent',
                    color: LIVE_TOKENS.ink,
                    fontSize: 12,
                    fontWeight: 600,
                  }}
                >
                  Store
                </button>
              </div>
            )
          })}
        </div>

        <div
          style={{
            padding: '16px 20px',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.08em', color: LIVE_TOKENS.muted }}>
            MIDI · RECORDING
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={onConnectMidi}
              style={{
                padding: '8px 12px',
                border: LIVE_TOKENS.border,
                borderRadius: 0,
                background: 'transparent',
                color: LIVE_TOKENS.ink,
                fontSize: 12,
                fontWeight: 600,
                textAlign: 'left',
              }}
            >
              Connect MIDI
            </button>
            <button
              type="button"
              aria-pressed={midiOut}
              onClick={onToggleMidiOut}
              style={{
                padding: '8px 12px',
                border: LIVE_TOKENS.border,
                borderRadius: 0,
                background: midiOut ? LIVE_TOKENS.ink : 'transparent',
                color: midiOut ? LIVE_TOKENS.onFill : LIVE_TOKENS.ink,
                fontSize: 12,
                fontWeight: 600,
                textAlign: 'left',
              }}
            >
              MIDI out
            </button>
          </div>

          <div style={{ fontSize: 13, color: LIVE_TOKENS.muted }}>{midiStatus}</div>

          {lastSavedSession && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <button
                type="button"
                onClick={onDownloadLastTake}
                style={{
                  border: 'none',
                  padding: 0,
                  background: 'transparent',
                  color: LIVE_TOKENS.accentDeep,
                  fontSize: 13,
                  fontWeight: 600,
                  textAlign: 'left',
                  textDecoration: 'underline',
                }}
              >
                Download last take (.webm)
              </button>

              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  disabled={sendingToMix}
                  onClick={onSendTakeToMix}
                  style={btnStyle}
                >
                  {sendingToMix ? 'Sending…' : 'Send to MIX'}
                </button>
                <button type="button" onClick={onDownloadMidi} style={btnStyle}>
                  Export MIDI
                </button>
                <button
                  type="button"
                  disabled={sharingSession}
                  onClick={onShareSession}
                  style={btnStyle}
                >
                  {sharingSession ? 'Sharing…' : 'Share session'}
                </button>
              </div>

              {lastSharedPostUrl && (
                <a
                  href={lastSharedPostUrl}
                  style={{ fontSize: 12, fontWeight: 600, color: LIVE_TOKENS.accentDeep }}
                >
                  Shared link: {lastSharedPostUrl}
                </a>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
