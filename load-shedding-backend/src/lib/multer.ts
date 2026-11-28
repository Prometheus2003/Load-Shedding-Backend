import httpStatus from "http-status";
import multer from "multer";
import { AppError } from "../utils/AppError.js";

// memoryStorage keeps the file in RAM as a Buffer. That suits Vercel (no writable disk)
// and we stream it straight to Cloudinary.
export const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 }, // 2 MB
  fileFilter: (_req, file, cb) => {
    if (!/^image\/(jpeg|png|webp)$/.test(file.mimetype)) {
      return cb(new AppError(httpStatus.BAD_REQUEST, "Only jpeg, png or webp images are allowed"));
    }
    cb(null, true);
  },
});
