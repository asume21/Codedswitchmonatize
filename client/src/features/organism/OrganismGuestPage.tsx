import React from 'react'
import { warnAboutMissingSounds } from '@/lib/soundWarnings'
import * as Tone from 'tone'
import { Link } from 'wouter'
import { Clock, Lock, Mic, Play, Radio, UserPlus, Zap } from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import { OrganismLive } from './live/OrganismLive'
import { useLiveWake } from './live/liveSession'
import { useOrganismActivation, useOrganismSafe } from './GlobalOrganismWrapper'

export function OrganismGuestPage() {
  React.useEffect(() => { void warnAboutMissingSounds() }, [])
  const { isActivated, activate } = useOrganismActivation()
  const organism = useOrganismSafe()
  const { isAuthenticated } = useAuth()

  React.useEffect(() => {
    if (!isActivated) activate()
  }, [activate, isActivated])

  if (!organism) {
    return (
      <div className="flex h-screen items-center justify-center bg-black text-cyan-300">
        <div className="text-center">
          <Zap className="mx-auto mb-3 h-8 w-8 animate-pulse" />
          <p className="text-sm font-semibold">Booting Organism engines...</p>
        </div>
      </div>
    )
  }

  return (
    <main className="relative min-h-screen bg-[#020617]">
      <div className={isAuthenticated ? '' : 'pt-[130px] md:pt-[48px]'}>
        <OrganismLive />
      </div>
      {!isAuthenticated && (
        <>
          <GuestTrialBanner organism={organism} />
          <TalkToOrganismCoach organism={organism} />
          {organism.isGuestLocked && <GuestLockOverlay />}
        </>
      )}
    </main>
  )
}

type LiveOrganism = NonNullable<ReturnType<typeof useOrganismSafe>>

function useVoiceTrialStarter(organism: LiveOrganism) {
  const {
    inputSource,
    isGuestLocked,
    isRunning,
    isStarting,
    setInputSource,
    setMicMonitoringEnabled,
  } = organism
  const wake = useLiveWake()
  const [startingVoice, setStartingVoice] = React.useState(false)
  const [voiceTrialPending, setVoiceTrialPending] = React.useState(false)
  const expired = isGuestLocked

  React.useEffect(() => {
    if (!voiceTrialPending || inputSource !== 'mic') return
    if (isRunning || isStarting || expired) return

    let cancelled = false
    wake()
      .finally(() => {
        if (!cancelled) {
          setStartingVoice(false)
          setVoiceTrialPending(false)
        }
      })

    return () => {
      cancelled = true
    }
  }, [expired, inputSource, isRunning, isStarting, wake, voiceTrialPending])

  const startVoiceTrial = async () => {
    if (expired || isRunning || isStarting) return
    setStartingVoice(true)
    try {
      await Tone.start()
      setVoiceTrialPending(true)
      void setInputSource('mic')
      setMicMonitoringEnabled(false)
    } catch {
      setStartingVoice(false)
      setVoiceTrialPending(false)
    }
  }

  return { startVoiceTrial, startingVoice }
}

function GuestTrialBanner({ organism }: { organism: LiveOrganism }) {
  const { guestSecondsRemaining, isGuestLocked, isRunning, isStarting } = organism
  const { startVoiceTrial, startingVoice } = useVoiceTrialStarter(organism)
  const seconds = Math.max(0, guestSecondsRemaining)
  const expired = isGuestLocked
  const hasStarted = isRunning || isStarting || seconds < 60

  return (
    <div className="pointer-events-none fixed left-3 right-3 top-3 z-[2147483000] flex justify-center">
      <div className="pointer-events-auto flex w-full max-w-5xl flex-col gap-3 rounded-xl border border-cyan-500/25 bg-black/78 p-4 shadow-[0_0_28px_rgba(6,182,212,0.18)] backdrop-blur-md md:flex-row md:items-center md:justify-between">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-cyan-500/35 bg-cyan-500/10">
            <Mic className="h-4 w-4 text-cyan-300" />
          </div>
          <div>
            <div className="text-sm font-black uppercase tracking-[0.18em] text-white">
              Your Voice Becomes the Instrument
            </div>
            <div className="mt-1 text-xs leading-relaxed text-cyan-100/65">
              Say a rhythm like <span className="font-semibold text-cyan-200">boom boom clap</span>. The Organism listens, wakes the engines, and turns it into drums, bass, and melody.
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 md:justify-end">
          <div className="flex items-center gap-2 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs font-bold uppercase tracking-widest text-cyan-100">
            <Clock className="h-3.5 w-3.5 text-cyan-300" />
            {expired ? 'Trial ended' : `${seconds}s free`}
          </div>
          {!hasStarted && (
            <button
              type="button"
              onClick={startVoiceTrial}
              disabled={startingVoice}
              className="inline-flex items-center gap-2 rounded-lg bg-cyan-500 px-4 py-2 text-xs font-black uppercase tracking-widest text-black transition hover:bg-cyan-300 disabled:cursor-wait disabled:opacity-70"
            >
              <Play className="h-3.5 w-3.5" />
              {startingVoice ? 'Starting' : 'Start Voice Trial'}
            </button>
          )}
          <Link href="/signup?next=%2Fstudio%2Fmake">
            <button
              type="button"
              className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-white/5 px-4 py-2 text-xs font-bold uppercase tracking-widest text-white/80 transition hover:bg-white/10 hover:text-white"
            >
              <UserPlus className="h-3.5 w-3.5" />
              Save Your Session
            </button>
          </Link>
        </div>
      </div>
    </div>
  )
}

