import { beforeEach, describe, expect, it, vi } from "vitest";
import express, { type NextFunction, type Request, type Response } from "express";
import type { AddressInfo } from "node:net";

const sessions = vi.hoisted(() => ({ save: vi.fn(), listByUser: vi.fn(), getById: vi.fn() }));
const profiles = vi.hoisted(() => ({ getProfile: vi.fn(), recompute: vi.fn() }));
vi.mock("../../src/organism/sessionService", () => ({ sessionService: sessions }));
vi.mock("../../src/organism/profileService", () => ({ profileService: profiles }));
vi.mock("../../services/grok", () => ({ makeAICall: vi.fn() }));
vi.mock("../../services/localAI", () => ({ localAI: {} }));

import { sessionRouter } from "../../src/organism/sessionRouter";
import { profileRouter } from "../../src/organism/profileRouter";

async function call(userId: string | null, method: string, path: string, body?: unknown) {
  const app = express();
  app.use(express.json());
  app.use((req: Request, _res: Response, next: NextFunction) => {
    if (userId) (req as any).userId = userId;
    next();
  });
  app.use("/sessions", sessionRouter);
  app.use("/profile", profileRouter);
  const server = await new Promise<any>((r) => { const s = app.listen(0, () => r(s)); });
  try {
    const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`, {
      method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body),
    });
    return res.status;
  } finally {
    server.close();
  }
}

const everything = () => [...Object.values(sessions), ...Object.values(profiles)];

describe("Organism sessions and profiles belong to one person", () => {
  beforeEach(() => {
    everything().forEach((f) => f.mockReset());
    sessions.save.mockResolvedValue({ id: "1", sessionId: "s1" });
    sessions.listByUser.mockResolvedValue([]);
    profiles.getProfile.mockResolvedValue({ userId: "alice" });
  });

  it.each([
    ["GET", "/sessions/alice"],
    ["GET", "/sessions/alice/s1"],
    ["GET", "/profile/alice"],
    ["POST", "/profile/alice/recompute"],
    ["GET", "/sessions/bob%27%20OR%20%271%27%3D%271"],
  ])("%s %s is refused to bob and to a guest, before anything is read", async (method, path) => {
    expect(await call("bob", method, path)).toBe(404);
    expect(await call(null, method, path)).toBe(401);
    everything().forEach((f) => expect(f).not.toHaveBeenCalled());
  });

  it("alice still gets her own", async () => {
    expect(await call("alice", "GET", "/sessions/alice")).toBe(200);
    expect(await call("alice", "GET", "/profile/alice")).toBe(200);
  });

  it("a session is saved under whoever is signed in, whatever the body claims", async () => {
    expect(await call("bob", "POST", "/sessions", { sessionId: "s1", userId: "alice" })).toBe(201);
    expect(sessions.save).toHaveBeenCalledWith(expect.objectContaining({ userId: "bob" }));
  });

  it("an id that is already somebody else's session is refused", async () => {
    sessions.save.mockResolvedValue(null);
    expect(await call("bob", "POST", "/sessions", { sessionId: "s1" })).toBe(404);
  });

  it.each([[{ $ne: null }], ["x".repeat(101)], [""], [undefined]])("refuses the session id %j", async (sessionId) => {
    expect(await call("bob", "POST", "/sessions", { sessionId })).toBe(400);
    expect(sessions.save).not.toHaveBeenCalled();
  });
});
