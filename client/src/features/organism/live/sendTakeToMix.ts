/** Puts a take in the MIX project: the recordings, and the band's parts as tracks you can edit. */
import { sendToProject } from '@/lib/projectInbox'
import { persistAudioUrl } from '@/lib/uploadAudio'
import { bridgeOrganismToStore } from '../../../stores/organismToStudioBridge'
import { takeRunId } from '../../../lib/organismImport'
import type { SavedSession } from '../OrganismContext'
import { mixForProject } from './bandMix'
import { getLiveSettings } from './liveSession'
import { LIVE_TOKENS } from './liveTokens'

/** @returns what was sent, in words. */
export async function sendTakeToMix(session: SavedSession): Promise<string> {
  const settings = getLiveSettings()
  const runId = takeRunId(session.sessionId)
  const label = `Take ${new Date(session.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
  const parts = session.take && session.dna
    ? bridgeOrganismToStore(session.dna.generatorEvents, { runId, label, mix: mixForProject(settings) }, session.take)
    : null
  // The recordings start where Record was pressed, inside the parts' first bar.
  const startBar = parts && session.take ? (session.take.startStep - (parts.originStep ?? 0)) / 16 : 0
  const placement = { bpm: parts?.bpm ?? settings.bpm, startBar, bars: (session.durationMs / 1000) * ((parts?.bpm ?? settings.bpm) / 240) }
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
        // The editable parts are the same beat; both at once would double it.
        muted: Boolean(parts),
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
  return [session.vocalBlob && 'your voice', session.beatBlob && 'the beat recording', parts && 'the editable parts']
    .filter(Boolean).join(', ')
}
