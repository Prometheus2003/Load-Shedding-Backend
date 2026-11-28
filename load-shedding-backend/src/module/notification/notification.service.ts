import httpStatus from "http-status";
import type { NotificationType, Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { AppError } from "../../utils/AppError.js";
import { buildMeta, getPagination } from "../../utils/pagination.js";
import { NotificationValidation } from "./notification.validation.js";

const getMine = async (userId: string, query: Record<string, unknown>) => {
  const { page, limit, skip, orderBy } = getPagination(query);
  const filters = NotificationValidation.listQuery.parse(query);

  const where: Prisma.NotificationWhereInput = {
    userId,
    ...(filters.isRead ? { isRead: filters.isRead === "true" } : {}),
    ...(filters.type ? { type: filters.type as NotificationType } : {}),
  };

  const [data, total, unread] = await prisma.$transaction([
    prisma.notification.findMany({ where, skip, take: limit, orderBy }),
    prisma.notification.count({ where }),
    prisma.notification.count({ where: { userId, isRead: false } }),
  ]);
  return { data, meta: { ...buildMeta(page, limit, total), unread } };
};

const markRead = async (userId: string, id: string) => {
  // userId in the where clause = a user can only touch their own notifications
  const { count } = await prisma.notification.updateMany({
    where: { id, userId },
    data: { isRead: true },
  });
  if (!count) throw new AppError(httpStatus.NOT_FOUND, "Notification not found");
};

const markAllRead = async (userId: string) => {
  const { count } = await prisma.notification.updateMany({
    where: { userId, isRead: false },
    data: { isRead: true },
  });
  return { updated: count };
};

export const NotificationServices = { getMine, markRead, markAllRead };
