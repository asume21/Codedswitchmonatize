import crypto from "crypto";
import type { Response } from "express";

/** What the six senses share: whose capture it is, how long it lives, who is waiting for it. */
export interface Capture {
  buffer: Buffer;
  contentType: string;
  expiresAt: number;
  /** The account it belongs to; null only for a local bench with nobody signed in. */
  userId: string | null;
}

/** Keeps captures after a restart, or for another copy of the server. */
export interface CaptureArchive {
  save(id: string, capture: Capture): Promise<void>;
  load(id: string): Promise<Capture | null>;
}

interface Waiting { userId: string; done: (error?: string) => void }

export const CAPTURE_TTL_MS = 5 * 60_000;
const ID_SHAPE = /^[\w-]{8,64}$/;

export class CaptureStore {
  private items = new Map<string, Capture>();
  private waiting = new Map<string, Waiting>();
  private bytes = 0;

  constructor(private maxBytes: number, private maxCount: number, private archive?: CaptureArchive) {}

  /** Asks the account's tab for a capture and waits for it to arrive. */
  request(userId: string, tab: Response, details: Record<string, unknown>, waitMs: number): Promise<string> {
    const captureId = crypto.randomBytes(16).toString("hex");
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => this.waiting.get(captureId)?.done("The tab did not send a capture in time. Reload it and try again."),
        waitMs,
      );
      this.waiting.set(captureId, {
        userId,
        done: (error) => {
          clearTimeout(timer);
          this.waiting.delete(captureId);
          if (error) reject(new Error(error));
          else resolve(captureId);
        },
      });
      tab.write(`event: capture\ndata: ${JSON.stringify({ captureId, ...details })}\n\n`);
    });
  }

  /** Who an upload would belong to, or false when it must be refused. */
  ownerOf(id: string, senderId: string | null, allowNobody: boolean): string | null | false {
    if (!ID_SHAPE.test(id)) return false;
    // The id was made up at random and told only to that account's tab.
    const owner = this.waiting.get(id)?.userId ?? senderId;
    if (owner === null && !allowNobody) return false;
    const existing = this.items.get(id);
    return existing && existing.userId !== owner ? false : owner;
  }

  /** Stores an upload. Resolves false when it could not be archived as well. */
  async receive(id: string, buffer: Buffer, contentType: string, userId: string | null): Promise<boolean> {
    const capture: Capture = { buffer, contentType, userId, expiresAt: Date.now() + CAPTURE_TTL_MS };
    this.put(id, capture);
    let archived = true;
    try {
      await this.archive?.save(id, capture);
    } catch (err) {
      archived = false;
      console.warn("[WebEar] Capture kept in memory only:", err instanceof Error ? err.message : err);
    }
    this.waiting.get(id)?.done();
    return archived;
  }

  /** The tab says it cannot capture: tell whoever waits instead of letting them time out. */
  refuse(id: string, senderId: string | null, reason: string): boolean {
    const waiting = this.waiting.get(id);
    if (!waiting || (senderId !== null && senderId !== waiting.userId)) return false;
    waiting.done(reason);
    return true;
  }

  /** A capture, only for the account it belongs to. */
  async get(id: string, userId: string | null): Promise<Capture | null> {
    if (!ID_SHAPE.test(id)) return null;
    let found = this.items.get(id) ?? null;
    if (!found && this.archive) {
      found = await this.archive.load(id).catch(() => null);
      if (found) this.put(id, found);
    }
    return found && found.expiresAt > Date.now() && found.userId === userId ? found : null;
  }

  purge(now = Date.now()): void {
    for (const [id, c] of this.items) if (c.expiresAt < now) this.drop(id);
  }

  private put(id: string, capture: Capture): void {
    this.drop(id);
    this.items.set(id, capture);
    this.bytes += capture.buffer.byteLength;
    for (const oldest of this.items.keys()) {
      if (oldest === id || (this.bytes <= this.maxBytes && this.items.size <= this.maxCount)) break;
      this.drop(oldest);
    }
  }

  private drop(id: string): void {
    const c = this.items.get(id);
    if (!c) return;
    this.bytes -= c.buffer.byteLength;
    this.items.delete(id);
  }
}

/** Every open tab of every account. Closing one hands over to the one before it. */
export class Tabs {
  private open = new Map<string, Response[]>();

  add(userId: string, tab: Response): void {
    this.open.set(userId, [...(this.open.get(userId) ?? []), tab]);
  }
  remove(userId: string, tab: Response): void {
    const rest = (this.open.get(userId) ?? []).filter((t) => t !== tab);
    if (rest.length) this.open.set(userId, rest);
    else this.open.delete(userId);
  }
  /** The tab opened last. */
  get(userId: string): Response | undefined {
    return this.open.get(userId)?.slice(-1)[0];
  }
  users(): string[] {
    return [...this.open.keys()];
  }
}
