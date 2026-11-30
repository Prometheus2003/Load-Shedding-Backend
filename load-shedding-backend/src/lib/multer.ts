import httpStatus from "http-status";
import multer from "multer";
import { AppError } from "../utils/AppError.js";

export const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!/^image\/(jpeg|png|webp)$/.test(file.mimetype)) {
      return cb(new AppError(httpStatus.BAD_REQUEST, "Only jpeg, png or webp images are allowed"));
    }
    cb(null, true);
  },
});
