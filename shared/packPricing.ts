import { CREDIT_COSTS } from "./creditCosts";

/**
 * What a sample-pack request costs: one number for the server's charge and the
 * price on the button. Packs written as notes, or cut from our own samples,
 * run no audio model and are free.
 */
const FREE_PROVIDERS = new Set(["local-samples", "structure", "intelligent", "jasco"]);

export const readPackCount = (count: unknown): number => Math.max(1, Math.min(Math.trunc(Number(count)) || 4, 8));
export const readPackProvider = (provider: unknown): string =>
  (typeof provider === "string" && provider ? provider : "musicgen").toLowerCase();

/** One audio render per pack; the looper makes a quarter as many. */
export function packPrice(body: { count?: unknown; provider?: unknown } = {}): number {
  const provider = readPackProvider(body.provider);
  if (FREE_PROVIDERS.has(provider)) return 0;
  const renders = readPackCount(body.count) / (provider === "looper" || provider === "musicgen-looper" ? 4 : 1);
  return Math.ceil(renders) * CREDIT_COSTS.BEAT_GENERATION;
}

/** What the finished packs cost: only the ones a paid model rendered. */
export function renderedPackPrice(packs: ReadonlyArray<{ generator?: unknown }> | undefined): number {
  return (packs ?? []).filter((p) => p.generator && !/local/i.test(String(p.generator))).length * CREDIT_COSTS.BEAT_GENERATION;
}
