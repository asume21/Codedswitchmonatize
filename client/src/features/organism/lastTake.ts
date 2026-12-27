/** The last recorded take, kept in the browser so a refresh doesn't lose it. */
import { dropTakes, keepTake, readTakes, takeTicket, ticketIsMine } from '@/lib/takeVault'
import type { SavedSession } from './OrganismContext'

const SHELF = 'last-take'
const blobOrNull = (value: unknown) => (value instanceof Blob ? value : null)

export function readSession(value: unknown): SavedSession | null {
  const s = value as SavedSession | null
  if (!s || typeof s.sessionId !== 'string') return null
  const session = {
    ...s,
    createdAt: Number(s.createdAt) || 0,
    durationMs: Number(s.durationMs) || 0,
    midiBlob: blobOrNull(s.midiBlob),
    beatBlob: blobOrNull(s.beatBlob),
    vocalBlob: blobOrNull(s.vocalBlob),
  }
  return session.beatBlob || session.vocalBlob ? session : null
}

export async function readLastTake(): Promise<SavedSession | null> {
  return readSession((await readTakes(SHELF)).pop())
}

/** Replaces the one before it: this shelf holds a single take. */
export async function keepLastTake(session: SavedSession): Promise<boolean> {
  if (!session.beatBlob && !session.vocalBlob) return false
  const ticket = takeTicket() // before anything slow: the caller has just checked whose this is
  const older = (await readTakes(SHELF)).map((v) => readSession(v)?.sessionId).filter((id): id is string => Boolean(id) && id !== session.sessionId)
  const kept = await keepTake(SHELF, session.sessionId, session, ticket)
  if (kept && ticketIsMine(ticket)) dropTakes(SHELF, older)
  return kept
}
