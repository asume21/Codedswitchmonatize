/** How a note sounded beyond its pitch, so MIX can play it the way the band did. */

/** The recording a drum plays all beat, and the clap layered on it, if any. */
export interface DrumSound { url: string; rate: number; clapUrl?: string; gain?: number; /** -1 left to 1 right. */ pan?: number }
export type DrumVoice = 'kick' | 'snare' | 'hat' | 'hatOpen' | 'perc'
/** `keys`: a piano-roll key (MIDI number) with a recording of its own, for beats made in Beat Lab. */
export type BeatKit = Partial<Record<DrumVoice, DrumSound>> & { keys?: Record<string, DrumSound> }

/** An 808 slide. `strike`: hit again and slide in; otherwise the ringing note bends to this pitch. */
export interface NoteSlide { sec: number; strike?: boolean }

const KIT_PATHS = ['/assets/drums/', '/api/organism/kits/', '/api/samples/']

/** Projects come from files and other people: only ever fetch our own drum recordings. */
function ownRecording(url: unknown): string | undefined {
  if (typeof url !== 'string' || url.length > 500) return undefined
  try {
    const parsed = new URL(url, 'http://own.invalid')
    if (parsed.host !== 'own.invalid' || !KIT_PATHS.some((p) => parsed.pathname.startsWith(p))) return undefined
    return parsed.pathname + parsed.search
  } catch {
    return undefined
  }
}

export function readDrumSound(value: unknown): DrumSound | undefined {
  const sound = value as Partial<DrumSound> | null | undefined
  const url = ownRecording(sound?.url)
  if (!url) return undefined
  const rate = Number(sound!.rate)
  const clapUrl = ownRecording(sound!.clapUrl)
  const gain = Number(sound!.gain)
  const pan = Number(sound!.pan)
  return { url, rate: rate >= 0.5 && rate <= 2 ? rate : 1, ...(clapUrl ? { clapUrl } : {}), ...(gain >= 0 && gain <= 1 ? { gain } : {}), ...(pan && pan >= -1 && pan <= 1 ? { pan } : {}) }
}

/** Semitones a single drum hit is moved by, as a playback speed. */
export function tuneRate(value: unknown): number {
  return typeof value === 'number' && value >= -12 && value <= 12 ? 2 ** (value / 12) : 1
}

export function readSlide(value: unknown): NoteSlide | undefined {
  const slide = value as Partial<NoteSlide> | null | undefined
  const sec = Number(slide?.sec)
  return sec > 0 ? { sec: Math.min(2, Math.max(0.01, sec)), ...(slide!.strike === true ? { strike: true } : {}) } : undefined
}
