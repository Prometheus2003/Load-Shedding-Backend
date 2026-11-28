/** Removes keys whose value is `undefined`, so Prisma `update` only touches fields that were sent. */
export const compact = <T extends Record<string, unknown>>(obj: T) =>
  Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as Partial<T>;
