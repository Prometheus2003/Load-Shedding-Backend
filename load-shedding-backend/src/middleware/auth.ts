import type { NextFunction, Request, Response } from "express";
import httpStatus from "http-status";
import type { UserRole } from "../generated/prisma/enums.js";
import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/AppError.js";
import { jwtUtils } from "../utils/jwtUtils.js";

/**
 * auth()                 → any logged-in user
 * auth("ADMIN")          → admins only
 * auth("ADMIN","TECHNICIAN") → either role
 *
 * Steps: read token → verify signature/expiry → check role → re-load user from DB
 * (so a user blocked *after* login is rejected immediately) → attach req.user.
 */
export const auth =
  (...roles: UserRole[]) =>
  async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const header = req.headers.authorization;
      const token = header?.startsWith("Bearer ") ? header.slice(7) : req.cookies?.accessToken;
      if (!token) throw new AppError(httpStatus.UNAUTHORIZED, "You are not logged in");

      const decoded = jwtUtils.verifyAccessToken(token);

      if (roles.length && !roles.includes(decoded.role)) {
        throw new AppError(
          httpStatus.FORBIDDEN,
          "You do not have permission to access this resource",
        );
      }

      const user = await prisma.user.findUnique({
        where: { id: decoded.userId },
        select: { id: true, email: true, role: true, status: true, isDeleted: true },
      });
      if (!user || user.isDeleted)
        throw new AppError(httpStatus.UNAUTHORIZED, "User no longer exists");
      if (user.status === "BLOCKED")
        throw new AppError(httpStatus.FORBIDDEN, "Your account is blocked");

      // Use the role from the DB, not the token: an admin may have changed it since login
      if (roles.length && !roles.includes(user.role)) {
        throw new AppError(
          httpStatus.FORBIDDEN,
          "You do not have permission to access this resource",
        );
      }

      req.user = { userId: user.id, email: user.email, role: user.role };
      next();
    } catch (err) {
      next(err);
    }
  };
