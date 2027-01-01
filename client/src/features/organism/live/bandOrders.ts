/**
 * What Astutely can tell the band to do.
 *
 * Orders come from plain words (no AI needed) or from an AI reply. Both are read
 * here into one closed list, so a reply can only ever do what the screen can.
 */
import type { PartMix } from '../../../organism/mix/partMix'
import type { PerfRole } from '../../../organism/performance/performanceStream'
import { wantsBeat } from '../../../lib/astutelyIntent'
import { toTypeBeatId } from '../../../organism/generators/rap/typeBeats'
import { INSTRUMENT_PERFORMERS, canPerformRole, type InstrumentPerformerId } from '../../../organism/performers'
import { MIX_ROLES } from './bandMix'
import { MAX_SWING, SCALE_LABELS, SCALES, STYLE_OPTIONS, type ScaleKey } from './liveModel'
import type { LiveSettings } from './liveSession'

type Move = 'start' | 'stop' | 'end' | 'new_take' | 'from_top' | 'last_beat'
const MOVES: readonly Move[] = ['start', 'stop', 'end', 'new_take', 'from_top', 'last_beat']

export type BandOrder =
  | { do: Move }
  | { do: 'level' | keyof PartMix; part: PerfRole; value: number }
  | { do: 'mute'; part: PerfRole; on: boolean }
  | { do: 'solo'; part: PerfRole | null }
  | { do: 'bpm' | 'density' | 'swing' | 'mutation' | 'reverb' | 'delay'; value: number }
  | { do: 'key'; root: number; scale?: ScaleKey }
  | { do: 'style'; id: string }
  | { do: 'instrument'; part: 'melody' | 'bass' | 'chord'; id: InstrumentPerformerId }

const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
const FLATS: Record<string, string> = { Db: 'C#', Eb: 'D#', Gb: 'F#', Ab: 'G#', Bb: 'A#' }
const PART_NAMES: Record<PerfRole, string> = { drum: 'drums', bass: 'bass', chord: 'chords', melody: 'lead', texture: 'texture' }
const RANGES: Record<string, [number, number]> = {
  level: [0, 1], pan: [-1, 1], low: [-12, 12], high: [-12, 12], hall: [0, 1], echo: [0, 1],
  bpm: [60, 180], density: [0, 1], swing: [0, MAX_SWING], mutation: [0, 1], reverb: [0, 1], delay: [0, 1],
}
const PART_VALUES = ['level', 'pan', 'low', 'high', 'hall', 'echo']
const MAX_ORDERS = 12

function noteNumber(name: unknown): number {
  if (typeof name !== 'string') return -1
  const tidy = name.charAt(0).toUpperCase() + name.slice(1).toLowerCase()
  return NOTES.indexOf(FLATS[tidy] ?? tidy)
}

function readOrder(raw: unknown): BandOrder | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>
  const name = typeof o.do === 'string' ? o.do : ''
  const part = MIX_ROLES.find((r) => r === o.part)
  if (MOVES.includes(name as Move)) return { do: name as Move }
  if (name === 'mute') return part && typeof o.on === 'boolean' ? { do: 'mute', part, on: o.on } : null
  if (name === 'solo') return part || o.part === null ? { do: 'solo', part: part ?? null } : null
  if (name === 'style') return STYLE_OPTIONS.some((s) => s.id === o.id) ? { do: 'style', id: o.id as string } : null
  if (name === 'instrument' && (part === 'melody' || part === 'bass' || part === 'chord')) {
    const player = Object.values(INSTRUMENT_PERFORMERS).find((p) => p.id === o.id)
    return player && canPerformRole(player, part === 'melody' ? 'lead' : part) ? { do: 'instrument', part, id: player.id } : null
  }
  if (name === 'key') {
    const root = noteNumber(o.note)
    const scale = (Object.keys(SCALES) as ScaleKey[]).find((s) => s === o.scale)
    return root < 0 ? null : { do: 'key', root, ...(scale ? { scale } : {}) }
  }
  if (!Object.prototype.hasOwnProperty.call(RANGES, name) || typeof o.value !== 'number' || !Number.isFinite(o.value)) return null
  const [min, max] = RANGES[name]
  const value = Math.max(min, Math.min(max, o.value))
  if (!PART_VALUES.includes(name)) return { do: name, value } as BandOrder
  return part ? ({ do: name, part, value } as BandOrder) : null
}

