import { Router, type Request, type Response } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import type { IStorage } from "../storage";
import { grantTrialCredits } from "../middleware/trialCredits";
import { signUserToken } from "../lib/jwt";
import {
  createGoogleVerifier,
  findOrCreateGoogleUser,
  GoogleAuthError,
  isGoogleManagedPassword,
  type GoogleTokenVerifier,
} from "../lib/googleAuth";

const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8, "Password must be at least 8 characters"),
  username: z.string().min(3).optional(),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string(),
});

export function createAuthRoutes(storage: IStorage) {
  const router = Router();

  // Register new user
  router.post("/register", async (req: Request, res: Response) => {
    try {
      const parsed = registerSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ 
          message: "Invalid input", 
          errors: parsed.error.errors 
        });
      }

      const { email, password, username } = parsed.data;

      // Check if user already exists
      const existingUser = await storage.getUserByEmail(email);
      if (existingUser) {
        return res.status(409).json({ message: "Email already registered" });
      }

      // Hash password
      const hashedPassword = await bcrypt.hash(password, 10);

      // Create user
      const user = await storage.createUser({
        email,
        password: hashedPassword,
        username: username || email.split('@')[0],
      });

      // Grant trial credits to new user (async, don't wait)
      grantTrialCredits(storage, user.id).catch(err => {
        console.error('Failed to grant trial credits:', err);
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
      console.error("Registration error:", error);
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
          console.warn("Session regenerate/save failed (token auth still works):", sessionError);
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
      console.error("Login error:", error?.message || error);
      console.error("Login error stack:", error?.stack);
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

      const { user, created } = await findOrCreateGoogleUser(storage, profile);

      if (created) {
        // Same as /register: async, don't block the login on it
        grantTrialCredits(storage, user.id).catch(err => {
          console.error('Failed to grant trial credits:', err);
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
          console.warn("Session regenerate/save failed (token auth still works):", sessionError);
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
      console.error("Google login error:", error?.message || error);
      res.status(500).json({ message: "Google login failed" });
    }
  });

  // Logout
  router.post("/logout", (req: Request, res: Response) => {
    if (req.session) {
      req.session.destroy((err: Error | null) => {
        if (err) {
          console.error("Logout error:", err);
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
      console.error("Special access login error:", error);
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
      console.error("Onboarding error:", error);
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
      console.error("Get user error:", error);
      res.status(500).json({ message: "Failed to get user" });
    }
  });

  return router;
}
