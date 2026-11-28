import type { NextFunction, Request, RequestHandler, Response } from "express";

/**
 * Wraps an async controller so a rejected promise goes to `next(err)` → global error handler.
 * Express 5 already does this, but keeping the wrapper makes the intent explicit and
 * keeps controllers identical to the rest of the codebase.
 */
export const catchAsync =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler =>
  (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
