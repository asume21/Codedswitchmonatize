/**
 * WebEar browser bridge — taps Tone.js audio and relays to the cloud relay.
 *
 * Listens for capture commands from the webear relay via SSE,
 * records audio using MediaRecorder, and posts the blob back.
 *
 * Works in dev and production.
 */

import { reportCaptureFailure } from './captureFailure'
import * as Tone from 'tone'
import { useAccountGate } from './accountGate'
import { runWebearCommand } from './webearCommands'

declare global {
  interface Window {
    __audioDebug?: {
      startCapture: (durationMs?: number) => Promise<string>
      getLastCaptureId: () => string | null
      listenToTab: () => Promise<{ ok: boolean; error?: string }>
      stopListening: () => void
      captureSource: () => 'external' | 'app'
      status: () => 'connected' | 'disconnected' | 'capturing'
      webearStatus: () => WebEarBridgeStatus
      transport: () => { playing: boolean; bpm: number }
    }
    __webearStatus?: WebEarBridgeStatus
  }
}

const BLOB_URL = (id: string) => `/api/webear/blob/${id}`
const AUTH_CHANGE_EVENT = 'codedswitch:auth-changed'

type WebEarBridgeState = 'initializing' | 'connected' | 'disconnected' | 'no-auth' | 'no-key' | 'error'

interface WebEarBridgeStatus {
  state: WebEarBridgeState
  message: string
  updatedAt: number
}

let tapNode:        MediaStreamAudioDestinationNode | null = null
let tapContext:     AudioContext | null = null  // track which context the tap belongs to
let tapSource:      { disconnect: (node?: AudioNode) => unknown } | null = null
interface AudioDebugTapSource {
  connect: (destination: Tone.InputNode) => void
  disconnect: (destination: Tone.InputNode) => void
}
// Any number of playback sources (Organism, Recording Booth beats, etc.) can
// feed the tap at once — a Set so registering one never evicts another.
const registeredSources = new Set<AudioDebugTapSource>()
let recorder:       MediaRecorder | null = null
let sseSource:      EventSource   | null = null
let localSseSource: EventSource   | null = null
let isCapturing   = false
let isConnected   = false
let lastCaptureId: string | null = null
let resolvedApiKey: string | null = null
let reconnectTimer: number | null = null
let reconnectDelayMs = 3000
let isResolvingKey = false
let status: WebEarBridgeStatus = {
  state: 'initializing',
  message: 'WebEar bridge starting',
  updatedAt: Date.now(),
}

function log(msg: string) {
  console.debug(`[webear-bridge] ${msg}`)
}

function setWebEarStatus(state: WebEarBridgeState, message: string) {
  status = { state, message, updatedAt: Date.now() }
  window.__webearStatus = status
  window.dispatchEvent(new CustomEvent('webear:status', { detail: status }))
}

/**
 * Register a playback source (Organism master, Recording Booth beat, etc.)
 * so WebEar's capture tap actually hears it. Measured live 2026-06-12 (Tone
 * 15.1.22): the Tone.getDestination() internal gain nodes that ensureTap()
 * guesses at carry NO signal even while audio is audible, so anything that
 * only routes to Tone's destination or a raw AudioContext.destination
 * records as pure silence — explicit registration is the only live path.
 * Returns an unregister function; call it when the source stops/unmounts.
 */
// ── External capture source (tab audio) ──────────────────────────────
//
// WebEar shipped able to hear exactly one thing: audio routed through THIS
// app's Tone.js graph. That made the published MCP useless to anyone who is not
// running CodedSwitch — the relay would dispatch a capture command and the only
// connected bridge would record an empty tap.
//
// Everything else in this file is already source-agnostic: the key exchange,
// the SSE channel, the MediaRecorder, the blob upload. Only the SOURCE was
// hardcoded. A page that has obtained a MediaStream by any means —
// getDisplayMedia tab audio, a mic, an <audio> element — registers it here and
// WebEar records that instead, with no other change to the protocol.
//
// Takes precedence over the Tone tap while set, because a page that explicitly
// hands us a stream is stating what it wants recorded.
let externalStream: MediaStream | null = null

/**
 * Record THIS stream on the next WebEar capture instead of the app's audio
 * graph. Pass null to hand capture back to the Tone tap. The caller owns the
 * stream's lifetime — clear it when the stream ends, or captures will record a
 * dead track.
 */
export function setWebEarCaptureStream(stream: MediaStream | null): void {
  externalStream = stream
  log(stream
    ? `External capture source registered (${stream.getAudioTracks().length} audio track(s))`
    : 'External capture source cleared — back to the app audio graph')
}

