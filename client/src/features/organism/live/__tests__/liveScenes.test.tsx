// @vitest-environment jsdom
import React from 'react'
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const account: { scenes: unknown[]; down: boolean; puts: Array<[number, string]> } = { scenes: [], down: false, puts: [] }
vi.mock('../../../../lib/queryClient', () => ({
  apiRequest: vi.fn(async (method: string, url: string, body?: any) => {
    if (account.down) throw new Error('offline')
    if (method === 'PUT') {
      const slot = Number(url.split('/').pop())
      account.scenes[slot] = JSON.parse(JSON.stringify(body))
      account.puts.push([slot, body.name])
    }
    return { json: async () => ({ scenes: account.scenes }) }
  }),
}))

import { liveSceneSchema } from '@shared/liveScenes'
import { LiveScenes } from '../LiveScenes'
import { micJudge } from '../LiveMicSign'
import { DEFAULT_SCENES, cloneDefaultScenes, type LiveScene } from '../liveModel'
import { LIVE_SCENES_KEY, nameForStore, sceneStorageKey, useLiveScenes } from '../sceneStore'

const scene = (name: string): LiveScene => ({ ...cloneDefaultScenes()[0], name, bpm: 100 })
const open = (user: string | null) => renderHook(({ id }) => useLiveScenes(id), { initialProps: { id: user } })
const names = (h: ReturnType<typeof open>) => h.result.current.scenes.map((s) => s.name)
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)) })
const DEFAULTS = DEFAULT_SCENES.map((s) => s.name)

beforeEach(() => {
  localStorage.clear()
  Object.assign(account, { scenes: [null, null, null, null], down: false, puts: [] })
})
afterEach(cleanup)

describe('keeping the scenes', () => {
  it('a guest still has them after a refresh, and they move into the account they make', async () => {
    const guest = open(null)
    act(() => guest.result.current.save(1, scene('My verse')))
    expect(guest.result.current.status).toMatch(/on this device/)
    guest.unmount()
    const back = open(null)
    expect(names(back)[1]).toBe('My verse')
    back.rerender({ id: 'ann' })
    await settle()
    expect((account.scenes[1] as LiveScene).name).toBe('My verse')
    expect(back.result.current.status).toBeNull()
  })

  it('signing in never replaces what the account has with what a guest stored', async () => {
    account.scenes[0] = scene('From my phone')
    const h = open(null)
    act(() => { h.result.current.save(0, scene('Guest A')); h.result.current.save(2, scene('Guest C')) })
    h.rerender({ id: 'ann' })
    await settle()
    expect(names(h)).toEqual(['From my phone', DEFAULTS[1], 'Guest C', DEFAULTS[3]])
    expect(account.puts).toEqual([[2, 'Guest C']])
  })

  it('brings the account to a new device and saves only the slot that changed', async () => {
    account.scenes[3] = scene('Hook')
    const h = open('ann')
    await settle()
    expect(names(h)[3]).toBe('Hook')
    act(() => { h.result.current.save(0, scene('One')); h.result.current.save(0, scene('Two')) })
    await settle()
    expect((account.scenes[0] as LiveScene).name).toBe('Two')
    expect(account.puts.every(([slot]) => slot === 0)).toBe(true)
  })

  it('keeps a scene the account could not take, says so, and sends it later', async () => {
    const h = open('ann')
    await settle()
    account.down = true
    act(() => h.result.current.save(2, scene('Offline')))
    await settle()
    expect(h.result.current.status).toMatch(/Not in your account yet/)
    account.down = false
    act(() => { window.dispatchEvent(new Event('online')) })
    await waitFor(() => expect(h.result.current.status).toBeNull())
    expect((account.scenes[2] as LiveScene).name).toBe('Offline')
  })

  it('brings over scenes from before accounts kept them', async () => {
    const old = cloneDefaultScenes()
    old[0] = scene('Old one')
    localStorage.setItem(sceneStorageKey('ann'), JSON.stringify(old))
    localStorage.setItem(sceneStorageKey('bob'), JSON.stringify([scene('Bob'), ...old.slice(1)]))
    const h = open('ann')
    await settle()
    expect(names(h)[0]).toBe('Old one')
    expect(account.puts).toEqual([[0, 'Old one']])
    expect(localStorage.getItem(sceneStorageKey('ann'))).toBeNull()
  })

  it('ignores damaged and hostile values one slot at a time', async () => {
    const bad = [{ scene: { ...scene('x'), bpm: 9999 } }, { scene: scene('Good') }, 'junk', { scene: { ...scene('y'), mode: '__proto__' } }]
    localStorage.setItem(LIVE_SCENES_KEY, JSON.stringify(bad))
    expect(names(open(null))).toEqual([DEFAULTS[0], 'Good', DEFAULTS[2], DEFAULTS[3]])
    localStorage.setItem(LIVE_SCENES_KEY, '{bad json')
    expect(names(open(null))).toEqual(DEFAULTS)
    account.scenes = [{ ...scene('z'), master: 40 }, null, null, null]
    const h = open('ann')
    await settle()
    expect(names(h)).toEqual(DEFAULTS)
  })

  it('every scene the screen can store is one the server takes', () => {
    for (const s of DEFAULT_SCENES) expect(liveSceneSchema.parse(s)).toEqual(s)
  })
})

describe('the scenes on the screen', () => {
  it('names a scene, and takes back a store', () => {
    const onSave = vi.fn()
    const onStore = vi.fn()
    render(<LiveScenes scenes={DEFAULT_SCENES} activeScene={null} status={null} onRecall={vi.fn()} onStore={onStore} onSave={onSave} />)
    fireEvent.click(screen.getByRole('button', { name: 'Rename scene B' }))
    const box = screen.getByLabelText('Name for scene B')
    fireEvent.change(box, { target: { value: '  Verse <b>  ' } })
    fireEvent.submit(box)
    expect(onSave).toHaveBeenLastCalledWith(1, { ...DEFAULT_SCENES[1], name: 'Verse <b>' })

    fireEvent.click(screen.getByRole('button', { name: 'Store in scene A' }))
    expect(onStore).toHaveBeenCalledWith(0)
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(onSave).toHaveBeenLastCalledWith(0, DEFAULT_SCENES[0])
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
  })

  it('a store drops the starting name but keeps one you chose', () => {
    expect(nameForStore(0, 'Cypher', 'metro-boomin')).toBe('Metro Boomin')
    expect(nameForStore(0, 'My verse', 'metro-boomin')).toBe('My verse')
  })
})

describe('the mic sign', () => {
  it('holds a too-loud warning long enough to read, and notices a dead mic', () => {
    const judge = micJudge()
    expect(judge(0.4)).toBe('on')
    expect(judge(1)).toBe('loud')
    for (let i = 0; i < 19; i++) expect(judge(0.4)).toBe('loud')
    expect(judge(0.4)).toBe('on')
    for (let i = 0; i < 29; i++) expect(judge(0)).toBe('on')
    expect(judge(0)).toBe('silent')
    expect(judge(0.2)).toBe('on')
  })
})
