import { OCTAVE_PARTS, PART_OCTAVES, type OctavePart, type PartOctaves } from '@shared/partOctaves'
import React from 'react'
import { LIVE_TOKENS } from './liveTokens'
import { LiveLeadRiff } from './LiveLeadRiff'
import { LiveScenes } from './LiveScenes'
import { MAX_SWING, filterCutoffKhzDisplay, type LiveScene } from './liveModel'

const OCTAVE_NAMES: Record<OctavePart, string> = { bass: 'Bass', chord: 'Chords', melody: 'Melody', texture: 'Texture' }

const octaveLabel = (n: number): string =>
  n === 0 ? 'Normal' : `${Math.abs(n)} ${Math.abs(n) === 1 ? 'octave' : 'octaves'} ${n < 0 ? 'lower' : 'higher'}`

export interface LiveLowerBandProps {
  swing: number
  density: number
  noteLength: number
  octaves: PartOctaves
  mutation: number
  running: boolean
  fx: { reverb: number; delay: number; drive: number; cutoff: number }
  scenes: readonly LiveScene[]
  activeScene: number | null
  /** Where the scenes are kept, when that needs saying. */
  sceneStatus: string | null
  midiStatus: string
  midiOut: boolean
  onNewTake: () => void
  onFromTheTop: () => void
  onSwingChange: (v: number) => void
  onDensityChange: (v: number) => void
  onNoteLengthChange: (v: number) => void
  onOctaveChange: (part: OctavePart, v: number) => void
  onMutationChange: (v: number) => void
  onFxChange: (key: 'reverb' | 'delay' | 'drive' | 'cutoff', v: number) => void
  onRecallScene: (index: number) => void
  onStoreScene: (index: number) => void
  onSaveScene: (index: number, scene: LiveScene) => void
  onConnectMidi: () => void
  onToggleMidiOut: () => void
}

export function LiveLowerBand({
  swing,
  density,
  noteLength,
  octaves,
  mutation,
  running,
  fx,
  scenes,
  activeScene,
  sceneStatus,
  midiStatus,
  midiOut,
  onNewTake,
  onFromTheTop,
  onSwingChange,
  onDensityChange,
  onNoteLengthChange,
  onOctaveChange,
  onMutationChange,
  onFxChange,
  onRecallScene,
  onStoreScene,
  onSaveScene,
  onConnectMidi,
  onToggleMidiOut,
}: LiveLowerBandProps) {
  const pct = (v: number) => `${Math.round(v * 100)}%`

  const octaveSliders = OCTAVE_PARTS.map((part) => ({
    label: `${OCTAVE_NAMES[part]} octave`,
    ...PART_OCTAVES[part],
    step: 1,
    value: octaves[part],
    display: octaveLabel(octaves[part]),
    onChange: (v: number) => onOctaveChange(part, v),
  }))

  const genSliders: Array<{
    label: string; min?: number; max: number; step?: number; value: number; display: string; onChange: (v: number) => void
  }> = [
    { label: 'Swing', max: MAX_SWING, value: swing, display: pct(swing), onChange: onSwingChange },
    { label: 'Density', max: 1, value: density, display: pct(density), onChange: onDensityChange },
    { label: 'Note length', max: 1, value: noteLength, display: pct(noteLength), onChange: onNoteLengthChange },
    ...octaveSliders,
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
              min={g.min ?? 0}
              max={g.max}
              step={g.step ?? 0.01}
              aria-valuetext={g.display}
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
          <LiveScenes
            scenes={scenes}
            activeScene={activeScene}
            status={sceneStatus}
            onRecall={onRecallScene}
            onStore={onStoreScene}
            onSave={onSaveScene}
          />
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
            MIDI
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
        </div>
      </div>
    </div>
  )
}
