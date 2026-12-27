/**
 * WebEar Relay + MCP SSE Server
 *
 * Replaces the local relay server entirely. Handles:
 *   GET  /api/webear/connect          — browser SSE (receives capture commands)
 *   POST /api/webear/blob/:captureId  — browser posts captured audio
 *   GET  /api/webear/mcp/sse          — Claude Code MCP SSE transport
 *   POST /api/webear/mcp/messages     — Claude Code MCP JSON-RPC messages
 */

import { Router, Request, Response } from 'express';
import express from 'express';
import crypto from 'crypto';
import { db } from '../db';
import { sql } from 'drizzle-orm';
import type { IStorage } from '../storage';
import { analyzePcm } from '../services/mcpAudioAnalysis';
import { decodeAudio } from '../services/audioDecode';
import { describeAudio } from '../services/audioDescribe';
import { describeVideo, compareVideos, createPostFromVideo } from '../services/videoDescribe';
import { getCreditService } from '../services/credits';
import { measureGroove } from '../services/rhythm';
import { CaptureStore, Tabs, type CaptureArchive } from '../services/webearCaptures';

// ── Recordings survive a restart ──────────────────────────────────────────────

const audioArchive: CaptureArchive = {
  async save(id, capture) {
    // ISO string, not a Date: drizzle's sql template over postgres-js throws on Dates.
    await db.execute(sql`
      INSERT INTO webear_captures (capture_id, content_type, audio_base64, expires_at, user_id)
      VALUES (${id}, ${capture.contentType}, ${capture.buffer.toString('base64')},
              ${new Date(capture.expiresAt).toISOString()}, ${capture.userId})
      ON CONFLICT (capture_id) DO UPDATE SET
        content_type = EXCLUDED.content_type,
        audio_base64 = EXCLUDED.audio_base64,
        expires_at = EXCLUDED.expires_at
      WHERE webear_captures.user_id IS NOT DISTINCT FROM EXCLUDED.user_id
    `);
  },
  async load(id) {
    const rows = await db.execute(sql`
      SELECT content_type AS "contentType", audio_base64 AS "audio", user_id AS "userId",
             EXTRACT(EPOCH FROM (expires_at - NOW())) * 1000 AS "leftMs"
      FROM webear_captures
      WHERE capture_id = ${id} AND expires_at > NOW()
      LIMIT 1
    `);
    const row = rows[0] as Record<string, unknown> | undefined;
    if (typeof row?.audio !== 'string') return null;
    return {
      buffer: Buffer.from(row.audio, 'base64'),
      contentType: String(row.contentType || 'audio/webm'),
      expiresAt: Date.now() + Number(row.leftMs),
      userId: typeof row.userId === 'string' ? row.userId : null,
    };
  },
};

// ── In-memory stores ──────────────────────────────────────────────────────────

interface McpSession { res: Response; userId: string; rawKey: string; }

interface WebNerveReport {
  captureId: string;
  timestamp: number;
  windowMs: number;
  actualWindowMs: number;
  metrics: {
    totalResources: number;
    apiRequestsCount: number;
    apiRequests: Array<{
      name: string;
      durationMs: number;
      transferSize: number;
      decodedBodySize: number;
      initiatorType: string;
    }>;
    storage: {
      localStorageBytes: number;
      sessionStorageBytes: number;
    };
    connection: {
      effectiveType: string;
      rttMs: number;
      downlinkMb: number;
      saveData: boolean;
    } | null;
  };
}

interface WebShieldReport {
  captureId: string;
  timestamp: number;
  protocol: string;
  origin: string;
  isHttps: boolean;
  security: {
    isFramed: boolean;
    metaCsps: string[];
    readableCookies: string[];
    storageRisks: string[];
  };
}

interface WebLogReport {
  captureId: string;
  timestamp: number;
  durationMs: number;
  logs: Array<{
    type: 'log' | 'warn' | 'error' | 'exception';
    message: string;
    timestamp: number;
  }>;
  stateSnapshot: {
    audioState: string;
    isPlaying: boolean;
    activeBpm: number;
  };
}

interface TelemetryData {
  fps: {
    average: number;
    min: number;
    max: number;
    jitterMs: number;
  };
  memory: {
    supported: boolean;
    usedHeapMb: number;
    totalHeapMb: number;
    limitMb: number;
    heapUsagePercent: number;
  };
  vitals: {
    cumulativeLayoutShift: number;
    firstInputDelayMs: number | null;
  };
  interaction: {
    clicks: number;
    keypresses: number;
    scrolls: number;
  };
  audioState: {
    state: string;
    sampleRate: number;
    latencySeconds: number;
  };
}

const MB = 1024 * 1024;
/** One store and one list of open tabs for each sense. */
const senses = {
  audio:     { captures: new CaptureStore(256 * MB, 64, audioArchive), tabs: new Tabs() },
  video:     { captures: new CaptureStore(256 * MB, 64), tabs: new Tabs() },
  telemetry: { captures: new CaptureStore(32 * MB, 128), tabs: new Tabs() },
  nerve:     { captures: new CaptureStore(32 * MB, 64),  tabs: new Tabs() },
  shield:    { captures: new CaptureStore(32 * MB, 64),  tabs: new Tabs() },
  logs:      { captures: new CaptureStore(64 * MB, 64),  tabs: new Tabs() },
};
type Sense = keyof typeof senses;

const mcpSessions             = new Map<string, McpSession>();    // sessionId → Claude SSE

// ── Commands (the "hands", spec §14) ────────────────────────────────────────────
// Same request/response shape as a capture, but the browser answers with JSON
// instead of a blob. `userId` is stored so a result can only be posted by the
// user who issued the command — a random id alone is not authorization.
interface PendingCommand {
  userId: string;
  resolve: (r: { ok: boolean; data?: unknown; error?: string }) => void;
  timer: ReturnType<typeof setTimeout>;
}
const pendingCommands = new Map<string, PendingCommand>();
const COMMAND_TIMEOUT_MS = 10_000;
const MAX_COMMAND_SOURCE = 2000;       // mirrors client/src/lib/webearCommands.ts
const MAX_COMMAND_RESULT_BYTES = 64 * 1024;

/** Push a whitelisted command to the user's tab and wait for its JSON answer. */
async function sendBrowserCommand(
  userId: string, kind: 'csbl.play' | 'csbl.clear' | 'state.read', payload: Record<string, unknown>,
): Promise<{ ok: boolean; data?: unknown; error?: string }> {
  const browserRes = senses.audio.tabs.get(userId);
  if (!browserRes) {
    return { ok: false, error: 'No browser tab is connected. Open CodedSwitch in a browser while logged in.' };
  }
  const commandId = crypto.randomBytes(8).toString('hex');
  browserRes.write(`event: command\ndata: ${JSON.stringify({ commandId, kind, payload })}\n\n`);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingCommands.delete(commandId);
      resolve({ ok: false, error: `The tab did not answer within ${COMMAND_TIMEOUT_MS / 1000}s. It may be an older build without command support — reload it.` });
    }, COMMAND_TIMEOUT_MS);
    pendingCommands.set(commandId, { userId, resolve, timer });
  });
}
setInterval(() => {
  for (const { captures } of Object.values(senses)) captures.purge();
}, 60_000).unref();
// Expired recordings used to stay in the database for good.
setInterval(() => {
  db.execute(sql`DELETE FROM webear_captures WHERE expires_at < NOW()`).catch(() => {});
}, 10 * 60_000).unref();

// ── Helpers ───────────────────────────────────────────────────────────────────

function mcpText(id: unknown, text: string) {
  return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }] } };
}
function mcpErr(id: unknown, message: string) {
  return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: `Error: ${message}` }], isError: true } };
}

function captureMs(asked: unknown, usual: number, least: number): number {
  const ms = Number(asked ?? usual);
  return Math.min(30000, Math.max(least, Number.isFinite(ms) ? Math.round(ms) : usual));
}

// ── MCP Protocol ──────────────────────────────────────────────────────────────

