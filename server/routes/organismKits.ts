import { Router } from "express";
import { composeDeterministic, readComposerInput } from "../services/composer";
import { listOrganismKits, pickBestOrganismKit } from "../services/organismKitLibrary";
import { songPlanLimiter } from "./common";

const router = Router();

const sampleUrl = (kitId: string, relativePath: string) =>
  `/api/organism/kits/${encodeURIComponent(kitId)}/samples/${relativePath.split("/").map(encodeURIComponent).join("/")}`;

// PUBLIC: the sections, chords and key of a song, by rules only. Starting a beat
// never calls a paid AI (user decision, 2026-12-31).
router.post("/song-plan", songPlanLimiter, (req, res) => {
  res.json({ plan: composeDeterministic(readComposerInput(req.body)) });
});

// PUBLIC: these are shared static instrument samples (drum kits + 808 bass),
// not user data — like /api/loops and /api/neumann-bass. They MUST be public:
// the client loads them with a raw fetch / Tone.Sampler media fetch that can't
// attach a Bearer token, so gating them collapses the bass to the synth
// fallback (the documented neumann-bass trap). Whitelisted in requireAuthExcept.
router.get("/kits", (_req, res) => {
  const kits = listOrganismKits().map((kit) => {
    const counts = kit.samples.reduce((acc, sample) => {
      acc[sample.role] = (acc[sample.role] || 0) + 1;
      return acc;
    }, {} as Record<string, number>);

    return {
      id: kit.id,
      name: kit.name,
      sampleCount: kit.samples.length,
      counts,
      licenseNote: kit.licenseNote,
      samples: kit.samples.map((sample) => ({
        role: sample.role,
        fileName: sample.fileName,
        relativePath: sample.relativePath,
        url: `${sampleUrl(kit.id, sample.relativePath)}?${sample.version}`,
        rootNote: sample.rootNote,
        hat: sample.hat,
      })),
    };
  });

  const best = pickBestOrganismKit();

  res.json({
    success: true,
    rootConfigured: kits.length > 0,
    kitCount: kits.length,
    bestKitId: best?.id ?? null,
    kits,
  });
});

// The audio itself is served by mountApprovedSounds (services/approvedSounds.ts).

export function createOrganismKitRoutes() {
  return router;
}
