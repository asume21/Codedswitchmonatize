/** Scenes A to D: play one, store into it, name it, and take back a store. */
import { useState, type CSSProperties } from 'react'
import { MAX_SCENE_NAME } from '@shared/liveScenes'
import { LIVE_TOKENS } from './liveTokens'
import { MODE_CELLS, type LiveScene } from './liveModel'

const SCENE_KEYS = ['A', 'B', 'C', 'D'] as const

export interface LiveScenesProps {
  scenes: readonly LiveScene[]
  activeScene: number | null
  status: string | null
  onRecall: (index: number) => void
  onStore: (index: number) => void
  /** Put this scene in the slot: a new name, or the one a store replaced. */
  onSave: (index: number, scene: LiveScene) => void
}

const small: CSSProperties = {
  padding: '8px 12px',
  border: 'none',
  borderLeft: LIVE_TOKENS.border,
  borderRadius: 0,
  background: 'transparent',
  color: LIVE_TOKENS.ink,
  fontSize: 12,
  fontWeight: 600,
}

export function LiveScenes({ scenes, activeScene, status, onRecall, onStore, onSave }: LiveScenesProps) {
  const [naming, setNaming] = useState<{ index: number; text: string } | null>(null)
  const [replaced, setReplaced] = useState<{ index: number; scene: LiveScene } | null>(null)

  const finishNaming = () => {
    if (!naming) return
    const name = naming.text.trim().slice(0, MAX_SCENE_NAME)
    const scene = scenes[naming.index]
    if (name && name !== scene.name) {
      onSave(naming.index, { ...scene, name })
      setReplaced(null) // it holds the old name
    }
    setNaming(null)
  }

  return (
    <>
      <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.08em', color: LIVE_TOKENS.muted }}>SCENES</div>
      {scenes.map((sc, idx) => {
        const letter = SCENE_KEYS[idx]
        const isActive = activeScene === idx
        if (naming?.index === idx) {
          return (
            <form key={letter} onSubmit={(e) => { e.preventDefault(); finishNaming() }} style={{ display: 'flex', border: LIVE_TOKENS.border }}>
              <input
                autoFocus
                aria-label={`Name for scene ${letter}`}
                maxLength={MAX_SCENE_NAME}
                value={naming.text}
                onChange={(e) => setNaming({ index: idx, text: e.target.value })}
                onKeyDown={(e) => { if (e.key === 'Escape') setNaming(null) }}
                style={{ flex: 1, minWidth: 0, padding: '8px 12px', border: 'none', borderRadius: 0, background: 'transparent', color: LIVE_TOKENS.ink, fontSize: 13, fontWeight: 600 }}
              />
              <button type="submit" style={small}>Save name</button>
            </form>
          )
        }
        return (
          <div key={letter} style={{ display: 'flex', border: LIVE_TOKENS.border }}>
            <button
              type="button"
              aria-pressed={isActive}
              title="Play with these settings"
              onClick={() => onRecall(idx)}
              style={{
                flex: 1,
                minWidth: 0,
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
              <span style={{ fontSize: 13, fontWeight: 800 }}>{letter}</span>
              <span style={{ fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{sc.name}</span>
              <span style={{ fontSize: 12, fontWeight: 500, opacity: 0.75, whiteSpace: 'nowrap' }}>
                {MODE_CELLS[sc.mode]?.label ?? sc.mode} {sc.bpm}
              </span>
            </button>
            <button type="button" aria-label={`Rename scene ${letter}`} onClick={() => setNaming({ index: idx, text: sc.name })} style={small}>
              Rename
            </button>
            <button
              type="button"
              aria-label={`Store in scene ${letter}`}
              title="Save how everything is set now in this scene"
              onClick={() => { setReplaced({ index: idx, scene: sc }); onStore(idx) }}
              style={small}
            >
              Store
            </button>
          </div>
        )
      })}
      <div role="status" style={{ fontSize: 12, color: LIVE_TOKENS.muted }}>
        {replaced && (
          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
            <span>Stored in {SCENE_KEYS[replaced.index]}.</span>
            <button
              type="button"
              onClick={() => { onSave(replaced.index, replaced.scene); setReplaced(null) }}
              style={{ ...small, border: LIVE_TOKENS.border, padding: '4px 10px' }}
            >
              Undo
            </button>
          </div>
        )}
        {status && <div>{status}</div>}
      </div>
    </>
  )
}
