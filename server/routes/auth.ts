import { randomBytes } from "crypto";
import { Router, type Request, type Response } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import type { IStorage } from "../storage";
import { grantTrialCredits } from "../middleware/trialCredits";
import { signUserToken } from "../lib/jwt";
import { errorLabel } from "../lib/errorLabel";
import { confirmEmail, sendConfirmation } from "../lib/emailConfirm";
import { stopNews, stopNewsPage } from "../lib/newsEmail";
import { canSendEmail, sendSignupCode } from "../services/email";
import { dropSignup, holdSignup, mayEmail, takeSignup } from "../lib/pendingSignup";
import { requireAuth } from "../middleware/auth";
import {
  createGoogleVerifier,
  findOrCreateGoogleUser,
  GoogleAuthError,
  isGoogleManagedPassword,
  type GoogleTokenVerifier,
} from "../lib/googleAuth";

/** One confirmation email a minute per account, so nobody's inbox can be flooded. */
const RESEND_WAIT_MS = 60_000;
const lastSent = new Map<string, number>();

const registerSchema = z.object({
  email: z.string().trim().toLowerCase().max(254).email(),
  password: z.string().min(8, "Password must be at least 8 characters"),
  username: z.string().trim().max(60).optional().refine((name) => !name || name.length >= 3, "Username must be at least 3 characters"),
  /** Only a real `true` counts as permission. */
  emailNews: z.boolean().optional(),
});

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string(),
});

