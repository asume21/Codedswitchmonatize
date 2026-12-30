/**
 * The four Organism scenes, kept with the account. Mounted at /api/live-scenes.
 * Each slot is saved by itself, so two devices only meet when they change the same one.
 */
import { Router, type Request, type Response } from "express";
import { liveSceneSchema, SCENE_COUNT } from "../../shared/liveScenes";
import type { IStorage } from "../storage";

export function createLiveSceneRoutes(storage: IStorage) {
  const router = Router();

  router.use((req: Request, res: Response, next) => {
    if (!req.userId) return res.status(401).json({ error: "Authentication required" });
    next();
  });

  router.get("/", async (req: Request, res: Response) => {
    try {
      const scenes: unknown[] = Array(SCENE_COUNT).fill(null);
      for (const row of await storage.getLiveScenes(req.userId!)) {
        if (row.slot >= 0 && row.slot < SCENE_COUNT) scenes[row.slot] = row.scene;
      }
      res.json({ scenes });
    } catch (err) {
      console.error("Load scenes error:", err);
      res.status(500).json({ error: "Failed to load scenes" });
    }
  });

  router.put("/:slot", async (req: Request, res: Response) => {
    const scene = liveSceneSchema.safeParse(req.body);
    if (!/^[0-3]$/.test(req.params.slot) || !scene.success) return res.status(400).json({ error: "Invalid scene" });
    try {
      await storage.saveLiveScene(req.userId!, Number(req.params.slot), scene.data);
      res.json({ success: true });
    } catch (err) {
      console.error("Save scene error:", err);
      res.status(500).json({ error: "Failed to save scene" });
    }
  });

  return router;
}
