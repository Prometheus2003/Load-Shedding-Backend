import type { NextFunction, Request, Response } from "express";
import type { ZodType } from "zod";

/**
 * Validates (and cleans) req.body with a Zod schema before the controller runs.
 * - Unknown keys are stripped, strings are trimmed/coerced as the schema says.
 * - On failure Zod throws a ZodError, which the global error handler formats as 400.
 * - For multipart/form-data (file uploads) the JSON fields arrive as a string in `data`.
 */
export const validateRequest =
  (schema: ZodType) => async (req: Request, _res: Response, next: NextFunction) => {
    try {
      if (typeof req.body?.data === "string") req.body = JSON.parse(req.body.data);
      req.body = await schema.parseAsync(req.body ?? {});
      next();
    } catch (err) {
      next(err);
    }
  };
