import React, { useEffect, useRef } from 'react'
import * as Tone from 'tone'
import { recentNotes, type PerfRole } from '../../../organism/performance/performanceStream'
import { LIVE_TOKENS } from './liveTokens'

export interface LiveVisualizerProps {
  running: boolean
  bpm: number
  audience: boolean
  metersPct: Record<PerfRole, number>
}

/** ~30 fps. Slightly under 33.3 so a 60 Hz screen draws every second frame. */
const FRAME_MS = 30

const ROLES: PerfRole[] = ['drum', 'bass', 'chord', 'melody', 'texture']
const ROLE_LABELS: Record<PerfRole, string> = {
  drum: 'DRUMS',
  bass: 'BASS',
  chord: 'CHORDS',
  melody: 'MELODY',
  texture: 'TEXTURE',
}

export function LiveVisualizer({ running, bpm, audience, metersPct }: LiveVisualizerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const propsRef = useRef({ running, bpm, metersPct })
  propsRef.current = { running, bpm, metersPct }

  useEffect(() => {
    let rafId = 0
    let lastDrawMs = -Infinity

    const draw = (frameMs: number) => {
      // Asleep, nothing moves: one drawing is enough. Awake, 30 a second reads
      // the same as 60 for lanes that scroll over 4 s, at half the paint cost.
      if (propsRef.current.running) rafId = requestAnimationFrame(draw)
      if (propsRef.current.running && frameMs - lastDrawMs < FRAME_MS) return
      lastDrawMs = frameMs
      const c = canvasRef.current
      if (!c) return
      const g = c.getContext('2d')
      if (!g) return

      const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1
      const W = c.clientWidth || 640
      const H = c.clientHeight || 320
      if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) {
        c.width = Math.round(W * dpr)
        c.height = Math.round(H * dpr)
      }

      g.setTransform(dpr, 0, 0, dpr, 0, 0)
      g.clearRect(0, 0, W, H)

      const { running: isRunning, bpm: curBpm, metersPct: meters } = propsRef.current
      let now = 0
      try {
        now = Tone.now()
      } catch {
        now = performance.now() / 1000
      }

      const winSec = 4
      const gutterW = 92
      const plotW = Math.max(1, W - gutterW)
      const laneH = H / 5

      // 1) Left 92px gutter + lane dividers + 4px mini meters
      g.font = `600 11px ${LIVE_TOKENS.fontFamily}`
      ROLES.forEach((role, idx) => {
        g.fillStyle = LIVE_TOKENS.ink
        g.fillText(ROLE_LABELS[role], 14, idx * laneH + 22)
        if (idx > 0) {
          g.fillStyle = LIVE_TOKENS.barLine
          g.fillRect(0, idx * laneH - 1, W, 2)
        }
        const meterTrackW = gutterW - 28
        g.fillStyle = LIVE_TOKENS.track
        g.fillRect(14, idx * laneH + 32, meterTrackW, 4)
        g.fillStyle = LIVE_TOKENS.accent
        const fillFrac = Math.max(0, Math.min(1, (meters[role] ?? 0) / 100))
        g.fillRect(14, idx * laneH + 32, meterTrackW * fillFrac, 4)
      })

      // 2px vertical gutter divider
      g.fillStyle = LIVE_TOKENS.barLine
      g.fillRect(gutterW - 1, 0, 2, H)

      // 2) Plot area (4s scrolling window, "now" at right edge)
      g.save()
      g.beginPath()
      g.rect(gutterW + 1, 0, plotW, H)
      g.clip()

      if (isRunning) {
        const beatSec = 60 / Math.max(60, Math.min(180, curBpm || 120))
        let beatIdx = Math.ceil((now - winSec) / beatSec)
        for (; beatIdx * beatSec <= now; beatIdx++) {
          const beatTime = beatIdx * beatSec
          const x = gutterW + plotW - ((now - beatTime) / winSec) * plotW
          const isBar = ((beatIdx % 4) + 4) % 4 === 0
          g.fillStyle = isBar ? LIVE_TOKENS.barLine : LIVE_TOKENS.beatLine
          g.fillRect(x, 0, isBar ? 2 : 1, H)
        }
      }

      const notes = recentNotes(now - winSec - 0.5)
      for (const ev of notes) {
        if (ev.time > now) continue
        const laneIdx = ROLES.indexOf(ev.role)
        if (laneIdx < 0) continue

        const x = gutterW + plotW - ((now - ev.time) / winSec) * plotW
        const w = Math.max(3, (Math.max(0.03, ev.dur) / winSec) * plotW)
        const pad = 10

        let normY = 0.5
        if (ev.role === 'drum') {
          normY = ev.drum === 'kick' ? 0.08 : ev.drum === 'snare' ? 0.5 : ev.drum === 'perc' ? 0.68 : 0.92
        } else if (ev.role === 'bass') {
          normY = ev.midi != null ? Math.max(0, Math.min(1, (ev.midi - 28) / 22)) : 0.3
        } else if (ev.role === 'chord') {
          normY = ev.midi != null ? Math.max(0, Math.min(1, (ev.midi - 48) / 26)) : 0.5
        } else if (ev.role === 'melody') {
          normY = ev.midi != null ? Math.max(0, Math.min(1, (ev.midi - 55) / 28)) : 0.6
        } else {
          normY = Math.max(0.15, Math.min(1, ev.vel))
        }

        const rectH =
          ev.role === 'drum'
            ? normY > 0.85
              ? laneH * 0.1
              : laneH * 0.22
            : ev.role === 'texture'
              ? (laneH - pad * 2) * normY * 0.9
              : ev.role === 'chord'
                ? laneH * 0.1
                : laneH * 0.16

        const y =
          ev.role === 'texture'
            ? laneIdx * laneH + (laneH - rectH) / 2
            : laneIdx * laneH + pad + (1 - normY) * (laneH - pad * 2 - rectH)

        const ageSec = now - ev.time
        g.fillStyle = ageSec < 0.12 ? LIVE_TOKENS.accent : LIVE_TOKENS.ink
        g.globalAlpha = ev.role === 'texture' ? 0.18 : 1
        g.fillRect(x, y, w, rectH)
        g.globalAlpha = 1
      }

      g.restore()

      if (!isRunning) {
        g.fillStyle = LIVE_TOKENS.muted
        g.font = `500 13px ${LIVE_TOKENS.fontFamily}`
        g.fillText('Dormant. Press Wake to start the organism.', gutterW + 16, H - 16)
      }
    }

    rafId = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(rafId)
  }, [running, audience])

  const canvasHeight = audience ? 'max(360px, 50vh)' : '320px'

  return (
    <canvas
      ref={canvasRef}
      data-testid="organism-live-visualizer"
      style={{
        display: 'block',
        width: '100%',
        height: canvasHeight,
      }}
    />
  )
}
