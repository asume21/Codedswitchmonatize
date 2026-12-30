/**
 * The four scenes. They are kept in the browser, so a guest has them after a
 * refresh, and in the account, so they are on every device.
 *
 * Whose browser copy it is, is handled with everything else a person keeps here
 * (lib/accountStorage.ts): a guest's moves into the account they make.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { apiRequest } from '../../../lib/queryClient'
import { DEFAULT_SCENES, STYLE_OPTIONS, readScene, type LiveScene } from './liveModel'

export const LIVE_SCENES_KEY = 'organism:liveScenes'

interface Slot {
  scene: LiveScene
  /** Not in the account yet, and who stored it. */
  waiting: 'guest' | 'account' | null
}
/** null: never stored, so it plays the default scene. */
export type Slots = ReadonlyArray<Slot | null>

const EMPTY: Slots = DEFAULT_SCENES.map(() => null)

/** Damaged slots are lost one at a time, not all four. */
export function readSlots(text: string | null): Slots {
  try {
    const raw: unknown = text && text.length <= 16_384 ? JSON.parse(text) : null
    if (!Array.isArray(raw)) return EMPTY
    return DEFAULT_SCENES.map(({ name }, i) => {
      const scene = readScene(raw[i]?.scene, name)
      const waiting = raw[i]?.waiting
      return scene && { scene, waiting: waiting === 'guest' || waiting === 'account' ? waiting : null }
    })
  } catch {
    return EMPTY
  }
}

/** Until 2026-12-29 scenes were kept here under the account's id, all four at once. */
export const sceneStorageKey = (userId: string) => `organism-live-scenes:${userId}`

export function readOldScenes(text: string | null): Slots {
  try {
    const raw: unknown = text && text.length <= 16_384 ? JSON.parse(text) : null
    if (!Array.isArray(raw)) return EMPTY
    return DEFAULT_SCENES.map((untouched, i) => {
      const scene = readScene(raw[i], untouched.name)
      return scene && JSON.stringify(scene) !== JSON.stringify(untouched) ? { scene, waiting: 'account' as const } : null
    })
  } catch {
    return EMPTY
  }
}

/** What was stored by the account's owner here wins; what a guest stored never replaces what the account has. */
export function mergeAccount(local: Slots, account: unknown): Slots {
  return local.map((mine, i) => {
    const theirs = readScene(Array.isArray(account) ? account[i] : null, DEFAULT_SCENES[i].name)
    if (mine?.waiting === 'account') return mine
    if (theirs) return { scene: theirs, waiting: null }
    return mine && { ...mine, waiting: 'account' as const }
  })
}

/** A new beat in "Cypher" is not Cypher any more; a name someone chose stays. */
export function nameForStore(index: number, current: string, style: string): string {
  if (current !== DEFAULT_SCENES[index].name) return current
  const label = STYLE_OPTIONS.find((s) => s.id === style)?.label ?? current
  return label.replace(/ type beat$/, '').slice(0, 32)
}

function readHere(userId: string | null): Slots {
  try {
    const slots = readSlots(localStorage.getItem(LIVE_SCENES_KEY))
    if (!userId) return slots
    const scopedKey = sceneStorageKey(userId)
    const old = readOldScenes(localStorage.getItem(scopedKey))
    if (!old.some(Boolean)) return slots
    const both = slots.map((s, i) => old[i] ?? s)
    localStorage.setItem(LIVE_SCENES_KEY, JSON.stringify(both))
    localStorage.removeItem(scopedKey)
    return both
  } catch {
    return EMPTY
  }
}

export function useLiveScenes(userId: string | null) {
  const [slots, setSlots] = useState<Slots>(() => readHere(userId))
  const [notInAccount, setNotInAccount] = useState(false)
  const latest = useRef(slots)
  const owner = useRef(userId)
  const queue = useRef<Promise<void>>(Promise.resolve())

  const change = useCallback((next: Slots, keep = true) => {
    latest.current = next
    setSlots(next)
    if (!keep) return
    try { localStorage.setItem(LIVE_SCENES_KEY, JSON.stringify(next)) } catch { /* full: this page still has them */ }
  }, [])

  /** One at a time, and always the slot as it is by then: a slow save cannot undo a newer one. */
  const upload = useCallback((index: number, user: string) => {
    queue.current = queue.current.then(async () => {
      const slot = latest.current[index]
      if (owner.current !== user || !slot?.waiting) return
      try {
        await apiRequest('PUT', `/api/live-scenes/${index}`, slot.scene)
        if (owner.current !== user) return
        if (latest.current[index] === slot) change(latest.current.map((s, i) => (i === index ? { scene: slot.scene, waiting: null } : s)))
        if (!latest.current.some((s) => s?.waiting)) setNotInAccount(false)
      } catch {
        if (owner.current === user) setNotInAccount(true) // kept here; tried again below
      }
    })
  }, [change])

  useEffect(() => {
    owner.current = userId
    change(readHere(userId), false)
    setNotInAccount(false)
    if (!userId) return
    const sync = async () => {
      try {
        const { scenes } = await (await apiRequest('GET', '/api/live-scenes')).json()
        if (owner.current !== userId) return
        change(mergeAccount(latest.current, scenes))
        latest.current.forEach((s, i) => { if (s?.waiting) upload(i, userId) })
        if (!latest.current.some((s) => s?.waiting)) setNotInAccount(false)
      } catch {
        if (owner.current === userId && latest.current.some((s) => s?.waiting)) setNotInAccount(true)
      }
    }
    void sync()
    const again = () => { void sync() }
    window.addEventListener('online', again)
    return () => {
      owner.current = null
      window.removeEventListener('online', again)
    }
  }, [change, upload, userId])

  const save = useCallback((index: number, scene: LiveScene) => {
    change(latest.current.map((s, i) => (i === index ? { scene, waiting: userId ? 'account' as const : 'guest' as const } : s)))
    if (userId) upload(index, userId)
  }, [change, upload, userId])

  const scenes = useMemo(() => slots.map((s, i) => s?.scene ?? DEFAULT_SCENES[i]), [slots])
  const status = !slots.some(Boolean) ? null
    : !userId ? 'Kept on this device. With a free account you have them on every device.'
      : notInAccount ? 'Kept on this device. Not in your account yet; it tries again when you come back.'
        : null
  return { scenes, save, status }
}
