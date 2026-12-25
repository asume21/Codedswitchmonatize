import { describe, expect, it } from "vitest";
import { CREDIT_COSTS } from "../creditCosts";
import { MEMBERSHIP_TIER_INFO } from "../membershipTiers";

/** Owner decision (2026-12-24): everything is free except the heavy AI. */
const HEAVY = [
  "SONG_GENERATION", "SONG_EXTENSION", "CUSTOM_VOCALS", "STEM_SEPARATION", "BEAT_GENERATION",
  "MELODY_GENERATION", "INSTRUMENTAL_GENERATION", "GENRE_BLENDING", "TRANSCRIPTION",
  "AI_ENHANCEMENT", "VOICE_CONVERT_2STEM", "VOICE_CONVERT_4STEM",
];

describe("free except heavy AI", () => {
  it("only the paid audio models cost credits", () => {
    const paid = Object.entries(CREDIT_COSTS).filter(([, c]) => c > 0).map(([k]) => k);
    expect(paid.sort()).toEqual([...HEAVY].sort());
  });

  it("plans do not sell what is free", () => {
    for (const tier of [MEMBERSHIP_TIER_INFO.CREATOR, MEMBERSHIP_TIER_INFO.PRO, MEMBERSHIP_TIER_INFO.STUDIO]) {
      expect(tier.features.join(" ")).not.toMatch(/export|chord|track|master|lyric/i);
    }
  });
});
