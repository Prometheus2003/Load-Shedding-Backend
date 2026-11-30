import type { CookieOptions, Response } from "express";
import { config } from "../config/index.js";

const DAY = 24 * 60 * 60 * 1000;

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