/** The first `<band>[...]</band>` in an AI reply, and the words to show without it. */
export function readReply(reply: string): { say: string; orders: BandOrder[] } {
  const block = /<band>([\s\S]{0,4000}?)<\/band>/.exec(reply)
  const say = reply.replace(/<band>[\s\S]*?(?:<\/band>|$)/g, '').trim()
  try {
    const list: unknown = JSON.parse(block?.[1] ?? '[]')
    const orders = Array.isArray(list) ? list.slice(0, MAX_ORDERS).map(readOrder).filter((o): o is BandOrder => o !== null) : []
    return { say, orders }
  } catch {
    return { say, orders: [] }
  }
}

// ── Plain words ──────────────────────────────────────────────────────

const PART_WORDS: Array<[PerfRole, RegExp]> = [
  ['drum', /\bdrums?\b/], ['bass', /\b(?:bass(?:line)?|808s?)\b/], ['chord', /\b(?:chords?|pads?)\b/],
  ['melody', /\b(?:melody|lead)\b/], ['texture', /\btextures?\b/],
]
const GENRES: Array<[RegExp, string]> = [
  [/\bdrill\b/, 'drill'], [/\bboom ?bap\b|\bold school\b/, 'boom-bap'], [/\blo-?fi\b/, 'lo-fi'], [/\bwest coast\b|\bg-?funk\b/, 'west-coast'],
  [/\bdirty south\b|\bcrunk\b/, 'dirty-south'], [/\bdetroit\b/, 'detroit'], [/\bphonk\b/, 'phonk'], [/\bafro ?beats?\b/, 'afrobeat'],
  [/\bjersey\b/, 'jersey-club'], [/\breggaeton\b/, 'reggaeton'], [/\bbounce beat\b/, 'bounce'], [/\btrap\b/, 'trap'],
  [/\br&b\b|\bchill\b/, 'chill'],
]

const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9$&#' ]+/g, ' ').replace(/\s+/g, ' ')

function styleIn(text: string): string | null {
  const said = ` ${plain(text)} `
  // Longest name first, so a longer artist name wins over one inside it.
  const named = [...STYLE_OPTIONS].sort((a, b) => b.label.length - a.label.length)
    .find((s) => said.includes(` ${plain(s.label).trim()} `) || said.includes(` ${s.id.replace(/-/g, ' ')} `))
  if (named) return named.id
  const family = GENRES.find(([word]) => word.test(text))?.[1]
  return family ? toTypeBeatId(family) : null
}

const PLAYERS: Array<[RegExp, InstrumentPerformerId]> = [
  [/\bviolins?\b/, 'violin'], [/\bcello\b/, 'cello'], [/\bflute\b/, 'flute'], [/\bsax(?:ophone)?\b/, 'sax'], [/\btrumpet\b/, 'trumpet'],
  [/\bpiano\b/, 'piano'], [/\brhodes\b/, 'rhodes'], [/\borgan\b/, 'organ'], [/\bguitar\b/, 'guitar-nylon'], [/\bharp\b/, 'harp'],
]
const leadIn = (text: string) => readOrder({ do: 'instrument', part: 'melody', id: PLAYERS.find(([word]) => word.test(text))?.[1] })

