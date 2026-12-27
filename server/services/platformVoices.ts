import crypto from "crypto";
import fetch from "node-fetch";

/**
 * Whose voice is it?
 *
 * Everyone without their own ElevenLabs key shares the site's account, and
 * ElevenLabs keeps one voice list per account. So each clone made there carries
 * a label saying which user made it, and nobody is shown (or can convert to)
 * somebody else's voice.
 */
const API = "https://api.elevenlabs.io/v1";
const OWNER_LABEL = "cs_owner";
/** Clones one user can keep on the site's account; their own key has no limit. */
export const MAX_SHARED_CLONES = 3;

export interface ElevenVoice {
  voice_id: string;
  name: string;
  category?: string;
  labels?: Record<string, string> | null;
}

/** Says which user without telling ElevenLabs who that is. */
export function ownerTag(userId: string): string {
  const secret = process.env.AUTH_TOKEN_SECRET || process.env.SESSION_SECRET || "dev";
  return crypto.createHmac("sha256", secret).update(`voice:${userId}`).digest("hex").slice(0, 32);
}

export const ownerLabels = (userId: string): string => JSON.stringify({ [OWNER_LABEL]: ownerTag(userId) });

export const isOwnClone = (voice: ElevenVoice, userId: string): boolean =>
  voice.labels?.[OWNER_LABEL] === ownerTag(userId);

/** Stock voices are for everyone; anything a person made is theirs alone. */
export function canUseSharedVoice(voice: ElevenVoice, userId: string): boolean {
  return voice.category === "premade" || isOwnClone(voice, userId);
}

/** The label stays between us and ElevenLabs. */
export function publicLabels(voice: ElevenVoice): Record<string, string> {
  const { [OWNER_LABEL]: _owner, ...rest } = voice.labels ?? {};
  return rest;
}

export async function listAccountVoices(apiKey: string): Promise<ElevenVoice[]> {
  const res = await fetch(`${API}/voices`, { headers: { "xi-api-key": apiKey } });
  if (!res.ok) throw new Error(await elevenLabsReason(res));
  const data = (await res.json()) as { voices?: ElevenVoice[] };
  return data.voices ?? [];
}

/** The useful sentence out of an ElevenLabs error, short enough to show. */
export async function elevenLabsReason(res: {
  status: number; statusText: string; json: () => Promise<unknown>;
}): Promise<string> {
  try {
    const detail = ((await res.json()) as any)?.detail;
    const message = typeof detail === "string" ? detail : detail?.message;
    if (typeof message === "string" && message.trim()) return message.trim().slice(0, 300);
  } catch {
    // Not JSON: the status line is all there is.
  }
  return `ElevenLabs returned ${res.status} ${res.statusText}`;
}
