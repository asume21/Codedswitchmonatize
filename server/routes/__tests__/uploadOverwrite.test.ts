import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import express from "express";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";

/** Shared songs have public addresses, so an upload address must be write-once. */
let server: any, base: string, dir: string;

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "uploads-"));
  // Not the env var: the test setup may have loaded the real folder already.
  vi.doMock("../common", async (real) => ({ ...(await real<object>()), LOCAL_OBJECTS_DIR: dir }));
  const { createFileServingRoutes } = await import("../fileServing");
  const app = express();
  app.use(express.json()); // as in index.prod.ts: a JSON body arrives here already parsed
  app.use(createFileServingRoutes());
  server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/internal/uploads/`;
});
afterAll(() => {
  server?.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const put = (key: string, body: string) =>
  fetch(base + encodeURIComponent(key), { method: "PUT", body, headers: { "content-type": "audio/wav" } });

describe("PUT /api/internal/uploads", () => {
  it("stores a new upload and refuses to replace it", async () => {
    const key = "songs/1700000000000-abcdef12.wav";
    expect((await put(key, "mine")).status).toBe(200);
    expect((await put(key, "theirs")).status).toBe(409);
    expect(fs.readFileSync(path.join(dir, key), "utf8")).toBe("mine");
  });
  it.each([["{}", "application/json"], ["", "audio/wav"], ["", "application/json"]])(
    "a body that is not audio (%j, %s) is refused and leaves the existing song alone", async (body, type) => {
      const key = "songs/1700000000001-abcdef12.wav";
      const file = path.join(dir, key);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, "mine");
      const res = await fetch(base + encodeURIComponent(key), { method: "PUT", body, headers: { "content-type": type } });
      expect(res.status).toBe(400);
      expect(fs.readFileSync(file, "utf8")).toBe("mine");
    });
  it.each(["masters/song.wav", "songs/evil.html", "voices/outputs/a.wav", "../../x.wav"])("refuses %s", async (key) => {
    expect((await put(key, "x")).status).toBe(403);
  });
});
