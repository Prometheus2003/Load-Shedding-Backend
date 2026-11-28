import jwt, { type JwtPayload, type SignOptions } from "jsonwebtoken";
import { config } from "../config/index.js";
import type { UserRole } from "../generated/prisma/enums.js";

export interface TJwtPayload {
  userId: string;
  email: string;
  role: UserRole;
}

const sign = (payload: TJwtPayload, secret: string, expiresIn: string) =>
  jwt.sign(payload, secret, { expiresIn } as SignOptions);

const verify = (token: string, secret: string) =>
  jwt.verify(token, secret) as JwtPayload & TJwtPayload;

/**
 * Two tokens:
 * - access token: short-lived, sent on every request as `Authorization: Bearer <token>`
 * - refresh token: long-lived, only used to get a new access token
 * If an access token leaks it stops working soon; the refresh token is kept in an httpOnly cookie.
 */
export const jwtUtils = {
  createAccessToken: (payload: TJwtPayload) =>
    sign(payload, config.jwt.access_secret, config.jwt.access_expires_in),
  createRefreshToken: (payload: TJwtPayload) =>
    sign(payload, config.jwt.refresh_secret, config.jwt.refresh_expires_in),
  verifyAccessToken: (token: string) => verify(token, config.jwt.access_secret),
  verifyRefreshToken: (token: string) => verify(token, config.jwt.refresh_secret),
};
