import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";

const analyzeSong = vi.hoisted(() => vi.fn());
vi.mock("../../services/songAnalysis", () => ({ analyzeSong }));
vi.mock("music-metadata", () => ({ parseFile: async () => ({ format: { duration: 60 } }) }));

const root = mkdtempSync(join(tmpdir(), "songs-"));
const objects = join(root, "objects");
process.env.LOCAL_OBJECTS_DIR = objects;
const { createSongRoutes } = await import("../songs");

const songs: Record<string, any> = {};
const add = (id: string, userId: string, url: string, extra = {}) => {
  songs[id] = { id, userId, name: `song ${id}`, format: "mp3", originalUrl: url, accessibleUrl: url, audioData: null, ...extra };
};
const storage: any = {
  getSong: async (id: string) => songs[id],
  getUserSongs: async (userId: string) => Object.values(songs).filter((s) => s.userId === userId),
  updateSongAnalysis: vi.fn(async () => ({})),
  deleteSong: vi.fn(),
  updateSong: vi.fn(),
};
let server: any;
let base = "";
const post = (path: string, body: object, method = "POST") =>
  fetch(base + path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

beforeAll(async () => {
  mkdirSync(join(objects, "songs"), { recursive: true });
  mkdirSync(join(objects, "converted"));
  writeFileSync(join(objects, "songs", "a.mp3"), "MUSIC");
  writeFileSync(join(objects, "converted", "77.mp3"), "CONVERTED");
  writeFileSync(join(root, "secret.txt"), "SECRET");
  const app = express();
  app.use(express.json(), (req, _res, next) => { req.userId = "me"; next(); });
  app.use(createSongRoutes(storage));
  server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.close(); rmSync(root, { recursive: true, force: true }); });
beforeEach(() => {
  for (const id of Object.keys(songs)) delete songs[id];
  vi.clearAllMocks();
  analyzeSong.mockResolvedValue({ source: "listened", estimatedBPM: null });
});

describe("a song's address is hostile", () => {
  it.each([
    "/api/internal/uploads/../secret.txt",
    "/api/internal/uploads/%2e%2e%2fsecret.txt",
    "/objects/../secret.txt",
    "/objects/..%5Csecret.txt",
    "https://x.test/api/internal/uploads/../secret.txt?a=1",
    "/api/internal/uploads/%zz",
    "/objects/.",
  ])("never plays a file outside the audio folder: %s", async (url) => {
    add("s", "me", url);
    const res = await fetch(`${base}/s/audio`);
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain("SECRET");
  });
  it.each([
    ["/api/internal/uploads/songs/a.mp3", "MUSIC"],
    ["https://x.test/api/internal/uploads/songs%2Fa.mp3?v=2", "MUSIC"],
    ["/objects/songs/a.mp3", "MUSIC"],
    ["/api/songs/converted/77", "CONVERTED"],
  ])("still plays %s", async (url, bytes) => {
    add("s", "me", url);
    const res = await fetch(`${base}/s/audio`);
    expect([res.status, await res.text()]).toEqual([200, bytes]);
  });
});

describe("one person's songs", () => {
  it("lists only mine, without the audio inside", async () => {
    add("mine", "me", "/objects/songs/a.mp3", { audioData: "HUGE" });
    add("theirs", "them", "/objects/songs/a.mp3");
    const list: any = await (await fetch(`${base}/`)).json();
    expect(list.map((s: any) => s.id)).toEqual(["mine"]);
    expect(list[0]).not.toHaveProperty("audioData");
  });
  it("cannot be analyzed, deleted or published by another", async () => {
    add("theirs", "them", "/objects/songs/a.mp3");
    expect((await post("/analyze", { songId: "theirs", songURL: "/objects/songs/a.mp3" })).status).toBe(404);
    expect((await post("/theirs", {}, "DELETE")).status).toBe(403);
    expect((await post("/theirs/public", { isPublic: true }, "PATCH")).status).toBe(403);
    expect(analyzeSong).not.toHaveBeenCalled();
    expect(storage.deleteSong).not.toHaveBeenCalled();
    expect(storage.updateSong).not.toHaveBeenCalled();
  });
  it("is analyzed from its own saved file, whatever name or address is sent", async () => {
    add("mine", "me", "/objects/songs/a.mp3", { name: "../../x" });
    const res = await post("/analyze", { songId: "mine", songURL: "http://169.254.169.254/", songName: "y" });
    expect(res.status).toBe(200);
    expect(analyzeSong.mock.calls[0][0]).toMatchObject({ path: join(objects, "songs", "a.mp3"), name: "../../x" });
  });
  it("never fetches a song kept somewhere else", async () => {
    const calls: string[] = [];
    const outside: any = await new Promise((r) => {
      const s = express().use((req, res) => { calls.push(req.url); res.end("x"); }).listen(0, () => r(s));
    });
    add("mine", "me", `http://localtest.me:${outside.address().port}/a.mp3`);
    expect((await post("/analyze", { songId: "mine" })).status).toBe(404);
    expect(calls).toEqual([]);
    outside.close();
  });
  it("uses the saved copy when the file is gone", async () => {
    let heard = "";
    analyzeSong.mockImplementation(async ({ path }: any) => { heard = readFileSync(path, "utf8"); return {}; });
    add("mine", "me", "/objects/songs/gone.mp3", { audioData: Buffer.from("SAVED").toString("base64") });
    expect((await post("/analyze", { songId: "mine" })).status).toBe(200);
    expect(heard).toBe("SAVED");
  });
  it.each([[undefined], [{ $ne: "" }], [["mine"]]])("refuses a song id that is not text: %j", async (songId) => {
    expect((await post("/analyze", { songId })).status).toBe(400);
  });
});
