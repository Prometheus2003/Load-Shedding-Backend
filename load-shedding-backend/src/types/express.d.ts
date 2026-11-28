import type { TJwtPayload } from "../utils/jwtUtils.js";

// Teaches TypeScript that `req.user` exists after the auth() middleware runs.
declare global {
  namespace Express {
    interface Request {
      user?: TJwtPayload;
    }
  }
}
