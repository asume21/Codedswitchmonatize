/** The beats played lately, in memory. Apart from beatHistory.ts so that signing
 *  out can clear them without loading the band's code. */
import { create } from 'zustand'
import type { PlayedBeat } from './beatHistory'

export interface PlayedBeats {
  beats: PlayedBeat[]
  /** The seed last heard on this page. Null after a refresh: nothing yet. */
  current: number | null
}

export const usePlayedBeats = create<PlayedBeats>(() => ({ beats: [], current: null }))

export function forgetPlayedBeats(): void {
  usePlayedBeats.setState({ beats: [], current: null })
}
