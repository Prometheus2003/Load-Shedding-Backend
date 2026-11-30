import type { NextFunction, Request, Response } from "express";
import httpStatus from "http-status";
import type { ZodType } from "zod";
import { AppError } from "../utils/AppError.js";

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
