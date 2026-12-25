import React from 'react'
import { warnAboutMissingSounds } from '@/lib/soundWarnings'
import { Link } from 'wouter'
import { Zap } from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import { OrganismLive } from './live/OrganismLive'
import { useOrganismActivation, useOrganismSafe } from './GlobalOrganismWrapper'

/** The Organism, free for everyone with no time limit. An account only adds saving. */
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
      {/* In the page flow, never over the band: the old popup covered Wake on phones. */}
      {!isAuthenticated && (
        <p className="border-b border-[#1b4557] px-4 py-3 text-sm text-[#94a3b8]">
          Free to play, no time limit.{' '}
          <Link href="/signup?next=%2Fstudio%2Fmake" className="font-semibold text-[#22d3ee] underline underline-offset-4">
            Create a free account
          </Link>{' '}
          to save your takes and send them to the studio.
        </p>
      )}
      <OrganismLive />
    </main>
  )
}

export default OrganismGuestPage