async function handleMcpMessage(
  msg: any,
  session: McpSession,
  storage: IStorage,
  creditService: ReturnType<typeof getCreditService>,
): Promise<object | null> {
  const { id, method, params } = msg;

  if (method === 'initialize') {
    return {
      jsonrpc: '2.0', id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'webear', version: '1.1.0' },
      },
    };
  }

  if (method === 'notifications/initialized' || method === 'initialized') return null;
  if (method === 'ping') return { jsonrpc: '2.0', id, result: {} };

  if (method === 'tools/list') {
    return {
      jsonrpc: '2.0', id,
      result: {
        tools: [
          {
            name: 'capture_audio',
            description: 'Capture live audio from the browser tab. Free — no credits.',
            inputSchema: {
              type: 'object',
              properties: {
                duration_ms: {
                  type: 'number',
                  description: 'Milliseconds to record (default 3000, max 30000)',
                  minimum: 500,
                  maximum: 30000,
                },
              },
            },
          },
          {
            name: 'analyze_audio',
            description: 'Signal analysis — BPM, loudness, frequency bands, clipping detection. Costs 1 credit.',
            inputSchema: {
              type: 'object',
              properties: { capture_id: { type: 'string', description: 'ID returned by capture_audio' } },
              required: ['capture_id'],
            },
          },
          {
            name: 'describe_audio',
            description: 'AI plain-English description — instruments, genre, mood. Costs 2 credits.',
            inputSchema: {
              type: 'object',
              properties: { capture_id: { type: 'string', description: 'ID returned by capture_audio' } },
              required: ['capture_id'],
            },
          },
          {
            name: 'diff_audio',
            description: 'Compare two audio captures. Reports differences in loudness, peak, dynamic range, clipping, spectral balance, and timing/groove. Costs 1 credit.',
            inputSchema: {
              type: 'object',
              properties: {
                capture_id_a: { type: 'string', description: 'First capture ID (before)' },
                capture_id_b: { type: 'string', description: 'Second capture ID (after) to compare against the first' }
              },
              required: ['capture_id_a', 'capture_id_b'],
            },
          },
          {
            name: 'groove_score',
            description: 'Analyze rhythmic accuracy and groove of an 8-16 bar capture. Measures kick timing accuracy vs grid, reporting average deviation, swing factor, and consistency score. Costs 2 credits.',
            inputSchema: {
              type: 'object',
              properties: {
                capture_id: { type: 'string', description: 'ID returned by capture_audio' },
                bpm: { type: 'number', description: 'Optional BPM of the track. If not specified, it will be automatically estimated.' }
              },
              required: ['capture_id'],
            },
          },
          {
            name: 'capture_and_analyze',
            description: 'Capture live audio from the browser tab and immediately run signal analysis on it. Costs 1 credit.',
            inputSchema: {
              type: 'object',
              properties: {
                duration_ms: {
                  type: 'number',
                  description: 'Milliseconds to record (default 3000, max 30000)',
                  minimum: 500,
                  maximum: 30000,
                },
              },
            },
          },
          {
            name: 'mix_coach',
            description: 'Capture live audio from the browser tab and receive structured mixing coaching feedback (loudness, dynamic punch, low-end mud, clipping, DC offset). Costs 3 credits.',
            inputSchema: {
              type: 'object',
              properties: {
                duration_ms: {
                  type: 'number',
                  description: 'Milliseconds to record (default 5000, max 30000)',
                  minimum: 1000,
                  maximum: 30000,
                },
              },
            },
          },
          {
            name: 'capture_video',
            description: 'Capture live canvas or video stream from the browser tab. Free — no credits.',
            inputSchema: {
              type: 'object',
              properties: {
                duration_ms: {
                  type: 'number',
                  description: 'Milliseconds to record (default 3000, max 30000)',
                  minimum: 500,
                  maximum: 30000,
                },
                selector: {
                  type: 'string',
                  description: 'Optional DOM selector for the canvas or video element. If omitted, captures first canvas/video or screen.',
                },
              },
            },
          },
          {
            name: 'describe_video',
            description: 'AI plain-English visual description — layout, animations, contrast, and visual bugs. Costs 2 credits.',
            inputSchema: {
              type: 'object',
              properties: { capture_id: { type: 'string', description: 'ID returned by capture_video' } },
              required: ['capture_id'],
            },
          },
          {
            name: 'diff_visuals',
            description: 'Compare two visual captures. Reports visual changes, layout modifications, element movements, or design shifts. Costs 2 credits.',
            inputSchema: {
              type: 'object',
              properties: {
                capture_id_a: { type: 'string', description: 'First capture ID (before)' },
                capture_id_b: { type: 'string', description: 'Second capture ID (after) to compare' },
              },
              required: ['capture_id_a', 'capture_id_b'],
            },
          },
          {
            name: 'create_post_from_video',
            description: 'Generate a structured markdown post (devlog, social, bug_report, or marketing) from a captured video. Costs 2 credits.',
            inputSchema: {
              type: 'object',
              properties: {
                capture_id: { type: 'string', description: 'ID returned by capture_video' },
                post_type: {
                  type: 'string',
                  description: 'The target style/destination of the generated post (default: devlog)',
                  enum: ['devlog', 'social', 'bug_report', 'marketing'],
                },
                context: {
                  type: 'string',
                  description: 'Optional additional context or instructions to influence the post contents',
                },
              },
              required: ['capture_id'],
            },
          },
          {
            name: 'capture_telemetry',
            description: 'Capture live performance telemetry and vital stats from the browser. Free — no credits.',
            inputSchema: {
              type: 'object',
              properties: {
                duration_ms: {
                  type: 'number',
                  description: 'Milliseconds to track (default 3000, max 30000)',
                  minimum: 500,
                  maximum: 30000,
                },
              },
            },
          },
          {
            name: 'analyze_telemetry',
            description: 'Analyze telemetry stats — frame rate, JS heap memory usage, layout shifts, audio latency. Costs 1 credit.',
            inputSchema: {
              type: 'object',
              properties: { capture_id: { type: 'string', description: 'ID returned by capture_telemetry' } },
              required: ['capture_id'],
            },
          },
          {
            name: 'capture_nerve',
            description: 'Capture live performance timings of API requests, connection quality indicators, and storage utilization. Free — no credits.',
            inputSchema: {
              type: 'object',
              properties: {
                duration_ms: {
                  type: 'number',
                  description: 'Milliseconds to track (default 3000, max 30000)',
                  minimum: 500,
                  maximum: 30000,
                },
              },
            },
          },
          {
            name: 'analyze_nerve',
            description: 'Analyze API timings, latency problems, network indicators, and local storage consumption. Costs 1 credit.',
            inputSchema: {
              type: 'object',
              properties: { capture_id: { type: 'string', description: 'ID returned by capture_nerve' } },
              required: ['capture_id'],
            },
          },
          {
            name: 'diff_nerve',
            description: 'Compare API timings and latencies between two nerve captures. Reports changes in query speeds and load. Costs 1 credit.',
            inputSchema: {
              type: 'object',
              properties: {
                capture_id_a: { type: 'string', description: 'First capture ID' },
                capture_id_b: { type: 'string', description: 'Second capture ID' },
              },
              required: ['capture_id_a', 'capture_id_b'],
            },
          },
          {
            name: 'capture_shield',
            description: 'Capture browser-side security attributes: cookie scopes, framings, storage exposure, and CSP policies. Free — no credits.',
            inputSchema: {
              type: 'object',
              properties: {},
            },
          },
          {
            name: 'analyze_shield',
            description: 'Analyze captured security profile for CORS wildcarding, unsecure cookies, token leaks, and CSP misses. Costs 1 credit.',
            inputSchema: {
              type: 'object',
              properties: { capture_id: { type: 'string', description: 'ID returned by capture_shield' } },
              required: ['capture_id'],
            },
          },
          {
            name: 'diff_shield',
            description: 'Compare two security captures to trace policy changes or patch validations. Costs 1 credit.',
            inputSchema: {
              type: 'object',
              properties: {
                capture_id_a: { type: 'string', description: 'First capture ID' },
                capture_id_b: { type: 'string', description: 'Second capture ID' },
              },
              required: ['capture_id_a', 'capture_id_b'],
            },
          },
          {
            name: 'capture_logs',
            description: 'Record browser console outputs (logs/warns/errors), exception triggers, and editor status snapshot. Free — no credits.',
            inputSchema: {
              type: 'object',
              properties: {
                duration_ms: {
                  type: 'number',
                  description: 'Milliseconds to record (default 3000, max 30000)',
                  minimum: 500,
                  maximum: 30000,
                },
              },
            },
          },
          {
            name: 'analyze_logs',
            description: 'Review uncaught exceptions, promise rejections, warning patterns, and active editor state snapshot. Costs 1 credit.',
            inputSchema: {
              type: 'object',
              properties: { capture_id: { type: 'string', description: 'ID returned by capture_logs' } },
              required: ['capture_id'],
            },
          },
          {
            name: 'diff_logs',
            description: 'Compare console output logs and editor state mutations between two log captures. Costs 1 credit.',
            inputSchema: {
              type: 'object',
              properties: {
                capture_id_a: { type: 'string', description: 'First capture ID' },
                capture_id_b: { type: 'string', description: 'Second capture ID' },
              },
              required: ['capture_id_a', 'capture_id_b'],
            },
          },
          {
            name: 'play_csbl',
            description:
              'Play a CSBL line on the live CodedSwitch Organism, in the user\'s open tab. CSBL is the CodedSwitch beat language: ' +
              'genre.role("vibe") e.g. trap.hats("2-step"), or with an explicit pattern: trap.hats("2-step") >> "t---t---t---t---". ' +
              'Chords are scale degrees (i, bVI, V7), never chord names. Returns the compile result, or the error with the offending character index. Free.',
            inputSchema: {
              type: 'object',
              properties: { source: { type: 'string', description: 'One CSBL line (max 2000 chars).' } },
              required: ['source'],
            },
          },
          {
            name: 'clear_csbl',
            description: 'Stop the CSBL audition and hand the band back to the Organism\'s own improvisers. Free.',
            inputSchema: { type: 'object', properties: {} },
          },
          {
            name: 'app_state',
            description:
              'Read-only snapshot of the live CodedSwitch tab: audio health (render-thread stalls), per-generator channel levels, ' +
              'CSBL state, WebEar bridge status, current route. Use it to check whether the music is actually playing. Free.',
            inputSchema: { type: 'object', properties: {} },
          },
        ],
      },
    };
  }

  if (method === 'tools/call') {
    const toolName = params?.name as string;
    const args     = params?.arguments ?? {};

    // ── play_csbl / clear_csbl / app_state (spec §14) ────────────────────────
    if (toolName === 'play_csbl' || toolName === 'clear_csbl' || toolName === 'app_state') {
      let kind: 'csbl.play' | 'csbl.clear' | 'state.read';
      let payload: Record<string, unknown> = {};
      if (toolName === 'play_csbl') {
        const source = args.source;
        if (typeof source !== 'string' || source.trim() === '') return mcpErr(id, 'source must be a non-empty string');
        if (source.length > MAX_COMMAND_SOURCE) return mcpErr(id, `source is ${source.length} chars; the limit is ${MAX_COMMAND_SOURCE}`);
        kind = 'csbl.play';
        payload = { source };
      } else {
        kind = toolName === 'clear_csbl' ? 'csbl.clear' : 'state.read';
      }
      const result = await sendBrowserCommand(session.userId, kind, payload);
      if (!result.ok) return mcpErr(id, result.error ?? 'Command failed');
      return mcpText(id, JSON.stringify(result.data, null, 2));
    }

    // ── capture_audio ────────────────────────────────────────────────────────
    if (toolName === 'capture_audio') {
      const durationMs = captureMs(args.duration_ms, 3000, 500);
      const browserRes = senses.audio.tabs.get(session.userId);

      if (!browserRes) {
        return mcpErr(id,
          'No browser tab is connected. Make sure your app is open in a browser and WebEar.init() has been called.');
      }

      let captureId: string;
      try {
        captureId = await senses.audio.captures.request(session.userId, browserRes, { durationMs }, durationMs + 8000);
      } catch (err: any) {
        return mcpErr(id, err.message);
      }

      return mcpText(id,
        `Capture complete.\ncapture_id: ${captureId}\nDuration: ${durationMs}ms\n\n` +
        `Run analyze_audio with capture_id="${captureId}" for signal analysis, ` +
        `or describe_audio with capture_id="${captureId}" for an AI description.`
      );
    }

    // ── analyze_audio ────────────────────────────────────────────────────────
    if (toolName === 'analyze_audio') {
      const captureId = String(args.capture_id ?? '');
      const blob = await senses.audio.captures.get(captureId, session.userId);
      if (!blob) return mcpErr(id, `Capture "${captureId}" not found or expired (5 min TTL). Run capture_audio again.`);

      const balance = await creditService.getBalance(session.userId);
      if (balance < 1) return mcpErr(id, `Insufficient credits (have ${balance}, need 1). Buy more at https://www.codedswitch.com/buy-credits`);

      try {
        const decoded = await decodeAudio(blob.buffer);
        const report  = await analyzePcm(decoded.samples, decoded.sampleRate, decoded.facts);
        await creditService.deductCredits(session.userId, 1, 'webear analyze_audio', { tool: 'analyze_audio' });
        const keyRecord = await storage.getWebearKeyByValue(session.rawKey);
        if (keyRecord) await storage.incrementWebearKeyUsage(keyRecord.id);
        return mcpText(id, JSON.stringify(report, null, 2));
      } catch (err: any) {
        return mcpErr(id, `Analysis failed: ${err.message}`);
      }
    }

    // ── describe_audio ───────────────────────────────────────────────────────
    if (toolName === 'describe_audio') {
      const captureId = String(args.capture_id ?? '');
      const blob = await senses.audio.captures.get(captureId, session.userId);
      if (!blob) return mcpErr(id, `Capture "${captureId}" not found or expired. Run capture_audio again.`);

      const balance = await creditService.getBalance(session.userId);
      if (balance < 2) return mcpErr(id, `Insufficient credits (have ${balance}, need 2). Buy more at https://www.codedswitch.com/buy-credits`);

      try {
        // True audio listening via the Gemini-first provider chain (free tier),
        // OpenAI fallback. See services/audioDescribe.ts.
        const description = await describeAudio(blob.buffer);
        await creditService.deductCredits(session.userId, 2, 'webear describe_audio', { tool: 'describe_audio' });
        const keyRecord = await storage.getWebearKeyByValue(session.rawKey);
        if (keyRecord) await storage.incrementWebearKeyUsage(keyRecord.id);
        return mcpText(id, description);
      } catch (err: any) {
        return mcpErr(id, `Description failed: ${err.message}`);
      }
    }

    // ── diff_audio ───────────────────────────────────────────────────────────
    if (toolName === 'diff_audio') {
      const captureIdA = String(args.capture_id_a ?? '');
      const captureIdB = String(args.capture_id_b ?? '');

      const blobA = await senses.audio.captures.get(captureIdA, session.userId);
      const blobB = await senses.audio.captures.get(captureIdB, session.userId);

      if (!blobA) return mcpErr(id, `Capture A "${captureIdA}" not found or expired. Run capture_audio again.`);
      if (!blobB) return mcpErr(id, `Capture B "${captureIdB}" not found or expired. Run capture_audio again.`);

      const balance = await creditService.getBalance(session.userId);
      if (balance < 1) return mcpErr(id, `Insufficient credits (have ${balance}, need 1). Buy more at https://www.codedswitch.com/buy-credits`);

      try {
        const decodedA = await decodeAudio(blobA.buffer);
        const decodedB = await decodeAudio(blobB.buffer);

        const reportA = await analyzePcm(decodedA.samples, decodedA.sampleRate, decodedA.facts);
        const reportB = await analyzePcm(decodedB.samples, decodedB.sampleRate, decodedB.facts);

        await creditService.deductCredits(session.userId, 1, 'webear diff_audio', { tool: 'diff_audio' });
        const keyRecord = await storage.getWebearKeyByValue(session.rawKey);
        if (keyRecord) await storage.incrementWebearKeyUsage(keyRecord.id);

        const formatDelta = (val: number, unit = '', decimals = 1, showPlus = true) => {
          if (val === 0) return 'no change';
          const sign = showPlus && val > 0 ? '+' : '';
          return `${sign}${val.toFixed(decimals)}${unit}`;
        };

        const formatPercentChange = (oldVal: number, newVal: number, decimals = 1) => {
          if (oldVal === 0) return newVal === 0 ? 'no change' : 'new value';
          const pct = ((newVal - oldVal) / oldVal) * 100;
          return pct === 0 ? 'no change' : `${pct > 0 ? '+' : ''}${pct.toFixed(decimals)}%`;
        };

        const dbDeltaStr = (aDb: number, bDb: number) => {
          if (aDb <= -120 || bDb <= -120) {
            if (aDb === bDb) return 'no change';
            return bDb <= -120 ? '-∞ dB (silenced)' : '+∞ dB (activated)';
          }
          const diff = bDb - aDb;
          return `${diff > 0 ? '+' : ''}${diff.toFixed(1)} dB`;
        };

        const lines: string[] = [];
        lines.push(`### Audio Comparison Report`);
        lines.push(`Comparing **${captureIdA}** (A) vs **${captureIdB}** (B)`);
        lines.push(``);
        lines.push(`| Metric | Capture A | Capture B | Delta |`);
        lines.push(`| :--- | :--- | :--- | :--- |`);
        lines.push(`| **Duration** | ${reportA.durationSeconds.toFixed(2)}s | ${reportB.durationSeconds.toFixed(2)}s | ${formatDelta(reportB.durationSeconds - reportA.durationSeconds, 's', 2)} |`);
        
        const rmsAStr = reportA.rmsDb <= -120 ? '-∞' : reportA.rmsDb.toFixed(1);
        const rmsBStr = reportB.rmsDb <= -120 ? '-∞' : reportB.rmsDb.toFixed(1);
        lines.push(`| **RMS Loudness** | ${rmsAStr} dBFS | ${rmsBStr} dBFS | ${dbDeltaStr(reportA.rmsDb, reportB.rmsDb)} |`);

        const peakAStr = reportA.peakDb <= -120 ? '-∞' : reportA.peakDb.toFixed(1);
        const peakBStr = reportB.peakDb <= -120 ? '-∞' : reportB.peakDb.toFixed(1);
        lines.push(`| **Peak Level** | ${peakAStr} dBFS | ${peakBStr} dBFS | ${dbDeltaStr(reportA.peakDb, reportB.peakDb)} |`);
        lines.push(`| **Dynamic Range** | ${reportA.dynamicRangeDb.toFixed(1)} dB | ${reportB.dynamicRangeDb.toFixed(1)} dB | ${formatDelta(reportB.dynamicRangeDb - reportA.dynamicRangeDb, ' dB', 1)} |`);
        lines.push(`| **Crest Factor** | ${reportA.crestFactor.toFixed(2)} | ${reportB.crestFactor.toFixed(2)} | ${formatDelta(reportB.crestFactor - reportA.crestFactor, '', 2)} |`);
        lines.push(`| **Clipped Samples** | ${reportA.clippedSampleCount} (${reportA.clippingPercent.toFixed(2)}%) | ${reportB.clippedSampleCount} (${reportB.clippingPercent.toFixed(2)}%) | ${formatDelta(reportB.clippedSampleCount - reportA.clippedSampleCount, ' samples', 0)} (${formatDelta(reportB.clippingPercent - reportA.clippingPercent, '%', 2)}) |`);
        lines.push(`| **DC Offset** | ${reportA.dcOffset.toFixed(4)} | ${reportB.dcOffset.toFixed(4)} | ${formatDelta(reportB.dcOffset - reportA.dcOffset, '', 4)} |`);
        lines.push(`| **Spectral Centroid** | ${reportA.spectralCentroidHz.toFixed(0)} Hz | ${reportB.spectralCentroidHz.toFixed(0)} Hz | ${formatDelta(reportB.spectralCentroidHz - reportA.spectralCentroidHz, ' Hz', 0)} (${formatPercentChange(reportA.spectralCentroidHz, reportB.spectralCentroidHz, 1)}) |`);

        lines.push(``);
        lines.push(`#### Frequency Band Energy Distribution`);
        lines.push(`| Band | Capture A | Capture B | Delta (Absolute) |`);
        lines.push(`| :--- | :--- | :--- | :--- |`);
        
        const bands: Array<{ name: string, key: keyof typeof reportA.bandEnergy }> = [
          { name: 'Sub (20-80 Hz)', key: 'sub' },
          { name: 'Bass (80-250 Hz)', key: 'bass' },
          { name: 'Low-Mid (250-2000 Hz)', key: 'lowMid' },
          { name: 'High-Mid (2000-6000 Hz)', key: 'highMid' },
          { name: 'High (6000-20000 Hz)', key: 'high' }
        ];

        for (const band of bands) {
          const valA = reportA.bandEnergy[band.key] * 100;
          const valB = reportB.bandEnergy[band.key] * 100;
          lines.push(`| ${band.name} | ${valA.toFixed(1)}% | ${valB.toFixed(1)}% | ${formatDelta(valB - valA, '%', 1)} |`);
        }

        lines.push(``);
        lines.push(`#### Rhythm & Timing`);
        
        const bpmA = reportA.estimatedBpm ? `${reportA.estimatedBpm} BPM` : 'N/A';
        const bpmB = reportB.estimatedBpm ? `${reportB.estimatedBpm} BPM` : 'N/A';
        const bpmDelta = (reportA.estimatedBpm && reportB.estimatedBpm) 
          ? formatDelta(reportB.estimatedBpm - reportA.estimatedBpm, ' BPM', 0) 
          : 'N/A';
        
        lines.push(`- **Estimated Tempo:** ${bpmA} → ${bpmB} (${bpmDelta})`);
        lines.push(`- **Onset Count:** ${reportA.onsetCount} → ${reportB.onsetCount} (${formatDelta(reportB.onsetCount - reportA.onsetCount, ' onsets', 0)})`);
        
        const jitterA = reportA.onsetCount >= 2 ? `${reportA.onsetTimingStdDevMs.toFixed(1)} ms` : 'N/A';
        const jitterB = reportB.onsetCount >= 2 ? `${reportB.onsetTimingStdDevMs.toFixed(1)} ms` : 'N/A';
        const jitterDelta = (reportA.onsetCount >= 2 && reportB.onsetCount >= 2)
          ? formatDelta(reportB.onsetTimingStdDevMs - reportA.onsetTimingStdDevMs, ' ms', 1)
          : 'N/A';
        lines.push(`- **Timing Jitter:** ${jitterA} → ${jitterB} (${jitterDelta})`);

        lines.push(``);
        lines.push(`#### Diagnostic & Audio Character Changes`);
        
        if (reportA.isSilent !== reportB.isSilent) {
          lines.push(`- **Silence Status:** Changed from ${reportA.isSilent ? 'Silent' : 'Active'} to ${reportB.isSilent ? 'Silent' : 'Active'}.`);
        }
        
        if (reportA.hasClipping !== reportB.hasClipping) {
          lines.push(`- **Clipping Status:** ${reportB.hasClipping ? '⚠ Headroom exceeded — clipping has started.' : '✓ Clipping resolved.'}`);
        } else if (reportB.hasClipping && reportB.clippingPercent !== reportA.clippingPercent) {
          const clipDiff = reportB.clippingPercent - reportA.clippingPercent;
          lines.push(`- **Clipping Severity:** ${clipDiff > 0 ? `⚠ Increased clipping by ${clipDiff.toFixed(2)}%` : `✓ Reduced clipping by ${Math.abs(clipDiff).toFixed(2)}%`}`);
        }

        if (reportA.hasDcOffset !== reportB.hasDcOffset) {
          lines.push(`- **DC Offset Status:** ${reportB.hasDcOffset ? '⚠ DC Offset detected (> 0.01).' : '✓ DC Offset resolved.'}`);
        }

        const toneCategory = (centroid: number) => {
          if (centroid < 800) return 'Very Dark';
          if (centroid < 2000) return 'Warm';
          if (centroid < 4000) return 'Balanced';
          return 'Bright/Harsh';
        };
        const catA = toneCategory(reportA.spectralCentroidHz);
        const catB = toneCategory(reportB.spectralCentroidHz);
        if (catA !== catB) {
          lines.push(`- **Tonal Balance:** Shifted from **${catA}** to **${catB}**.`);
        }

        const jitterCategory = (jitter: number) => {
          if (jitter < 5) return 'Very Tight';
          if (jitter < 15) return 'Acceptable';
          return 'Loose/Erratic';
        };
        if (reportA.onsetCount >= 2 && reportB.onsetCount >= 2) {
          const jitCatA = jitterCategory(reportA.onsetTimingStdDevMs);
          const jitCatB = jitterCategory(reportB.onsetTimingStdDevMs);
          if (jitCatA !== jitCatB) {
            lines.push(`- **Timing Quality:** Shifted from **${jitCatA}** to **${jitCatB}**.`);
          }
        }

        lines.push(``);
        lines.push(`#### Plain English Summaries`);
        lines.push(`* **A:** *${reportA.summary}*`);
        lines.push(`* **B:** *${reportB.summary}*`);

        return mcpText(id, lines.join('\n'));
      } catch (err: any) {
        return mcpErr(id, `Diff failed: ${err.message}`);
      }
    }

    // ── groove_score ─────────────────────────────────────────────────────────
    if (toolName === 'groove_score') {
      const captureId = String(args.capture_id ?? '');
      const asked = Number(args.bpm);
      if (args.bpm !== undefined && !(asked >= 40 && asked <= 300)) return mcpErr(id, 'bpm must be between 40 and 300');

      const blob = await senses.audio.captures.get(captureId, session.userId);
      if (!blob) return mcpErr(id, `Capture "${captureId}" not found or expired. Run capture_audio again.`);

      const balance = await creditService.getBalance(session.userId);
      if (balance < 2) return mcpErr(id, `Insufficient credits (have ${balance}, need 2). Buy more at https://www.codedswitch.com/buy-credits`);

      try {
        const decoded = await decodeAudio(blob.buffer);
        const report = await analyzePcm(decoded.samples, decoded.sampleRate, decoded.facts);
        const kicks = report.kickTimesMs;
        const targetBpm = asked || report.estimatedBpm;
        if (!targetBpm || kicks.length < 4) {
          return mcpErr(id, `There is not enough beat to score: ${kicks.length} kick hits${targetBpm ? '' : ' and no clear tempo'}. ` +
            'Record 8 seconds or more with the drums playing, or give the bpm. You were not charged.');
        }

        await creditService.deductCredits(session.userId, 2, 'webear groove_score', { tool: 'groove_score' });
        const keyRecord = await storage.getWebearKeyByValue(session.rawKey);
        if (keyRecord) await storage.incrementWebearKeyUsage(keyRecord.id);

        const groove = measureGroove(kicks, targetBpm);
        const { consistency, swingPercent } = groove;
        // Judged on jitter: swing is played on purpose.
        const timingRating =
          groove.jitterMs < 6 ? 'In the Pocket (Super Tight)' :
          groove.jitterMs < 12 ? 'Human Groove' :
          groove.jitterMs < 20 ? 'Loose / Laidback' : 'Unsteady';

        const lines: string[] = [];
        lines.push(`### Groove Score & Timing Report`);
        lines.push(`Analyzed capture **${captureId}** using kick drum transient detection.`);
        lines.push(``);
        lines.push(`- **Tempo Reference:** ${groove.bpm.toFixed(1)} BPM`);
        lines.push(`- **Kick Drum Hits Detected:** ${kicks.length}`);
        lines.push(`- **Rhythmic Grid Resolution:** 1/16 Note (${groove.stepMs.toFixed(1)} ms intervals)`);
        lines.push(``);
        lines.push(`#### Groove Metrics`);
        lines.push(`- **Groove Rating:** **${timingRating}**`);
        lines.push(`- **Average Deviation:** ${groove.meanOffMs.toFixed(1)} ms`);
        lines.push(`- **Timing Jitter (StdDev):** ${groove.jitterMs.toFixed(1)} ms`);
        lines.push(`- **Tightness Consistency Score:** **${consistency}%**`);
        lines.push(`- **Estimated Swing Factor:** ${swingPercent === null ? 'no kicks between the eighths, so none to measure' : `**${swingPercent.toFixed(1)}%** ${swingPercent > 53 ? '(Swung)' : '(Straight/Even)'}`}`);
        lines.push(``);
        
        // Show hit-by-hit details (first 10 hits)
        lines.push(`#### Hit-by-Hit Alignment (First 10 hits)`);
        lines.push(`| Hit # | Onset Time | Closest Grid Line | Deviation | Alignment |`);
        lines.push(`| :--- | :--- | :--- | :--- | :--- |`);
        
        groove.hits.slice(0, 10).forEach((hit, i) => {
          const where = hit.offMs < -3 ? '◄ early (rushed)' : hit.offMs > 3 ? 'late (laidback) ►' : '✓ ON TIME';
          lines.push(`| Hit ${i + 1} | ${hit.ms.toFixed(0)} ms | ${hit.gridMs.toFixed(0)} ms (Grid: ${hit.bar}.${hit.beat}.${hit.sixteenth}) | ${hit.offMs > 0 ? '+' : ''}${hit.offMs.toFixed(1)} ms | ${where} |`);
        });
        if (kicks.length > 10) lines.push(`*...and ${kicks.length - 10} more kick hits analyzed.*`);

        lines.push(``);
        lines.push(`#### Production Insight`);
        if (consistency > 85) {
          lines.push(`✓ **Excellent timing consistency.** The beat is locked down and steady. Perfect for driving a high-energy section.`);
        } else if (consistency > 70) {
          lines.push(`✓ **Solid human groove.** The timing exhibits a natural, acceptable variance. It feels alive without sounding sloppy.`);
        } else {
          lines.push(`⚠ **Timing jitter is high.** The deviation between hits is inconsistent. This can cause the groove to feel unsteady or muddy, especially in the low-end. Consider quantizing key elements or adjusting the trigger envelopes.`);
        }

        if (swingPercent !== null && swingPercent > 53 && swingPercent < 64) {
          lines.push(`- **Groove Note:** Light swing detected (${swingPercent.toFixed(1)}%). Adds subtle shuffle/bounce.`);
        } else if (swingPercent !== null && swingPercent >= 64 && swingPercent < 70) {
          lines.push(`- **Groove Note:** Medium/heavy swing detected (${swingPercent.toFixed(1)}%). Classic hip-hop / MPC triplet style shuffle.`);
        } else if (swingPercent !== null && swingPercent >= 70) {
          lines.push(`- **Groove Note:** Extreme swing detected (${swingPercent.toFixed(1)}%). Dotted feel.`);
        }

        return mcpText(id, lines.join('\n'));
      } catch (err: any) {
        return mcpErr(id, `Groove analysis failed: ${err.message}`);
      }
    }

    // ── capture_and_analyze ──────────────────────────────────────────────────
    if (toolName === 'capture_and_analyze') {
      const durationMs = captureMs(args.duration_ms, 3000, 500);
      const browserRes = senses.audio.tabs.get(session.userId);

      if (!browserRes) {
        return mcpErr(id,
          'No browser tab is connected. Make sure your app is open in a browser and WebEar.init() has been called.');
      }

      const balance = await creditService.getBalance(session.userId);
      if (balance < 1) return mcpErr(id, `Insufficient credits (have ${balance}, need 1). Buy more at https://www.codedswitch.com/buy-credits`);

      let captureId: string;
      try {
        captureId = await senses.audio.captures.request(session.userId, browserRes, { durationMs }, durationMs + 8000);
      } catch (err: any) {
        return mcpErr(id, err.message);
      }

      const blob = await senses.audio.captures.get(captureId, session.userId);
      if (!blob) return mcpErr(id, `Captured audio blob lost or failed to write to server cache.`);

      try {
        const decoded = await decodeAudio(blob.buffer);
        const report  = await analyzePcm(decoded.samples, decoded.sampleRate, decoded.facts);
        await creditService.deductCredits(session.userId, 1, 'webear capture_and_analyze', { tool: 'capture_and_analyze' });
        const keyRecord = await storage.getWebearKeyByValue(session.rawKey);
        if (keyRecord) await storage.incrementWebearKeyUsage(keyRecord.id);
        return mcpText(id, JSON.stringify(report, null, 2));
      } catch (err: any) {
        return mcpErr(id, `Analysis failed: ${err.message}`);
      }
    }

    // ── mix_coach ────────────────────────────────────────────────────────────
    if (toolName === 'mix_coach') {
      const durationMs = captureMs(args.duration_ms, 5000, 1000);
      const browserRes = senses.audio.tabs.get(session.userId);

      if (!browserRes) {
        return mcpErr(id,
          'No browser tab is connected. Make sure your app is open in a browser and WebEar.init() has been called.');
      }

      const balance = await creditService.getBalance(session.userId);
      if (balance < 3) return mcpErr(id, `Insufficient credits (have ${balance}, need 3). Buy more at https://www.codedswitch.com/buy-credits`);

      let captureId: string;
      try {
        captureId = await senses.audio.captures.request(session.userId, browserRes, { durationMs }, durationMs + 8000);
      } catch (err: any) {
        return mcpErr(id, err.message);
      }

      const blob = await senses.audio.captures.get(captureId, session.userId);
      if (!blob) return mcpErr(id, `Captured audio blob lost or failed to write to server cache.`);

      try {
        const decoded = await decodeAudio(blob.buffer);
        const report  = await analyzePcm(decoded.samples, decoded.sampleRate, decoded.facts);
        if (report.isSilent) return mcpErr(id, 'The recording is silent, so there is no mix to coach. Press play first. You were not charged.');

        // What measuring cannot say is WHICH instrument is in the way. That
        // takes ears, and ears are what this tool charges for.
        const heard = await describeAudio(
          blob.buffer,
          'You are a mix engineer listening to a short excerpt. Say WHICH instruments ' +
          'are fighting each other and in what frequency range, whether anything is ' +
          'masked or buried, and whether the low end is one instrument or several ' +
          'competing. Name the instruments you actually hear. Be specific and brief — ' +
          'no general mixing advice, only what you can hear in THIS audio.',
        ).catch((err: any) => {
          console.warn('[WebEar] mix_coach could not listen:', err?.message ?? err);
          return null;
        });
        const cost = heard ? 3 : 1;
        await creditService.deductCredits(session.userId, cost, 'webear mix_coach', { tool: 'mix_coach', listened: !!heard });
        const keyRecord = await storage.getWebearKeyByValue(session.rawKey);
        if (keyRecord) await storage.incrementWebearKeyUsage(keyRecord.id);

        // The limits come from finished hip-hop and trap beats: -9 to -13 LUFS,
        // crest 4 to 7, 26-47% low end, 28-44% highs.
        const lines: string[] = [];
        lines.push(`### Virtual Mix Coach Report`);
        lines.push(`Analyzed capture **${captureId}** (${report.durationSeconds.toFixed(1)}s)`);
        lines.push(``);
        lines.push(`#### 1. Loudness & Headroom`);
        const lufs = report.loudnessLufs ?? report.rmsDb;
        const peak = report.truePeakDb ?? report.peakDb;
        lines.push(`- **Streaming loudness:** ${lufs.toFixed(1)} LUFS`);
        lines.push(`- **True peak:** ${peak.toFixed(1)} dBTP`);
        if (lufs > -7) {
          lines.push(`- **Coach Advice:** ⚠ **Louder than it needs to be.** Streaming services turn this down to about -14 LUFS, so the squashing stays and the loudness does not. Ease off the limiter.`);
        } else if (lufs < -18) {
          lines.push(`- **Coach Advice:** **Quiet.** Finished beats sit around -9 to -13 LUFS. Raise the master, with a limiter to catch the peaks.`);
        } else {
          lines.push(`- **Coach Advice:** ✓ **Healthy loudness**, in the range of finished beats.`);
        }

        lines.push(``);
        lines.push(`#### 2. Clipping`);
        if (report.hasClipping) {
          lines.push(`- **Status:** ⚠ **Clipping** (${report.clippingPercent.toFixed(2)}% of the audio is flattened)`);
          lines.push(`- **Coach Advice:** Turn the master down by about ${(Math.max(0, peak) + 1).toFixed(1)} dB, and check that no single channel is clipping before it.`);
        } else if (peak > -1) {
          lines.push(`- **Status:** No clipping here, but the peak is ${peak.toFixed(1)} dBTP. Turning it into an MP3 can push that over. Leave 1 dB.`);
        } else {
          lines.push(`- **Status:** ✓ **Safe headroom** (${(-peak).toFixed(1)} dB).`);
        }

        lines.push(``);
        lines.push(`#### 3. Dynamics & Punch`);
        const crest = report.crestFactor;
        lines.push(`- **Crest Factor:** ${crest.toFixed(1)} (peaks stand ${report.dynamicRangeDb.toFixed(1)} dB over the average)`);
        if (crest > 9) {
          lines.push(`- **Coach Advice:** **Very spiky.** A few hits tower over the rest. Light compression on those tracks pulls the mix together.`);
        } else if (crest < 3) {
          lines.push(`- **Coach Advice:** ⚠ **Squashed.** The drum hits barely rise above everything else. Ease the compressors or the limiter.`);
        } else {
          lines.push(`- **Coach Advice:** ✓ **Good punch.**`);
        }

        lines.push(``);
        lines.push(`#### 4. Tone`);
        const pct = (v: number) => Math.round(v * 100);
        const { sub, bass, lowMid, highMid, high } = report.bandEnergy;
        lines.push(`- **Balance:** Sub ${pct(sub)}% | Bass ${pct(bass)}% | Mid ${pct(lowMid)}% | Hi-Mid ${pct(highMid)}% | Hi ${pct(high)}%`);
        if (sub + bass > 0.55) {
          lines.push(`- **Low end:** ⚠ **Heavy.** It takes up most of the mix. High-pass everything that is not kick or bass around 80-120 Hz.`);
        } else if (sub + bass < 0.18) {
          lines.push(`- **Low end:** **Thin.** Bring up the bass, or add a gentle low shelf around 60-80 Hz.`);
        } else {
          lines.push(`- **Low end:** ✓ **Balanced.**`);
        }
        if (highMid + high > 0.55) {
          lines.push(`- **High end:** ⚠ **Sharp.** Try a small cut from 8 kHz up, or a de-esser between 3 and 6 kHz.`);
        } else if (highMid + high < 0.18) {
          lines.push(`- **High end:** **Dark.** A gentle lift above 10 kHz adds air.`);
        } else {
          lines.push(`- **High end:** ✓ **Clear.**`);
        }
        if (report.phaseCorrelation !== null && report.phaseCorrelation < 0) {
          lines.push(`- **Stereo:** ⚠ **Left and right cancel each other.** Parts will vanish on a phone speaker. Check wideners and doubled tracks.`);
        }

        if (report.hasDcOffset) {
          lines.push(``);
          lines.push(`#### 5. DC Bias / Offset Alert`);
          lines.push(`- **DC Offset Value:** ${report.dcOffset.toFixed(4)}`);
          lines.push(`- **Coach Advice:** ⚠ **DC Offset is present.** This is a sub-audible constant voltage bias. It reduces headroom and can cause pops during playback/edits. Apply a high-pass filter (HPF) at 10-20 Hz on the master bus or on the offending hardware/synth track to resolve it.`);
        }

        lines.push(``);
        lines.push(`#### What it actually sounds like`);
        lines.push(heard?.trim() ?? '_Listening is unavailable right now, so you were charged 1 credit instead of 3._');

        lines.push(``);
        lines.push(`#### Summary Evaluation`);
        lines.push(`*${report.summary}*`);

        return mcpText(id, lines.join('\n'));
      } catch (err: any) {
        return mcpErr(id, `Mix coaching failed: ${err.message}`);
      }
    }

    // ── capture_video ────────────────────────────────────────────────────────
    if (toolName === 'capture_video') {
      const durationMs = captureMs(args.duration_ms, 3000, 500);
      const selector   = args.selector ? String(args.selector) : undefined;
      const browserRes = senses.video.tabs.get(session.userId);

      if (!browserRes) {
        return mcpErr(id,
          'No WebEye browser connection found. Make sure your app is open in a browser and WebEye has connected.');
      }

      let captureId: string;
      try {
        captureId = await senses.video.captures.request(session.userId, browserRes, { durationMs, selector }, durationMs + 8000);
      } catch (err: any) {
        return mcpErr(id, err.message);
      }

      return mcpText(id,
        `Video capture complete.\ncapture_id: ${captureId}\nDuration: ${durationMs}ms\n\n` +
        `Run describe_video with capture_id="${captureId}" for visual AI review, ` +
        `or diff_visuals with capture_id_a/b to compare visual states.`
      );
    }

    // ── describe_video ───────────────────────────────────────────────────────
    if (toolName === 'describe_video') {
      const captureId = String(args.capture_id ?? '');
      const blob = await senses.video.captures.get(captureId, session.userId);
      if (!blob) return mcpErr(id, `Video capture "${captureId}" not found or expired. Run capture_video again.`);

      const balance = await creditService.getBalance(session.userId);
      if (balance < 2) return mcpErr(id, `Insufficient credits (have ${balance}, need 2). Buy more at https://www.codedswitch.com/buy-credits`);

      try {
        const description = await describeVideo(blob.buffer, blob.contentType);
        await creditService.deductCredits(session.userId, 2, 'webeye describe_video', { tool: 'describe_video' });
        const keyRecord = await storage.getWebearKeyByValue(session.rawKey);
        if (keyRecord) await storage.incrementWebearKeyUsage(keyRecord.id);
        return mcpText(id, description);
      } catch (err: any) {
        return mcpErr(id, `Video description failed: ${err.message}`);
      }
    }

    // ── diff_visuals ─────────────────────────────────────────────────────────
    if (toolName === 'diff_visuals') {
      const captureIdA = String(args.capture_id_a ?? '');
      const captureIdB = String(args.capture_id_b ?? '');

      const blobA = await senses.video.captures.get(captureIdA, session.userId);
      const blobB = await senses.video.captures.get(captureIdB, session.userId);

      if (!blobA) return mcpErr(id, `Capture A "${captureIdA}" not found or expired. Run capture_video again.`);
      if (!blobB) return mcpErr(id, `Capture B "${captureIdB}" not found or expired. Run capture_video again.`);

      const balance = await creditService.getBalance(session.userId);
      if (balance < 2) return mcpErr(id, `Insufficient credits (have ${balance}, need 2). Buy more at https://www.codedswitch.com/buy-credits`);

      try {
        const description = await compareVideos(blobA.buffer, blobA.contentType, blobB.buffer, blobB.contentType);
        await creditService.deductCredits(session.userId, 2, 'webeye diff_visuals', { tool: 'diff_visuals' });
        const keyRecord = await storage.getWebearKeyByValue(session.rawKey);
        if (keyRecord) await storage.incrementWebearKeyUsage(keyRecord.id);
        return mcpText(id, `### Visual Comparison Report\n\n${description}`);
      } catch (err: any) {
        return mcpErr(id, `Visual comparison failed: ${err.message}`);
      }
    }

    // ── create_post_from_video ───────────────────────────────────────────────
    if (toolName === 'create_post_from_video') {
      const captureId = String(args.capture_id ?? '');
      const postType = (args.post_type as 'devlog' | 'social' | 'bug_report' | 'marketing') ?? 'devlog';
      const context = args.context ? String(args.context) : undefined;

      const blob = await senses.video.captures.get(captureId, session.userId);
      if (!blob) return mcpErr(id, `Video capture "${captureId}" not found or expired. Run capture_video again.`);

      const balance = await creditService.getBalance(session.userId);
      if (balance < 2) return mcpErr(id, `Insufficient credits (have ${balance}, need 2). Buy more at https://www.codedswitch.com/buy-credits`);

      try {
        const post = await createPostFromVideo(blob.buffer, blob.contentType, postType, context);
        await creditService.deductCredits(session.userId, 2, 'webeye create_post_from_video', { tool: 'create_post_from_video' });
        const keyRecord = await storage.getWebearKeyByValue(session.rawKey);
        if (keyRecord) await storage.incrementWebearKeyUsage(keyRecord.id);
        return mcpText(id, post);
      } catch (err: any) {
        return mcpErr(id, `Post generation failed: ${err.message}`);
      }
    }


    // ── capture_telemetry ────────────────────────────────────────────────────
    if (toolName === 'capture_telemetry') {
      const durationMs = captureMs(args.duration_ms, 3000, 500);
      const browserRes = senses.telemetry.tabs.get(session.userId);

      if (!browserRes) {
        return mcpErr(id,
          'No WebSense browser connection found. Make sure your app is open in a browser and WebSense has connected.');
      }

      let captureId: string;
      try {
        captureId = await senses.telemetry.captures.request(session.userId, browserRes, { durationMs }, durationMs + 8000);
      } catch (err: any) {
        return mcpErr(id, err.message);
      }

      return mcpText(id,
        `Telemetry capture complete.\ncapture_id: ${captureId}\nDuration: ${durationMs}ms\n\n` +
        `Run analyze_telemetry with capture_id="${captureId}" to view system performance metrics.`
      );
    }

    // ── analyze_telemetry ────────────────────────────────────────────────────
    if (toolName === 'analyze_telemetry') {
      const captureId = String(args.capture_id ?? '');
      const blob = await senses.telemetry.captures.get(captureId, session.userId);
      if (!blob) return mcpErr(id, `Telemetry capture "${captureId}" not found or expired. Run capture_telemetry again.`);

      const balance = await creditService.getBalance(session.userId);
      if (balance < 1) return mcpErr(id, `Insufficient credits (have ${balance}, need 1). Buy more at https://www.codedswitch.com/buy-credits`);

      try {
        const data = JSON.parse(blob.buffer.toString('utf-8')) as TelemetryData;
        await creditService.deductCredits(session.userId, 1, 'websense analyze_telemetry', { tool: 'analyze_telemetry' });
        const keyRecord = await storage.getWebearKeyByValue(session.rawKey);
        if (keyRecord) await storage.incrementWebearKeyUsage(keyRecord.id);

        const lines: string[] = [];
        lines.push(`### Performance & Telemetry Report`);
        lines.push(`Capture ID: **${captureId}**`);
        lines.push(``);

        lines.push(`#### 1. Frame Rate (FPS)`);
        lines.push(`- **Average FPS:** ${data.fps.average.toFixed(1)} FPS`);
        lines.push(`- **Minimum FPS:** ${data.fps.min.toFixed(1)} FPS`);
        lines.push(`- **Maximum FPS:** ${data.fps.max.toFixed(1)} FPS`);
        lines.push(`- **Frame Jitter:** ${data.fps.jitterMs.toFixed(2)} ms`);

        if (data.fps.average < 50) {
          lines.push(`- **Status:** ⚠ **Lagging UI.** Average FPS is below 50. The interface may feel sluggish or choppy to the user. Inspect heavy React re-renders or audio visualization logic.`);
        } else if (data.fps.jitterMs > 5.0) {
          lines.push(`- **Status:** ⚠ **Stuttering / Micro-stutters.** Frame jitter is high (${data.fps.jitterMs.toFixed(1)} ms), indicating stuttering animations. Heavy synchronous tasks are blocking the main thread.`);
        } else {
          lines.push(`- **Status:** ✓ **Silky smooth.** Interface rendering is stable at 60 FPS.`);
        }

        lines.push(``);
        lines.push(`#### 2. JS Heap Memory`);
        if (data.memory.supported) {
          lines.push(`- **Used Heap:** ${data.memory.usedHeapMb.toFixed(1)} MB`);
          lines.push(`- **Total Allocated:** ${data.memory.totalHeapMb.toFixed(1)} MB`);
          lines.push(`- **Limit:** ${data.memory.limitMb.toFixed(0)} MB`);
          lines.push(`- **Heap Utilization:** ${data.memory.heapUsagePercent.toFixed(1)}%`);
          
          if (data.memory.heapUsagePercent > 80) {
            lines.push(`- **Status:** ⚠ **High Memory Load.** Heap utilization is above 80%. Risk of out-of-memory crash or garbage collection freezes.`);
          } else {
            lines.push(`- **Status:** ✓ **Healthy memory footprint.**`);
          }
        } else {
          lines.push(`- *Memory tracking not supported by this browser.*`);
        }

        lines.push(``);
        lines.push(`#### 3. UX Web Vitals`);
        lines.push(`- **Cumulative Layout Shift (CLS):** ${data.vitals.cumulativeLayoutShift.toFixed(4)}`);
        const fidStr = data.vitals.firstInputDelayMs !== null ? `${data.vitals.firstInputDelayMs.toFixed(1)} ms` : 'N/A';
        lines.push(`- **First Input Delay (FID):** ${fidStr}`);
        
        if (data.vitals.cumulativeLayoutShift > 0.1) {
          lines.push(`- **Status:** ⚠ **Unstable layout.** CLS is above 0.1. Elements are shifting unexpectedly during rendering. Set explicit dimensions on dynamic panels.`);
        }

        lines.push(``);
        lines.push(`#### 4. Web Audio Engine`);
        lines.push(`- **Context State:** ${data.audioState.state}`);
        lines.push(`- **Sample Rate:** ${data.audioState.sampleRate} Hz`);
        lines.push(`- **Base Latency:** ${(data.audioState.latencySeconds * 1000).toFixed(1)} ms`);

        if (data.audioState.state === 'suspended') {
          lines.push(`- **Status:** ⚠ **Audio Context Suspended.** The audio engine is blocked. Make sure the user interacted with the page (click/gesture) to unlock context.`);
        } else if (data.audioState.state === 'running') {
          lines.push(`- **Status:** ✓ **Audio engine running.**`);
        }

        lines.push(``);
        lines.push(`#### 5. Interaction Load (during window)`);
        lines.push(`- **Clicks:** ${data.interaction.clicks}`);
        lines.push(`- **Keypresses:** ${data.interaction.keypresses}`);
        lines.push(`- **Scroll Events:** ${data.interaction.scrolls}`);

        return mcpText(id, lines.join('\n'));
      } catch (err: any) {
        return mcpErr(id, `Telemetry analysis failed: ${err.message}`);
      }
    }

    // ── diff_telemetry ───────────────────────────────────────────────────────
    if (toolName === 'diff_telemetry') {
      const captureIdA = String(args.capture_id_a ?? '');
      const captureIdB = String(args.capture_id_b ?? '');

      const blobA = await senses.telemetry.captures.get(captureIdA, session.userId);
      const blobB = await senses.telemetry.captures.get(captureIdB, session.userId);

      if (!blobA) return mcpErr(id, `Capture A "${captureIdA}" not found or expired.`);
      if (!blobB) return mcpErr(id, `Capture B "${captureIdB}" not found or expired.`);

      const balance = await creditService.getBalance(session.userId);
      if (balance < 1) return mcpErr(id, `Insufficient credits (have ${balance}, need 1).`);

      try {
        const dataA = JSON.parse(blobA.buffer.toString('utf-8')) as TelemetryData;
        const dataB = JSON.parse(blobB.buffer.toString('utf-8')) as TelemetryData;

        await creditService.deductCredits(session.userId, 1, 'websense diff_telemetry', { tool: 'diff_telemetry' });
        const keyRecord = await storage.getWebearKeyByValue(session.rawKey);
        if (keyRecord) await storage.incrementWebearKeyUsage(keyRecord.id);

        const formatDelta = (val: number, unit = '', decimals = 1, showPlus = true) => {
          if (val === 0) return 'no change';
          const sign = showPlus && val > 0 ? '+' : '';
          return `${sign}${val.toFixed(decimals)}${unit}`;
        };

        const lines: string[] = [];
        lines.push(`### Telemetry Comparison Report`);
        lines.push(`Comparing **${captureIdA}** (A) vs **${captureIdB}** (B)`);
        lines.push(``);
        lines.push(`| Metric | Capture A | Capture B | Delta |`);
        lines.push(`| :--- | :--- | :--- | :--- |`);
        lines.push(`| **Avg FPS** | ${dataA.fps.average.toFixed(1)} FPS | ${dataB.fps.average.toFixed(1)} FPS | ${formatDelta(dataB.fps.average - dataA.fps.average, ' FPS')} |`);
        lines.push(`| **Min FPS** | ${dataA.fps.min.toFixed(1)} FPS | ${dataB.fps.min.toFixed(1)} FPS | ${formatDelta(dataB.fps.min - dataA.fps.min, ' FPS')} |`);
        lines.push(`| **Frame Jitter** | ${dataA.fps.jitterMs.toFixed(2)} ms | ${dataB.fps.jitterMs.toFixed(2)} ms | ${formatDelta(dataB.fps.jitterMs - dataA.fps.jitterMs, ' ms', 2)} |`);
        
        if (dataA.memory.supported && dataB.memory.supported) {
          lines.push(`| **Used JS Heap** | ${dataA.memory.usedHeapMb.toFixed(1)} MB | ${dataB.memory.usedHeapMb.toFixed(1)} MB | ${formatDelta(dataB.memory.usedHeapMb - dataA.memory.usedHeapMb, ' MB')} |`);
          lines.push(`| **Heap Allocation** | ${dataA.memory.totalHeapMb.toFixed(1)} MB | ${dataB.memory.totalHeapMb.toFixed(1)} MB | ${formatDelta(dataB.memory.totalHeapMb - dataA.memory.totalHeapMb, ' MB')} |`);
        }

        lines.push(`| **Layout Shift (CLS)** | ${dataA.vitals.cumulativeLayoutShift.toFixed(4)} | ${dataB.vitals.cumulativeLayoutShift.toFixed(4)} | ${formatDelta(dataB.vitals.cumulativeLayoutShift - dataA.vitals.cumulativeLayoutShift, '', 4)} |`);
        
        lines.push(``);
        lines.push(`#### Diagnostic Changes`);
        const fpsChange = dataB.fps.average - dataA.fps.average;
        if (fpsChange > 3) {
          lines.push(`- **Performance:** ✓ **Significant frame-rate improvement (+${fpsChange.toFixed(1)} FPS).** The optimization has successfully freed up render resources.`);
        } else if (fpsChange < -3) {
          lines.push(`- **Performance:** ⚠ **Performance regression (-${Math.abs(fpsChange).toFixed(1)} FPS).** The recent changes are causing render blocking.`);
        }

        if (dataA.memory.supported && dataB.memory.supported) {
          const memChange = dataB.memory.usedHeapMb - dataA.memory.usedHeapMb;
          if (memChange > 15) {
            lines.push(`- **Memory:** ⚠ **High heap growth (+${memChange.toFixed(1)} MB).** Potential memory leak or excessive cache retention. Review heap allocation patterns.`);
          } else if (memChange < -15) {
            lines.push(`- **Memory:** ✓ **Memory footprint reduced (-${Math.abs(memChange).toFixed(1)} MB).**`);
          }
        }

        return mcpText(id, lines.join('\n'));
      } catch (err: any) {
        return mcpErr(id, `Telemetry diff failed: ${err.message}`);
      }
    }

    // ── capture_nerve ────────────────────────────────────────────────────────
    if (toolName === 'capture_nerve') {
      const durationMs = captureMs(args.duration_ms, 3000, 500);
      const browserRes = senses.nerve.tabs.get(session.userId);

      if (!browserRes) {
        return mcpErr(id,
          'No WebNerve browser connection found. Make sure your app is open in a browser and WebNerve has connected.');
      }

      let captureId: string;
      try {
        captureId = await senses.nerve.captures.request(session.userId, browserRes, { durationMs }, durationMs + 8000);
      } catch (err: any) {
        return mcpErr(id, err.message);
      }

      return mcpText(id,
        `Nerve capture complete.\ncapture_id: ${captureId}\nDuration: ${durationMs}ms\n\n` +
        `Run analyze_nerve with capture_id="${captureId}" to analyze query and latency stats.`
      );
    }

    // ── analyze_nerve ────────────────────────────────────────────────────────
    if (toolName === 'analyze_nerve') {
      const captureId = String(args.capture_id ?? '');
      const blob = await senses.nerve.captures.get(captureId, session.userId);
      if (!blob) return mcpErr(id, `Nerve capture "${captureId}" not found or expired.`);

      const balance = await creditService.getBalance(session.userId);
      if (balance < 1) return mcpErr(id, `Insufficient credits (have ${balance}, need 1).`);

      try {
        const data = JSON.parse(blob.buffer.toString('utf-8')) as WebNerveReport;
        await creditService.deductCredits(session.userId, 1, 'webnerve analyze_nerve', { tool: 'analyze_nerve' });
        const keyRecord = await storage.getWebearKeyByValue(session.rawKey);
        if (keyRecord) await storage.incrementWebearKeyUsage(keyRecord.id);

        const lines: string[] = [];
        lines.push(`### WebNerve Timing & Performance Report`);
        lines.push(`Capture ID: **${captureId}**`);
        lines.push(``);

        lines.push(`#### 1. API Request Latency`);
        lines.push(`- **Total API Requests (in window):** ${data.metrics.apiRequestsCount}`);
        
        let totalMs = 0;
        let slowestRequest = { name: '', durationMs: 0 };
        for (const req of data.metrics.apiRequests) {
          totalMs += req.durationMs;
          if (req.durationMs > slowestRequest.durationMs) {
            slowestRequest = req;
          }
        }
        
        const avgMs = data.metrics.apiRequestsCount > 0 ? (totalMs / data.metrics.apiRequestsCount) : 0;
        lines.push(`- **Average API Latency:** ${avgMs.toFixed(1)} ms`);
        if (data.metrics.apiRequestsCount > 0) {
          lines.push(`- **Slowest Request:** \`${slowestRequest.name.split('?')[0]}\` (${slowestRequest.durationMs.toFixed(1)} ms)`);
        }

        if (avgMs > 250) {
          lines.push(`- **Status:** ⚠ **Slow API queries.** Average API latency is above 250ms. Inspect database query indices or slow Grok API response bounds.`);
        } else {
          lines.push(`- **Status:** ✓ **Fast APIs.** API response timings are within healthy constraints (<250ms).`);
        }

        lines.push(``);
        lines.push(`#### 2. Local Storage Assets`);
        const kbUsed = (data.metrics.storage.localStorageBytes / 1024).toFixed(1);
        const sessionKbUsed = (data.metrics.storage.sessionStorageBytes / 1024).toFixed(1);
        lines.push(`- **LocalStorage Bytes:** ${kbUsed} KB`);
        lines.push(`- **SessionStorage Bytes:** ${sessionKbUsed} KB`);

        if (data.metrics.storage.localStorageBytes > 4 * 1024 * 1024) {
          lines.push(`- **Status:** ⚠ **High LocalStorage Usage.** You are approaching the 5MB browser localStorage maximum. Consider caching waveforms in IndexedDB instead.`);
        } else {
          lines.push(`- **Status:** ✓ **Storage footprint healthy.**`);
        }

        lines.push(``);
        lines.push(`#### 3. Client Network Indicator`);
        if (data.metrics.connection) {
          lines.push(`- **Effective Connection Type:** ${data.metrics.connection.effectiveType}`);
          lines.push(`- **Round-Trip Time (RTT):** ${data.metrics.connection.rttMs} ms`);
          lines.push(`- **Downlink Speed:** ${data.metrics.connection.downlinkMb} Mbps`);
          
          if (data.metrics.connection.effectiveType !== '4g') {
            lines.push(`- **Status:** ⚠ **Slow Connection detected.** User has a ${data.metrics.connection.effectiveType} speed. Reduce large sample file preloads.`);
          } else {
            lines.push(`- **Status:** ✓ **High-bandwidth client connection.**`);
          }
        } else {
          lines.push(`- *Detailed network indicator not supported in this browser.*`);
        }

        return mcpText(id, lines.join('\n'));
      } catch (err: any) {
        return mcpErr(id, `Nerve analysis failed: ${err.message}`);
      }
    }

    // ── diff_nerve ───────────────────────────────────────────────────────────
    if (toolName === 'diff_nerve') {
      const captureIdA = String(args.capture_id_a ?? '');
      const captureIdB = String(args.capture_id_b ?? '');

      const blobA = await senses.nerve.captures.get(captureIdA, session.userId);
      const blobB = await senses.nerve.captures.get(captureIdB, session.userId);

      if (!blobA) return mcpErr(id, `Capture A "${captureIdA}" not found or expired.`);
      if (!blobB) return mcpErr(id, `Capture B "${captureIdB}" not found or expired.`);

      const balance = await creditService.getBalance(session.userId);
      if (balance < 1) return mcpErr(id, `Insufficient credits (have ${balance}, need 1).`);

      try {
        const dataA = JSON.parse(blobA.buffer.toString('utf-8')) as WebNerveReport;
        const dataB = JSON.parse(blobB.buffer.toString('utf-8')) as WebNerveReport;

        await creditService.deductCredits(session.userId, 1, 'webnerve diff_nerve', { tool: 'diff_nerve' });
        const keyRecord = await storage.getWebearKeyByValue(session.rawKey);
        if (keyRecord) await storage.incrementWebearKeyUsage(keyRecord.id);

        let totalMsA = 0;
        for (const req of dataA.metrics.apiRequests) totalMsA += req.durationMs;
        const avgMsA = dataA.metrics.apiRequestsCount > 0 ? (totalMsA / dataA.metrics.apiRequestsCount) : 0;

        let totalMsB = 0;
        for (const req of dataB.metrics.apiRequests) totalMsB += req.durationMs;
        const avgMsB = dataB.metrics.apiRequestsCount > 0 ? (totalMsB / dataB.metrics.apiRequestsCount) : 0;

        const delta = avgMsB - avgMsA;

        const lines: string[] = [];
        lines.push(`### WebNerve Comparison Report`);
        lines.push(`Comparing **${captureIdA}** vs **${captureIdB}**`);
        lines.push(``);
        lines.push(`- **Capture A Avg API Latency:** ${avgMsA.toFixed(1)} ms`);
        lines.push(`- **Capture B Avg API Latency:** ${avgMsB.toFixed(1)} ms`);
        
        const deltaSign = delta > 0 ? '+' : '';
        lines.push(`- **Latency Delta:** ${deltaSign}${delta.toFixed(1)} ms`);

        if (delta < -30) {
          lines.push(`- **Diagnostic:** ✓ **Query times decreased significantly.** WebNerve indicates query optimization success.`);
        } else if (delta > 30) {
          lines.push(`- **Diagnostic:** ⚠ **Latency regression detected.** Average API timings increased by ${delta.toFixed(1)}ms. Verify database locks or Grok concurrency limits.`);
        } else {
          lines.push(`- **Diagnostic:** API latency remained relatively stable.`);
        }

        return mcpText(id, lines.join('\n'));
      } catch (err: any) {
        return mcpErr(id, `Nerve diff failed: ${err.message}`);
      }
    }

    // ── capture_shield ───────────────────────────────────────────────────────
    if (toolName === 'capture_shield') {
      const browserRes = senses.shield.tabs.get(session.userId);

      if (!browserRes) {
        return mcpErr(id,
          'No WebShield browser connection found. Make sure your app is open in a browser and WebShield has connected.');
      }

      let captureId: string;
      try {
        captureId = await senses.shield.captures.request(session.userId, browserRes, {}, 8000);
      } catch (err: any) {
        return mcpErr(id, err.message);
      }

      return mcpText(id,
        `Security capture complete.\ncapture_id: ${captureId}\n\n` +
        `Run analyze_shield with capture_id="${captureId}" to evaluate app security configurations.`
      );
    }

    // ── analyze_shield ───────────────────────────────────────────────────────
    if (toolName === 'analyze_shield') {
      const captureId = String(args.capture_id ?? '');
      const blob = await senses.shield.captures.get(captureId, session.userId);
      if (!blob) return mcpErr(id, `Security capture "${captureId}" not found or expired.`);

      const balance = await creditService.getBalance(session.userId);
      if (balance < 1) return mcpErr(id, `Insufficient credits.`);

      try {
        const data = JSON.parse(blob.buffer.toString('utf-8')) as WebShieldReport;
        await creditService.deductCredits(session.userId, 1, 'webshield analyze_shield', { tool: 'analyze_shield' });
        const keyRecord = await storage.getWebearKeyByValue(session.rawKey);
        if (keyRecord) await storage.incrementWebearKeyUsage(keyRecord.id);

        const lines: string[] = [];
        lines.push(`### WebShield Security Analysis Report`);
        lines.push(`Capture ID: **${captureId}**`);
        lines.push(``);

        // HTTPS Checks
        lines.push(`#### 1. Transport Security (TLS)`);
        lines.push(`- **Protocol:** ${data.protocol}`);
        if (data.isHttps) {
          lines.push(`- **Status:** ✓ **Secure transport.** API and client channels are using SSL/TLS.`);
        } else {
          lines.push(`- **Status:** ⚠ **INSECURE PROTOCOL.** HTTP is active. Tokens and session metadata are susceptible to intercept. Immediately enforce HSTS redirects.`);
        }

        // Cookie HttpOnly visibility
        lines.push(``);
        lines.push(`#### 2. Cookie Protections`);
        lines.push(`- **JS-Readable Cookies:** ${data.security.readableCookies.join(', ') || '*none*'}`);
        const sessionCookie = data.security.readableCookies.find(c => /session|sid|token|jwt/i.test(c));
        if (sessionCookie) {
          lines.push(`- **Status:** ⚠ **EXPOSED SESSION COOKIE.** The cookie \`${sessionCookie}\` is readable via JavaScript. It lacks the \`HttpOnly\` flag. This makes it vulnerable to Cross-Site Scripting (XSS) session theft. Configure session cookies with \`httpOnly: true\`.`);
        } else {
          lines.push(`- **Status:** ✓ **Session cookies hidden.** No readable session tokens found in document.cookie.`);
        }

        // Token Leaks in WebStorage
        lines.push(``);
        lines.push(`#### 3. WebStorage Token Audit`);
        if (data.security.storageRisks.length > 0) {
          lines.push(`- **Risks found:**`);
          for (const risk of data.security.storageRisks) {
            lines.push(`  - ⚠ Sensitive key exposed in client-accessible storage: \`${risk}\``);
          }
          lines.push(`- **Status:** ⚠ **Token Exposure.** Keeping auth tokens in localStorage makes them readable by any script on the origin. If you have an XSS vulnerability, these can be stolen. Consider migrating to secure, HttpOnly cookies for session state.`);
        } else {
          lines.push(`- **Status:** ✓ **No raw auth tokens exposed in localStorage.**`);
        }

        // Clickjacking Frame Checks
        lines.push(``);
        lines.push(`#### 4. Framability & Clickjacking Protection`);
        lines.push(`- **Is Framed currently:** ${data.security.isFramed ? 'Yes' : 'No'}`);
        if (data.security.isFramed) {
          lines.push(`- **Status:** ⚠ **Framed execution.** The site is running within an iframe. Check if Frame Ancestors policy is missing.`);
        } else {
          lines.push(`- **Status:** ✓ **Standard viewport execution.**`);
        }

        // CSP policy Checks
        lines.push(``);
        lines.push(`#### 5. Content Security Policy (CSP)`);
        if (data.security.metaCsps.length > 0) {
          for (const policy of data.security.metaCsps) {
            lines.push(`- **Meta CSP:** \`${policy}\``);
          }
        } else {
          lines.push(`- **Status:** No CSP tag in the page. One sent as a header cannot be seen from here: check the response headers before you worry.`);
        }

        return mcpText(id, lines.join('\n'));
      } catch (err: any) {
        return mcpErr(id, `Security analysis failed: ${err.message}`);
      }
    }

    // ── diff_shield ──────────────────────────────────────────────────────────
    if (toolName === 'diff_shield') {
      const captureIdA = String(args.capture_id_a ?? '');
      const captureIdB = String(args.capture_id_b ?? '');

      const blobA = await senses.shield.captures.get(captureIdA, session.userId);
      const blobB = await senses.shield.captures.get(captureIdB, session.userId);

      if (!blobA) return mcpErr(id, `Capture A not found.`);
      if (!blobB) return mcpErr(id, `Capture B not found.`);

      const balance = await creditService.getBalance(session.userId);
      if (balance < 1) return mcpErr(id, `Insufficient credits.`);

      try {
        const dataA = JSON.parse(blobA.buffer.toString('utf-8')) as WebShieldReport;
        const dataB = JSON.parse(blobB.buffer.toString('utf-8')) as WebShieldReport;

        await creditService.deductCredits(session.userId, 1, 'webshield diff_shield', { tool: 'diff_shield' });
        const keyRecord = await storage.getWebearKeyByValue(session.rawKey);
        if (keyRecord) await storage.incrementWebearKeyUsage(keyRecord.id);

        const lines: string[] = [];
        lines.push(`### WebShield Security Comparison`);
        lines.push(`Comparing **${captureIdA}** vs **${captureIdB}**`);
        lines.push(``);
        
        const risksA = dataA.security.storageRisks.length;
        const risksB = dataB.security.storageRisks.length;
        lines.push(`- **Storage risk keys count:** ${risksA} -> ${risksB}`);
        
        if (risksB < risksA) {
          lines.push(`- **Diagnostic:** ✓ **Storage token exposure cleared.** Sensitive values were scrubbed or migrated out of storage.`);
        }

        const cspA = dataA.security.metaCsps.length > 0;
        const cspB = dataB.security.metaCsps.length > 0;
        if (!cspA && cspB) {
          lines.push(`- **Diagnostic:** ✓ **CSP protection active.** Content Security Policy has been successfully deployed.`);
        }

        return mcpText(id, lines.join('\n'));
      } catch (err: any) {
        return mcpErr(id, `Security diff failed: ${err.message}`);
      }
    }

    // ── capture_logs ─────────────────────────────────────────────────────────
    if (toolName === 'capture_logs') {
      const durationMs = captureMs(args.duration_ms, 3000, 500);
      const browserRes = senses.logs.tabs.get(session.userId);

      if (!browserRes) {
        return mcpErr(id,
          'No WebLog browser connection found. Make sure your app is open in a browser and WebLog has connected.');
      }

      let captureId: string;
      try {
        captureId = await senses.logs.captures.request(session.userId, browserRes, { durationMs }, durationMs + 8000);
      } catch (err: any) {
        return mcpErr(id, err.message);
      }

      return mcpText(id,
        `Log capture complete.\ncapture_id: ${captureId}\nDuration: ${durationMs}ms\n\n` +
        `Run analyze_logs with capture_id="${captureId}" to trace exceptions and view state snapshots.`
      );
    }

    // ── analyze_logs ─────────────────────────────────────────────────────────
    if (toolName === 'analyze_logs') {
      const captureId = String(args.capture_id ?? '');
      const blob = await senses.logs.captures.get(captureId, session.userId);
      if (!blob) return mcpErr(id, `Log capture "${captureId}" not found or expired.`);

      const balance = await creditService.getBalance(session.userId);
      if (balance < 1) return mcpErr(id, `Insufficient credits.`);

      try {
        const data = JSON.parse(blob.buffer.toString('utf-8')) as WebLogReport;
        await creditService.deductCredits(session.userId, 1, 'weblog analyze_logs', { tool: 'analyze_logs' });
        const keyRecord = await storage.getWebearKeyByValue(session.rawKey);
        if (keyRecord) await storage.incrementWebearKeyUsage(keyRecord.id);

        const lines: string[] = [];
        lines.push(`### WebLog Diagnostic & State Report`);
        lines.push(`Capture ID: **${captureId}**`);
        lines.push(``);

        // Captured Logs counts
        const logs = data.logs || [];
        const errors = logs.filter(l => l.type === 'error' || l.type === 'exception');
        const warns = logs.filter(l => l.type === 'warn');

        lines.push(`#### 1. Console Log Overview`);
        lines.push(`- **Total logs captured:** ${logs.length}`);
        lines.push(`- **Uncaught exceptions & errors:** ${errors.length}`);
        lines.push(`- **Warnings:** ${warns.length}`);

        if (errors.length > 0) {
          lines.push(``);
          lines.push(`#### 2. Exception/Error Traces`);
          for (const errLog of errors) {
            lines.push(`- **[${errLog.type.toUpperCase()}]** \`${errLog.message}\``);
          }
          lines.push(``);
          lines.push(`- **Diagnostic:** ⚠ **Active UI/State Exceptions.** The browser main thread triggered critical errors. Inspect stack trace values above.`);
        } else {
          lines.push(`- **Diagnostic:** ✓ **Zero console errors.** No exceptions were thrown during the capture window.`);
        }

        if (warns.length > 0) {
          lines.push(``);
          lines.push(`#### 3. Tonal/Console Warnings`);
          for (const warnLog of warns.slice(0, 5)) {
            lines.push(`- **[WARN]** ${warnLog.message}`);
          }
          if (warns.length > 5) lines.push(`- *...and ${warns.length - 5} more warnings.*`);
        }

        // Active State Dump
        lines.push(``);
        lines.push(`#### 4. Active Editor State Snapshot`);
        lines.push(`- **Audio Engine State:** \`${data.stateSnapshot.audioState}\``);
        lines.push(`- **Transport Playing:** ${data.stateSnapshot.isPlaying ? 'Yes' : 'No'}`);
        lines.push(`- **Active BPM:** ${data.stateSnapshot.activeBpm} BPM`);

        return mcpText(id, lines.join('\n'));
      } catch (err: any) {
        return mcpErr(id, `Log analysis failed: ${err.message}`);
      }
    }

    // ── diff_logs ────────────────────────────────────────────────────────────
    if (toolName === 'diff_logs') {
      const captureIdA = String(args.capture_id_a ?? '');
      const captureIdB = String(args.capture_id_b ?? '');

      const blobA = await senses.logs.captures.get(captureIdA, session.userId);
      const blobB = await senses.logs.captures.get(captureIdB, session.userId);

      if (!blobA) return mcpErr(id, `Capture A not found.`);
      if (!blobB) return mcpErr(id, `Capture B not found.`);

      const balance = await creditService.getBalance(session.userId);
      if (balance < 1) return mcpErr(id, `Insufficient credits.`);

      try {
        const dataA = JSON.parse(blobA.buffer.toString('utf-8')) as WebLogReport;
        const dataB = JSON.parse(blobB.buffer.toString('utf-8')) as WebLogReport;

        await creditService.deductCredits(session.userId, 1, 'weblog diff_logs', { tool: 'diff_logs' });
        const keyRecord = await storage.getWebearKeyByValue(session.rawKey);
        if (keyRecord) await storage.incrementWebearKeyUsage(keyRecord.id);

        const errorsA = (dataA.logs || []).filter(l => l.type === 'error' || l.type === 'exception').length;
        const errorsB = (dataB.logs || []).filter(l => l.type === 'error' || l.type === 'exception').length;

        const lines: string[] = [];
        lines.push(`### WebLog Console Difference Report`);
        lines.push(`Comparing **${captureIdA}** vs **${captureIdB}**`);
        lines.push(``);
        lines.push(`- **Console Errors in A:** ${errorsA}`);
        lines.push(`- **Console Errors in B:** ${errorsB}`);

        if (errorsB === 0 && errorsA > 0) {
          lines.push(`- **Diagnostic:** ✓ **Exceptions cleared.** Errors present in Capture A have been resolved in Capture B.`);
        } else if (errorsB > errorsA) {
          lines.push(`- **Diagnostic:** ⚠ **New exceptions thrown.** Capture B introduced ${errorsB - errorsA} new error trace(s). Inspect code logic changes.`);
        } else {
          lines.push(`- **Diagnostic:** Console error load remains consistent.`);
        }

        return mcpText(id, lines.join('\n'));
      } catch (err: any) {
        return mcpErr(id, `Log comparison failed: ${err.message}`);
      }
    }

    return { jsonrpc: '2.0', id, error: { code: -32601, message: `Unknown tool: ${toolName}` } };
  }

  // Ignore notification-style messages (no id)
  if (!id) return null;
  return { jsonrpc: '2.0', id, error: { code: -32601, message: `Unknown method: ${method}` } };
}

