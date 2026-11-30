import type { ErrorRequestHandler } from "express";
import httpStatus from "http-status";
import jwt from "jsonwebtoken";
import { MulterError } from "multer";
import { ZodError } from "zod";
import { config } from "../config/index.js";
import { Prisma } from "../generated/prisma/client.js";
import { AppError } from "../utils/AppError.js";

type TErrorItem = { path: string; message: string };

const uniqueFields = (err: Prisma.PrismaClientKnownRequestError): string => {
  const meta = err.meta as Record<string, unknown> | undefined;
  if (Array.isArray(meta?.target)) return meta.target.join(", ");
  if (typeof meta?.target === "string") return meta.target;
  const cause = (
    meta?.driverAdapterError as {
      cause?: { table?: string; constraint?: { fields?: string[]; index?: string } };
    }
  )?.cause;
  if (cause?.constraint?.fields?.length) return cause.constraint.fields.join(", ");
  const index = cause?.constraint?.index;
  if (index) {
    const withoutTable = cause.table ? index.replace(`${cause.table}_`, "") : index;
    return withoutTable.replace(/_key$/, "").replaceAll("_", " + ");
  }
  return "value";
};

export const globalErrorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  let statusCode: number = httpStatus.INTERNAL_SERVER_ERROR;
  let message = "Something went wrong";
  let errors: TErrorItem[] = [];

  if (err instanceof ZodError) {
    statusCode = httpStatus.BAD_REQUEST;
    message = "Validation failed";
    errors = err.issues.map((i) => ({ path: i.path.join(".") || "body", message: i.message }));
  } else if (err instanceof AppError) {
    statusCode = err.statusCode;
    message = err.message;
    errors = err.errors;
  } else if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === "P2002") {
      statusCode = httpStatus.CONFLICT;
      const fields = uniqueFields(err);
      message = `A record with this ${fields} already exists`;
      errors = [{ path: fields, message }];
    } else if (err.code === "P2003") {
      statusCode = httpStatus.BAD_REQUEST;
      message = "Related record does not exist";
    } else if (err.code === "P2025") {
      statusCode = httpStatus.NOT_FOUND;
      message = "Record not found";
    } else {
      statusCode = httpStatus.BAD_REQUEST;
      message = `Database error (${err.code})`;
    }
  } else if (err instanceof Prisma.PrismaClientValidationError) {
    statusCode = httpStatus.BAD_REQUEST;
    message = "Invalid data sent to the database";
  } else if (err instanceof jwt.TokenExpiredError) {
    statusCode = httpStatus.UNAUTHORIZED;
    message = "Token expired, please log in again";
  } else if (err instanceof jwt.JsonWebTokenError) {
    statusCode = httpStatus.UNAUTHORIZED;
    message = "Invalid token";
  } else if (err instanceof MulterError) {
    statusCode = httpStatus.BAD_REQUEST;
    message = err.code === "LIMIT_FILE_SIZE" ? "File is too large (max 2 MB)" : err.message;
  } else if (err instanceof SyntaxError && "body" in err) {
    statusCode = httpStatus.BAD_REQUEST;
    message = "Malformed JSON in request body";
  } else if (err instanceof Error) {
    message = config.is_production ? message : err.message;
  }

  if (statusCode >= 500) console.error(err);
  if (!errors.length) errors = [{ path: "", message }];

  res.status(statusCode).json({
    success: false,
    statusCode,
    message,
    errors,

    ...(!config.is_production && statusCode >= 500 && err instanceof Error
      ? { stack: err.stack }
      : {}),
  });
};
