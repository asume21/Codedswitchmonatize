/**
 * Credit costs — single source of truth shared by server (deduction) and
 * client (pre-action badges). Keep this in sync with PRICING_CALCULATOR.md.
 * Numbers are based on actual API cost × 2.5 margin.
 *
 * Only heavy AI costs credits (owner decision, 2026-12-24): songs, AI audio,
 * stems, voices and transcription, which run on paid audio models. 0 = free with
 * an account; those routes stay rate-limited because text AI still costs a little.
 */
export const CREDIT_COSTS = {
  // Tier 1: Suno (Premium AI) - Most Expensive
  SONG_GENERATION: 125,
  SONG_EXTENSION: 80,
  CUSTOM_VOCALS: 110,
  STEM_SEPARATION: 19,

  // Tier 2: MusicGen (Advanced AI)
  BEAT_GENERATION: 5,
  MELODY_GENERATION: 5,
  INSTRUMENTAL_GENERATION: 8,
  GENRE_BLENDING: 10,
  DRUM_GENERATION: 0,
  /** Notes written by a text model (Astutely, beat from lyrics); no audio is generated. */
  BEAT_PATTERN: 0,

  // Tier 3: Grok/OpenAI (Text AI)
  LYRICS_GENERATION: 0,
  LYRICS_ANALYSIS: 0,
  RHYME_SUGGESTIONS: 0,
  SONG_ANALYSIS: 0,
  CODE_TRANSLATION: 0,
  CODE_SCAN: 0,

  // Tier 4: Audio Processing
  AI_MIXING: 0,
  AUDIO_MASTERING: 0,
  TRANSCRIPTION: 5,
  PITCH_CORRECTION: 0,
  AI_ENHANCEMENT: 6,

  // Tier 5: Voice Conversion (cloud mode only — BYO keys = 0 credits)
  VOICE_CONVERT_2STEM: 30,
  VOICE_CONVERT_4STEM: 38,
} as const;

export type CreditOperation = keyof typeof CREDIT_COSTS;

/** Human-readable labels for UI surfaces (tooltips, badges). */
export const CREDIT_OPERATION_LABELS: Record<CreditOperation, string> = {
  SONG_GENERATION: "Generate full song",
  SONG_EXTENSION: "Extend song",
  CUSTOM_VOCALS: "Custom vocals",
  STEM_SEPARATION: "Stem separation",
  BEAT_GENERATION: "Generate beat",
  MELODY_GENERATION: "Generate melody",
  INSTRUMENTAL_GENERATION: "Generate instrumental",
  GENRE_BLENDING: "Blend genres",
  DRUM_GENERATION: "Generate drums",
  BEAT_PATTERN: "Write a beat pattern",
  LYRICS_GENERATION: "Generate lyrics",
  LYRICS_ANALYSIS: "Analyze lyrics",
  RHYME_SUGGESTIONS: "Rhyme suggestions",
  SONG_ANALYSIS: "Analyze song",
  CODE_TRANSLATION: "Translate code",
  CODE_SCAN: "Code security scan",
  AI_MIXING: "AI mixing",
  AUDIO_MASTERING: "Audio mastering",
  TRANSCRIPTION: "Transcribe audio",
  PITCH_CORRECTION: "Pitch correction",
  AI_ENHANCEMENT: "AI enhancement",
  VOICE_CONVERT_2STEM: "Voice convert (2-stem)",
  VOICE_CONVERT_4STEM: "Voice convert (4-stem)",
};
