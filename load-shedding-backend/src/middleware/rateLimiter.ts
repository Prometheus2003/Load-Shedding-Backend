import { rateLimit } from "express-rate-limit";

const handler = (message: string) => ({
  standardHeaders: "draft-8" as const,
  legacyHeaders: false,
  message: { success: false, statusCode: 429, message, errors: [{ path: "", message }] },
});

/** Whole API: 300 requests / 15 min per IP. */
export const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  ...handler("Too many requests, please try again later"),
});

/** Login, register, OTP: 20 / 15 min per IP — slows down password guessing and OTP spam. */
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  ...handler("Too many attempts, please try again in 15 minutes"),
});
