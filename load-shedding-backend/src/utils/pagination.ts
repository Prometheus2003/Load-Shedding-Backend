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
  const page = Math.max(Number(query.page) || 1, 1);
  const limit = Math.min(Math.max(Number(query.limit) || 10, 1), 100);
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
