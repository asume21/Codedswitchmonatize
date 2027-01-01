import { PART_OCTAVES, type OctavePart, type PartOctaves } from '@shared/partOctaves'
import React from 'react'
import { DEFAULT_NOTE_LENGTH, type LengthPart, type PartLengths } from '../../../organism/generators/freeplay/noteLength'
import { INSTRUMENT_PERFORMERS, canPerformRole, type InstrumentPerformerId, type PerformerRole } from '../../../organism/performers'
import type { OrganismInstrumentAssignments, OrganismInstrumentRole } from '../OrganismContext'
import type { PerfRole } from '../../../organism/performance/performanceStream'
import { LIVE_TOKENS } from './liveTokens'

export interface LiveMixerProps {
  levels: Record<PerfRole, number>
  master: number
  muted: Partial<Record<PerfRole, boolean>>
  solo: PerfRole | null
  metersPct: Record<PerfRole, number>
  masterMeterPct: number
  instrumentAssignments: OrganismInstrumentAssignments
  octaves: PartOctaves
  onOctaveChange: (part: OctavePart, octaves: number) => void
  noteLengths: PartLengths
  onNoteLengthChange: (part: LengthPart, value01: number) => void
  onLevelChange: (role: PerfRole, value01: number) => void
  onMasterChange: (value01: number) => void
  onToggleMute: (role: PerfRole) => void
  onToggleSolo: (role: PerfRole) => void
  onSelectInstrument: (role: OrganismInstrumentRole, id: InstrumentPerformerId | null) => void
}

const octaveLabel = (n: number): string =>
  n === 0 ? 'Normal' : `${Math.abs(n)} ${Math.abs(n) === 1 ? 'octave' : 'octaves'} ${n < 0 ? 'lower' : 'higher'}`

const lengthLabel = (v: number): string =>
  Math.abs(v - DEFAULT_NOTE_LENGTH) < 0.005 ? 'Normal' : `${Math.round(v * 100)}%`

const STRIPS: Array<{
  role: PerfRole
  label: string
  instRole?: OrganismInstrumentRole
  perfRole?: PerformerRole
}> = [
  { role: 'drum', label: 'Drums' },
  { role: 'bass', label: 'Bass', instRole: 'bass', perfRole: 'bass' },
  { role: 'chord', label: 'Chords', instRole: 'chord', perfRole: 'chord' },
  { role: 'melody', label: 'Melody', instRole: 'lead', perfRole: 'lead' },
  { role: 'texture', label: 'Texture', instRole: 'texture', perfRole: 'texture' },
]

