import { beforeEach, describe, expect, it, vi } from "vitest";
import express, { type Request, type Response, type NextFunction } from "express";
import type { AddressInfo } from "node:net";

/** Heavy AI costs credits (owner decision, 2026-12-24): charged once, for audio that exists. */
const h = vi.hoisted(() => ({
  storage: null as any,
  job: { status: "running" } as any,
  submit: vi.fn(async () => "job-1"),
  stems: { success: true, vocals: "/v.wav" } as any,
  packs: [] as any[],
}));
vi.mock("../../services/aceStepService", () => ({
  isWorkerReady: async () => true, submitGeneration: h.submit, pollJob: async () => h.job, generateAndWait: async () => h.job,
}));
vi.mock("../../services/runpodService", () => ({ ensureWorkerReady: async () => {}, jobCompleted: () => {} }));
vi.mock("../../services/stemSeparation", () => ({
  stemSeparationService: { isConfigured: () => true, separateStems: async () => h.stems },
}));
vi.mock("../../services/unifiedMusicService", () => ({ unifiedMusicService: { generateSamplePack: async () => h.packs } }));
vi.mock("../../storage", async (load) => {
  const real = await load<typeof import("../../storage")>();
  h.storage = new real.MemStorage();
  return { ...real, storage: h.storage };
});

const { __resetCreditServiceForTests } = await import("../../services/credits");
const { createAceStepRoutes } = await import("../aceStep");
const { createStemSeparationRoutes } = await import("../stemSeparation");
const { createPackRoutes } = await import("../packs");

let userId: string;
const balance = async (id = userId) => (await h.storage.getUser(id))!.credits;
async function newUser(name: string, credits: number) {
  const { id } = await h.storage.createUser({ email: `${name}-${Math.random()}@test.dev`, username: `${name}-${Math.random()}`, password: "x" } as any);
  await h.storage.updateUser(id, { credits } as any);
  return id as string;
}

async function call(method: string, path: string, body?: unknown) {
  const app = express();
  app.use(express.json());
  app.use((req: Request, _res: Response, next: NextFunction) => { if (userId) (req as any).userId = userId; next(); });
  app.use("/api/ai-music", createAceStepRoutes());
  app.use("/", createStemSeparationRoutes());
  app.use("/api/packs", createPackRoutes(h.storage));
  const server = await new Promise<any>((r) => { const s = app.listen(0, () => r(s)); });
  const { port } = server.address() as AddressInfo;
  const res = await fetch(`http://127.0.0.1:${port}${path}`, {
    method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined,
  });
  server.close();
  return res.status;
}

const render = (body = {}) => call("POST", "/api/ai-music/generate", { prompt: "dark trap", ...body });
let n = 0;

describe("heavy AI credits", () => {
  beforeEach(async () => {
    __resetCreditServiceForTests();
    const id = `job-${++n}`;
    h.submit.mockReset().mockResolvedValue(id);
    h.job = { status: "running" };
    h.stems = { success: true, vocals: "/v.wav" };
    userId = await newUser("a", 40);
  });

  it("charges a background render once, and polling a good one changes nothing", async () => {
    expect(await render()).toBe(200);
    expect(await balance()).toBe(32);
    h.job = { status: "done" };
    await call("GET", `/api/ai-music/job/job-${n}`);
    expect(await balance()).toBe(32);
  });

  it("refunds a failed render exactly once, however often it is polled", async () => {
    await render();
    h.job = { status: "error" };
    await Promise.all([1, 2, 3].map(() => call("GET", `/api/ai-music/job/job-${n}`)));
    await call("GET", `/api/ai-music/job/job-${n}`);
    expect(await balance()).toBe(40);
  });

  it("does not refund someone else's failed job", async () => {
    await render();
    h.job = { status: "error" };
    const owner = userId;
    userId = await newUser("b", 3);
    await call("GET", `/api/ai-music/job/job-${n}`);
    expect(await balance()).toBe(3);
    expect(await balance(owner)).toBe(32);
  });

  it("refuses before the model runs when the balance is short, and without a login", async () => {
    await h.storage.updateUser(userId, { credits: 7 } as any);
    expect(await render()).toBe(402);
    userId = "";
    expect(await render()).toBe(401);
    expect(h.submit).not.toHaveBeenCalled();
  });

  it("bounds the length one flat price can buy", async () => {
    await render({ audioDuration: 999999 });
    expect((h.submit.mock.calls as any)[0][0].audioDuration).toBe(240);
  });

  it("charges stem separation only when stems came back", async () => {
    const split = () => call("POST", "/api/ai/stem-separation", { audioUrl: "/api/x.wav", stemCount: 2 });
    h.stems = { success: false, error: "boom" };
    expect(await split()).toBe(500);
    expect(await balance()).toBe(40);
    h.stems = { success: true, vocals: "/v.wav" };
    expect(await split()).toBe(200);
    expect(await balance()).toBe(21);
  });

  it("charges packs per paid render, not for the local stand-in", async () => {
    h.packs = [{ generator: "musicgen-looper" }, { generator: "local-musicgen" }];
    expect(await call("POST", "/api/packs/generate", { prompt: "soul", count: 2 })).toBe(200);
    expect(await balance()).toBe(35);
  });

  it("packs written as notes stay free at zero credits", async () => {
    await h.storage.updateUser(userId, { credits: 0 } as any);
    expect(await call("POST", "/api/packs/generate", { prompt: "soul", count: 2, provider: "intelligent" })).toBe(200);
  });
});
