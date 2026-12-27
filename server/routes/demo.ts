import { Router, Request, Response } from 'express';
import multer from 'multer';
import { analyzePcm } from '../services/mcpAudioAnalysis';
import { decodeAudio } from '../services/audioDecode';
import { describeAudio } from '../services/audioDescribe';
import { demoPercieveLimiter } from '../middleware/rateLimiting';

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });

// POST /api/demo/perceive
// Public — no credits. Rate-limited: 5 req/hour per IP.
// Signal analysis is always returned. AI description (Gemini) only for logged-in users —
// this gates the "wow" feature behind signup without breaking the demo experience.
router.post('/perceive', demoPercieveLimiter, upload.single('audio'), async (req: Request, res: Response) => {
  try {
    const file = req.file;
    if (!file) return res.status(400).json({ error: 'No audio file provided.' });

    const buf = file.buffer;

    // Signal analysis — always free
    const decoded = await decodeAudio(buf);
    const report = await analyzePcm(decoded.samples, decoded.sampleRate, decoded.facts);

    // AI description — only for authenticated users (Gemini costs money per call)
    const isLoggedIn = !!req.userId;
    let description: string | null = null;
    let descriptionGated = false;

    if (isLoggedIn) {
      try {
        description = await describeAudio(buf, undefined, { paidFallback: false });
      } catch {
        description = null;
      }
    } else {
      descriptionGated = true;  // tell the client WHY description is null
    }

    const bands = report.bandEnergy;
    res.json({
      bpm:          report.estimatedBpm ? Math.round(report.estimatedBpm) : null,
      key:          report.estimatedKey,
      loudnessLufs: report.loudnessLufs,
      rmsDb:        report.rmsDb,
      peakDb:       report.peakDb,
      dynamicRange: report.dynamicRangeDb,
      clipping: {
        percent: report.clippingPercent,
        count:   report.clippedSampleCount,
      },
      spectralCentroidHz: report.spectralCentroidHz ?? null,
      bands: {
        sub:    bands.sub,
        bass:   bands.bass,
        lowMid: bands.lowMid,
        mid:    bands.highMid,
        high:   bands.high,
      },
      description,
      descriptionGated,  // true = user needs to sign up to unlock
      durationSec: Math.round(decoded.samples.length / decoded.sampleRate),
    });
  } catch (err: any) {
    console.error('[demo/perceive]', err);
    res.status(422).json({ error: err?.message ?? 'Analysis failed.' });
  }
});

export default router;
