/**
 * Is this address real, and does its owner know about the account?
 *
 * The link in the email carries a signed, week-long token naming the account and
 * the address. It is not a login: it has its own audience and no `userId`, so
 * verifyUserToken refuses it, and a login token is refused here.
 */
import jwt from "jsonwebtoken";
import type { User } from "@shared/schema";
import type { IStorage } from "../storage";
import { sendConfirmEmail } from "../services/email";
import { AUTH_SECRET } from "./jwt";

const AUDIENCE = "confirm-email";

export function signEmailToken(user: Pick<User, "id" | "email">): string {
  return jwt.sign({ email: user.email }, AUTH_SECRET, { subject: user.id, audience: AUDIENCE, expiresIn: "7d" });
}

/** Marks the address confirmed. False: not a link we sent, too old, or for another address. */
export async function confirmEmail(storage: IStorage, token: string): Promise<boolean> {
  let claims: jwt.JwtPayload;
  try {
    claims = jwt.verify(token, AUTH_SECRET, { audience: AUDIENCE }) as jwt.JwtPayload;
  } catch {
    return false;
  }
  const user = claims.sub ? await storage.getUser(claims.sub) : undefined;
  if (!user || user.email !== claims.email) return false;
  if (!user.emailVerifiedAt) await storage.updateUser(user.id, { emailVerifiedAt: new Date() });
  return true;
}

/** The token sits after the #, which browsers never send, so it stays out of server logs. */
export function sendConfirmation(user: Pick<User, "id" | "email">): Promise<boolean> {
  const site = (process.env.APP_URL || "https://www.codedswitch.com").replace(/\/+$/, "");
  return sendConfirmEmail(user.email, `${site}/confirm-email#${signEmailToken(user)}`);
}
