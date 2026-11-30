import type { Response } from "express";

interface TMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

interface TResponse<T> {
  statusCode: number;
  message: string;
  data?: T;
  meta?: TMeta;
}

export const sendResponse = <T>(res: Response, payload: TResponse<T>) => {
  res.status(payload.statusCode).json({
    success: true,
    statusCode: payload.statusCode,
    message: payload.message,
    data: payload.data ?? null,
    meta: payload.meta,
  });
};
