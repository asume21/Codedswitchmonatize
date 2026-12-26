import React, { useEffect, useState } from 'react'
import * as Tone from 'tone'
import { recentNotes } from '../../../organism/performance/performanceStream'
import { getSongStartBar } from '../../../organism/generators/CompositionClock'
import { LIVE_TOKENS } from './liveTokens'
import { LEAD_STEPS, leadRiffGrid, type LeadGrid } from './liveModel'

const REFRESH_MS = 100
const EMPTY: LeadGrid = { step: -1, cells: Array(LEAD_STEPS).fill(null) }

function readGrid(): LeadGrid {
  try {
    const transport = Tone.getTransport()
    const perStep = transport.PPQ / 4
    // immediate(), not now(): now() runs ahead of what is sounding.
    const heard = Tone.immediate()
    const stepAt = (time: number) => transport.getTicksAtTime(time) / perStep - (getSongStartBar() % 2) * 16
    return leadRiffGrid(recentNotes(heard - 10), heard, stepAt)
  } catch {
    return EMPTY
  }
}

/** The last two bars of the lead, on the beat, with a marker where the song is. */
export function LiveLeadRiff({ running }: { running: boolean }) {
  const [grid, setGrid] = useState(EMPTY)

  useEffect(() => {
    if (!running) {
      setGrid(EMPTY)
      return
    }
    const id = setInterval(() => {
      const next = readGrid()
      setGrid((prev) => (prev.step === next.step && prev.cells.join() === next.cells.join() ? prev : next))
    }, REFRESH_MS)
    return () => clearInterval(id)
  }, [running])

  const played = grid.cells.filter(Boolean)
  return (
    <div
      role="img"
      aria-label={played.length ? `Lead notes: ${played.join(', ')}` : 'Lead notes: none yet'}
      style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: LIVE_TOKENS.muted }}
    >
      <span style={{ fontWeight: 600 }}>Lead notes, last two bars</span>
      {[0, 1].map((bar) => (
        <div key={bar} style={{ display: 'grid', gridTemplateColumns: 'repeat(16, minmax(0, 1fr))' }}>
          {grid.cells.slice(bar * 16, bar * 16 + 16).map((note, i) => (
            <span
              key={i}
              style={{
                textAlign: 'center',
                lineHeight: '18px',
                fontWeight: note ? 600 : 400,
                color: note ? LIVE_TOKENS.ink : LIVE_TOKENS.muted,
                borderLeft: i % 4 === 0 ? LIVE_TOKENS.border : undefined,
                boxShadow: bar * 16 + i === grid.step ? `inset 0 -2px 0 ${LIVE_TOKENS.accent}` : undefined,
              }}
            >
              {note ?? '·'}
            </span>
          ))}
        </div>
      ))}
    </div>
  )
}