export function LiveMixer({
  levels,
  master,
  muted,
  solo,
  metersPct,
  masterMeterPct,
  instrumentAssignments,
  octaves,
  onOctaveChange,
  noteLengths,
  onNoteLengthChange,
  onLevelChange,
  onMasterChange,
  onToggleMute,
  onToggleSolo,
  onSelectInstrument,
}: LiveMixerProps) {
  return (
    <div style={{ borderBottom: LIVE_TOKENS.border }}>
      <div
        style={{
          padding: '12px 20px',
          borderBottom: LIVE_TOKENS.border,
          fontSize: 11,
          fontWeight: 600,
          letterSpacing: '0.08em',
          color: LIVE_TOKENS.muted,
        }}
      >
        MIXER · INSTRUMENT LAYERS
      </div>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
        }}
      >
        {STRIPS.map((s) => {
          const isMuted = Boolean(muted[s.role])
          const isSolo = solo === s.role
          const pct = `${Math.round((levels[s.role] ?? 0) * 100)}%`
          const meter = Math.max(0, Math.min(100, metersPct[s.role] ?? 0))
          const availableInstruments = s.perfRole
            ? INSTRUMENT_PERFORMERS.filter((p) => canPerformRole(p, s.perfRole!))
            : []
          const currentInst = s.instRole ? (instrumentAssignments[s.instRole] ?? '') : ''

          return (
            <div
              key={s.role}
              style={{
                padding: '14px 16px',
                borderRight: LIVE_TOKENS.border,
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                <span style={{ fontSize: 15, fontWeight: 700 }}>{s.label}</span>
                <span
                  style={{
                    fontSize: 12,
                    fontVariantNumeric: 'tabular-nums',
                    color: LIVE_TOKENS.muted,
                  }}
                >
                  {pct}
                </span>
              </div>

              <div style={{ height: 10, background: LIVE_TOKENS.track }}>
                <div
                  style={{
                    height: 10,
                    width: `${meter}%`,
                    background: LIVE_TOKENS.accent,
                  }}
                />
              </div>

              <input
                type="range"
                aria-label={`${s.label} level`}
                min={0}
                max={1}
                step={0.01}
                value={levels[s.role]}
                onChange={(e) => onLevelChange(s.role, parseFloat(e.target.value))}
                style={{ width: '100%', accentColor: LIVE_TOKENS.accent }}
              />

              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  type="button"
                  aria-label={`Mute ${s.label}`}
                  aria-pressed={isMuted}
                  onClick={() => onToggleMute(s.role)}
                  style={{
                    flex: 1,
                    padding: '6px 10px',
                    border: LIVE_TOKENS.border,
                    borderRadius: 0,
                    background: isMuted ? LIVE_TOKENS.ink : 'transparent',
                    color: isMuted ? LIVE_TOKENS.onFill : LIVE_TOKENS.ink,
                    fontSize: 12,
                    fontWeight: 700,
                    textAlign: 'left',
                  }}
                >
                  Mute
                </button>
                <button
                  type="button"
                  aria-label={`Solo ${s.label}`}
                  aria-pressed={isSolo}
                  onClick={() => onToggleSolo(s.role)}
                  style={{
                    flex: 1,
                    padding: '6px 10px',
                    border: LIVE_TOKENS.border,
                    borderRadius: 0,
                    background: isSolo ? LIVE_TOKENS.accent : 'transparent',
                    color: isSolo ? LIVE_TOKENS.onFill : LIVE_TOKENS.ink,
                    fontSize: 12,
                    fontWeight: 700,
                    textAlign: 'left',
                  }}
                >
                  Solo
                </button>
              </div>

              {s.role !== 'drum' && (
                <label style={{ fontSize: 12 }}>
                  <span style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: '0 6px' }}>
                    <span style={{ fontWeight: 600 }}>Octave</span>
                    <span style={{ color: LIVE_TOKENS.muted }}>{octaveLabel(octaves[s.role])}</span>
                  </span>
                  <input
                    type="range"
                    aria-label={`${s.label} octave`}
                    aria-valuetext={octaveLabel(octaves[s.role])}
                    {...PART_OCTAVES[s.role]}
                    step={1}
                    value={octaves[s.role]}
                    onChange={(e) => onOctaveChange(s.role as OctavePart, parseInt(e.target.value, 10))}
                    style={{ width: '100%', accentColor: LIVE_TOKENS.accent }}
                  />
                </label>
              )}

              {(s.role === 'chord' || s.role === 'melody') && (
                <label style={{ fontSize: 12 }}>
                  <span style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: '0 6px' }}>
                    <span style={{ fontWeight: 600 }}>Note length</span>
                    <span style={{ color: LIVE_TOKENS.muted }}>{lengthLabel(noteLengths[s.role])}</span>
                  </span>
                  <input
                    type="range"
                    aria-label={`${s.label} note length`}
                    aria-valuetext={lengthLabel(noteLengths[s.role])}
                    min={0}
                    max={1}
                    step={0.01}
                    value={noteLengths[s.role]}
                    onChange={(e) => onNoteLengthChange(s.role as LengthPart, parseFloat(e.target.value))}
                    style={{ width: '100%', accentColor: LIVE_TOKENS.accent }}
                  />
                </label>
              )}

              {s.instRole && availableInstruments.length > 0 && (
                <select
                  aria-label={`${s.label} voice`}
                  value={currentInst}
                  onChange={(e) =>
                    onSelectInstrument(
                      s.instRole!,
                      e.target.value ? (e.target.value as InstrumentPerformerId) : null,
                    )
                  }
                  style={{
                    padding: '4px 6px',
                    border: LIVE_TOKENS.border,
                    borderRadius: 0,
                    background: LIVE_TOKENS.ground,
                    color: LIVE_TOKENS.ink,
                    font: `600 11px ${LIVE_TOKENS.fontFamily}`,
                  }}
                >
                  <option value="">Voice: Auto</option>
                  {availableInstruments.map((inst) => (
                    <option key={inst.id} value={inst.id}>
                      {inst.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )
        })}

        {/* Master strip */}
        <div
          style={{
            padding: '14px 16px',
            borderRight: LIVE_TOKENS.border,
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
            <span style={{ fontSize: 15, fontWeight: 700 }}>Master</span>
            <span
              style={{
                fontSize: 12,
                fontVariantNumeric: 'tabular-nums',
                color: LIVE_TOKENS.muted,
              }}
            >
              {Math.round(master * 100)}%
            </span>
          </div>
          <div style={{ height: 10, background: LIVE_TOKENS.track }}>
            <div
              style={{
                height: 10,
                width: `${Math.max(0, Math.min(100, masterMeterPct))}%`,
                background: LIVE_TOKENS.ink,
              }}
            />
          </div>
          <input
            type="range"
            aria-label="Master level"
            min={0}
            max={1}
            step={0.01}
            value={master}
            onChange={(e) => onMasterChange(parseFloat(e.target.value))}
            style={{ width: '100%', accentColor: LIVE_TOKENS.accent }}
          />
        </div>
      </div>
    </div>
  )
}
