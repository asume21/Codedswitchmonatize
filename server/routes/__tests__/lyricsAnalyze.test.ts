import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";

const ai = vi.hoisted(() => vi.fn());
vi.mock("../../services/grok", () => ({ makeAICall: ai }));
const { createLyricsRoutes } = (await import("../lyrics")) as any;
const { advancedLyricAnalyzer: analyzer } = await import("../../services/advancedLyricAnalyzer");

const storage: any = {
  getSong: async (id: string) => ({ id, userId: id === "mine" ? "me" : "them" }),
  saveLyricsAnalysis: vi.fn(async () => ({})),
};
const song = "[Verse]\nI ride through the city at night\nChasing down the neon light\n\n[Hook]\nHold me down\nHold me down";
const says = (value: unknown) => ai.mockResolvedValue({ choices: [{ message: { content: JSON.stringify(value) } }] });

async function analyze(body: object) {
  const app = express();
  app.use(express.json(), (req, _res, next) => { req.userId = "me"; next(); });
  app.use(createLyricsRoutes(storage));
  const server: any = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/analyze`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const out = { status: res.status, analysis: ((await res.json()) as any).analysis };
  server.close();
  return out;
}
beforeEach(() => { storage.saveLyricsAnalysis.mockClear(); ai.mockReset(); says({ vocal_delivery: "Close and dry" }); });

describe("lyrics analysis", () => {
  it("answers with what the screens show", async () => {
    const { analysis } = await analyze({ lyrics: song, songId: "mine" });
    expect(analysis.basic_stats.line_count).toBe(4); // the labels are not sung
    expect(analysis.rhyme_scheme).toBe("AABB");
    expect(analysis.hook_metrics.repeated_phrases).toEqual(["hold me down"]);
    expect(analysis.overall_rating.score).toBeGreaterThan(0);
    expect(analysis.ai_insights.vocal_delivery).toBe("Close and dry");
    expect(storage.saveLyricsAnalysis).toHaveBeenCalledOnce();
  });
  it("gives no invented opinion when the AI is away", async () => {
    ai.mockRejectedValue(new Error("down"));
    const { analysis } = await analyze({ lyrics: song });
    expect(analysis.ai_insights).toBeNull();
    expect(analysis.basic_stats.word_count).toBe(18);
  });
  it("keeps out shapes that would crash the screen", async () => {
    says({ vocal_delivery: "ok", musical_suggestions: "one string", production_notes: [{ a: 1 }, "real"], line_fixes: [{ line: "x", rewrite: "y" }, { line: 2, rewrite: "z" }], section_feedback: [null] });
    const { ai_insights } = (await analyze({ lyrics: song })).analysis;
    expect(ai_insights).toMatchObject({ musical_suggestions: [], production_notes: ["real"], section_feedback: [] });
    expect(ai_insights.line_fixes).toEqual([{ line: 2, issue: "", rewrite: "z" }]);
  });
  it("never saves onto somebody else's song", async () => {
    await analyze({ lyrics: song, songId: "theirs" });
    expect(storage.saveLyricsAnalysis).not.toHaveBeenCalled();
  });
  it.each([["nothing", ""], ["only marks", "!!! ..."], ["not text", { a: 1 }], ["a whole book", "la ".repeat(9000)]])("refuses %s", async (_n, lyrics) => {
    expect((await analyze({ lyrics })).status).toBe(400);
    expect(ai).not.toHaveBeenCalled();
  });
  it("reads other languages and gives the same answer twice", () => {
    const es = "Mi corazón está roto\nNiña, ¿dónde está la canción?";
    expect(analyzer.analyzeLyrics(es)).toEqual(analyzer.analyzeLyrics(es));
    expect(analyzer.analyzeLyrics("夜の街を走る\n光を追いかけて").basic_stats.word_count).toBe(2);
    expect(JSON.stringify(analyzer.analyzeLyrics(es))).not.toContain("null");
  });
  it("is not slowed to a stop by a hostile text", () => {
    for (const text of ["a".repeat(12000), "a ".repeat(6000), `${"a".repeat(6000)} ${"b".repeat(5999)}`, "a\n".repeat(6000)]) {
      const started = Date.now();
      analyzer.analyzeLyrics(text);
      expect(Date.now() - started).toBeLessThan(1500);
    }
  });
});
