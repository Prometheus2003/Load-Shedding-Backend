import httpStatus from "http-status";
import { AppError } from "./AppError.js";

/**
 * Turns `?page=2&limit=10&sortBy=createdAt&sortOrder=asc` into Prisma's skip/take/orderBy.
 * `allowedSortFields` is a whitelist so a client can't sort by a column we never indexed
 * (or crash Prisma with an unknown field).
 */
export const getPagination = (
  query: Record<string, unknown>,
  allowedSortFields: string[] = ["createdAt"],
  defaultSort = "createdAt",
) => {
  const page = Math.max(Math.trunc(Number(query.page)) || 1, 1);
  const limit = Math.min(Math.max(Math.trunc(Number(query.limit)) || 10, 1), 100);
  const sortBy = allowedSortFields.includes(String(query.sortBy))
    ? String(query.sortBy)
    : defaultSort;
  const sortOrder: "asc" | "desc" = query.sortOrder === "asc" ? "asc" : "desc";

  return {
    page,
    limit,
    skip: (page - 1) * limit,
    sortBy,
    sortOrder,
    orderBy: { [sortBy]: sortOrder },
  };
};

export const buildMeta = (page: number, limit: number, total: number) => ({
  page,
  limit,
  total,
  totalPages: Math.ceil(total / limit),
});

/** Copies only the whitelisted keys that are actually present in the query string. */
export const pick = <K extends string>(query: Record<string, unknown>, keys: readonly K[]) => {
  const out: Partial<Record<K, string>> = {};
  for (const key of keys) {
    const value = query[key];
    if (typeof value === "string" && value !== "") out[key] = value;
  }
  return out;
};

/** Returns a trimmed non-empty string query value, or undefined if missing/blank. */
export const queryString = (value: unknown): string | undefined => {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
};

/** Validates an enum query param (e.g. ?status=ACTIVE), throwing 400 if invalid. */
export const queryEnum = <T extends string>(
  value: unknown,
  allowed: readonly T[],
  field: string,
): T | undefined => {
  const str = queryString(value);
  if (!str) return undefined;
  if (!allowed.includes(str as T)) {
    throw new AppError(
      httpStatus.BAD_REQUEST,
      `Invalid ${field}: "${str}". Allowed values: ${allowed.join(", ")}`,
      [{ path: field, message: `Must be one of: ${allowed.join(", ")}` }],
    );
  }
  return str as T;
};

/** Parses an ISO date query param (e.g. ?from=2026-10-01), throwing 400 if invalid. */
export const queryDate = (value: unknown, field: string): Date | undefined => {
  const str = queryString(value);
  if (!str) return undefined;
  const date = new Date(str);
  if (Number.isNaN(date.getTime())) {
    throw new AppError(httpStatus.BAD_REQUEST, `Invalid ${field} date: "${str}"`, [
      { path: field, message: "Must be a valid ISO date string" },
    ]);
  }
  return date;
};
