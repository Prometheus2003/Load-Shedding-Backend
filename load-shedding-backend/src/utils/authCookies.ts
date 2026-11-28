import type { CookieOptions, Response } from "express";
import { config } from "../config/index.js";

const DAY = 24 * 60 * 60 * 1000;

// httpOnly: JavaScript in the browser can't read the cookie (protects against XSS token theft).
// In production the API and a frontend are on different domains → needs secure + sameSite "none".
const base: CookieOptions = {
  httpOnly: true,
  secure: config.is_production,
  sameSite: config.is_production ? "none" : "lax",
};

export const setAuthCookies = (res: Response, accessToken: string, refreshToken: string) => {
  res.cookie("accessToken", accessToken, { ...base, maxAge: DAY });
  res.cookie("refreshToken", refreshToken, { ...base, maxAge: 30 * DAY });
};

export const clearAuthCookies = (res: Response) => {
  res.clearCookie("accessToken", base);
  res.clearCookie("refreshToken", base);
};
