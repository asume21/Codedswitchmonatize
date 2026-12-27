import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import http from "node:http";
import type { AddressInfo } from "node:net";

const heard = vi.hoisted(() => ({ listen: vi.fn() }));
vi.mock("../../services/audioDescribe", () => ({ describeAudio: heard.listen }));
vi.mock("../../db", () => ({ db: { execute: vi.fn(async () => []) } }));

import { MemStorage } from "../../storage";
import { createWebearRelayRoutes } from "../webearRelay";
import { CaptureStore, Tabs } from "../../services/webearCaptures";

/** A drum loop at 100 BPM as a WAV file. */
function drums(seconds = 10): Buffer {
  const rate = 22050, n = rate * seconds, b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const t = i % Math.round(rate * 0.6);
    b.writeInt16LE(Math.round(26000 * Math.exp(-t / 1500) * Math.sin(t * 0.017)), 44 + i * 2);
  }
  return b;
}
const silence = () => { const b = drums(3); b.fill(0, 44); return b; };

let storage: MemStorage, server: http.Server, base: string, keyA: string, keyB: string;
const open: http.ClientRequest[] = [];

function sse(path: string, key: string, on: (event: string, data: string) => void) {
  return new Promise<void>((ready) => {
    const req = http.get(`${base}${path}`, { headers: { Authorization: `Bearer ${key}` } }, (res) => {
      let buf = "";
      res.setEncoding("utf8").on("data", (c: string) => {
        buf += c;
        for (let i; (i = buf.indexOf("\n\n")) >= 0; buf = buf.slice(i + 2)) {
          const m = buf.slice(0, i).match(/^event: (.*)\ndata: (.*)$/s);
          if (m) { on(m[1], m[2]); ready(); }
        }
      });
    });
    req.on("error", () => {});
    open.push(req);
  });
}
async function client(key: string) {
  let url = "", next = 1;
  const waiting = new Map<number, (r: any) => void>();
  await sse("/mcp/sse", key, (event, data) => {
    if (event === "endpoint") url = data;
    else { const m = JSON.parse(data); waiting.get(m.id)?.(m.result); }
  });
  return (name: string, args: object = {}) => new Promise<{ isError?: boolean; content: Array<{ text: string }> }>((done) => {
    const id = next++;
    waiting.set(id, done);
    void fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }) });
  });
}
const tab = (key: string, audio: Buffer | string) => sse("/connect", key, (event, data) => {
  if (event !== "capture") return;
  const { captureId } = JSON.parse(data);
  void (typeof audio === "string"
    ? fetch(`${base}/capture-failed/${captureId}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason: audio }) })
    : fetch(`${base}/blob/${captureId}`, { method: "POST", headers: { "Content-Type": "audio/webm" }, body: new Uint8Array(audio) }));
});
const credits = async (id: string) => (await storage.getUser(id))!.credits;
let a: string, b: string;
let people = 0;
// The credit service keeps the first storage it is given.
storage = new MemStorage();

beforeEach(async () => {
  heard.listen.mockReset().mockResolvedValue("A kick drum, alone.");
  const person = async () => {
    const name = `p${people++}`;
    const { id } = await storage.createUser({ username: name, email: `${name}@x.test`, password: "x" } as any);
    await storage.updateUserCredits(id, 20 - (await credits(id)));
    return id;
  };
  a = await person();
  b = await person();
  keyA = (await storage.createWebearKey(a)).key;
  keyB = (await storage.createWebearKey(b)).key;
  const app = express();
  app.use("/", createWebearRelayRoutes(storage));
  server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  // The relay names its message address by the usual path.
  app.post("/api/webear/mcp/messages", (req, res) => res.redirect(307, `/mcp/messages?sessionId=${req.query.sessionId}`));
});
afterEach(async () => {
  vi.unstubAllEnvs();
  open.splice(0).forEach((r) => r.destroy());
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
});

describe("a capture belongs to one account", () => {
  it("nobody else can analyze it, listen to it or fetch it, even with its id", async () => {
    await tab(keyA, drums());
    const mine = await client(keyA), theirs = await client(keyB);
    const id = (await mine("capture_audio")).content[0].text.match(/capture_id: (\S+)/)![1];
    for (const [tool, args] of [["analyze_audio", { capture_id: id }], ["describe_audio", { capture_id: id }], ["groove_score", { capture_id: id }], ["diff_audio", { capture_id_a: id, capture_id_b: id }]] as const) {
      expect((await theirs(tool, args)).isError, tool).toBe(true);
    }
    expect(await credits(b)).toBe(20);
    expect((await fetch(`${base}/analyze-app/${id}`, { headers: { Authorization: `Bearer ${keyB}` } })).status).toBe(404);
    expect((await fetch(`${base}/blob/${id}`, { method: "POST", headers: { Authorization: `Bearer ${keyB}` }, body: "swapped" })).status).toBe(404);
    const report = JSON.parse((await mine("analyze_audio", { capture_id: id })).content[0].text);
    expect(report.estimatedBpm).toBeCloseTo(100, 0);
    expect(await credits(a)).toBe(19);
  });

  it("a stranger cannot upload on the live site", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const send = (id: string, key?: string) => fetch(`${base}/blob/${id}`, { method: "POST", body: "x", headers: key ? { Authorization: `Bearer ${key}` } : {} });
    expect((await send("made-up-capture")).status).toBe(404);
    expect((await send("..%2F..%2Fetc%2Fpasswd", keyA)).status).toBe(404);
    expect((await send("made-up-capture", keyA)).status).toBe(200);
  });
});

describe("credits only for something delivered", () => {
  it("says why the tab could not record, and charges nothing", async () => {
    await tab(keyA, "No sound to record: start the music in the tab first");
    const r = await (await client(keyA))("capture_and_analyze", { duration_ms: "soon" });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("start the music");
    expect(await credits(a)).toBe(20);
  });
  it("charges nothing for a silent mix or a loop with no beat", async () => {
    await tab(keyA, silence());
    const call = await client(keyA);
    expect((await call("mix_coach")).isError).toBe(true);
    const id = (await call("capture_audio")).content[0].text.match(/capture_id: (\S+)/)![1];
    expect((await call("groove_score", { capture_id: id })).isError).toBe(true);
    expect((await call("groove_score", { capture_id: id, bpm: -5 })).isError).toBe(true);
    expect(await credits(a)).toBe(20);
  });
  it("charges the measuring price when nothing could listen", async () => {
    await tab(keyA, drums());
    const call = await client(keyA);
    expect((await call("mix_coach")).content[0].text).toContain("A kick drum, alone.");
    expect(await credits(a)).toBe(17);
    heard.listen.mockRejectedValue(new Error("no key: sk-secret"));
    const text = (await call("mix_coach")).content[0].text;
    expect(text).toContain("charged 1 credit");
    expect(text).not.toContain("sk-secret");
    expect(await credits(a)).toBe(16);
  });
  it("scores a steady beat as steady", async () => {
    await tab(keyA, drums());
    const call = await client(keyA);
    const id = (await call("capture_audio")).content[0].text.match(/capture_id: (\S+)/)![1];
    const text = (await call("groove_score", { capture_id: id })).content[0].text;
    expect(text).toMatch(/Consistency Score:\*\* \*\*(9\d|100)%/);
    expect(text).not.toMatch(/NaN|undefined|Infinity/);
  });
});

describe("the shared store", () => {
  const saved = { buffer: Buffer.from("x"), contentType: "audio/webm", expiresAt: Date.now() + 1e5, userId: "a" };
  it("finds a capture again after a restart, still only for its owner", async () => {
    const store = new CaptureStore(1e6, 5, { save: async () => {}, load: async () => saved });
    expect(await store.get("capture-1", "b")).toBeNull();
    expect((await store.get("capture-1", "a"))?.buffer.toString()).toBe("x");
  });
  it("lets the oldest go when full and forgets expired ones", async () => {
    const store = new CaptureStore(25, 5);
    for (const id of ["capture-1", "capture-2", "capture-3"]) await store.receive(id, Buffer.alloc(10), "x", "a");
    expect(await store.get("capture-1", "a")).toBeNull();
    expect(await store.get("capture-3", "a")).not.toBeNull();
    store.purge(Date.now() + 1e7);
    expect(await store.get("capture-3", "a")).toBeNull();
  });
  it("hands over to the older tab when the newer one closes", () => {
    const tabs = new Tabs(), one = {} as any, two = {} as any;
    tabs.add("a", one); tabs.add("a", two);
    expect(tabs.get("a")).toBe(two);
    tabs.remove("a", two);
    expect(tabs.get("a")).toBe(one);
    tabs.remove("a", one);
    expect(tabs.get("a")).toBeUndefined();
  });
});