function TalkToOrganismCoach({ organism }: { organism: LiveOrganism }) {
  const { guestSecondsRemaining, inputSource, isGuestLocked, isRunning, isStarting } = organism
  const { startVoiceTrial, startingVoice } = useVoiceTrialStarter(organism)
  const seconds = Math.max(0, guestSecondsRemaining)
  const hasStarted = isRunning || isStarting || seconds < 60

  if (hasStarted || isGuestLocked) return null

  return (
    <section className="pointer-events-none fixed inset-0 z-[2147482500] flex items-center justify-center px-4 pt-28">
      <div className="pointer-events-auto w-full max-w-xl rounded-2xl border border-cyan-400/40 bg-black/88 p-6 text-center shadow-[0_0_60px_rgba(6,182,212,0.28)] backdrop-blur-xl">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-xl border border-cyan-400/40 bg-cyan-400/10">
          <Radio className="h-7 w-7 text-cyan-300" />
        </div>
        <div className="text-xs font-black uppercase tracking-[0.24em] text-cyan-300">
          Talk to the Organism
        </div>
        <h1 className="mt-2 text-3xl font-black uppercase tracking-tight text-white">
          Click the mic. Say the beat.
        </h1>
        <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-cyan-100/70">
          Start the mic, allow permission, then say:
        </p>
        <div className="my-5 rounded-xl border border-white/10 bg-white/5 px-4 py-3 font-mono text-lg font-black tracking-wide text-white">
          boom boom clap
        </div>
        <button
          type="button"
          onClick={startVoiceTrial}
          disabled={startingVoice || isStarting}
          className="inline-flex h-14 w-full items-center justify-center gap-3 rounded-xl bg-cyan-400 px-6 text-sm font-black uppercase tracking-[0.18em] text-black transition hover:bg-cyan-300 disabled:cursor-wait disabled:opacity-70"
        >
          <Mic className="h-5 w-5" />
          {startingVoice || isStarting ? 'Opening Mic' : 'Start Talking to It'}
        </button>
        <div className="mt-4 grid grid-cols-3 gap-2 text-[10px] font-bold uppercase tracking-widest text-cyan-100/55">
          <span className="rounded-lg border border-white/10 bg-white/5 px-2 py-2">1. Allow mic</span>
          <span className="rounded-lg border border-white/10 bg-white/5 px-2 py-2">2. Say rhythm</span>
          <span className="rounded-lg border border-white/10 bg-white/5 px-2 py-2">3. Watch logs</span>
        </div>
        <p className="mt-4 text-[11px] font-semibold uppercase tracking-widest text-cyan-100/45">
          {inputSource === 'mic' ? 'Mic mode selected' : 'Will switch to mic mode'} · {seconds}s free
        </p>
      </div>
    </section>
  )
}

function GuestLockOverlay() {
  return (
    <div
      className="absolute inset-0 z-[10000] flex items-center justify-center backdrop-blur-md"
      style={{ background: 'rgba(0,0,0,0.55)' }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="guest-lock-title"
    >
      <div
        className="mx-4 max-w-md rounded-2xl border border-cyan-500/30 bg-black/80 p-7 text-center shadow-[0_0_40px_rgba(6,182,212,0.25)]"
      >
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full border border-cyan-500/40 bg-cyan-500/10">
          <Lock className="h-5 w-5 text-cyan-300" />
        </div>
        <h2 id="guest-lock-title" className="mb-2 text-xl font-black tracking-wide text-white">
          Your 60 seconds are up
        </h2>
        <p className="mb-6 text-sm leading-relaxed text-cyan-100/70">
          Create a free account to keep jamming, save sessions, and unlock every control.
        </p>
        <div className="flex flex-col gap-2">
          <Link href="/signup?next=%2Fstudio%2Fmake">
            <button className="w-full rounded-xl bg-gradient-to-r from-cyan-500 to-violet-500 px-5 py-3 text-sm font-bold uppercase tracking-widest text-white shadow-[0_0_20px_rgba(6,182,212,0.4)] hover:opacity-90">
              Sign Up Free
            </button>
          </Link>
          <Link href="/login">
            <button className="w-full rounded-xl border border-white/15 bg-transparent px-5 py-2.5 text-xs font-semibold uppercase tracking-widest text-white/70 hover:bg-white/5">
              Already have an account? Log in
            </button>
          </Link>
        </div>
      </div>
    </div>
  )
}

export default OrganismGuestPage
