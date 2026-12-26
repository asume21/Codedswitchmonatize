import { afterEach, expect, it, vi } from 'vitest'
const dest = vi.hoisted(() => ({ volume: { value: 0 } }))
vi.mock('tone', () => ({ getDestination: () => dest }))
import { getOutputLevel, restoreOutputLevel, setOutputLevel } from '../outputLevel'

afterEach(() => setOutputLevel(1))

it('keeps the chosen volume when the band restarts', () => {
  setOutputLevel(0.5)
  expect(dest.volume.value).toBeCloseTo(-6.02)
  dest.volume.value = -80
  restoreOutputLevel()
  expect(dest.volume.value).toBeCloseTo(-6.02)
})

it('stays muted at 0, and ignores a value that is not a number', () => {
  setOutputLevel(0)
  setOutputLevel(NaN)
  restoreOutputLevel()
  expect(dest.volume.value).toBe(-Infinity)
  expect(getOutputLevel()).toBe(0)
})