// ── Routes ────────────────────────────────────────────────────────────────────

const isProduction = () => process.env.NODE_ENV === 'production';

async function resolveKey(storage: IStorage, rawKey: string) {
  if (!rawKey.startsWith('wbr_')) return null;
  const keyRecord = await storage.getWebearKeyByValue(rawKey);
  return keyRecord?.isActive ? keyRecord : null;
}

function extractApiKey(req: Request): string {
  const match = req.headers.authorization?.match(/^Bearer\s+(.+)$/i);
  if (match) return match[1].trim();
  return typeof req.query.key === 'string' ? req.query.key.trim() : '';
}

/** The account behind a request: its WebEar key, or whoever is signed in. */
async function senderOf(storage: IStorage, req: Request): Promise<string | null> {
  return (await resolveKey(storage, extractApiKey(req)))?.userId ?? req.userId ?? null;
}

/** What every sense needs: a tab that listens for requests and a place to send captures. */
function createSenseRoutes(storage: IStorage, sense: Sense, usualType: string, limit: string): Router {
  const router = Router();
  const { captures, tabs } = senses[sense];

  // The snippet runs on the developer's own site.
  router.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    if (req.method === 'OPTIONS') return void res.sendStatus(204);
    next();
  });

  router.get('/connect', async (req: Request, res: Response) => {
    const keyRecord = await resolveKey(storage, extractApiKey(req));
    if (!keyRecord) return void res.status(401).json({ error: 'Invalid API key. Generate one at https://www.codedswitch.com/developer' });

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();
    tabs.add(keyRecord.userId, res);
    res.write('event: connected\ndata: {"status":"ready"}\n\n');

    const ping = setInterval(() => res.write(':\n\n'), 20_000);
    req.on('close', () => {
      clearInterval(ping);
      tabs.remove(keyRecord.userId, res);
    });
  });

  // Checked before the body is read, so a stranger cannot fill the memory.
  router.post('/blob/:captureId', async (req: Request, res: Response, next) => {
    const owner = captures.ownerOf(req.params.captureId, await senderOf(storage, req), !isProduction());
    if (owner === false) return void res.status(404).json({ error: 'Unknown capture' });
    res.locals.owner = owner;
    next();
  }, express.raw({ type: '*/*', limit }), async (req: Request, res: Response) => {
    const { captureId } = req.params;
    if (!Buffer.isBuffer(req.body) || !req.body.length) {
      captures.refuse(captureId, null, 'The tab sent an empty capture. Make sure something is playing.');
      return void res.status(400).json({ error: 'The capture is empty' });
    }
    const persisted = await captures.receive(captureId, req.body, req.headers['content-type'] || usualType, res.locals.owner);
    res.json({ ok: true, persisted });
  });

  router.post('/capture-failed/:captureId', express.json({ limit: '4kb' }), async (req: Request, res: Response) => {
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.slice(0, 200) : 'The tab could not capture';
    const known = captures.refuse(req.params.captureId, await senderOf(storage, req), reason);
    res.status(known ? 200 : 404).json({ ok: known });
  });

  return router;
}

