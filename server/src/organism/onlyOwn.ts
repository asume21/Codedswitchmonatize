import type { NextFunction, Request, Response } from "express";

/** Router param check: a `:userId` in the address must be the signed-in person's own. */
export function onlyOwn(req: Request, res: Response, next: NextFunction, userId: string): void {
  if (userId !== req.userId) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  next();
}
