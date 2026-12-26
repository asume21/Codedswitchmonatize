// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { BandFaders } from '../BandFaders'
import { getLiveSettings, resetLiveSession } from '../../../features/organism/live/liveSession'

let organism: any = null
vi.mock('@/features/organism/GlobalOrganismWrapper', () => ({ useOrganismSafe: () => organism }))

beforeEach(() => {
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as any
  resetLiveSession()
  organism = {
    isRunning: true,
    setDrumsVolume: vi.fn(),
    mixEngine: { setChannelMuted: vi.fn(), soloChannel: vi.fn() },
  }
})
afterEach(cleanup)

it('moves, mutes and solos the band itself, on the settings the Organism page shows', () => {
  render(<BandFaders />)
  const before = getLiveSettings().levels.drum
  fireEvent.keyDown(screen.getAllByRole('slider')[0], { key: 'ArrowDown' })
  expect(getLiveSettings().levels.drum).toBeCloseTo(before - 0.01)
  expect(organism.setDrumsVolume).toHaveBeenCalledTimes(1)

  fireEvent.click(screen.getByRole('button', { name: 'Mute Bass' }))
  expect(organism.mixEngine.setChannelMuted).toHaveBeenLastCalledWith('bass', true)
  expect(getLiveSettings().muted.bass).toBe(true)

  fireEvent.click(screen.getByRole('button', { name: 'Solo Melody' }))
  expect(organism.mixEngine.soloChannel).toHaveBeenLastCalledWith('melody')
  fireEvent.click(screen.getByRole('button', { name: 'Solo Melody' }))
  expect(organism.mixEngine.soloChannel).toHaveBeenLastCalledWith(null)
})

it('shows no faders while the band is asleep', () => {
  organism.isRunning = false
  render(<BandFaders />)
  expect(screen.queryAllByRole('slider')).toHaveLength(0)
  expect(screen.getByText(/Wake the Organism/)).toBeTruthy()
})
