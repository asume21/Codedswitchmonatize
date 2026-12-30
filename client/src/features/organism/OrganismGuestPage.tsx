import React from 'react'
import { warnAboutMissingSounds } from '@/lib/soundWarnings'
import { Link } from 'wouter'
import { Zap } from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import { BandBooth } from '@/components/studio/BandBooth'
import { OrganismLive } from './live/OrganismLive'
import { useLiveSetting } from './live/liveSession'
import { useOrganismActivation, useOrganismSafe } from './GlobalOrganismWrapper'

/** The Organism, free for everyone with no time limit. An account only adds saving. */
export function OrganismGuestPage() {
  React.useEffect(() => { void warnAboutMissingSounds() }, [])
  const { isActivated, activate } = useOrganismActivation()
  const organism = useOrganismSafe()
  const { isAuthenticated } = useAuth()
  const [bpm] = useLiveSetting('bpm')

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
      {/* In the page flow, never over the band: the old popup covered Wake on phones. */}
      {!isAuthenticated && (
        <p className="border-b border-[#1b4557] px-4 py-3 text-sm text-[#94a3b8]">
          Free to play.{' '}
          <Link href="/studio/make" className="font-semibold text-[#22d3ee] underline underline-offset-4">
            Open the studio
          </Link>{' '}
          to record, mix and master. Also free, no account needed.
        </p>
      )}
      {/* The booth stays in view beside the band, so Stop is never scrolled away. */}
      <div className="xl:grid xl:grid-cols-[minmax(0,1fr)_420px]">
        <OrganismLive />
        <div className="p-4 xl:sticky xl:top-0 xl:self-start">
          <BandBooth bpm={bpm} />
        </div>
      </div>
    </main>
  )
}

export default OrganismGuestPage
