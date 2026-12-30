import React from 'react'
import { LIVE_TOKENS } from './liveTokens'

const STAGES: Array<{
  num: string
  name: string
  desc: string
  files: string[]
  highlight?: boolean
}> = [
  {
    num: '01 →',
    name: 'Input',
    desc: 'Mic voice, MIDI, audio file or auto-generate.',
    files: ['input/MidiInputSource', 'input/AudioFileSource', 'input/AutoGenerateSource'],
  },
  {
    num: '02 →',
    name: 'Analysis',
    desc: 'RMS, onsets, pitch and rhythm of the performer.',
    files: ['analysis/AudioAnalysisEngine', 'audio/RhythmTracker', 'audio/PerformerAnalyzer'],
  },
  {
    num: '03 →',
    name: 'Physics',
    desc: 'Bounce, swing, pocket, presence, density and pulse resolve to one of five modes.',
    files: ['physics/PhysicsEngine'],
  },
  {
    num: '04 →',
    name: 'State machine',
    desc: 'Dormant, Awakening, Breathing, Flow. Sections cycle inside Flow.',
    files: ['state/StateMachine', 'state/MusicalDirector', 'state/ProducerArrangement'],
  },
  {
    num: '05 →',
    name: 'Generators',
    desc: 'Drum, bass, chord, melody and texture on a shared composition clock.',
    files: ['generators/GeneratorOrchestrator', 'generators/CompositionClock'],
  },
  {
    num: '06 →',
    name: 'Mix',
    desc: 'Per-role EQ and compression, sidechain ducking, master limiter.',
    files: ['mix/MixEngine', 'mix/channels/SidechainDucker'],
  },
  {
    num: '07',
    name: 'Output',
    desc: 'Speakers, captured sessions, MIDI and audio export.',
    files: ['session/CaptureEngine', 'session/MidiExporter', 'session/AudioExporter'],
    highlight: true,
  },
]

const CONTROL_PLANE: Array<{ name: string; desc: string; file: string }> = [
  { name: 'AI Director', desc: 'Chooses direction from the live state.', file: 'AIDirector.ts' },
  { name: 'Conductor', desc: 'Loads a plan and voices it across the band.', file: 'conductor/Conductor.ts · voicing.ts · duet.ts' },
  { name: 'CSBL compiler', desc: 'Parses beat code into drums, bass and chords.', file: 'csbl/csbl-parser.ts · csblToOrganism.ts' },
  { name: 'Astutely', desc: 'Chat and voice commands sent as organism:command events.', file: 'components/ai/AstutelyChatbot.tsx' },
  { name: 'Profile', desc: 'Learns the performer’s tendencies across sessions.', file: 'server/organism/profileService.ts' },
]

export function LiveArchitecture() {
  return (
    <section style={{ display: 'flex', flexDirection: 'column' }}>
      <div
        style={{
          padding: '28px 20px 16px',
          borderBottom: LIVE_TOKENS.border,
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
        }}
      >
        <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.08em', color: LIVE_TOKENS.muted }}>
          ARCHITECTURE
        </div>
        <div style={{ fontSize: 32, fontWeight: 800, letterSpacing: '-0.03em' }}>Signal path</div>
        <div style={{ fontSize: 14, color: LIVE_TOKENS.muted, maxWidth: 640 }}>
          How the band works, from what it hears to what you hear. Every control above drives the real Organism engine on a single shared clock.
        </div>
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
          borderBottom: LIVE_TOKENS.border,
        }}
      >
        {STAGES.map((st, idx) => (
          <div
            key={st.name}
            style={{
              padding: 16,
              borderRight: idx < STAGES.length - 1 ? LIVE_TOKENS.border : undefined,
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              background: st.highlight ? LIVE_TOKENS.accent : 'transparent',
              color: st.highlight ? LIVE_TOKENS.onFill : LIVE_TOKENS.ink,
            }}
          >
            <span
              style={{
                fontSize: 12,
                fontWeight: 700,
                color: st.highlight ? LIVE_TOKENS.onFill : LIVE_TOKENS.accentDeep,
              }}
            >
              {st.num}
            </span>
            <span style={{ fontSize: 17, fontWeight: 700 }}>{st.name}</span>
            <span style={{ fontSize: 13, lineHeight: 1.4 }}>{st.desc}</span>
            <span
              style={{
                fontSize: 11,
                color: st.highlight ? LIVE_TOKENS.onFill : LIVE_TOKENS.muted,
                lineHeight: 1.5,
              }}
            >
              {st.files.map((f, i) => (
                <React.Fragment key={f}>
                  {i > 0 && <br />}
                  {f}
                </React.Fragment>
              ))}
            </span>
          </div>
        ))}
      </div>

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
        CONTROL PLANE · STEERS STAGES 03–06
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
          borderBottom: LIVE_TOKENS.border,
        }}
      >
        {CONTROL_PLANE.map((cp, idx) => (
          <div
            key={cp.name}
            style={{
              padding: 16,
              borderRight: idx < CONTROL_PLANE.length - 1 ? LIVE_TOKENS.border : undefined,
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
          >
            <span style={{ fontSize: 15, fontWeight: 700 }}>{cp.name}</span>
            <span style={{ fontSize: 13, lineHeight: 1.4 }}>{cp.desc}</span>
            <span style={{ fontSize: 11, color: LIVE_TOKENS.muted }}>{cp.file}</span>
          </div>
        ))}
      </div>
    </section>
  )
}
