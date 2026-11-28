import { v2 as cloudinary } from "cloudinary";
import httpStatus from "http-status";
import { config } from "../config/index.js";
import { AppError } from "../utils/AppError.js";

cloudinary.config({
  cloud_name: config.cloudinary.cloud_name,
  api_key: config.cloudinary.api_key,
  api_secret: config.cloudinary.api_secret,
});

/** Uploads an in-memory file buffer (from multer) and returns its public https URL. */
export const uploadToCloudinary = (file: Express.Multer.File, folder: string) => {
  if (!config.cloudinary.cloud_name) {
    throw new AppError(httpStatus.SERVICE_UNAVAILABLE, "File upload is not configured");
  }
  return new Promise<string>((resolve, reject) => {
    cloudinary.uploader
      .upload_stream(
        { folder: `load-shedding/${folder}`, resource_type: "image" },
        (err, result) => {
          if (err || !result) return reject(err ?? new Error("Upload failed"));
          resolve(result.secure_url);
        },
      )
      .end(file.buffer);
  });
};
