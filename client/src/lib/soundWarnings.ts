import { toast } from '@/hooks/use-toast'

/**
 * Say so when a sound is missing. The app used to fall back in silence, so a
 * beat could be playing the wrong instrument with nothing on screen to show it.
 */

const said = new Set<string>()

function say(key: string, title: string, description: string): void {
  if (said.has(key)) return
  said.add(key)
  toast({ title, description, variant: 'destructive' })
}

/** A sound would not load in this browser. */
export function warnSoundFailed(what: string): void {
  say(`load:${what}`, 'A sound is missing', `${what[0].toUpperCase()}${what.slice(1)} did not load, so a backup sound is playing.`)
}

/** Ask the server whether every sound on the approved list is really there. */
export async function warnAboutMissingSounds(): Promise<void> {
  try {
    const response = await fetch('/api/sounds/status')
    if (!response.ok) return
    const { missing, listed, problems } = await response.json() as { missing: number; listed: number; problems: string[] }
    if (listed === 0) say('list', 'The sound list is missing', 'No instruments can load until it is restored.')
    else if (missing > 0) say('status', missing === 1 ? 'A sound is missing' : `${missing} sounds are missing`, problems.slice(0, 2).join(' '))
  } catch { /* offline: the app already says so */ }
}

export function resetSoundWarnings(): void {
  said.clear()
}