export function createWebearRelayRoutes(storage: IStorage): Router {
  const router = createSenseRoutes(storage, 'audio', 'audio/webm', '50mb');
  const creditService = getCreditService(storage);

  // ── 2a. Browser POSTs the JSON answer to a command (spec §14) ───────────────
  // Keyed AND owner-checked: only the user who issued the command may answer it.
  router.post('/command-result/:commandId', express.json({ limit: '128kb' }), async (req: Request, res: Response) => {
    const keyRecord = await resolveKey(storage, extractApiKey(req));
    if (!keyRecord) return void res.status(401).json({ error: 'Invalid API key' });

    const pending = pendingCommands.get(req.params.commandId);
    // Same 404 for "unknown" and "not yours" — don't reveal which ids exist.
    if (!pending || pending.userId !== keyRecord.userId) return void res.status(404).json({ error: 'Unknown command' });

    const body = (req.body ?? {}) as { ok?: unknown; data?: unknown; error?: unknown };
    let answer: { ok: boolean; data?: unknown; error?: string };
    if (body.ok === true) {
      let serialized = 'null';
      let byteLen = Infinity;
      try {
        serialized = JSON.stringify(body.data ?? null) ?? 'null';
        byteLen = Buffer.byteLength(serialized, 'utf8');
      } catch {
        byteLen = Infinity;
      }
      if (byteLen <= MAX_COMMAND_RESULT_BYTES) {
        answer = { ok: true, data: body.data };
      } else {
        answer = { ok: false, error: `Command result exceeds ${MAX_COMMAND_RESULT_BYTES} bytes` };
      }
    } else {
      answer = { ok: false, error: typeof body.error === 'string' ? body.error.slice(0, 500) : 'Command failed' };
    }
    clearTimeout(pending.timer);
    pendingCommands.delete(req.params.commandId);
    pending.resolve(answer);
    res.json({ ok: true });
  });

  // A raw recording, for the local capture scripts only.
  router.get('/blob-raw/:captureId', async (req: Request, res: Response) => {
    const capture = isProduction() ? null : await senses.audio.captures.get(req.params.captureId, await senderOf(storage, req));
    if (!capture) return void res.status(404).send('Not found');
    // Download-only: a capture must never render as a page of ours.
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', 'attachment; filename="capture.webm"');
    res.send(capture.buffer);
  });

  // In-app analysis for the mastering card: free, for your own recording.
  router.get('/analyze-app/:captureId', async (req: Request, res: Response) => {
    const capture = await senses.audio.captures.get(req.params.captureId, await senderOf(storage, req));
    if (!capture) return void res.status(404).json({ error: 'Capture not found or expired (5 min TTL)' });
    try {
      const decoded = await decodeAudio(capture.buffer);
      res.json(await analyzePcm(decoded.samples, decoded.sampleRate, decoded.facts));
    } catch (err: any) {
      res.status(422).json({ error: err.message });
    }
  });

  // Dev-only: shows account ids.
  router.get('/debug-sessions', (_req: Request, res: Response) => {
    if (isProduction()) return void res.status(404).send('Not found');
    res.json({ browserSessions: senses.audio.tabs.users(), mcpSessions: mcpSessions.size });
  });

  // ── 4. MCP SSE transport — Claude Code connects here ─────────────────────
  router.get('/mcp/sse', async (req: Request, res: Response) => {
    const key = extractApiKey(req);
    const keyRecord = await resolveKey(storage, key);
    if (!keyRecord) return void res.status(401).json({ error: 'Invalid API key' });

    const sessionId = crypto.randomBytes(16).toString('hex');

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    mcpSessions.set(sessionId, { res, userId: keyRecord.userId, rawKey: key });

    // Build absolute URL for the messages endpoint
    const proto   = (req.headers['x-forwarded-proto'] as string) || (req.secure ? 'https' : 'http');
    const host    = req.headers['x-forwarded-host'] as string || req.headers.host || 'www.codedswitch.com';
    const msgUrl  = `${proto}://${host}/api/webear/mcp/messages?sessionId=${sessionId}`;

    res.write(`event: endpoint\ndata: ${msgUrl}\n\n`);

    const ping = setInterval(() => res.write(':\n\n'), 20_000);
    req.on('close', () => {
      clearInterval(ping);
      mcpSessions.delete(sessionId);
    });
  });

  router.post('/mcp/messages', express.json(), async (req: Request, res: Response) => {
    const session = mcpSessions.get(String(req.query.sessionId));
    if (!session) return void res.status(404).json({ error: 'MCP session not found or expired. Reconnect via /api/webear/mcp/sse' });

    res.status(202).send(); // Ack immediately; response travels via SSE

    let response: object | null;
    try {
      response = await handleMcpMessage(req.body ?? {}, session, storage, creditService);
    } catch (err: any) {
      // Without an answer the client waits forever.
      console.error('[WebEar] MCP call failed:', err);
      response = mcpErr(req.body?.id ?? null, 'Something went wrong on our side. Try again.');
    }
    if (response !== null) session.res.write(`event: message\ndata: ${JSON.stringify(response)}\n\n`);
  });

  return router;
}

export const createWebeyeRelayRoutes    = (storage: IStorage) => createSenseRoutes(storage, 'video', 'video/webm', '50mb');
export const createWebsenseRelayRoutes  = (storage: IStorage) => createSenseRoutes(storage, 'telemetry', 'application/json', '10mb');
export const createWebnerveRelayRoutes  = (storage: IStorage) => createSenseRoutes(storage, 'nerve', 'application/json', '10mb');
export const createWebshieldRelayRoutes = (storage: IStorage) => createSenseRoutes(storage, 'shield', 'application/json', '10mb');
export const createWeblogRelayRoutes    = (storage: IStorage) => createSenseRoutes(storage, 'logs', 'application/json', '10mb');