/** What WebEar would record right now, for diagnostics. */
export function getWebEarCaptureSource(): 'external' | 'app' {
  return externalStream ? 'external' : 'app'
}

/**
 * Share a browser tab's audio with WebEar until the user stops it.
 *
 * This is the difference between a one-shot "analyse 5 seconds" button and a
 * LISTENING SESSION: an external Claude calls capture_audio whenever it likes,
 * and each call records whatever is playing in the shared tab at that moment.
 * The existing demo/studio panels stop their stream as soon as their own
 * capture finishes, which is correct for them and useless for the relay.
 *
 * Chrome requires video: true for getDisplayMedia, so the video tracks are
 * requested and immediately stopped — only audio is kept.
 */
export async function startWebEarTabListening(): Promise<{ ok: boolean; error?: string }> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getDisplayMedia) {
    return { ok: false, error: 'This browser cannot share tab audio.' }
  }
  stopWebEarTabListening()
  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      audio: { echoCancellation: false, noiseSuppression: false },
      video: true,
    } as MediaStreamConstraints)
  } catch (e) {
    const err = e as { name?: string; message?: string }
    return {
      ok: false,
      error: err.name === 'NotAllowedError' || err.name === 'AbortError'
        ? 'Sharing was cancelled.'
        : err.message ?? 'Could not capture tab audio.',
    }
  }
  stream.getVideoTracks().forEach(t => t.stop())
  if (stream.getAudioTracks().length === 0) {
    stream.getTracks().forEach(t => t.stop())
    return {
      ok: false,
      error: 'No audio track — pick a browser TAB (not a window or screen) and tick "Share tab audio".',
    }
  }
  // The user can end sharing from Chrome's own banner, which fires 'ended' on
  // the track rather than telling us. Without this the bridge would keep a dead
  // stream registered and every capture would return silence.
  stream.getAudioTracks().forEach(t => {
    t.addEventListener('ended', () => stopWebEarTabListening(), { once: true })
  })
  listeningStream = stream
  setWebEarCaptureStream(stream)
  return { ok: true }
}

/** Stop sharing the tab and hand capture back to the app's own audio. */
export function stopWebEarTabListening(): void {
  if (!listeningStream) return
  listeningStream.getTracks().forEach(t => { try { t.stop() } catch { /* already stopped */ } })
  listeningStream = null
  setWebEarCaptureStream(null)
}

/** True while a tab is shared with WebEar. */
export function isWebEarTabListening(): boolean {
  return listeningStream !== null
}

let listeningStream: MediaStream | null = null

/** The stream a capture should record: an explicitly registered one, else the
 *  app's own tap. Null when neither is available. */
async function resolveCaptureStream(): Promise<MediaStream | null> {
  if (externalStream) {
    const live = externalStream.getAudioTracks().some(t => t.readyState === 'live')
    if (live) return externalStream
    log('External capture source has no live audio track — falling back to the app tap')
  }
  const tap = await ensureTap()
  return tap ? tap.stream : null
}

export function registerAudioDebugSource(source: AudioDebugTapSource): () => void {
  registeredSources.add(source)
  if (tapNode) {
    try {
      source.connect(tapNode)
      log('Audio-debug source connected to capture tap ✓')
    } catch (e) {
      log(`Could not connect audio-debug source to tap: ${e}`)
    }
  }

  return () => {
    registeredSources.delete(source)
    if (tapNode) {
      try { source.disconnect(tapNode) } catch { /* not connected */ }
    }
  }
}

/**
 * Capture the live master mix — the SAME tap WebEar records — to a LOCAL audio
 * blob (no upload). This is the reusable "commit to timeline" primitive: it
 * turns whatever the band is playing right now into a durable audio blob a
 * caller can drop on the timeline as an editable clip. Uses its own recorder so
 * it never collides with the WebEar capture state. Returns null when the tap
 * can't be built (audio not started / context suspended) or nothing was heard.
 */
export async function captureTapToBlob(durationMs = 4000): Promise<Blob | null> {
  const tap = await ensureTap()
  if (!tap) return null
  // Safari records mp4, everyone else webm.
  const mimeType = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((t) => MediaRecorder.isTypeSupported(t))
  if (!mimeType) throw new Error('This browser cannot record audio')
  const chunks: Blob[] = []
  const rec = new MediaRecorder(tap.stream, { mimeType })
  rec.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data) }
  await new Promise<void>((resolve) => {
    rec.onstop = () => resolve()
    rec.start(200)
    setTimeout(() => { if (rec.state === 'recording') rec.stop() }, durationMs)
  })
  const blob = new Blob(chunks, { type: mimeType })
  return blob.size > 0 ? blob : null
}

