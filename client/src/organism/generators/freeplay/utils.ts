/**
 * Section shapes every improviser plans against.
 *
 * 'build' was MISSING until 2026-08-02, and the classifier's `return 'verse'`
 * fallback swallowed it silently: the producer arrangement emits a section literally
 * named "build" and raises its energy multipliers, ArrangementMoments knows the name,
 * but the improvisers mapped it to 'verse' â€” so a build got louder while keeping a
 * verse's phrase shape and note budget. All lift, no rise.
 *
 * This lived as two byte-identical private copies (BassImproviser, MelodyImproviser).
 * Shared here so adding a section kind cannot be done to one player and not the other.
 */
export type SectionKind = 'intro' | 'verse' | 'build' | 'hook' | 'drop' | 'breakdown' | 'bridge'

export function sectionKind(sectionName: string): SectionKind {
  const n = sectionName.toLowerCase()
  if (n.includes('intro')) return 'intro'
  if (n.includes('drop')) return 'drop'
  if (n.includes('hook') || n.includes('chorus')) return 'hook'
  if (n.includes('break')) return 'breakdown'
  if (n.includes('bridge')) return 'bridge'
  // Before 'verse', and before 'drop' cannot match it â€” "build" and "pre-drop build"
  // must both land here.
  if (n.includes('build') || n.includes('rise') || n.includes('pre')) return 'build'
  return 'verse'
}

// Pure helpers for the freeplay improvisers. NO tone imports (testability).

/**
 * Freeplay seed/salt â€” mixed into every freeplay seed at the CALL SITES (never
 * inside the pure improvisers â€” tests pass explicit rngs and stay exact).
 *
 * Contract (the user's rule): every organism start improvises a DIFFERENT beat
 * for the same preset, UNLESS a seed is pinned â€” then the beat reproduces
 * exactly. Without this, seeds like hashString('drums:verse:boom-bap') + a
 * counter starting at 0 made every start play the identical "improvised" beat.
 * Within one run the salt is constant, so section-motif stability is untouched.
 */
const randomSalt = () => Math.floor(Math.random() * 0x7fffffff)

let pinnedSeed: number | null = null
let sessionSalt: number = randomSalt()

export function getSessionSalt(): number {
  return sessionSalt
}

/** Pin the freeplay seed so the same preset replays the same beat; pass null
 *  to unpin and return to a-new-beat-every-start. Returns the active salt. */
export function setFreeplaySeed(seed: number | null): number {
  pinnedSeed = seed
  sessionSalt = seed === null ? randomSalt() : Math.floor(Math.abs(seed)) % 0x7fffffff
  return sessionSalt
}

/** Move to a chosen salt without pinning it: the next start still rolls anew. */
export function setSessionSalt(salt: number): number {
  sessionSalt = salt
  return sessionSalt
}

/** Whether a seed is currently pinned (same beat on every start). */
export function isSeedPinned(): boolean {
  return pinnedSeed !== null
}

/** Called once per organism start: fresh salt, unless a seed is pinned. */
export function rerollSessionSalt(): number {
  if (pinnedSeed === null) sessionSalt = randomSalt()
  return sessionSalt
}

// Console access for reproducing a beat you like: the orchestrator logs the
// active seed on every start; `setFreeplaySeed(<that number>)` pins it.
if (typeof window !== 'undefined') {
  ;(window as unknown as Record<string, unknown>).setFreeplaySeed = setFreeplaySeed
}