function keyIn(text: string): BandOrder | null {
  const m = /\b(?:in|to|key(?: of)?)\s+([a-g](?:#|b| sharp| flat)?)\s+(minor|major)\b/i.exec(text)
  if (!m) return null
  const root = noteNumber(m[1].replace(/ sharp/i, '#').replace(/ flat/i, 'b'))
  return root < 0 ? null : { do: 'key', root, scale: m[2].toLowerCase() as ScaleKey }
}

const QUESTION = /^(?:how|what|why|when|where|which|who|is|are|does|do|did|should|explain|tell me|teach)\b|\?\s*$/
const LEVEL_STEP = 0.15

/** The band orders in a typed message, or none if it isn't about the band. */
export function ordersFromText(message: string, now: LiveSettings): BandOrder[] {
  const text = message.toLowerCase().trim().replace(/^(?:(?:hey|yo|ok|okay|please|astutely|now)[\s,]+|(?:can|could|would|will) you\s+)+/, '')
  if (text.length > 200 || (QUESTION.test(text) && !/^(?:can|could|would|will) you\b/.test(message.toLowerCase().trim()))) return []

  if (/\b(?:last|previous) beat\b/.test(text)) return [{ do: 'last_beat' }]
  if (/^(?:run it back |take it |play it )?from the top\b/.test(text)) return [{ do: 'from_top' }]
  if (/^(?:stop|kill|cut) (?:the )?(?:band|beat|organism)\b/.test(text)) return [{ do: 'stop' }]
  if (/^(?:end|finish|wrap up) (?:the )?(?:beat|song)\b|^(?:wrap|finish) it up\b/.test(text)) return [{ do: 'end' }]
  if (/^(?:start|wake)(?: up)? the (?:band|organism)\b/.test(text)) return [{ do: 'start' }]
  if (/^(?:new (?:beat|take)|switch (?:it|the beat)(?: up)?|(?:give me )?(?:another|a different|a new) (?:beat|one))\b/.test(text)) return [{ do: 'new_take' }]

  const tempo = /\b(\d{2,3})\s*bpm\b|\b(?:bpm|tempo)\s*(?:to\s+|at\s+)?(\d{2,3})\b/.exec(text)
  const bpm = readOrder({ do: 'bpm', value: tempo ? Number(tempo[1] ?? tempo[2]) : NaN })
  const key = keyIn(text)

  if (wantsBeat(message)) {
    const id = styleIn(text)
    const style: BandOrder | null = id ? { do: 'style', id } : null
    return [style, bpm, key, leadIn(text), { do: 'new_take' } as BandOrder].filter((o): o is BandOrder => o !== null)
  }

  const parts = PART_WORDS.filter(([, word]) => word.test(text)).map(([role]) => role)
  if (parts.length) {
    if (/\bun-?mute\b|\bbring (?:back|in)\b|\bbring .+ (?:back|in)\b/.test(text)) return parts.map((part) => ({ do: 'mute', part, on: false }))
    if (/\bmute\b|\b(?:take|cut|drop) (?:out )?(?:the )?\w+(?: out)?$/.test(text)) return parts.map((part) => ({ do: 'mute', part, on: true }))
    if (/\bsolo\b|\b(?:just|only) the\b/.test(text)) return [{ do: 'solo', part: parts[0] }]
    const up = /\b(?:up|louder|raise|boost)\b/.test(text)
    const down = /\b(?:down|quieter|softer|lower)\b/.test(text)
    if (up !== down) {
      return parts.map((part) => ({ do: 'level', part, value: Math.max(0, Math.min(1, now.levels[part] + (up ? LEVEL_STEP : -LEVEL_STEP))) }))
    }
    return []
  }
  if (/^(?:un-?solo|(?:bring )?everybody(?: back)?(?: in)?)\b/.test(text)) return [{ do: 'solo', part: null }]
  if (/^(?:make (?:it|the beat) |a (?:bit|little) )?(?:busier|more busy|fuller)\b/.test(text)) return [{ do: 'density', value: Math.min(1, now.density + 0.2) }]
  if (/^(?:make (?:it|the beat) |a (?:bit|little) )?(?:simpler|sparser|less busy|emptier)\b/.test(text)) return [{ do: 'density', value: Math.max(0, now.density - 0.2) }]
  if (/^(?:make (?:it|the beat) |go |a (?:bit|little) )?faster\b|^speed (?:it|the beat) up\b/.test(text)) return [{ do: 'bpm', value: Math.min(180, now.bpm + 6) }]
  if (/^(?:make (?:it|the beat) |go |a (?:bit|little) )?slower\b|^slow (?:it|the beat) down\b/.test(text)) return [{ do: 'bpm', value: Math.max(60, now.bpm - 6) }]
  return [bpm, key].filter((o): o is BandOrder => o !== null)
}

// ── For the AI ───────────────────────────────────────────────────────

/** What the AI is told about the band. `now` is what it is playing. */
export function bandBriefing(now: LiveSettings, isRunning: boolean): string {
  const levels = MIX_ROLES.map((r) => `${r} ${Math.round(now.levels[r] * 100) / 100}${now.muted[r] ? ' (muted)' : ''}`).join(', ')
  return `YOU RUN THE BAND. When the user wants the live beat changed, do it: end your reply with one line like
<band>[{"do":"mute","part":"drum","on":true},{"do":"bpm","value":92}]</band>
Orders (parts: ${MIX_ROLES.join(', ')}):
- start, stop (cut at once), end (finish the riff, land on the last chord, then stop), new_take (a new beat), from_top, last_beat (bring back the one before)
- level 0-1, pan -1 to 1, low / high -12 to 12 dB, hall / echo 0-1: with "part" and "value"
- mute: "part", "on" true or false. solo: "part", or null for everyone
- bpm 60-180, density 0-1 (0.6 = as written), swing 0-${MAX_SWING}, mutation 0-1, reverb 0-1, delay 0-1: with "value"
- key: "note" like "F#", "scale" one of ${Object.keys(SCALES).join(', ')}
- instrument: "part" melody, bass or chord, "id" one of ${Object.keys(INSTRUMENT_PERFORMERS).join(', ')}
- style: "id" one of ${STYLE_OPTIONS.map((s) => s.id).join(', ')}
For a different style of beat, send style and then new_take. Make small moves. Send no line when they only want to talk.
The band is ${isRunning ? 'playing' : 'asleep'}: style ${now.style}, ${now.bpm} BPM, ${NOTES[now.root]} ${SCALE_LABELS[now.scale]}, density ${now.density}. Levels: ${levels}.`
}

/** One line for the chat. */
export function describeOrder(o: BandOrder): string {
  const pct = (v: number) => `${Math.round(v * 100)}%`
  switch (o.do) {
    case 'start': return 'Band playing'
    case 'stop': return 'Band stopped'
    case 'end': return 'Ending the beat'
    case 'new_take': return 'New beat'
    case 'from_top': return 'From the top'
    case 'last_beat': return 'Last beat back on'
    case 'mute': return `${o.on ? 'Muted' : 'Unmuted'} the ${PART_NAMES[o.part]}`
    case 'solo': return o.part ? `Only the ${PART_NAMES[o.part]}` : 'Everybody back in'
    case 'instrument': return `${PART_NAMES[o.part]} on ${o.id.replace('-', ' ')}`
    case 'style': return `${STYLE_OPTIONS.find((s) => s.id === o.id)?.label} style`
    case 'key': return `Key of ${NOTES[o.root]}${o.scale ? ` ${SCALE_LABELS[o.scale].toLowerCase()}` : ''}`
    case 'bpm': return `${Math.round(o.value)} BPM`
    case 'level': return `${PART_NAMES[o.part]} at ${pct(o.value)}`
    case 'pan': case 'hall': case 'echo': return `${PART_NAMES[o.part]} ${o.do} ${pct(o.value)}`
    case 'low': case 'high': return `${PART_NAMES[o.part]} ${o.do}s ${o.value > 0 ? '+' : ''}${o.value} dB`
    default: return `${o.do} ${pct(o.value)}`
  }
}