/**
 * Connect every currently-registered source to a freshly (re)built tap node.
 * Only called right after a new tapNode is created, so none of these sources
 * can already be connected to it — safe against the "false +6 dB double-tap"
 * bug a double-registration caused previously.
 */
function connectAllRegisteredSources(): void {
  if (!tapNode) return
  for (const source of registeredSources) {
    try {
      source.connect(tapNode)
    } catch (e) {
      log(`Could not connect audio-debug source to tap: ${e}`)
    }
  }
}

function getAuthHeaders(): Record<string, string> {
  const token = localStorage.getItem('authToken')
  if (!token) return {}
  return { Authorization: token.startsWith('Bearer ') ? token : `Bearer ${token}` }
}

async function fetchJson<T>(url: string, init: RequestInit = {}): Promise<{ ok: boolean; status: number; body: T | null }> {
  const res = await fetch(url, {
    ...init,
    credentials: 'include',
    headers: {
      ...getAuthHeaders(),
      ...(init.headers ?? {}),
    },
  })

  const body = await res.json().catch(() => null) as T | null
  return { ok: res.ok, status: res.status, body }
}

async function resolveWebEarApiKey(): Promise<string | null> {
  if (resolvedApiKey?.startsWith('wbr_')) return resolvedApiKey
  if (isResolvingKey) return null

  isResolvingKey = true
  try {
    const envKey = import.meta.env.VITE_WEBEAR_API_KEY as string | undefined
    if (envKey?.startsWith('wbr_')) {
      resolvedApiKey = envKey
      return resolvedApiKey
    }

    // The key belongs to an account: do not ask for a guest's.
    if (!useAccountGate.getState().hasAccount) {
      setWebEarStatus('no-auth', 'Log in before WebEar can connect')
      return null
    }

    const revealed = await fetchJson<{ key?: string }>('/api/webear-keys/reveal')
    if (revealed.ok && revealed.body?.key?.startsWith('wbr_')) {
      resolvedApiKey = revealed.body.key
      return resolvedApiKey
    }

    if (revealed.status === 401) {
      setWebEarStatus('no-auth', 'Log in before WebEar can connect')
      return null
    }

    if (revealed.status !== 404) {
      setWebEarStatus('error', `Could not reveal WebEar key (${revealed.status})`)
      return null
    }

    const generated = await fetchJson<{ key?: string }>('/api/webear-keys/generate', { method: 'POST' })
    if (generated.ok && generated.body?.key?.startsWith('wbr_')) {
      resolvedApiKey = generated.body.key
      log('Generated WebEar key for browser relay')
      return resolvedApiKey
    }

    setWebEarStatus(generated.status === 401 ? 'no-auth' : 'no-key', `Could not generate WebEar key (${generated.status})`)
    return null
  } catch (e) {
    setWebEarStatus('error', `WebEar key lookup failed: ${e instanceof Error ? e.message : String(e)}`)
    return null
  } finally {
    isResolvingKey = false
  }
}

// Give up after this many consecutive failures. A 401 means the key is INVALID —
// retrying it can never succeed, and the old loop retried forever. Each cycle
// also cleared resolvedApiKey, so every attempt fired a SECOND request to
// re-resolve the key. The result was a request storm against /api/webear/connect
// that hammered the main thread and starved the audio scheduler — heard as
// crackling and dropouts. A dead relay must fail quietly; it is a debug tool and
// must never cost the user their audio.
const MAX_RECONNECT_ATTEMPTS = 5
let consecutiveFailures = 0

function scheduleReconnect() {
  if (reconnectTimer !== null) return

  if (consecutiveFailures >= MAX_RECONNECT_ATTEMPTS) {
    if (status.state !== 'no-auth') {
      setWebEarStatus('no-auth', 'WebEar relay unavailable (bad or missing API key) — bridge stopped')
      log(`Giving up after ${consecutiveFailures} failed attempts. Call window.__audioDebug.reconnect() to retry.`)
    }
    return
  }
  consecutiveFailures++

  reconnectTimer = window.setTimeout(() => {
    reconnectTimer = null
    void connectSSE()
  }, reconnectDelayMs)
  reconnectDelayMs = Math.min(reconnectDelayMs * 1.5, 30000)
}

