import type { TJwtPayload } from "../utils/jwtUtils.js";

declare global {
  namespace Express {
    interface Request {
      user?: TJwtPayload;
    }
  }
}
