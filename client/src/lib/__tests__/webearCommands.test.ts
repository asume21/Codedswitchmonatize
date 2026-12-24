import { describe, it, expect, vi } from 'vitest'
import { runWebearCommand, MAX_CSBL_SOURCE, MAX_RESULT_BYTES } from '../webearCommands'

const makeWin = () => {
  const csbl: any = vi.fn((src: string) => ({ ok: true, kind: 'drums', echoed: src }))
  csbl.clear = vi.fn(() => 'back to the improvisers')
  return {
    __csbl: csbl,
    __audioHealth: () => ({ totalChecks: 10, realStallCount: 0 }),
    __orgDebug: () => ({ channelDb: { kick: -12 } }),
    location: { pathname: '/organism' },
  }
}

describe('runWebearCommand', () => {
  it('plays CSBL by handing the source to window.__csbl', () => {
    const win = makeWin()
    const src = 'trap.hats("2-step") >> "t---t---t---t---"'
    const r = runWebearCommand('csbl.play', { source: src }, win)
    expect(win.__csbl).toHaveBeenCalledWith(src)
    expect(r).toEqual({ ok: true, data: { ok: true, kind: 'drums', echoed: src } })
  })

  it('clears CSBL', () => {
    const win = makeWin()
    expect(runWebearCommand('csbl.clear', undefined, win)).toEqual({ ok: true, data: 'back to the improvisers' })
  })

  it('reads state without touching the band', () => {
    const win = makeWin()
    const r = runWebearCommand('state.read', undefined, win)
    expect(r.ok && (r.data as any).audioHealth.realStallCount).toBe(0)
    expect(r.ok && (r.data as any).href).toBe('/organism')
    expect(win.__csbl).not.toHaveBeenCalled()
  })

  it('state.read survives a missing or throwing debug hook', () => {
    const win: any = { __audioHealth: () => { throw new Error('boom') } }
    const r = runWebearCommand('state.read', undefined, win)
    expect(r.ok && (r.data as any).audioHealth).toEqual({ error: 'boom' })
    expect(r.ok && (r.data as any).orgDebug).toBeNull()
  })

  // ── hostile input ──────────────────────────────────────────────────────────
  it.each(['__proto__', 'constructor', 'toString', 'eval', 'csbl.play ', '', 42, null, undefined, {}])(
    'rejects unknown kind %j', (kind) => {
      const win = makeWin()
      const r = runWebearCommand(kind, { source: 'x' }, win)
      expect(r.ok).toBe(false)
      expect(win.__csbl).not.toHaveBeenCalled()
    })

  it.each([undefined, null, 42, {}, [], '', '   '])('csbl.play rejects non-string source %j', (source) => {
    const win = makeWin()
    expect(runWebearCommand('csbl.play', { source }, win).ok).toBe(false)
    expect(win.__csbl).not.toHaveBeenCalled()
  })

  it('csbl.play rejects a null payload without throwing', () => {
    expect(runWebearCommand('csbl.play', null, makeWin()).ok).toBe(false)
  })

  it('csbl.play rejects oversize source', () => {
    const win = makeWin()
    const r = runWebearCommand('csbl.play', { source: 'x'.repeat(MAX_CSBL_SOURCE + 1) }, win)
    expect(r.ok).toBe(false)
    expect(win.__csbl).not.toHaveBeenCalled()
  })

  it('tells Claude the Organism is not running instead of failing silently', () => {
    const r = runWebearCommand('csbl.play', { source: 'x' }, {})
    expect(r).toEqual({ ok: false, error: expect.stringContaining('not running') })
  })

  it('turns a CSBL throw into a typed error', () => {
    const win = makeWin()
    win.__csbl.mockImplementation(() => { throw new Error('bad char at index 3') })
    expect(runWebearCommand('csbl.play', { source: 'x' }, win)).toEqual({ ok: false, error: 'bad char at index 3' })
  })

  it('refuses a circular or oversize result rather than sending it (measured in UTF-8 bytes)', () => {
    const circ: any = {}; circ.self = circ
    const w1 = makeWin(); w1.__csbl.mockReturnValue(circ)
    expect(runWebearCommand('csbl.play', { source: 'x' }, w1).ok).toBe(false)

    const w2 = makeWin(); w2.__csbl.mockReturnValue('y'.repeat(MAX_RESULT_BYTES + 1))
    expect(runWebearCommand('csbl.play', { source: 'x' }, w2).ok).toBe(false)

    // Multi-byte UTF-8: 25,000 × 3-byte char = 75,000 UTF-8 bytes (> 64 KB), even though .length < 65,536
    const w3 = makeWin(); w3.__csbl.mockReturnValue('€'.repeat(25_000))
    expect(runWebearCommand('csbl.play', { source: 'x' }, w3).ok).toBe(false)
  })
})