/** Deterministic PRNG â€” same seed, same stream. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** FNV-1a string hash â†’ 32-bit uint. */
export function hashString(s: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

/** MIDI number â†’ scientific pitch (60 = C4), matching Tone.Frequency output. */
export function midiToNote(midi: number): string {
  const name = NOTE_NAMES[((midi % 12) + 12) % 12]
  const octave = Math.floor(midi / 12) - 1
  return `${name}${octave}`
}

/**
 * 16th-slot (0..15) â†’ "bar:beat:sub" with the band's swing convention:
 * off-beat 16ths (sub 1 and 3) are delayed by `swing` (same rule as
 * DrumPatternLibrary.swingTime â€” do NOT invent a different one).
 */
export function swungTime(bar: number, slot16: number, swing: number): string {
  const beat = Math.floor(slot16 / 4)
  const sub = slot16 % 4
  const swungSub = (sub === 1 || sub === 3) ? sub + Math.max(0, Math.min(1, swing)) : sub
  return `${bar}:${beat}:${swungSub.toFixed(2)}`
}

/** Humanised velocity (seeded twin of DrumPatternLibrary.hv). */
export function jitterVel(base: number, rng: () => number, spread = 0.08): number {
  return Math.min(1, Math.max(0.1, base + (rng() - 0.5) * spread * 2))
}

/** Tone duration notation â†’ 16th-slot count ('8n' â†’ 2, '1m' â†’ 16, dotted Ã—1.5).
 *  Unknown shapes count as one slot â€” better to under-claim than block a bar. */
export function durationToSixteenths(duration: string): number {
  const value = String(duration).trim()
  const dotted = value.endsWith('.')
  const base = dotted ? value.slice(0, -1) : value
  let slots = 1
  if (base.endsWith('m')) {
    slots = (parseFloat(base) || 1) * 16
  } else if (base.endsWith('n')) {
    const denom = parseFloat(base.slice(0, -1)) || 16
    slots = 16 / denom
  }
  if (dotted) slots *= 1.5
  return Math.max(1, Math.round(slots))
}

/** ABSOLUTE 16th slots a melodic line occupies â€” onset plus held duration,
 *  across the whole phrase (bar*16 + slot), NOT folded into one bar.
 *
 *  This used to fold everything with % 16, which threw away the bar. A melody note
 *  in bar 3 at slot 10 then blocked chord slot 10 in bars 0-3 as well â€” the comp
 *  went sparse, or kept hitting the same few "safe" slots for a whole phrase, and
 *  left holes where no melody note existed. The consumer folds per bar itself. */
export function extractBusySlots16ths(
  events: Array<{ time: string; dur: string }>,
): number[] {
  const busy = new Set<number>()
  for (const ev of events) {
    const [bar, beat, sub] = ev.time.split(':').map(parseFloat)
    if ([bar, beat, sub].some(Number.isNaN)) continue
    const start = bar * 16 + beat * 4 + Math.floor(sub)
    const len = durationToSixteenths(ev.dur)
    for (let i = 0; i < len; i++) busy.add(start + i)
  }
  return [...busy].sort((a, b) => a - b)
}

/** Kick onset slots (absolute 16ths) from a DrumHit[] â€” used for bass glue.
 *  Times are "bar:beat:sub" strings; swing fractions floor to the slot. */
export function extractKickSlots(
  hits: Array<{ instrument: string; time: string }>,
): number[] {
  const slots = new Set<number>()
  for (const h of hits) {
    if (h.instrument !== 'kick') continue
    const [bar, beat, sub] = h.time.split(':').map(parseFloat)
    if ([bar, beat, sub].some(Number.isNaN)) continue
    slots.add(bar * 16 + beat * 4 + Math.floor(sub))
  }
  return [...slots].sort((a, b) => a - b)
}

// â”€â”€ Section seed vocabulary (2026-08-17) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
//
// 473eebba locked the loop by making the rhythm section a pure function of the
// SECTION â€” same section, byte-identical pattern, no matter how many rebuilds
// fire. That killed the drift, but it left the form replaying itself: the
// arrangement is a modulo cycle with no end, so on the wrap every part whose
// seed was the section NAME played the previous pass again note for note. Only
// the drums moved, because only they carried an occurrence counter.
//
// Two numbers now key every locked loop, and they live here so drums, bass and
// chords cannot drift apart on their meaning:
//
//   lock â€” which occurrence of this section WITHIN one pass. A/A': verse 2
//          answers verse 1, verse 3 is verse 1 again.
//   pass â€” which time through the whole form. Increments only on the wrap, so
//          a restart is new music rather than a rewind.
//
// Both change ONLY at a section boundary. Nothing may fold a value into these
// that moves mid-section â€” that is the drift that defeated grooveLock.

/** How many distinct locks a returning section rotates through. 2 = A / A'.
 *  Higher would make every verse unique, which stops it being one beat. */
export const SECTION_LOCKS = 2

/** The `<lock>` half of a section's seed key.
 *  Step 8 (Planned arrangement): `pass` is intentionally ignored so returning
 *  sections (especially the Hook!) replay the exact same locked musical material
 *  every pass through the form, while `occurrence` (0 vs 1) provides A / A'
 *  alternation within a pass. */
export function sectionVariantKey(occurrence: number, _pass = 0): string {
  const safeOcc = Number.isFinite(occurrence) ? Math.trunc(occurrence) : 0
  const lock = ((safeOcc % SECTION_LOCKS) + SECTION_LOCKS) % SECTION_LOCKS
  return `${lock}`
}

/** Full motif key for one part's locked section loop. */
export function sectionMotifKey(
  part: string,
  section: string,
  variant: string,
  subGenre: string,
): string {
  return `${part}:${section}:${variant}:${subGenre}`
}

/** Slots of a bar by how much they hold the beat: quarters, 8ths, then 16ths. */
export const PULSE = [0, 8, 4, 12, 2, 10, 6, 14, 3, 11, 7, 15, 1, 9, 5, 13]

/** The bar and 16th a written time falls in. */
export const placeOf = (time: string) => {
  const [bar, beat, sub] = time.split(':').map(Number)
  return { bar: bar || 0, slot: Math.min(15, Math.floor((beat || 0) * 4 + (sub || 0))) }
}