function requestReconnect(reason: string): void {
  log(`Reconnect requested: ${reason}`)
  if (reconnectTimer !== null) {
    clearTimeout(reconnectTimer)
    reconnectTimer = null
  }
  if (sseSource) {
    sseSource.close()
    sseSource = null
  }
  isConnected = false
  resolvedApiKey = null
  reconnectDelayMs = 1000
  consecutiveFailures = 0   // an EXPLICIT reconnect is the user asking again — grant a fresh budget
  void connectSSE()
}

async function ensureTap(): Promise<MediaStreamAudioDestinationNode | null> {
  try {
    const ctx  = Tone.getContext().rawContext as AudioContext
    const dest = Tone.getDestination() as any

    // If context changed (Tone.start() creates a new one), invalidate cached tap.
    // Registered sources stay registered — they'll be reconnected to the fresh
    // tapNode below once it's rebuilt.
    if (tapNode && tapContext !== ctx) {
      log('AudioContext changed — rebuilding tap')
      try { tapSource?.disconnect(tapNode) } catch { /* ignore */ }
      tapNode = null
      tapContext = null
      tapSource = null
    }

    if (tapNode) return tapNode

    // Resume suspended context (requires prior user gesture)
    if (ctx.state === 'suspended') {
      log(`AudioContext is suspended — attempting resume...`)
      await ctx.resume()
      // Re-read state after async resume (TS narrows to 'suspended' in this branch)
      const stateAfter = ctx.state as AudioContextState
      if (stateAfter !== 'running') {
        log(`AudioContext still ${stateAfter} after resume — needs user gesture first`)
        return null
      }
      log('AudioContext resumed ✓')
    }

    const gainNode: AudioNode | null =
      dest?.output?._gainNode      ||  // Destination.output is Gain; _gainNode is native (Tone 15)
      dest?.input?.input?._gainNode ||  // Destination.input is Volume; .input is Gain; _gainNode is native
      dest?.input?._gainNode        ||  // fallback
      null

    if (!gainNode || gainNode === ctx.destination) {
      log(`Could not locate Tone.js gain node — dest.output: ${dest?.output?.constructor?.name}, dest.input: ${dest?.input?.constructor?.name}`)
      return null
    }

    tapNode = ctx.createMediaStreamDestination()
    tapContext = ctx

    // Always tap via the native gain node — this is the most reliable global path
    // because it uses raw Web Audio connect() rather than Tone.js wrapping.
    gainNode.connect(tapNode)
    tapSource = gainNode
    log(`Tapped Tone.js master gain ✓ (ctx.state=${ctx.state}, sampleRate=${ctx.sampleRate})`)

    // The destination gain above carries no signal in Tone 15.1.22 (verified
    // live) — explicitly-registered sources are the real capture source.
    connectAllRegisteredSources()
  } catch (e) {
    log(`ensureTap error: ${e}`)
    return null
  }

  return tapNode
}

async function doCapture(captureId: string, durationMs: number): Promise<void> {
  try {
    if (isCapturing) throw new Error('The tab is already recording. Try again when it is done.')
    isCapturing = true
    lastCaptureId = captureId
    try {
      await capture(captureId, durationMs)
    } finally {
      isCapturing = false
    }
  } catch (err) {
    log(`Capture ${captureId} failed: ${err}`)
    await reportCaptureFailure('webear', captureId, err)
    throw err
  }
}

async function capture(captureId: string, durationMs: number): Promise<void> {
  const stream = await resolveCaptureStream()
  if (!stream) throw new Error('No sound to record: start the music in the tab first')
  // Safari records mp4, everyone else webm.
  const mimeType = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((t) => MediaRecorder.isTypeSupported(t))
  if (!mimeType) throw new Error('This browser cannot record audio')

  const chunks: Blob[] = []
  recorder = new MediaRecorder(stream, { mimeType })

  recorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data) }

  log(`Capturing ${durationMs}ms (id: ${captureId})`)

  await new Promise<void>((resolve) => {
    recorder!.onstop = () => resolve()
    recorder!.start(200)
    setTimeout(() => { if (recorder?.state === 'recording') recorder.stop() }, durationMs)
  })

  const blob   = new Blob(chunks, { type: mimeType })
  const buffer = await blob.arrayBuffer()

  if (blob.size === 0) throw new Error('The recording came out empty')

  log(`Uploading ${blob.size} bytes (${chunks.length} chunks)...`)

  const uploadRes = await fetch(BLOB_URL(captureId), {
    method:  'POST',
    headers: { 'Content-Type': mimeType },
    body:    buffer,
  })
  if (!uploadRes.ok) throw new Error(`WebEar blob upload failed (${uploadRes.status})`)

  log(`Delivered — capture_id: ${captureId}`)
}

