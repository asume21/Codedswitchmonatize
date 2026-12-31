import type { NextFunction, Request, Response } from "express";

/** Names of our keys, .env, Stripe price setup: for whoever runs the server, not for a visitor. */
const SETUP_TEXT =
  /\b[A-Z0-9]+(?:_[A-Z0-9]+)*_(?:API_KEY|API_TOKEN|TOKEN|SECRET|SECRET_KEY|ENDPOINT_ID|PRICE_ID)\b|STRIPE_[A-Z_]+|\.env\b|\benv(?:ironment)? var|\bstripe price\b|\breplicate token\b|\bapi (?:key|token) not configured/i;

export const NOT_AVAILABLE = "This isn't available right now. Nothing is wrong on your side.";

export function plainErrorBody(status: number, body: unknown): unknown {
  if (!body || typeof body !== "object" || Array.isArray(body)) return body;
  const said = body as Record<string, unknown>;
  // A finished job reports its failure in `error` on a 200. Other text on a 200 is the answer itself.
  const fields = status >= 400 ? ["error", "message", "details", "detail"] : ["error"];
  const hidden = fields.filter((f) => typeof said[f] === "string" && SETUP_TEXT.test(said[f] as string));
  if (hidden.length === 0) return body;
  return { ...said, ...Object.fromEntries(hidden.map((f) => [f, NOT_AVAILABLE])) };
}

/** Every error leaves through here, so a new route cannot forget. The log keeps the real reason. */
export function plainErrors(req: Request, res: Response, next: NextFunction): void {
  const send = res.json;
  res.json = function (body?: unknown) {
    const plain = plainErrorBody(res.statusCode, body);
    if (plain !== body) console.error(`[setup] ${req.method} ${req.path} ${res.statusCode}:`, body);
    return send.call(this, plain);
  };
  next();
}
