/** Which section of the song a place on the Transport is in. */
import { getSongStartBar, STEPS_PER_BAR } from '../generators/CompositionClock'
import { getProducerArrangementSlot } from '../state/ProducerArrangement'
import type { EventSection } from './types'

/** A note this close before a barline is an early downbeat, not the old bar. */
export const EARLY_STEPS = 0.25

/** Undefined while a restart waits for its downbeat: those notes end the song before. */
export function sectionAt(step: number): EventSection | undefined {
  const songStart = getSongStartBar()
  const bar = Math.floor((step + EARLY_STEPS) / STEPS_PER_BAR) - songStart
  if (bar < 0) return undefined
  const { slot, sectionBar } = getProducerArrangementSlot(bar)
  return { name: slot.name, startStep: (bar - sectionBar + songStart) * STEPS_PER_BAR }
}
