import { randomInt } from "node:crypto";
import httpStatus from "http-status";
import { sendEmail } from "../lib/mailer.js";
import { cache } from "../lib/redis.js";
import { AppError } from "./AppError.js";

export type OtpPurpose = "email-verification" | "password-reset";

const OTP_TTL_SECONDS = 5 * 60;
const MAX_ATTEMPTS = 5;

const key = (purpose: OtpPurpose, email: string) => `${purpose}-otp:${email}`;
const attemptsKey = (purpose: OtpPurpose, email: string) => `${purpose}-otp-attempts:${email}`;

const purposeText: Record<OtpPurpose, string> = {
  "email-verification": "Use this code to verify your email address:",
  "password-reset": "Use this code to reset your password:",
};

/** Generates a 6-digit code, stores it in Redis with a 5 minute expiry, and emails it. */
export const issueOtp = async (purpose: OtpPurpose, email: string, name: string) => {
  // crypto.randomInt is cryptographically secure; Math.random() is predictable
  const otp = randomInt(100000, 1000000).toString();
  await cache.set(key(purpose, email), otp, OTP_TTL_SECONDS);
  await cache.del(attemptsKey(purpose, email));
  await sendEmail(email, "Your verification code", "otp", {
    name,
    otp,
    purpose: purposeText[purpose],
    minutes: OTP_TTL_SECONDS / 60,
  });
};

/** Checks a code. Wrong guesses are counted; after 5 the code is burned. Success deletes it (one-time use). */
export const verifyOtp = async (purpose: OtpPurpose, email: string, otp: string) => {
  const stored = await cache.get(key(purpose, email));
  if (!stored) throw new AppError(httpStatus.BAD_REQUEST, "Code expired or not requested");

  if (stored !== otp) {
    const attempts = Number((await cache.get(attemptsKey(purpose, email))) ?? 0) + 1;
    await cache.set(attemptsKey(purpose, email), String(attempts), OTP_TTL_SECONDS);
    if (attempts >= MAX_ATTEMPTS) await cache.del(key(purpose, email));
    throw new AppError(httpStatus.BAD_REQUEST, "Invalid code");
  }

  await cache.del(key(purpose, email));
  await cache.del(attemptsKey(purpose, email));
};
