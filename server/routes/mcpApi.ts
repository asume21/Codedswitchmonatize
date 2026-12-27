/**
 * MCP API Gateway — exposes CodedSwitch's audio-analysis backend as a paid MCP server.
 *
 * Consumers (Claude Desktop, Cursor, the `webear` MCP entry in .mcp.json, the
 * music-theory-mcp plugin, etc.) authenticate with a bearer token and call
 * tools like `analyze_audio` / `describe_audio`. Each call deducts credits
 * from the owning user's balance (see WEBEAR_CREDIT_COSTS below).
 *
 * Two API-key prefixes share the same `webear_api_keys` table:
 *   - `wbr_…` — issued from /developer (webear UI), used by the webear MCP
 *   - `csk_…` — general CodedSwitch keys used by other MCP products
 * Both currently resolve through `storage.getWebearKeyByValue()`. If/when csk_
 * keys move to their own table, split the lookup in `/validate-key` below.
 *
 * Keys are revoked by re-generating from /developer — old keys 401 immediately.
 */

import { Router, Request, Response } from 'express';
import multer from 'multer';
import { analyzePcm } from '../services/mcpAudioAnalysis';
import { decodeAudio } from '../services/audioDecode';
import { describeAudio } from '../services/audioDescribe';
import type { IStorage } from '../storage';
import { getCreditService } from '../services/credits';

// Credit costs per MCP tool call. `describe` calls a multimodal audio model
// (Gemini free tier, OpenAI fallback), so it costs a touch more.
const WEBEAR_CREDIT_COSTS = {
  analyze: 1,
  describe: 2,
} as const;

export function createMcpApiRoutes(storage: IStorage): Router {
  const router = Router();
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });
  const creditService = getCreditService(storage);

  /**
   * Validate the Bearer token against the webear_api_keys table.
   * Returns the userId on success, or sends a 401/402 response and returns null.
   */
  async function resolveUser(req: Request, res: Response): Promise<string | null> {
    const authHeader = req.headers['authorization'];
    const token = authHeader?.replace('Bearer ', '').trim();

    if (!token || !token.startsWith('wbr_')) {
      res.status(401).json({
        error: 'Missing or invalid API key. Generate one at https://www.codedswitch.com/developer',
      });
      return null;
    }

    const keyRecord = await storage.getWebearKeyByValue(token);
    if (!keyRecord) {
      res.status(401).json({
        error: 'API key not found or revoked. Generate a new one at https://www.codedswitch.com/developer',
      });
      return null;
    }

    return keyRecord.userId;
  }

  // ─── Key validation endpoint (used by music-theory-mcp and other MCP products) ──

  router.post('/validate-key', async (req: Request, res: Response) => {
    const authHeader = req.headers['authorization'];
    const token = authHeader?.replace('Bearer ', '').trim();

    if (!token) {
      return res.status(401).json({ valid: false, error: 'Missing API key' });
    }

    // Accept both wbr_ (webear) and csk_ (codedswitch general) prefixes
    const keyRecord = token.startsWith('wbr_')
      ? await storage.getWebearKeyByValue(token)
      : await storage.getWebearKeyByValue(token); // same table for now, csk_ keys stored alongside

    if (!keyRecord) {
      return res.status(401).json({ valid: false, error: 'Invalid API key' });
    }

    const userId = keyRecord.userId;
    const balance = await creditService.getBalance(userId);
    const product = req.body?.product || 'unknown';

    // Track the validation call (no credit cost, just tracking)
    if (keyRecord) await storage.incrementWebearKeyUsage(keyRecord.id);

    return res.json({
      valid: true,
      tier: balance > 100 ? 'enterprise' : balance > 0 ? 'pro' : 'free',
      callsRemaining: Math.max(0, balance),
      product,
    });
  });

  router.post('/analyze', upload.single('audio'), async (req: Request, res: Response) => {
    const userId = await resolveUser(req, res);
    if (!userId) return;

    if (!req.file) {
      return res.status(400).json({ error: 'No audio file provided' });
    }

    const cost = WEBEAR_CREDIT_COSTS.analyze;
    const hasCredits = await creditService.hasCredits(userId, cost);
    if (!hasCredits) {
      const balance = await creditService.getBalance(userId);
      return res.status(402).json({
        error: `Insufficient credits. Need ${cost}, have ${balance}. Buy more at https://www.codedswitch.com/buy-credits`,
        creditsNeeded: cost,
        creditsAvailable: balance,
      });
    }

    try {
      const decoded = await decodeAudio(req.file.buffer);
      const report = await analyzePcm(decoded.samples, decoded.sampleRate, decoded.facts);

      // Deduct credits + track usage
      await creditService.deductCredits(userId, cost, 'webear analyze_audio', { tool: 'analyze_audio' });
      const keyRecord = await storage.getWebearKeyByValue(
        req.headers['authorization']!.replace('Bearer ', '').trim()
      );
      if (keyRecord) await storage.incrementWebearKeyUsage(keyRecord.id);

      res.json({ report });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/describe', upload.single('audio'), async (req: Request, res: Response) => {
    const userId = await resolveUser(req, res);
    if (!userId) return;

    if (!req.file) {
      return res.status(400).json({ error: 'No audio file provided' });
    }

    const cost = WEBEAR_CREDIT_COSTS.describe;
    const hasCredits = await creditService.hasCredits(userId, cost);
    if (!hasCredits) {
      const balance = await creditService.getBalance(userId);
      return res.status(402).json({
        error: `Insufficient credits. Need ${cost}, have ${balance}. Buy more at https://www.codedswitch.com/buy-credits`,
        creditsNeeded: cost,
        creditsAvailable: balance,
      });
    }

    try {
      // True audio listening via the Gemini-first provider chain (free tier),
      // OpenAI fallback. See services/audioDescribe.ts.
      const description = await describeAudio(req.file.buffer);

      // Deduct credits + track usage
      await creditService.deductCredits(userId, cost, 'webear describe_audio', { tool: 'describe_audio' });
      const keyRecord = await storage.getWebearKeyByValue(
        req.headers['authorization']!.replace('Bearer ', '').trim()
      );
      if (keyRecord) await storage.incrementWebearKeyUsage(keyRecord.id);

      res.json({ description });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  return router;
}
