/** Puts a take in the MIX project: the recordings, and the band's parts as tracks you can edit. */
import { sendToProject } from '@/lib/projectInbox'
import { persistAudioUrl } from '@/lib/uploadAudio'
import { bridgeOrganismToStore } from '../../../stores/organismToStudioBridge'
import { takeRunId } from '../../../lib/organismImport'
import type { SavedSession } from '../OrganismContext'
import { mixForProject } from './bandMix'
import { getLiveSettings } from './liveSession'
import { LIVE_TOKENS } from './liveTokens'
import type { GeneratorType } from '../../../stores/useStudioStore'

const ALL_PARTS: GeneratorType[] = ['drum', 'bass', 'chord', 'melody', 'texture']

/** @returns what was sent, in words. */
export async function sendTakeToMix(session: SavedSession): Promise<string> {
  const settings = getLiveSettings()
  // As the band was when this was recorded, not as it is now.
  const band = session.band ?? { bpm: settings.bpm, mix: mixForProject(settings), mutedParts: [] }
  /** A mixer put the beat in the voice recording: anything else playing it would double it. */
  const beatInVoice = Boolean(session.voiceHasBeat && session.vocalBlob)
  const runId = takeRunId(session.sessionId)
  const label = `Take ${new Date(session.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
  const parts = session.take && session.dna
    ? bridgeOrganismToStore(session.dna.generatorEvents, {
        runId, label, mix: band.mix, rangOut: session.dna.rangOut,
        ...(session.band ? { key: session.band.key, keyMode: session.band.keyMode } : {}),
        mutedParts: beatInVoice ? ALL_PARTS : band.mutedParts,
      }, session.take)
    : null
  // The recordings start where Record was pressed, inside the parts' first bar.
  const startBar = parts && session.take ? (session.take.startStep - (parts.originStep ?? 0)) / 16 : 0
  const bpm = parts?.bpm ?? band.bpm
  const barsIn = (ms: number) => (ms / 1000) * (bpm / 240)
  const placement = { bpm, startBar, bars: barsIn(session.durationMs) }
  if (session.beatBlob) {
    const tempBeatUrl = URL.createObjectURL(session.beatBlob)
    try {
      const beatUrl = await persistAudioUrl(tempBeatUrl, `${label}-beat`)
      sendToProject({
        kind: 'audio',
        trackId: `${runId}-beat`,
        name: `${label} — Beat`,
        audioUrl: beatUrl,
        ...placement,
        startBar: startBar + barsIn(session.beatDelayMs ?? 0),
        // The editable parts are the same beat; both at once would double it.
        muted: Boolean(parts) || beatInVoice,
        color: LIVE_TOKENS.accent,
        source: 'organism-live',
      })
    } finally {
      URL.revokeObjectURL(tempBeatUrl)
    }
  }
  if (session.vocalBlob) {
    const tempVocalUrl = URL.createObjectURL(session.vocalBlob)
    try {
      const vocalUrl = await persistAudioUrl(tempVocalUrl, `${label}-vocal`)
      sendToProject({
        kind: 'audio',
        trackId: `${runId}-vocal`,
        name: `${label} — Vocal`,
        audioUrl: vocalUrl,
        ...placement,
        color: LIVE_TOKENS.ink,
        source: 'organism-live',
      })
    } finally {
      URL.revokeObjectURL(tempVocalUrl)
    }
  }
  const sent = [session.vocalBlob && (beatInVoice ? 'your voice with the beat in it' : 'your voice'), session.beatBlob && 'the beat recording', parts && 'the editable parts']
    .filter(Boolean).join(', ')
  return beatInVoice && (parts || session.beatBlob) ? `${sent}. Only the voice track plays, so the beat is not doubled; the rest are muted` : sent
}
