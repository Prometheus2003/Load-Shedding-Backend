import type { NextFunction, Request, Response } from "express";
import httpStatus from "http-status";
import type { ZodType } from "zod";
import { AppError } from "../utils/AppError.js";

/**
 * Validates (and cleans) req.body with a Zod schema before the controller runs.
 * - Unknown keys are stripped, strings are trimmed/coerced as the schema says.
 * - On failure Zod throws a ZodError, which the global error handler formats as 400.
 * - For multipart/form-data (file uploads) the JSON fields arrive as a string in `data`.
 */
export const validateRequest =
  (schema: ZodType) => async (req: Request, _res: Response, next: NextFunction) => {
    try {
      if (typeof req.body?.data === "string") {
        try {
          req.body = JSON.parse(req.body.data);
        } catch {
          throw new AppError(httpStatus.BAD_REQUEST, "Invalid JSON in multipart `data` field", [
            { path: "data", message: "Must be a valid JSON string" },
          ]);
        }
      }
      req.body = await schema.parseAsync(req.body ?? {});
      next();
    } catch (err) {
      next(err);
    }
  };
