import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import fs from "fs";
import os from "os";
import path from "path";
import type { AddressInfo } from "node:net";

let answer: (url: string, init?: any) => any;
const sent: Array<{ url: string; init?: any }> = [];
vi.mock("node-fetch", () => ({ default: async (url: string, init?: any) => { sent.push({ url, init }); return answer(url, init); } }));
let ownKey: string | null = null;
vi.mock("../../services/userApiKeys", () => ({
  getUserApiKeyService: () => ({ getDecryptedKey: async () => ownKey, resolveKeys: async () => ({}) }),
  isValidService: () => true,
}));
const money = { balance: 100, addCredits: vi.fn(async (_u: string, n: number) => { money.balance += n; }) };
vi.mock("../../services/credits", async (original) => ({
  ...(await original<object>()),
  getCreditService: () => ({
    deductCredits: async (_u: string, n: number) => { money.balance -= n; },
    getBalance: async () => money.balance,
    addCredits: money.addCredits,
  }),
}));
const enqueue = vi.hoisted(() => vi.fn());
vi.mock("../../services/jobQueue", async (original) => ({ ...(await original<object>()), jobQueue: { enqueue, activeCount: 0 } }));

const { createVoiceConvertRoutes } = await import("../voiceConvert");
const { ownerTag } = await import("../../services/platformVoices");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "cs-voice-"));
fs.mkdirSync(path.join(root, "songs"));
fs.writeFileSync(path.join(root, "songs", "mine.mp3"), "x");
const song = "/api/internal/uploads/songs/mine.mp3";
const voices = [
  { voice_id: "stock1", name: "Roger", category: "premade" },
  { voice_id: "mine1", name: "Me", category: "cloned", labels: { cs_owner: ownerTag("me") } },
  { voice_id: "theirs1", name: "Private Person", category: "cloned", labels: { cs_owner: ownerTag("them") } },
  { voice_id: "old1", name: "Unlabelled", category: "cloned" },
];
const ok = (body: unknown) => ({ ok: true, status: 200, statusText: "OK", json: async () => body });

let server: any, base: string, user = "me";
const storage: any = {
  createVoiceConvertJob: vi.fn(), updateVoiceConvertJob: vi.fn(async () => ({})), hasRefundForVoiceJob: async () => false,
};
beforeEach(async () => {
  vi.stubEnv("LOCAL_OBJECTS_DIR", root);
  vi.stubEnv("ELEVENLABS_API_KEY", "site-key");
  vi.stubEnv("REPLICATE_API_TOKEN", "site-token");
  user = "me"; ownKey = null; money.balance = 100; sent.length = 0;
  money.addCredits.mockClear();
  storage.createVoiceConvertJob.mockReset().mockImplementation(async (userId: string, d: object) => ({ id: "job", userId, status: "queued", ...d }));
  enqueue.mockReset().mockResolvedValue(undefined);
  answer = () => ok({ voices });
  const app = express();
  app.use(express.json(), (req, _res, next) => { req.userId = user; next(); });
  app.use(createVoiceConvertRoutes(storage));
  server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(() => { server.close(); vi.unstubAllEnvs(); });

const submit = async (body: object) => {
  const res = await fetch(`${base}/jobs`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ voiceId: "stock1", sourceUrl: song, provider: "elevenlabs", ...body }),
  });
  return { status: res.status, body: (await res.json()) as any };
};

describe("a conversion that cannot work is refused before it costs anything", () => {
  it.each([
    ["a path out of the store", { sourceUrl: "/api/internal/uploads/../../etc/passwd" }, 400],
    ["a broken address", { sourceUrl: "/api/internal/uploads/%zz" }, 400],
    ["another site", { sourceUrl: "http://169.254.169.254/latest/meta-data" }, 400],
    ["a file that is gone", { sourceUrl: "/api/internal/uploads/songs/gone.mp3" }, 404],
    ["somebody else's voice", { voiceId: "theirs1" }, 404],
    ["an unlabelled clone", { voiceId: "old1" }, 404],
    ["a voice that does not exist", { voiceId: "nope" }, 404],
    ["a voice id that is a path", { voiceId: "../voices/x" }, 400],
    ["RVC with a voice it has no model for", { provider: "replicate-rvc" }, 400],
  ])("%s", async (_name, body, status) => {
    const res = await submit(body);
    expect(res.status).toBe(status);
    expect(money.balance).toBe(100);
    expect(storage.createVoiceConvertJob).not.toHaveBeenCalled();
  });
  it("a stock voice and your own clone go through", async () => {
    expect((await submit({})).status).toBe(201);
    expect((await submit({ voiceId: "mine1" })).status).toBe(201);
    expect(money.balance).toBeLessThan(100);
  });
  it("gives the money back when the job cannot be created or started", async () => {
    storage.createVoiceConvertJob.mockRejectedValueOnce(new Error("db password=hunter2"));
    const res = await submit({});
    expect(res.status).toBe(500);
    expect(res.body.message).not.toContain("hunter2");
    expect(money.balance).toBe(100);
    enqueue.mockRejectedValueOnce(new Error("no"));
    await submit({});
    await vi.waitFor(() => expect(money.balance).toBe(100));
    expect(storage.updateVoiceConvertJob).toHaveBeenCalledWith("job", expect.objectContaining({ status: "failed" }));
  });
});

describe("voices on the site's shared account", () => {
  const list = async () => ((await (await fetch(`${base}/my-voices`)).json()) as any).voices;
  it("shows stock voices and your own, never anybody else's", async () => {
    const mine = await list();
    expect(mine.map((v: any) => v.voiceId)).toEqual(["stock1", "mine1"]);
    expect(JSON.stringify(mine)).not.toContain("cs_owner");
  });
  it("shows all of them to someone using their own key", async () => {
    ownKey = "own";
    expect(await list()).toHaveLength(4);
    expect(sent[0].init.headers["xi-api-key"]).toBe("own");
  });
  const clone = async (fields: Record<string, string>) => {
    const form = new FormData();
    Object.entries(fields).forEach(([k, v]) => form.append(k, v));
    form.append("files", new Blob(["x"]), "a.wav");
    return fetch(`${base}/clone-voice`, { method: "POST", body: form });
  };
  it("limits clones, and never answers with ElevenLabs' own 401", async () => {
    answer = (url) => url.endsWith("/add") ? { ok: false, status: 401, statusText: "No", json: async () => ({ detail: { message: "bad key" } }) } : ok({ voices });
    expect((await clone({ name: "Me" })).status).toBe(502);
    expect((await clone({ name: "x".repeat(101) })).status).toBe(400);
    answer = () => ok({ voices: Array(3).fill(voices[1]) });
    expect((await clone({ name: "Me" })).status).toBe(409);
  });
  it("does not tell visitors the address of our own servers", async () => {
    expect(await (await fetch(`${base}/services-health`)).text()).not.toMatch(/"url"/);
  });
});
