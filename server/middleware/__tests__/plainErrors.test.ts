import express from "express";
import type { AddressInfo } from "node:net";
import { describe, expect, it, vi } from "vitest";
import { NOT_AVAILABLE, plainErrorBody, plainErrors } from "../plainErrors";

describe("errors a visitor sees", () => {
  it.each([
    "REPLICATE_API_TOKEN not configured",
    "Grok (XAI_API_KEY) not configured",
    "Stripe price ID not configured for starter",
    "STRIPE_WEBHOOK_SECRET is not set",
    "Gemini API key not configured. Please add GEMINI_API_KEY to your .env file.",
    "Replicate is not configured. Set REPLICATE_API_TOKEN.",
    "Set RUNPOD_API_KEY and RUNPOD_SERVERLESS_ENDPOINT_ID.",
    "It is not set. Please configure it in environment variables.",
  ])("hides how we are set up: %s", (text) => {
    expect(plainErrorBody(500, { success: false, message: text, error: text }))
      .toEqual({ success: false, message: NOT_AVAILABLE, error: NOT_AVAILABLE });
  });

  it("leaves ordinary errors, codes and answers alone", () => {
    for (const [status, body] of [
      [402, { error: "INSUFFICIENT_CREDITS", message: "You need 5 more credits." }],
      [429, { error: "RATE_LIMITED", message: "Too many requests" }],
      [401, { message: "Invalid or expired token" }],
      [200, { message: "Move OPENAI_API_KEY out of the code and into your .env file" }], // the code scanner's own advice
      [200, [1, 2]],
      [500, null],
    ] as const) expect(plainErrorBody(status, body)).toBe(body);
  });

  it("covers a finished job that failed, and keeps the reason in the log", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const app = express();
    app.use("/api/", plainErrors);
    app.get("/api/job", (_req, res) => { res.json({ status: "failed", error: "REPLICATE_API_TOKEN not configured" }); });
    const server = app.listen(0);
    try {
      const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/job`);
      expect(await res.json()).toEqual({ status: "failed", error: NOT_AVAILABLE });
      expect(JSON.stringify(log.mock.calls)).toContain("REPLICATE_API_TOKEN");
    } finally {
      server.close();
      log.mockRestore();
    }
  });
});
