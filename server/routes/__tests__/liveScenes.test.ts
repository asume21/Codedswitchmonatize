import { beforeEach, describe, expect, it } from "vitest";
import express, { type NextFunction, type Request, type Response } from "express";
import type { AddressInfo } from "node:net";
import { MemStorage } from "../../storage";
import { createLiveSceneRoutes } from "../liveScenes";

let storage: MemStorage;

async function call(userId: string | null, method: string, path = "", body?: unknown) {
  const app = express();
  app.use(express.json());
  app.use((req: Request, _res: Response, next: NextFunction) => {
    if (userId) (req as any).userId = userId;
    next();
  });
  app.use("/s", createLiveSceneRoutes(storage));
  const server = await new Promise<any>((r) => { const s = app.listen(0, () => r(s)); });
  const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/s${path}`, {
    method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json();
  server.close();
  return { status: res.status, body: json };
}

const scene = {
  name: "Hook", mode: "heat", style: "metro-boomin", bpm: 142, root: 5, scale: "harmonicMinor",
  swing: 0.1, density: 0.6, noteLengths: { chord: 1, melody: 0.2 }, octaves: { bass: 1, chord: 0, melody: -1, texture: 0 }, mutation: 0.25,
  levels: { drum: 0.8, bass: 0.7, chord: 0.5, melody: 0.6, texture: 0.4 },
  master: 0.8, fx: { reverb: 0.3, delay: 0.2, drive: 0.2, cutoff: 1 },
};

describe("/api/live-scenes", () => {
  beforeEach(() => { storage = new MemStorage(); });

  it("keeps each slot for its owner only, and the last save of a slot wins", async () => {
    await call("alice", "PUT", "/1", scene);
    await call("alice", "PUT", "/1", { ...scene, name: "Hook 2" });
    await call("bob", "PUT", "/0", { ...scene, name: "Bob's" });
    const { body } = await call("alice", "GET");
    expect(body.scenes.map((s: any) => s?.name ?? null)).toEqual([null, "Hook 2", null, null]);
  });

  it("needs an account", async () => {
    expect((await call(null, "GET")).status).toBe(401);
    expect((await call(null, "PUT", "/0", scene)).status).toBe(401);
  });

  it("refuses other slots and hostile values, and drops what it does not know", async () => {
    for (const slot of ["4", "-1", "1.5", "__proto__", "0x1"]) expect((await call("alice", "PUT", `/${slot}`, scene)).status).toBe(400);
    for (const bad of [
      { name: "x".repeat(33) }, { name: "  " }, { style: "<img src=x>" }, { mode: "../heat" },
      { bpm: 9999 }, { master: 40 }, { noteLengths: { chord: 2, melody: 0 } }, { noteLengths: "<img>" }, { noteLength: 9 }, { levels: { drum: 1 } }, { fx: null }, { octaves: { ...scene.octaves, bass: -40 } }, { octaves: { ...scene.octaves, melody: 0.5 } },
    ]) expect((await call("alice", "PUT", "/0", { ...scene, ...bad })).status).toBe(400);
    expect((await call("alice", "PUT", "/0", { ...scene, noteLengths: undefined, noteLength: 1 })).status).toBe(200);
    await call("alice", "PUT", "/0", { ...scene, extra: "x".repeat(5000), levels: { ...scene.levels, evil: 1 } });
    expect((await call("alice", "GET")).body.scenes[0]).toEqual(scene);
  });
});
