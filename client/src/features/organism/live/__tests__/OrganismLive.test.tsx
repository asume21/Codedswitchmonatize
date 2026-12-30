// @vitest-environment jsdom
import { getTypeBeat } from '../../../../organism/generators/rap/typeBeats'
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { OState } from '../../../../organism/state/types'

let mockOrganism: any = null
let mockPhysics: any = {
  physicsState: null,
  organismState: { current: OState.Dormant },
  meterReading: null,
}

vi.mock('tone', () => ({
  now: () => 0,
}))

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    subscription: { isAuthenticated: true, userId: 'test-user' },
    isAuthenticated: true,
    isPro: false,
    status: 'authenticated',
    refresh: vi.fn(),
  }),
}))

vi.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: vi.fn() }),
}))

vi.mock('../../GlobalOrganismWrapper', () => ({
  useOrganismSafe: () => mockOrganism,
}))

vi.mock('../../OrganismContext', () => ({
  useOrganismPhysics: () => mockPhysics,
}))

import { LIVE_TOKENS } from '../liveTokens'
import { OrganismLive } from '../OrganismLive'
import { chooseKey, getLiveSettings, keyForNewBeat, resetLiveSession } from '../liveSession'
import { recordBeat } from '../beatHistory'
import { takeQueuedBeat } from '../../../../organism/generators/playingBeat'

function createMockOrganism(overrides: Record<string, unknown> = {}) {
  return {
    isRunning: false,
    isStarting: false,
    isRecording: false,
    currentBpm: 142,
    songModeEnabled: false,
    setSongModeEnabled: vi.fn(),
    inputSource: 'autoGenerate',
    setInputSource: vi.fn().mockResolvedValue(true),
    setListening: vi.fn().mockResolvedValue(true),
    setReactToVoiceEnabled: vi.fn(),
    start: vi.fn().mockResolvedValue(undefined),
    stop: vi.fn(),
    sendBeatToMix: vi.fn().mockResolvedValue(true),
    startRecording: vi.fn().mockResolvedValue(undefined),
    stopRecording: vi.fn().mockResolvedValue(null),
    downloadSession: vi.fn(),
    downloadMidi: vi.fn(),
    capture: vi.fn().mockResolvedValue(null),
    shareSession: vi.fn().mockResolvedValue({ postUrl: '/p/123' }),
    isSharingSession: false,
    lastSharedPostUrl: null,
    lastSavedSession: null,
    reimagine: vi.fn(),
    setHatDensity: vi.fn(),
    setDrumsVolume: vi.fn(),
    setBassVolume: vi.fn(),
    setChordVolume: vi.fn(),
    setMelodyVolume: vi.fn(),
    setTextureVolume: vi.fn(),
    textureEnabled: false,
    setTextureEnabled: vi.fn(),
    instrumentAssignments: { lead: null, bass: null, chord: null, texture: null },
    setOrganismInstrument: vi.fn(),
    orchestrator: {
      setBpm: vi.fn(),
      setKeyScale: vi.fn(),
      swapSubGenre: vi.fn(),
      setStylePinned: vi.fn(),
      setReverbAmount: vi.fn(),
      setDelayAmount: vi.fn(),
      setMelodyEvolveLoops: vi.fn(),
      setLiveSwing: vi.fn(),
      setDensityAmount: vi.fn(),
      setNoteLength: vi.fn(),
      setPartOctaves: vi.fn(),
      fromTheTop: vi.fn(),
      getMusicalState: () => ({ section: 'verse', sectionBar: 2 }),
      getCurrentSection: () => 'verse',
      getCurrentChord: () => ({ rootOffset: 0, intervals: [0, 3, 7], label: 'Fm' }),
    },
    mixEngine: {
      setChannelMuted: vi.fn(),
      soloChannel: vi.fn(),
      setMasterFaderDb: vi.fn(),
      setMasterDrive: vi.fn(),
      setMasterFilter: vi.fn(),
    },
    physicsEngine: {
      lockMode: vi.fn(),
    },
    ...overrides,
  }
}

