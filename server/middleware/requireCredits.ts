/**
 * Credit Requirement Middleware
 * Checks if user has sufficient credits before allowing API access
 */

import type { Request, Response, NextFunction } from 'express';
import { CreditTransactionType, getCreditService } from '../services/credits';
import type { IStorage } from '../storage';

/**
 * Middleware factory to require a specific amount of credits
 * Usage: router.post('/api/endpoint', requireCredits(5), handler)
 */
export function requireCredits(price: number | ((req: Request) => number), storage: IStorage) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const cost = typeof price === 'function' ? price(req) : price;

      // Check if user is authenticated
      if (!req.userId) {
        return res.status(401).json({
          error: 'Authentication required',
          message: 'Please log in to use this feature',
        });
      }

      // Free features still need an account, but never touch the ledger.
      if (cost <= 0) {
        req.creditCost = 0;
        return next();
      }

      const creditService = getCreditService(storage);

      // Check for owner bypass
      let isOwner = req.isOwner || false;
      
      // Check 1: x-owner-key bypass (sets userId to 'owner-user')
      if (req.userId === 'owner-user') {
        isOwner = true;
      } 
      // Check 2: Email match with OWNER_EMAIL env var
      else if (process.env.OWNER_EMAIL) {
        try {
          const user = await storage.getUser(req.userId);
          const ownerEmail = process.env.OWNER_EMAIL.toLowerCase();
          if (user?.email && user.email.toLowerCase() === ownerEmail) {
            isOwner = true;
            console.log(`👑 Owner authenticated: ${user.email}`);
          }
        } catch (e) {
          console.warn('Failed to check owner status:', e);
        }
      }

      // If owner, allow operation without checking credits but still populate credit service
      if (isOwner) {
        req.isOwner = true;
        req.creditCost = 0; // No cost for owner
        req.creditService = creditService;
        req.creditInfinite = true; // Explicit flag to denote unlimited credits
        return next();
      }

      // Check if user has enough credits
      const hasEnoughCredits = await creditService.hasCredits(req.userId, cost);

      if (!hasEnoughCredits) {
        const currentBalance = await creditService.getBalance(req.userId);
        
        return res.status(402).json({
          error: 'Insufficient credits',
          message: `This operation requires ${cost} credits. You have ${currentBalance} credits.`,
          required: cost,
          current: currentBalance,
          deficit: cost - currentBalance,
          purchaseUrl: '/pricing',
        });
      }

      // Store credit cost in request for later deduction
      req.creditCost = cost;
      req.creditService = creditService;

      next();
    } catch (error) {
      console.error('Credit check error:', error);
      res.status(500).json({
        error: 'Credit check failed',
        message: 'Unable to verify credit balance',
      });
    }
  };
}

/**
 * Middleware to deduct credits after a successful operation.
 * Call AFTER the operation succeeds, BEFORE sending the response.
 *
 * M-H3: this helper now throws on failure instead of silently swallowing.
 * The previous behavior ("operation already succeeded, just log") meant a
 * transient DB blip would award the user a free generation — silently. With
 * the throw, the route's normal error handler turns it into a 500, the user
 * doesn't get the response, and a retry deducts correctly. Choosing
 * "occasional 500 on a DB blip" over "silent free credits" is the right
 * tradeoff for revenue paths.
 */
export async function deductCredits(
  req: Request,
  reason: string,
  metadata?: Record<string, any>
): Promise<void> {
  // Skip if cost is 0 or owner has infinite credits
  if (req.creditCost === 0 || (req as any).creditInfinite) {
    return;
  }

  if (!req.userId || !req.creditCost || !req.creditService) {
    throw new Error('Credit deduction attempted without proper setup (missing userId/creditCost/creditService)');
  }

  await req.creditService.deductCredits(
    req.userId,
    req.creditCost,
    reason,
    metadata
  );
}

/**
 * Charge for finished AI audio. When the paid models are down our own local
 * generator answers instead; that costs nothing to run, so it is not charged.
 */
export async function chargeForRender(
  req: Request,
  reason: string,
  result?: { metadata?: { generator?: unknown } } | null,
): Promise<void> {
  if (/local/i.test(String(result?.metadata?.generator ?? ''))) return;
  await deductCredits(req, reason);
}

const refundsInFlight = new Set<string>();

/**
 * Give back what a failed background render cost, once. Renders are charged
 * when the job is accepted, with `{ renderJobId }` in the ledger row. The
 * refund is read from the caller's own ledger, so it survives a restart and
 * nobody can claim another account's job. Never throws: a refund problem must
 * not hide the render failure.
 */
export async function refundFailedRender(storage: IStorage, userId: string | undefined, jobId: string): Promise<void> {
  if (!userId || refundsInFlight.has(jobId)) return;
  refundsInFlight.add(jobId);
  try {
    const service = getCreditService(storage);
    const meta = (t: { metadata?: unknown }) => (t.metadata ?? {}) as { renderJobId?: string; refundedRenderJobId?: string };
    const history = await service.getTransactionHistory(userId, 200);
    const charge = history.find((t) => t.amount < 0 && meta(t).renderJobId === jobId);
    if (!charge || history.some((t) => t.amount > 0 && meta(t).refundedRenderJobId === jobId)) return;
    await service.addCredits(userId, -charge.amount, CreditTransactionType.REFUND, 'Refund: AI render failed', { refundedRenderJobId: jobId });
  } catch (err) {
    console.error(`Could not refund render ${jobId}:`, err);
  } finally {
    refundsInFlight.delete(jobId);
  }
}

// Note: Request type extensions are defined in server/types/express.d.ts
