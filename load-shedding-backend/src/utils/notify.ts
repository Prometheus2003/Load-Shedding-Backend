import type { NotificationType, Prisma } from "../generated/prisma/client.js";
import { prisma } from "../lib/prisma.js";

type Db = Prisma.TransactionClient | typeof prisma;

/** Creates the same in-app notification for many users with one INSERT (createMany). */
export const notifyUsers = async (
  userIds: string[],
  type: NotificationType,
  title: string,
  message: string,
  db: Db = prisma,
) => {
  if (!userIds.length) return;
  await db.notification.createMany({
    data: userIds.map((userId) => ({ userId, type, title, message })),
  });
};