export function createAuthRoutes(storage: IStorage) {
  const router = Router();

  // Register: nothing is created until the emailed code comes back.
  router.post("/register", async (req: Request, res: Response) => {
    try {
      const parsed = registerSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ 
          message: "Invalid input", 
          errors: parsed.error.errors 
        });
      }

      const { email, password, username, emailNews } = parsed.data;

      // Check if user already exists
      const existingUser = await storage.getUserByEmail(email);
      if (existingUser) {
        return res.status(409).json({ message: "Email already registered" });
      }

      if (username && (await storage.getUserByUsername(username))) {
        return res.status(400).json({ message: "That username is taken. Pick another one." });
      }
      if (!canSendEmail()) {
        return res.status(503).json({ message: "Signing up by email is not working right now. Use Google, or try again later." });
      }
      const wait = mayEmail(email, req.ip ?? "");
      if (wait) return res.status(429).json({ message: wait });

      const { id, code } = holdSignup({ email, password: await bcrypt.hash(password, 10), username: username || undefined, emailNews: emailNews === true });
      if (!(await sendSignupCode(email, code))) {
        dropSignup(id);
        return res.status(503).json({ message: "We could not send an email to that address. Check it and try again." });
      }
      res.status(202).json({ signupId: id, message: "Enter the code we emailed you." });
    } catch (error) {
      console.error("Registration error:", errorLabel(error));
      res.status(500).json({ message: "Failed to create account" });
    }
  });

  // The account is made here, by whoever can read that inbox.
  router.post("/register/confirm", async (req: Request, res: Response) => {
    try {
      const id = typeof req.body?.signupId === "string" ? req.body.signupId.slice(0, 100) : "";
      const code = typeof req.body?.code === "string" ? req.body.code.replace(/\s/g, "").slice(0, 10) : "";
      const signup = takeSignup(id, code);
      if (signup === "wrong") return res.status(400).json({ message: "That code is not right. Check the email and try again." });
      if (signup === "gone") return res.status(410).json({ message: "That code no longer works. Send a new one." });
      if (await storage.getUserByEmail(signup.email)) return res.status(409).json({ message: "Email already registered" });

      // Names are unique, and two people can both be john@somewhere: a taken name
      // gets a few letters added instead of failing the signup.
      const name = signup.username || signup.email.split('@')[0];
      const create = (username: string) => storage.createUser({
        email: signup.email, password: signup.password, username,
        emailVerifiedAt: new Date(), marketingOptInAt: signup.emailNews ? new Date() : null,
      });
      const user = await create(name).catch((error: any) => {
        const cause = error?.cause ?? error;
        const nameTaken = cause?.code === '23505' && /username/.test(`${cause.constraint_name} ${cause.constraint} ${cause.detail}`);
        if (!nameTaken) throw error;
        return create(`${name}-${randomBytes(3).toString('hex')}`);
      });

      // Grant trial credits to new user (async, don't wait)
      grantTrialCredits(storage, user.id).catch(err => {
        console.error('Failed to grant trial credits:', errorLabel(err));
      });

      // Create session
      if (req.session) {
        req.session.userId = user.id;
        await new Promise<void>((resolve, reject) => {
          req.session!.save((err: Error | null) => {
            if (err) reject(err);
            else resolve();
          });
        });
      }

      // Return user without password
      const { password: _, ...userWithoutPassword } = user;
      res.status(201).json({
        message: "Account created successfully",
        user: userWithoutPassword,
        userId: user.id,
        token: signUserToken(user.id)
      });
    } catch (error) {
      console.error("Registration error:", errorLabel(error));
      res.status(500).json({ message: "Failed to create account" });
    }
  });

  // Login
  router.post("/login", async (req: Request, res: Response) => {
    try {
      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ 
          message: "Invalid input", 
          errors: parsed.error.errors 
        });
      }

      const { email, password } = parsed.data;

      // Find user
      const user = await storage.getUserByEmail(email);
      if (!user) {
        return res.status(401).json({ message: "Invalid email or password" });
      }

      if (isGoogleManagedPassword(user.password)) {
        return res.status(401).json({ message: "Invalid email or password" });
      }

      // Verify password
      const isValidPassword = await bcrypt.compare(password, user.password);
      if (!isValidPassword) {
        return res.status(401).json({ message: "Invalid email or password" });
      }

      // Regenerate session on login to prevent session fixation attacks,
      // then save — but don't fail login if session store is down
      if (req.session) {
        try {
          await new Promise<void>((resolve, reject) => {
            req.session!.regenerate((err: Error | null) => {
              if (err) reject(err);
              else resolve();
            });
          });
          req.session.userId = user.id;
          await new Promise<void>((resolve, reject) => {
            req.session!.save((err: Error | null) => {
              if (err) reject(err);
              else resolve();
            });
          });
        } catch (sessionError) {
          console.warn("Session regenerate/save failed (token auth still works):", errorLabel(sessionError));
        }
      }

      // Return user without password
      const { password: _, ...userWithoutPassword } = user;
      res.json({
        message: "Login successful",
        user: userWithoutPassword,
        userId: user.id,
        token: signUserToken(user.id)
      });
    } catch (error: any) {
      console.error("Login error:", errorLabel(error));
      // Never send the raw error: DB failures carry the SQL and its params.
      res.status(500).json({ message: "Sign-in is temporarily unavailable. Please try again." });
    }
  });

  // Google Sign-In: verify a GIS ID token, then log in or create the account.
  // Spec: docs/superpowers/specs/2026-07-03-google-login-design.md
  let googleVerifier: GoogleTokenVerifier | null = null;
  router.post("/google", async (req: Request, res: Response) => {
    try {
      const clientId = process.env.GOOGLE_CLIENT_ID;
      if (!clientId) {
        return res.status(501).json({ message: "Google login is not configured" });
      }
      const credential = typeof req.body?.credential === "string" ? req.body.credential : "";
      if (!credential) {
        return res.status(400).json({ message: "Missing Google credential" });
      }

      googleVerifier ??= createGoogleVerifier(clientId);
      let profile;
      try {
        profile = await googleVerifier(credential);
      } catch {
        return res.status(401).json({ message: "Invalid Google credential" });
      }

      const { user, created } = await findOrCreateGoogleUser(storage, profile, req.body?.emailNews === true);

      if (created) {
        // Same as /register: async, don't block the login on it
        grantTrialCredits(storage, user.id).catch(err => {
          console.error('Failed to grant trial credits:', errorLabel(err));
        });
      }

      // Same session handling as /login: regenerate against fixation, but a
      // session-store outage must not fail the login (token auth still works)
      if (req.session) {
        try {
          await new Promise<void>((resolve, reject) => {
            req.session!.regenerate((err: Error | null) => {
              if (err) reject(err);
              else resolve();
            });
          });
          req.session.userId = user.id;
          await new Promise<void>((resolve, reject) => {
            req.session!.save((err: Error | null) => {
              if (err) reject(err);
              else resolve();
            });
          });
        } catch (sessionError) {
          console.warn("Session regenerate/save failed (token auth still works):", errorLabel(sessionError));
        }
      }

      const { password: _, ...userWithoutPassword } = user;
      res.status(created ? 201 : 200).json({
        message: created ? "Account created successfully" : "Login successful",
        user: userWithoutPassword,
        userId: user.id,
        token: signUserToken(user.id)
      });
    } catch (error: any) {
      if (error instanceof GoogleAuthError) {
        return res.status(error.status).json({ message: error.message });
      }
      console.error("Google login error:", errorLabel(error));
      res.status(500).json({ message: "Google login failed" });
    }
  });

  router.post("/confirm-email", async (req: Request, res: Response) => {
    try {
      const token = typeof req.body?.token === "string" ? req.body.token.slice(0, 2000) : "";
      if (!(await confirmEmail(storage, token))) return res.status(400).json({ message: "This link is too old or incomplete." });
      res.json({ ok: true });
    } catch {
      console.error("Confirming an email failed");
      res.status(500).json({ message: "Could not confirm it. Please try again." });
    }
  });

  // The unsubscribe link in a news email. Opening it changes nothing, because mail
  // scanners open links; it leads to the page with the button.
  router.get("/unsubscribe", (req: Request, res: Response) => {
    res.set("Cache-Control", "no-store").redirect(302, stopNewsPage(req.query.token));
  });

  // Pressed on that page (token in the body) or in a mail app (token in the address). No login.
  router.post("/unsubscribe", async (req: Request, res: Response) => {
    const token = req.query.token ?? req.body?.token;
    try {
      if (typeof token !== "string" || token.length > 2000 || !(await stopNews(storage, token))) {
        return res.status(400).json({ message: "This link is incomplete." });
      }
      res.json({ ok: true });
    } catch (error) {
      console.error("Unsubscribing failed:", errorLabel(error));
      res.status(500).json({ message: "Could not save that. Please try again." });
    }
  });

  // /api/auth is open to guests, so each of these checks for the account itself.
  router.get("/email", requireAuth(), async (req: Request, res: Response) => {
    const user = await storage.getUser(req.userId!).catch(() => undefined);
    if (!user) return res.status(404).json({ message: "Account not found" });
    res.json({ email: user.email, confirmed: !!user.emailVerifiedAt, news: !!user.marketingOptInAt, canSend: canSendEmail() });
  });

  router.post("/email-news", requireAuth(), async (req: Request, res: Response) => {
    if (typeof req.body?.on !== "boolean") return res.status(400).json({ message: "Say on or off." });
    try {
      await storage.updateUser(req.userId!, { marketingOptInAt: req.body.on ? new Date() : null });
      res.json({ ok: true });
    } catch {
      res.status(500).json({ message: "Could not save that. Please try again." });
    }
  });

  router.post("/resend-confirmation", requireAuth(), async (req: Request, res: Response) => {
    const user = await storage.getUser(req.userId!).catch(() => undefined);
    if (!user) return res.status(404).json({ message: "Account not found" });
    if (user.emailVerifiedAt) return res.json({ ok: true });
    const now = Date.now();
    for (const [id, at] of lastSent) if (now - at > RESEND_WAIT_MS) lastSent.delete(id);
    if (lastSent.has(user.id)) return res.status(429).json({ message: "One was just sent. Wait a minute, then try again." });
    lastSent.set(user.id, now);
    if (!(await sendConfirmation(user))) {
      lastSent.delete(user.id);
      return res.status(503).json({ message: "The email could not be sent. Please try again later." });
    }
    res.json({ ok: true });
  });

  // Logout
  router.post("/logout", (req: Request, res: Response) => {
    if (req.session) {
      req.session.destroy((err: Error | null) => {
        if (err) {
          console.error("Logout error:", errorLabel(err));
          return res.status(500).json({ message: "Logout failed" });
        }
        res.clearCookie('codedswitch.sid');
        res.json({ message: "Logged out successfully" });
      });
    } else {
      res.json({ message: "No active session" });
    }
  });

  // Owner/Demo access - special login for app owner
  router.post("/owner-login", async (req: Request, res: Response) => {
    try {
      const { ownerKey } = req.body;
      
      // Owner key MUST be set via environment variable - no fallback for security
      const validOwnerKey = process.env.OWNER_KEY;
      
      if (!validOwnerKey) {
        console.error('🚨 SECURITY: OWNER_KEY not set in environment');
        return res.status(500).json({ message: "Server configuration error" });
      }
      
      if (ownerKey !== validOwnerKey) {
        return res.status(401).json({ message: "Invalid owner key" });
      }

      // Create or get owner user
      const ownerEmail = 'owner@codedswitch.local';
      const ownerUsername = 'codedswitch-owner';
      let ownerUser = await storage.getUserByEmail(ownerEmail);

      if (!ownerUser) {
        // Create owner user if it doesn't exist
        const hashedPassword = await bcrypt.hash(validOwnerKey, 10);
        try {
          ownerUser = await storage.createUser({
            email: ownerEmail,
            password: hashedPassword,
            username: ownerUsername
          });
        } catch (creationError: unknown) {
          const message = creationError instanceof Error ? creationError.message : String(creationError);

          // If another process already created the owner (unique constraint), fetch it now.
          if (message.toLowerCase().includes("duplicate") || message.toLowerCase().includes("unique")) {
            ownerUser = await storage.getUserByEmail(ownerEmail);
          } else {
            throw creationError;
          }
        }
      }

      if (!ownerUser) {
        throw new Error("Owner user could not be created or loaded");
      }

      // Create session
      if (req.session) {
        req.session.userId = ownerUser.id;
      }

      // Return user without password
      const { password: _, ...userWithoutPassword } = ownerUser;
      res.json({ 
        message: "Login successful",
        user: userWithoutPassword,
        isOwner: true
      });
    } catch (error) {
      console.error("Special access login error:", errorLabel(error));
      res.status(500).json({ message: "Login failed" });
    }
  });

  // Complete onboarding
  router.post("/onboarding", async (req: Request, res: Response) => {
    try {
      if (!req.userId) {
        return res.status(401).json({ message: "Not authenticated" });
      }
      await storage.updateUser(req.userId, { onboardingCompleted: true });
      res.json({ success: true });
    } catch (error) {
      console.error("Onboarding error:", errorLabel(error));
      res.status(500).json({ message: "Failed to save onboarding" });
    }
  });

  // Get current user
  router.get("/me", async (req: Request, res: Response) => {
    try {
      if (!req.userId) {
        return res.status(401).json({ message: "Not authenticated" });
      }

      const user = await storage.getUser(req.userId);
      if (!user) {
        return res.status(401).json({ message: "Not authenticated" });
      }

      // Return user without password
      const { password: _, ...userWithoutPassword } = user;
      res.json({ user: userWithoutPassword });
    } catch (error) {
      console.error("Get user error:", errorLabel(error));
      res.status(500).json({ message: "Failed to get user" });
    }
  });

  return router;
}
