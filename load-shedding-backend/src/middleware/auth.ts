import type { NextFunction, Request, Response } from "express";
import httpStatus from "http-status";
import type { UserRole } from "../generated/prisma/enums.js";
import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/AppError.js";
import { jwtUtils } from "../utils/jwtUtils.js";

export const auth =
  (...roles: UserRole[]) =>
  async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const header = req.headers.authorization;
      const token = header?.startsWith("Bearer ") ? header.slice(7) : req.cookies?.accessToken;
      if (!token) throw new AppError(httpStatus.UNAUTHORIZED, "You are not logged in");

      const decoded = jwtUtils.verifyAccessToken(token);

      const user = await prisma.user.findUnique({
        where: { id: decoded.userId },
        select: { id: true, email: true, role: true, status: true, isDeleted: true },
      });
      if (!user || user.isDeleted)
        throw new AppError(httpStatus.UNAUTHORIZED, "User no longer exists");
      if (user.status === "BLOCKED")
        throw new AppError(httpStatus.FORBIDDEN, "Your account is blocked");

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
