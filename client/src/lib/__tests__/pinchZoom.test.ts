import { describe, expect, it, vi } from 'vitest'
import { onPinch } from '../pinchZoom'

function setup() {
  const on = new Map<string, (e: unknown) => void>()
  const el = { addEventListener: (t: string, f: (e: unknown) => void) => on.set(t, f), removeEventListener: (t: string) => on.delete(t) }
  const zoomBy = vi.fn()
  const onStart = vi.fn()
  const stop = onPinch(el as unknown as HTMLElement, zoomBy, onStart)
  const send = (type: string, ...xs: number[]) => {
    const e = { touches: xs.map((x) => ({ clientX: x, clientY: 0 })), preventDefault: vi.fn() }
    on.get(type)?.(e)
    return e.preventDefault
  }
  return { on, zoomBy, onStart, stop, send }
}

describe('onPinch', () => {
  it('zooms around the point between two fingers', () => {
    const { zoomBy, onStart, send } = setup()
    send('touchstart', 100, 200)
    expect(send('touchmove', 50, 250)).toHaveBeenCalled()
    expect(zoomBy).toHaveBeenCalledWith(2, 150)
    expect(onStart).toHaveBeenCalledTimes(1)
  })

  it('leaves one finger to scroll', () => {
    const { zoomBy, send } = setup()
    expect(send('touchstart', 100)).not.toHaveBeenCalled()
    expect(send('touchmove', 50)).not.toHaveBeenCalled()
    expect(zoomBy).not.toHaveBeenCalled()
  })

  it('stops when a finger lifts, and when the view goes away', () => {
    const { on, zoomBy, stop, send } = setup()
    send('touchstart', 100, 200)
    send('touchend', 100)
    send('touchmove', 50, 250)
    expect(zoomBy).not.toHaveBeenCalled()
    stop()
    expect(on.size).toBe(0)
  })
})
