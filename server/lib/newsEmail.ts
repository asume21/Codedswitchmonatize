/**
 * News and offers: only to people who ticked the box, and one press stops them.
 *
 * The stop link carries a signed token that names the account and can do nothing
 * else: it has its own audience and no `userId`, so verifyUserToken refuses it.
 * It never expires, because people unsubscribe from old emails too.
 */
import jwt from "jsonwebtoken";
import type { IStorage } from "../storage";
import { canSendEmail, sendNewsEmail } from "../services/email";
import { AUTH_SECRET } from "./jwt";

const AUDIENCE = "stop-news";
const TOKEN_SHAPE = /^[\w-]+\.[\w-]+\.[\w-]+$/;

const site = () => (process.env.APP_URL || "https://www.codedswitch.com").replace(/\/+$/, "");

export function signStopNewsToken(userId: string): string {
  return jwt.sign({}, AUTH_SECRET, { subject: userId, audience: AUDIENCE });
}

/** The page with the button. The token sits after the #, which browsers never send. */
export function stopNewsPage(token: unknown): string {
  const safe = typeof token === "string" && token.length <= 2000 && TOKEN_SHAPE.test(token) ? token : "";
  return `${site()}/unsubscribe#${safe}`;
}

/** Turns news off. False: not a link we sent. An account that is gone gets no news, so that is a yes. */
export async function stopNews(storage: IStorage, token: string): Promise<boolean> {
  let claims: jwt.JwtPayload;
  try {
    claims = jwt.verify(token, AUTH_SECRET, { audience: AUDIENCE }) as jwt.JwtPayload;
  } catch {
    return false;
  }
  if (!claims.sub) return false;
  const user = await storage.getUser(claims.sub);
  if (user?.marketingOptInAt) await storage.updateUser(user.id, { marketingOptInAt: null });
  return true;
}

export type NewsResult = "sent" | "no-permission" | "not-set-up" | "failed";

/**
 * The only way news may be sent. It reads the permission at the moment of sending,
 * so somebody who stopped it a second ago gets nothing. The law wants a postal
 * address in every such email: without NEWS_POSTAL_ADDRESS nothing goes out.
 */
export async function sendNews(storage: IStorage, userId: string, news: { subject: string; text: string }): Promise<NewsResult> {
  const postalAddress = process.env.NEWS_POSTAL_ADDRESS?.trim();
  if (!postalAddress || !canSendEmail()) return "not-set-up";
  const user = await storage.getUser(userId);
  if (!user?.marketingOptInAt || !user.emailVerifiedAt) return "no-permission";
  const token = signStopNewsToken(user.id);
  const sent = await sendNewsEmail(user.email, {
    ...news,
    postalAddress,
    stopPage: stopNewsPage(token),
    // Mail apps call this one themselves, so here the token has to be in the address.
    stopNow: `${site()}/api/auth/unsubscribe?token=${encodeURIComponent(token)}`,
  });
  return sent ? "sent" : "failed";
}
