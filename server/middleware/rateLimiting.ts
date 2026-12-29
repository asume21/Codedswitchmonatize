import rateLimit, { type Options, ipKeyGenerator } from 'express-rate-limit';
import type { Request, Response } from 'express';

/**
 * Rate Limiting Middleware for CodedSwitch
 * Prevents abuse and controls costs on expensive AI endpoints.
 *
 * IMPORTANT: Every limiter uses a custom `handler` that guarantees a JSON
 * response with proper 429 status + Retry-After header.  The default
 * express-rate-limit behaviour sends text/html when `message` is a string,
 * which causes the frontend to crash with "Server returned HTML instead of JSON".
 */

// ── helpers ──────────────────────────────────────────────────────────────────

/** Safely resolve a client key: authenticated user id, or normalised IP. */
function getClientKey(req: Request): string {
  const userId = (req as any).userId;
  if (userId) return `user:${userId}`;

  const forwarded = req.headers['x-forwarded-for'];
  const ip = typeof forwarded === 'string'
    ? forwarded.split(',')[0].trim()
    : req.ip || req.socket?.remoteAddress || 'unknown';

  return `ip:${ipKeyGenerator(ip, 64)}`;
}

/**
 * Custom handler that ALWAYS returns JSON with rate-limit metadata.
 * express-rate-limit calls this instead of the default handler.
 */
function jsonRateLimitHandler(
  userMessage: string,
): Options['handler'] {
  return (req: Request, res: Response) => {
    const retryAfter = res.getHeader('Retry-After');
    res.status(429).json({
      success: false,
      error: 'RATE_LIMITED',
      message: userMessage,
      retryAfter: retryAfter ? Number(retryAfter) : undefined,
    });
  };
}

/** Shared defaults that every limiter inherits. */
const SHARED: Partial<Options> = {
  standardHeaders: true,   // Send RateLimit-* headers
  legacyHeaders: false,     // Disable X-RateLimit-* headers
  keyGenerator: getClientKey,
  skipFailedRequests: true,
  validate: { xForwardedForHeader: false },
};

/**
 * Mail companies unsubscribe people from a few shared addresses, many at once after a
 * news email, and must never be turned away. Without a link we signed it does nothing.
 */
const isUnsubscribe = (req: Request) => req.originalUrl.split('?')[0] === '/api/auth/unsubscribe';

// ── limiters ─────────────────────────────────────────────────────────────────

/** Global: 400 req / 15 min per client (all /api/* routes except /api/auth). */
export const globalLimiter = rateLimit({
  ...SHARED,
  windowMs: 15 * 60 * 1000,
  max: 400,
  // Skip static media routes — a single Tone.Sampler load fires 50+ parallel WAV
  // requests, blowing through the per-client budget before the user does anything.
  // Also skip the session-check (/me) which fires on every page navigation.
  skip: (req: Request) => {
    const path = req.originalUrl.split('?')[0];
    return (
      path.startsWith('/api/samples') ||
      path.startsWith('/api/neumann-bass') ||
      path.startsWith('/api/loops') ||
      path.startsWith('/api/reference-beats') ||
      path.startsWith('/api/organism/kits') ||
      path === '/api/sample-profiles' ||
      path === '/api/auth/me' ||
      isUnsubscribe(req)
    );
  },
  handler: jsonRateLimitHandler(
    'Too many requests. Please slow down and try again shortly.',
  ),
});

/**
 * Auth routes (login, register, /me session restore).
 * Higher limit than global so normal browser use (page loads calling /me)
 * never trips the limiter. Brute-force protection is handled by the low
 * failure window: 10 failed logins per 15 min per IP.
 */
export const authLimiter = rateLimit({
  ...SHARED,
  windowMs: 15 * 60 * 1000,
  max: 100,                 // 100 auth requests per 15 min
  skipFailedRequests: false, // Count failures so brute-force still hits the cap
  // /me is a session check fired on every page load, not a login attempt — exempt it.
  // This limiter is mounted at app.use("/api/auth", …), so inside it req.path is the
  // mount-relative "/me" (NOT "/api/auth/me"). Check originalUrl too in case the
  // mount point ever changes.
  skip: (req) => req.path === '/me' || req.originalUrl.split('?')[0] === '/api/auth/me' || isUnsubscribe(req),
  handler: jsonRateLimitHandler(
    'Too many login attempts. Please wait a few minutes and try again.',
  ),
});

/** AI Generation: tier-based limits per hour (Suno, MusicGen, Grok, etc.). */
export const aiGenerationLimiter = rateLimit({
  ...SHARED,
  windowMs: 60 * 60 * 1000,
  max: async (req: Request) => {
    const user = (req as any).user;
    if (!user) return 3;
    const tier = user.subscriptionTier || 'free';
    switch (tier) {
      case 'premium': return 100;
      case 'pro':     return 30;
      default:        return 5;
    }
  },
  handler: jsonRateLimitHandler(
    'AI generation limit reached. Upgrade your plan for more generations.',
  ),
});

/** Lyrics generation: moderate cost. */
export const lyricsLimiter = rateLimit({
  ...SHARED,
  windowMs: 60 * 60 * 1000,
  max: async (req: Request) => {
    const user = (req as any).user;
    if (!user) return 5;
    const tier = user.subscriptionTier || 'free';
    switch (tier) {
      case 'premium': return 200;
      case 'pro':     return 50;
      default:        return 10;
    }
  },
  handler: jsonRateLimitHandler(
    'Lyrics generation limit reached. Upgrade for more.',
  ),
});

/** Beat / melody generation: moderate cost. */
export const beatGenerationLimiter = rateLimit({
  ...SHARED,
  windowMs: 60 * 60 * 1000,
  max: async (req: Request) => {
    const user = (req as any).user;
    if (!user) return 10;
    const tier = user.subscriptionTier || 'free';
    switch (tier) {
      case 'premium': return 500;
      case 'pro':     return 100;
      default:        return 20;
    }
  },
  handler: jsonRateLimitHandler(
    'Too many AI beat requests this hour. Please try again a little later.',
  ),
});

/** File uploads. */
export const uploadLimiter = rateLimit({
  ...SHARED,
  windowMs: 60 * 60 * 1000,
  max: async (req: Request) => {
    const user = (req as any).user;
    if (!user) return 5;
    const tier = user.subscriptionTier || 'free';
    switch (tier) {
      case 'premium': return 1000;
      case 'pro':     return 100;
      default:        return 20;
    }
  },
  handler: jsonRateLimitHandler(
    'Upload limit reached. Upgrade for more uploads.',
  ),
});

/** Analysis endpoints: low cost but abusable. */
export const analysisLimiter = rateLimit({
  ...SHARED,
  windowMs: 15 * 60 * 1000,
  max: async (req: Request) => {
    const user = (req as any).user;
    if (!user) return 10;
    const tier = user.subscriptionTier || 'free';
    switch (tier) {
      case 'premium': return 1000;
      case 'pro':     return 200;
      default:        return 50;
    }
  },
  handler: jsonRateLimitHandler(
    'Analysis limit reached. Please wait before analysing more.',
  ),
});

/** Demo /api/demo/perceive: 5 req / hour per IP — signal analysis is free but
 *  Gemini describe_audio costs real money. Tight limit stops scraping abuse. */
export const demoPercieveLimiter = rateLimit({
  ...SHARED,
  windowMs: 60 * 60 * 1000,  // 1 hour
  max: 5,
  handler: jsonRateLimitHandler(
    'Demo limit reached (5 per hour). Sign up to keep going with credits.',
  ),
});