describe('OrganismLive surface (Task 4)', () => {
  afterEach(() => {
    cleanup()
  })

  beforeEach(() => {
    HTMLCanvasElement.prototype.getContext = vi.fn(() => ({
      setTransform: vi.fn(),
      clearRect: vi.fn(),
      fillText: vi.fn(),
      fillRect: vi.fn(),
      save: vi.fn(),
      beginPath: vi.fn(),
      rect: vi.fn(),
      clip: vi.fn(),
      restore: vi.fn(),
    })) as any

    resetLiveSession('test-user')
    mockOrganism = createMockOrganism()
    mockPhysics = {
      physicsState: { bounce: 0.4, swing: 0.1, pocket: 0.5, presence: 0.6, density: 0.5, voiceActive: false },
      organismState: { current: OState.Dormant },
      meterReading: null,
    }
  })

  it('shows Wake when dormant and calls start() on click; turns on Song Mode automatically', () => {
    render(<OrganismLive />)
    expect(mockOrganism.setSongModeEnabled).toHaveBeenCalledWith(true)

    const wakeBtn = screen.getByRole('button', { name: 'Wake' })
    fireEvent.click(wakeBtn)
    expect(mockOrganism.start).toHaveBeenCalledTimes(1)
  })

  it('Wake plays the style, key and tempo on screen, not random ones', () => {
    render(<OrganismLive />)
    fireEvent.change(screen.getByDisplayValue('Metro Boomin type beat'), { target: { value: 'mobb-deep' } })
    mockOrganism.orchestrator.swapSubGenre.mockClear()
    fireEvent.click(screen.getByRole('button', { name: 'Wake' }))

    const { bpm } = getLiveSettings()
    expect(mockOrganism.orchestrator.setStylePinned).toHaveBeenCalledWith(true)
    expect(mockOrganism.orchestrator.swapSubGenre).toHaveBeenCalledWith('boom-bap', bpm, getTypeBeat('mobb-deep')!.style)
    expect(mockOrganism.orchestrator.setKeyScale).toHaveBeenCalled()
    expect(mockOrganism.start).toHaveBeenCalledWith({ bpm })
  })

  it('starts every beat with texture muted, even after it was brought in on the last one', () => {
    render(<OrganismLive />)
    const mute = () => screen.getByRole('button', { name: 'Mute Texture' })
    expect(mute().getAttribute('aria-pressed')).toBe('true')

    fireEvent.click(mute())
    expect(mute().getAttribute('aria-pressed')).toBe('false')
    expect(mockOrganism.mixEngine.setChannelMuted).toHaveBeenLastCalledWith('texture', false)

    fireEvent.click(screen.getByRole('button', { name: 'Wake' }))
    expect(mute().getAttribute('aria-pressed')).toBe('true')
    const calls = mockOrganism.mixEngine.setChannelMuted.mock.calls.filter(([role]: [string]) => role === 'texture')
    expect(calls.at(-1)).toEqual(['texture', true])
  })

  it('keeps mutes when you leave MAKE and come back', () => {
    const first = render(<OrganismLive />)
    fireEvent.click(screen.getByRole('button', { name: 'Mute Drums' }))
    first.unmount()
    render(<OrganismLive />)
    expect(screen.getByRole('button', { name: 'Mute Drums' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('shows Sleep with ink fill when running and calls stop() on click', () => {
    mockOrganism = createMockOrganism({ isRunning: true })
    mockPhysics.organismState = { current: OState.Flow }

    render(<OrganismLive />)
    const sleepBtn = screen.getByRole('button', { name: 'Sleep' })
    const swatch = document.createElement('div')
    swatch.style.background = LIVE_TOKENS.ink
    expect(sleepBtn.style.background).toBe(swatch.style.background)
    fireEvent.click(sleepBtn)
    expect(mockOrganism.stop).toHaveBeenCalledTimes(1)
  })

  it('clicking Solo once solos that role exclusively, and clicking Solo twice clears it', () => {
    render(<OrganismLive />)
    const soloBass = screen.getByRole('button', { name: 'Solo Bass' })

    fireEvent.click(soloBass)
    expect(mockOrganism.mixEngine.soloChannel).toHaveBeenLastCalledWith('bass')

    fireEvent.click(soloBass)
    expect(mockOrganism.mixEngine.soloChannel).toHaveBeenLastCalledWith(null)
  })

  it('Mute silences via MixEngine.setChannelMuted and NEVER calls set*Volume(0)', () => {
    render(<OrganismLive />)
    const muteDrums = screen.getByRole('button', { name: 'Mute Drums' })
    fireEvent.click(muteDrums)

    expect(mockOrganism.mixEngine.setChannelMuted).toHaveBeenCalledWith('drum', true)
    expect(mockOrganism.setDrumsVolume).not.toHaveBeenCalledWith(0)

    // Dragging the Drums slider to 0 also never passes 0 to setDrumsVolume
    const drumsRange = screen.getByLabelText('Drums level')
    fireEvent.change(drumsRange, { target: { value: '0' } })
    expect(mockOrganism.setDrumsVolume).toHaveBeenCalled()
    for (const call of mockOrganism.setDrumsVolume.mock.calls) {
      expect(call[0]).toBeGreaterThan(0)
    }
  })

  it('Audience view hides the mixer/controls and displays the three giant audience cells', () => {
    render(<OrganismLive />)
    expect(screen.getByText('MIXER · INSTRUMENT LAYERS')).toBeTruthy()
    expect(screen.queryByTestId('organism-live-audience-band')).toBeNull()

    const audBtn = screen.getByRole('button', { name: 'Audience view' })
    fireEvent.click(audBtn)

    expect(screen.queryByText('MIXER · INSTRUMENT LAYERS')).toBeNull()
    expect(screen.getByTestId('organism-live-audience-band')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Performer view' })).toBeTruthy()
  })

  it('Listen toggles between the mic and the real autoGenerate source', () => {
    const { unmount } = render(<OrganismLive />)
    fireEvent.click(screen.getByRole('button', { name: 'Band listens' }))
    expect(mockOrganism.setListening).toHaveBeenLastCalledWith(true)
    unmount()

    mockOrganism = createMockOrganism({ inputSource: 'mic' })
    render(<OrganismLive />)
    fireEvent.click(screen.getByRole('button', { name: 'Band listening' }))
    expect(mockOrganism.setListening).toHaveBeenLastCalledWith(false)
  })
  it('a slider drag reaches the band once, when it stops', () => {
    vi.useFakeTimers()
    try {
      render(<OrganismLive />)
      const { setLiveSwing, setDensityAmount, setNoteLength } = mockOrganism.orchestrator
      for (const value of ['0.2', '0.3', '0.4']) {
        fireEvent.change(screen.getByLabelText('Swing'), { target: { value } })
        fireEvent.change(screen.getByLabelText('Density'), { target: { value } })
        fireEvent.change(screen.getByLabelText('Note length'), { target: { value } })
      }
      expect(setLiveSwing).not.toHaveBeenCalled()
      vi.advanceTimersByTime(250)
      expect(setLiveSwing.mock.calls).toEqual([[0.4]])
      expect(setDensityAmount.mock.calls).toEqual([[0.4]])
      expect(setNoteLength.mock.calls).toEqual([[0.4]])
      expect(mockOrganism.setHatDensity).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('every part that plays notes has its own octave, and it says where it is', () => {
    vi.useFakeTimers()
    try {
      render(<OrganismLive />)
      const slider = screen.getByLabelText('Melody octave')
      expect(slider.getAttribute('aria-valuetext')).toBe('Normal')
      fireEvent.change(slider, { target: { value: '-1' } })
      expect(slider.getAttribute('aria-valuetext')).toBe('1 octave lower')
      vi.advanceTimersByTime(250)
      fireEvent.change(screen.getByLabelText('Bass octave'), { target: { value: '2' } })
      fireEvent.change(screen.getByLabelText('Chords octave'), { target: { value: '1' } })
      expect(screen.getByLabelText('Texture octave').getAttribute('aria-valuetext')).toBe('Normal')
      vi.advanceTimersByTime(250)
      expect(mockOrganism.orchestrator.setPartOctaves.mock.calls).toEqual([['melody', -1], ['bass', 2], ['chord', 1]])
    } finally {
      vi.useRealTimers()
    }
  })

  it('From the top restarts the playing beat without rolling a new one', () => {
    mockOrganism = createMockOrganism({ isRunning: true })
    render(<OrganismLive />)
    fireEvent.click(screen.getByRole('button', { name: 'From the top' }))
    expect(mockOrganism.orchestrator.fromTheTop).toHaveBeenCalledTimes(1)
    expect(mockOrganism.reimagine).not.toHaveBeenCalled()
  })

  it('another style and New take both start the song over from its intro, after the new beat is in', () => {
    mockOrganism = createMockOrganism({ isRunning: true })
    const { swapSubGenre, fromTheTop } = mockOrganism.orchestrator
    const order = (fn: { mock: { invocationCallOrder: number[] } }) => fn.mock.invocationCallOrder.slice(-1)[0]
    render(<OrganismLive />)
    fireEvent.change(screen.getByLabelText('Style'), { target: { value: 'pop-smoke' } })
    expect(fromTheTop).toHaveBeenCalledTimes(1)
    expect(order(fromTheTop)).toBeGreaterThan(order(swapSubGenre))
    fireEvent.click(screen.getByRole('button', { name: 'New take' }))
    expect(fromTheTop).toHaveBeenCalledTimes(2)
    expect(order(fromTheTop)).toBeGreaterThan(order(mockOrganism.reimagine))
  })

  it('Last beat starts the saved beat on its own key and tempo; Previous beat swaps it live', () => {
    localStorage.clear()
    const saved = { seed: 5, cast: 6, rolls: { drums: 1 }, band: { lead: 'piano' } }
    recordBeat(saved, { ...getLiveSettings(), bpm: 93, root: 8 })
    resetLiveSession('test-user') // what a refresh does
    let queued: unknown = null
    mockOrganism.start = vi.fn(async () => { queued = takeQueuedBeat() })
    const { unmount } = render(<OrganismLive />)
    fireEvent.click(screen.getByRole('button', { name: 'Last beat' }))
    expect(mockOrganism.start).toHaveBeenCalledWith({ bpm: 93 })
    expect(queued).toEqual(saved)
    expect(getLiveSettings().root).toBe(8)
    unmount()

    recordBeat({ seed: 9, cast: 6, rolls: {}, band: {} }, getLiveSettings())
    mockOrganism = createMockOrganism({ isRunning: true })
    mockOrganism.orchestrator.playBeat = vi.fn()
    render(<OrganismLive />)
    fireEvent.click(screen.getByRole('button', { name: 'Previous beat' }))
    expect(mockOrganism.orchestrator.playBeat).toHaveBeenCalledWith(saved)
    expect(mockOrganism.start).not.toHaveBeenCalled()
    localStorage.clear()
  })

  it('Record shows a running clock, then the take under the buttons, and says when the voice is missing', () => {
    mockOrganism = createMockOrganism({ isRunning: true, isRecording: true })
    const { rerender } = render(<OrganismLive />)
    expect(screen.getByRole('button', { name: /^Stop · 0:00/ })).toBeTruthy()
    expect(screen.queryByRole('region', { name: 'Your last take' })).toBeNull()

    const session = { sessionId: 's', createdAt: 0, durationMs: 32_000, dna: null, midiBlob: null, lyrics: null }
    mockOrganism = createMockOrganism({ lastSavedSession: { ...session, beatBlob: new Blob(['b']), vocalBlob: new Blob(['v']) } })
    rerender(<OrganismLive startMode="heat" />)
    const strip = screen.getByRole('region', { name: 'Your last take' })
    expect(strip.textContent).toContain('0:32')
    expect(strip.textContent).toContain('Your voice and the beat')
    fireEvent.click(screen.getByRole('button', { name: 'Download' }))
    expect(mockOrganism.downloadSession).toHaveBeenCalledTimes(1)

    mockOrganism = createMockOrganism({ lastSavedSession: { ...session, beatBlob: new Blob(['b']), vocalBlob: null } })
    rerender(<OrganismLive startMode="heat" showArchitecture={false} />)
    expect(screen.getByRole('region', { name: 'Your last take' }).textContent).toContain('Your voice was not recorded')
  })

  it('a beat goes to MIX only from its button, never from Sleep', async () => {
    mockOrganism = createMockOrganism({ isRunning: true })
    render(<OrganismLive />)
    fireEvent.click(screen.getByRole('button', { name: 'Sleep' }))
    expect(mockOrganism.sendBeatToMix).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Beat to MIX' }))
    expect(mockOrganism.sendBeatToMix).toHaveBeenCalledTimes(1)
  })

  it('playing a take stops the band and plays the voice with the beat', async () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
    URL.createObjectURL = vi.fn(() => 'blob:take')
    URL.revokeObjectURL = vi.fn()
    const lastSavedSession = { sessionId: 's', createdAt: 0, durationMs: 1000, dna: null, midiBlob: null, lyrics: null, beatBlob: new Blob(['b']), vocalBlob: new Blob(['v']) }
    mockOrganism = createMockOrganism({ isRunning: true, lastSavedSession })
    render(<OrganismLive />)
    fireEvent.click(screen.getByRole('button', { name: 'Play take' }))
    expect(mockOrganism.stop).toHaveBeenCalledTimes(1)
    expect(play).toHaveBeenCalledTimes(2)
    fireEvent.click(screen.getByRole('button', { name: 'Stop take' }))
    expect(screen.getByRole('button', { name: 'Play take' })).toBeTruthy()
  })

  it('names the button that replaces the beat', () => {
    render(<OrganismLive />)
    fireEvent.click(screen.getByRole('button', { name: 'New take' }))
    expect(mockOrganism.reimagine).toHaveBeenCalledTimes(1)
  })

  it('gives each new beat its own key, unless the player chose one', () => {
    const keys = Array.from({ length: 12 }, () => keyForNewBeat())
    keys.slice(1).forEach((k, i) => expect(keys.slice(Math.max(0, i - 3), i + 1)).not.toContain(k))
    chooseKey('once')
    const held = keyForNewBeat()
    expect(held).toBe(keys[11])
    expect(keyForNewBeat()).not.toBe(held)
    chooseKey('player')
    const mine = getLiveSettings().root
    expect([keyForNewBeat(), keyForNewBeat()]).toEqual([mine, mine])
  })

  it('New take moves the key on the screen and in the band together', () => {
    mockOrganism = createMockOrganism({ isRunning: true })
    render(<OrganismLive />)
    keyForNewBeat(() => 0)
    mockOrganism.orchestrator.setKeyScale.mockClear()
    fireEvent.click(screen.getByRole('button', { name: 'New take' }))
    expect(mockOrganism.orchestrator.setKeyScale.mock.calls[0][0]).toBe(getLiveSettings().root)
    expect(mockOrganism.reimagine).toHaveBeenCalledTimes(1)
  })

  it('tapping a mode keeps the picked style and the beat, and still moves tempo and key', () => {
    render(<OrganismLive />)
    const style = screen.getByDisplayValue(getTypeBeat('metro-boomin')!.label) as HTMLSelectElement
    const picked = [...style.options].find((o) => o.value !== style.value)!.value
    fireEvent.change(style, { target: { value: picked } })
    const { orchestrator, physicsEngine } = mockOrganism
    orchestrator.swapSubGenre.mockClear()

    for (const name of [/^Ice/, /^Smoke/, /^Gravel/, /^Glow/, /^Heat/]) {
      fireEvent.click(screen.getByRole('button', { name }))
      expect(style.value).toBe(picked)
    }
    expect(orchestrator.swapSubGenre).not.toHaveBeenCalled()
    expect(mockOrganism.reimagine).not.toHaveBeenCalled()
    expect(orchestrator.setBpm).toHaveBeenLastCalledWith(142)
    expect(orchestrator.setKeyScale).toHaveBeenCalledTimes(6)
    expect(physicsEngine.lockMode).toHaveBeenCalledTimes(5)
  })
})
