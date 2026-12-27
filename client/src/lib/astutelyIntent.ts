/**
 * What a chat message asks Astutely to DO, as opposed to talk about.
 *
 * The chat used to start a beat whenever a message contained a word like
 * "bass" or "piano", so "how do I EQ my bass?" replaced the music that was
 * playing. An action now needs an action word aimed at it.
 */
const POLITE = /^(?:(?:hey|yo|ok|okay|please|pls|astutely|just|now)[\s,!]+|(?:can|could|would|will) (?:you|we|u)\s+|(?:i|we) (?:want|need)(?: you)?(?: to)?\s+|i'?d like(?: you)?(?: to)?\s+|let'?s\s+)+/i;
const QUESTION = /^(?:how|what|whats|what's|why|when|where|which|who|is|are|does|do|did|should|explain|tell me|teach|help me understand)\b/i;
const MAKE = /\b(?:make|create|generate|build|cook|start|give me|gimme|drop|lay down|write|compose|produce|spin up|hit me with|play)\b/i;
const MUSIC = /\b(?:beats?|drums?|808s?|instrumentals?|loops?|grooves?|riddims?|tracks?|songs?|bass|bassline|flute|violin|guitar|piano|synths?|strings|trumpet|sax(?:ophone)?|harp|cello|orchestra|trap|drill|boom ?bap|lo-?fi|r&b|afrobeats?)\b/i;
const WORDS_NOT_MUSIC = /\b(?:lyrics?|verses?|rhymes?|bars about|playlists?|chorus about|hook about)\b/i;

const strip = (text: string) => text.trim().replace(POLITE, '').trim();

/** "make me a trap beat", "dark piano beat" — but not "why is my bass muddy?" */
export function wantsBeat(text: string): boolean {
  const ask = strip(text);
  if (QUESTION.test(ask) || !MUSIC.test(ask) || WORDS_NOT_MUSIC.test(ask)) return false;
  if (MAKE.test(ask)) return true;
  // "dark drill beat 140 bpm": a short order with no verb.
  return !/\?\s*$/.test(ask) && ask.split(/\s+/).length <= 6 && /\b(?:beats?|instrumentals?|type beat)\b/i.test(ask)
    && !/\b(?:my|the|this|that|it|is|was|sounds?)\b/i.test(ask);
}

/** A paid render, so it takes a clear order for one: "replace the bass on this track" is not. */
export function wantsRender(text: string): boolean {
  const ask = strip(text);
  return !QUESTION.test(ask) && !/\?\s*$/.test(ask) && /^(?:(?:ace|final) )?(?:render|bounce)\b|\b(?:render|bounce)\b.*\bace\b/i.test(ask);
}

/** The song named in "play Night Drive", or null when it isn't that request. */
export function songToPlay(text: string): string | null {
  const m = /^play\s+(.+)$/i.exec(strip(text));
  const name = m?.[1].replace(/[.!?]+$/, '').trim();
  return name && !/^it\b/i.test(name) ? name : null;
}

/** "open the mixer" is a request to go there; "open hats are too loud" is not. */
export function wantsToOpen(text: string): boolean {
  return /^(?:go to|open(?: up)?|show me|take me to|bring up)\s+(?!hats?\b|hi-?hats?\b|chords?\b)/i.test(strip(text));
}