async function connectSSE() {
  if (sseSource) return

  const apiKey = await resolveWebEarApiKey()
  if (!apiKey) {
    if (status.state !== 'no-auth') scheduleReconnect()
    return
  }

  setWebEarStatus('initializing', 'Connecting WebEar audio relay')
  sseSource = new EventSource(`/api/webear/connect?key=${encodeURIComponent(apiKey)}`)

  sseSource.addEventListener('connected', () => {
    isConnected = true
    reconnectDelayMs = 3000
    consecutiveFailures = 0   // a real connection clears the give-up budget
    setWebEarStatus('connected', 'WebEar is connected to this browser audio output')
    log('Connected to webear relay ✓')
  })

  sseSource.addEventListener('capture', (e: MessageEvent) => {
    const { captureId, durationMs } = JSON.parse(e.data)
    void doCapture(captureId, durationMs ?? 3000).catch(() => {}) // already reported
  })

  // MCP "hands" (spec §14): a whitelisted command arrives on the SAME stream, runs
  // through runWebearCommand (no eval), and the JSON answer is POSTed back.
  sseSource.addEventListener('command', (e: MessageEvent) => {
    void (async () => {
      let commandId = ''
      try {
        const msg = JSON.parse(e.data) as { commandId?: unknown; kind?: unknown; payload?: unknown }
        if (typeof msg.commandId !== 'string' || !/^[a-f0-9]{16}$/.test(msg.commandId)) return
        commandId = msg.commandId
        const result = runWebearCommand(msg.kind, msg.payload, window)
        await fetch(`/api/webear/command-result/${commandId}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
          body: JSON.stringify(result),
        })
      } catch (err) {
        log(`Command ${commandId || '(unparsed)'} failed: ${err}`)
      }
    })()
  })

  sseSource.onerror = () => {
    isConnected = false
    setWebEarStatus('disconnected', 'WebEar relay disconnected; reconnecting')
    sseSource?.close()
    sseSource = null
    resolvedApiKey = null
    scheduleReconnect()
  }
}

// Local audio-debug SSE — used by the local audio-debug-mcp (dev only)
function connectLocalSSE() {
  if (localSseSource) return

  localSseSource = new EventSource('/api/audio-debug/events')

  localSseSource.onopen = () => {
    void drainPendingLocalCommands()
  }

  localSseSource.addEventListener('capture', (e: MessageEvent) => {
    const { captureId, durationMs } = JSON.parse(e.data)
    // Upload to local endpoint instead of WebEar blob endpoint
    doLocalCapture(captureId, durationMs ?? 3000)
  })

  localSseSource.onerror = () => {
    localSseSource?.close()
    localSseSource = null
    setTimeout(connectLocalSSE, 3000)
  }
}

async function drainPendingLocalCommands(): Promise<void> {
  try {
    const res = await fetch('/api/audio-debug/pending-commands')
    if (!res.ok) {
      log(`Could not drain local audio-debug commands (${res.status})`)
      return
    }

    const commands = await res.json() as Array<{
      type: string
      captureId: string
      durationMs: number
      queuedAt?: string
    }>

    const cutoff = Date.now() - 10_000
    for (const command of commands) {
      if (command.queuedAt && Date.parse(command.queuedAt) < cutoff) {
        log(`Skipping stale local audio-debug capture ${command.captureId}`)
        continue
      }
      if (command.type === 'capture') {
        await doLocalCapture(command.captureId, command.durationMs ?? 3000)
      }
    }
  } catch (e) {
    log(`Could not drain local audio-debug commands: ${e}`)
  }
}

async function doLocalCapture(captureId: string, durationMs: number): Promise<void> {
  if (isCapturing) { log(`Skipping local ${captureId} — already capturing`); return }

  isCapturing   = true
  lastCaptureId = captureId
  try {
    await captureLocally(captureId, durationMs)
  } catch (err) {
    log(`Local capture ${captureId} failed: ${err}`)
  } finally {
    isCapturing = false
  }
}

async function captureLocally(captureId: string, durationMs: number): Promise<void> {
  // Same source resolution as the WebEar path: a registered tab stream wins,
  // otherwise the app's own graph. Without this the local audio-debug MCP would
  // keep recording CodedSwitch while the user had shared a different tab.
  const stream = await resolveCaptureStream()
  if (!stream) throw new Error('no tab stream registered and Tone.js is not initialized')

  // Safari records mp4, everyone else webm.
  const mimeType = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((t) => MediaRecorder.isTypeSupported(t))
  if (!mimeType) throw new Error('This browser cannot record audio')

  const chunks: Blob[] = []
  const localRecorder = new MediaRecorder(stream, { mimeType })

  localRecorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data) }

  await new Promise<void>((resolve) => {
    localRecorder.onstop = () => resolve()
    localRecorder.start(200)
    setTimeout(() => { if (localRecorder.state === 'recording') localRecorder.stop() }, durationMs)
  })

  const blob = new Blob(chunks, { type: mimeType })

  const form = new FormData()
  form.append('audio', blob, 'capture.webm')
  form.append('captureId', captureId)
  form.append('durationMs', String(durationMs))

  const uploadRes = await fetch('/api/audio-debug/capture', { method: 'POST', body: form })
  if (!uploadRes.ok) {
    throw new Error(`Local audio-debug upload failed (${uploadRes.status})`)
  }
  log(`Local capture delivered — id: ${captureId}, bytes: ${blob.size}`)
}

let stopWatchingAccount: (() => void) | null = null

export function disposeAudioDebugBridge(): void {
  stopWatchingAccount?.()
  stopWatchingAccount = null
  if (reconnectTimer !== null) {
    clearTimeout(reconnectTimer)
    reconnectTimer = null
  }
  sseSource?.close()
  sseSource = null
  localSseSource?.close()
  localSseSource = null
  isConnected = false
  if (recorder?.state === 'recording') recorder.stop()
  window.removeEventListener(AUTH_CHANGE_EVENT, handleAuthChange as EventListener)
  window.removeEventListener('focus', handleVisibilityReconnect)
  window.removeEventListener('visibilitychange', handleVisibilityReconnect)
  window.removeEventListener('storage', handleStorageAuthChange)
}

function handleAuthChange(): void {
  requestReconnect('auth changed')
}

function handleVisibilityReconnect(): void {
  if (document.visibilityState !== 'hidden' && (status.state === 'no-auth' || status.state === 'disconnected' || status.state === 'error')) {
    requestReconnect('page focus/visibility')
  }
}

function handleStorageAuthChange(e: StorageEvent): void {
  if (e.key === 'authToken' || e.key === 'authUserId' || e.key === null) {
    requestReconnect(`storage changed: ${e.key ?? 'all'}`)
  }
}

export function initAudioDebugBridge(): void {
  connectSSE()
  stopWatchingAccount = useAccountGate.subscribe((now, before) => {
    if (now.hasAccount && !before.hasAccount) requestReconnect('signed in')
  })
  // The local audio-debug SSE talks to /api/audio-debug/events, which the
  // server only mounts when NODE_ENV !== 'production'. In prod the path
  // falls through to the SPA index.html → EventSource sees text/html and
  // auto-reconnects every 3s, hammering the rate limiter. Gate strictly to
  // dev so prod never opens the connection.
  if (import.meta.env.DEV) connectLocalSSE()

  window.addEventListener('beforeunload', disposeAudioDebugBridge, { once: true })

  if (import.meta.hot) {
    import.meta.hot.dispose(disposeAudioDebugBridge)
  }

  window.addEventListener(AUTH_CHANGE_EVENT, handleAuthChange as EventListener)
  window.addEventListener('focus', handleVisibilityReconnect)
  window.addEventListener('visibilitychange', handleVisibilityReconnect)
  window.addEventListener('storage', handleStorageAuthChange)

  window.__audioDebug = {
    startCapture: async (durationMs = 3000) => {
      const captureId = crypto.randomUUID()
      await doCapture(captureId, durationMs)
      return captureId
    },
    getLastCaptureId: () => lastCaptureId,
    // Share any browser tab's audio with WebEar, so an MCP client that is not
    // CodedSwitch has something to hear.
    listenToTab: startWebEarTabListening,
    stopListening: stopWebEarTabListening,
    captureSource: getWebEarCaptureSource,
    status: () => isCapturing ? 'capturing' : isConnected ? 'connected' : 'disconnected',
    webearStatus: () => status,
    transport: () => ({ playing: Tone.getTransport().state === 'started', bpm: Math.round(Tone.getTransport().bpm.value * 10) / 10 }),
  }

  log('Bridge ready. window.__audioDebug available.')
}
