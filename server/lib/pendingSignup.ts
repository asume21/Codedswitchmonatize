/**
 * No account exists until its owner types the code we emailed them.
 *
 * Kept in memory: a restart only means asking for a new code. That relies on the
 * site running as one server; with several, this has to move to the database.
 */
import { createHash, randomInt, randomUUID, timingSafeEqual } from "crypto";

export interface Signup { email: string; password: string; username?: string; emailNews: boolean }
interface Pending { signup: Signup; code: Buffer; expires: number; tries: number }

const CODE_LIFE_MS = 15 * 60_000;
const MAX_TRIES = 5;
const WAIT_MS = 60_000;
const HOUR_MS = 60 * 60_000;
const MAX_WAITING = 5000;

const waiting = new Map<string, Pending>();
const sent = new Map<string, number[]>();
const digest = (id: string, code: string) => createHash("sha256").update(`${id}:${code}`).digest();

/** Null: go ahead, and this send is counted. Otherwise why not. Stops our emails being used to flood an inbox. */
export function mayEmail(email: string, ip: string, now = Date.now()): string | null {
  for (const [key, times] of sent) if (now - times[times.length - 1] > HOUR_MS) sent.delete(key);
  const to = `to:${email.toLowerCase()}`;
  const from = `from:${ip}`;
  const recent = (key: string) => (sent.get(key) ?? []).filter((at) => now - at < HOUR_MS);
  const toThem = recent(to);
  const byThem = recent(from);
  if (toThem.length && now - toThem[toThem.length - 1] < WAIT_MS) return "A code was just sent. Wait a minute, then try again.";
  if (toThem.length >= 5 || byThem.length >= 20) return "Too many codes were sent. Try again in an hour.";
  sent.set(to, [...toThem, now]);
  sent.set(from, [...byThem, now]);
  return null;
}

export function holdSignup(signup: Signup, now = Date.now()): { id: string; code: string } {
  for (const [id, row] of waiting) if (row.expires < now) waiting.delete(id);
  while (waiting.size >= MAX_WAITING) waiting.delete(waiting.keys().next().value!);
  const id = randomUUID();
  const code = String(randomInt(1_000_000)).padStart(6, "0");
  waiting.set(id, { signup, code: digest(id, code), expires: now + CODE_LIFE_MS, tries: 0 });
  return { id, code };
}

export function dropSignup(id: string): void {
  waiting.delete(id);
}

/** The sign-up, once, for the right code. "wrong" can be tried again; "gone" needs a new code. */
export function takeSignup(id: string, code: string, now = Date.now()): Signup | "wrong" | "gone" {
  const row = waiting.get(id);
  if (!row || row.expires < now) { waiting.delete(id); return "gone"; }
  if (timingSafeEqual(row.code, digest(id, code))) { waiting.delete(id); return row.signup; }
  if (++row.tries >= MAX_TRIES) { waiting.delete(id); return "gone"; }
  return "wrong";
}
