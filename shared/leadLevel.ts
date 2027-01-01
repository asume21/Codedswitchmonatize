/** The Lead slider: how much of the riff the lead plays. 'Full lead' is the lead as the band wrote it. */
export const LEAD_LEVELS = ['Off', 'Touches', 'Riff', 'Full lead', 'Deep'] as const
export const LEAD_OFF = 0
export const LEAD_TOUCHES = 1
export const LEAD_RIFF = 2
export const LEAD_FULL = 3
export const LEAD_DEEP = 4

/** A saved or sent value, or the lead as written when it is not one of the levels. */
export function readLeadLevel(raw: unknown): number {
  return Number.isInteger(raw) && (raw as number) >= LEAD_OFF && (raw as number) <= LEAD_DEEP ? (raw as number) : LEAD_FULL
}
