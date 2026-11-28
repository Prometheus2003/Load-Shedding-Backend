import bcrypt from "bcryptjs";
import httpStatus from "http-status";
import { config } from "../../config/index.js";
import type { Prisma, UserRole, UserStatus } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { remember } from "../../lib/redis.js";
import { AppError } from "../../utils/AppError.js";
import { writeAudit } from "../../utils/auditLog.js";
import {
  buildMeta,
  getPagination,
  queryDate,
  queryEnum,
  queryString,
} from "../../utils/pagination.js";
import { BillServices } from "../bill/bill.service.js";
import { ScheduleServices } from "../schedule/schedule.service.js";
import { userPublicSelect } from "../user/user.service.js";
import type { TCreateTechnician, TUpdateUserStatus } from "./admin.interface.js";

// ------------------------------------------------------------------ users

const getUsers = async (query: Record<string, unknown>) => {
  const { page, limit, skip, orderBy } = getPagination(query, ["createdAt", "name", "email"]);

  const andConditions: Prisma.UserWhereInput[] = [{ isDeleted: false }];
  const searchTerm = queryString(query.searchTerm);
  if (searchTerm) {
    andConditions.push({
      OR: [
        { name: { contains: searchTerm, mode: "insensitive" } },
        { email: { contains: searchTerm, mode: "insensitive" } },
        { phone: { contains: searchTerm } },
        { customer: { meterNumber: { contains: searchTerm, mode: "insensitive" } } },
      ],
    });
  }
  const role = queryEnum<UserRole>(query.role, ["ADMIN", "TECHNICIAN", "CUSTOMER"], "role");
  if (role) andConditions.push({ role });
  const status = queryEnum<UserStatus>(query.status, ["ACTIVE", "BLOCKED"], "status");
  if (status) andConditions.push({ status });
  const where: Prisma.UserWhereInput = { AND: andConditions };

  const [data, total] = await prisma.$transaction([
    prisma.user.findMany({
      where,
      skip,
      take: limit,
      orderBy,
      select: {
        ...userPublicSelect,
        customer: { select: { meterNumber: true, area: { select: { name: true } } } },
        technician: {
          select: {
            id: true,
            employeeId: true,
            isAvailable: true,
            zone: { select: { name: true } },
          },
        },
      },
    }),
    prisma.user.count({ where }),
  ]);
  return { data, meta: buildMeta(page, limit, total) };
};

const getUserById = async (id: string) => {
  const user = await prisma.user.findFirst({
    where: { id, isDeleted: false },
    select: {
      ...userPublicSelect,
      customer: {
        include: {
          area: { select: { id: true, name: true } },
          _count: { select: { outageReports: true, bills: true } },
        },
      },
      technician: {
        include: {
          zone: { select: { id: true, name: true } },
          _count: { select: { outages: true } },
        },
      },
    },
  });
  if (!user) throw new AppError(httpStatus.NOT_FOUND, "User not found");
  return user;
};

const updateUserStatus = async (actorId: string, id: string, payload: TUpdateUserStatus) => {
  if (id === actorId)
    throw new AppError(httpStatus.BAD_REQUEST, "You can't change your own status");
  const user = await prisma.user.findFirst({ where: { id, isDeleted: false } });
  if (!user) throw new AppError(httpStatus.NOT_FOUND, "User not found");
  if (user.status === payload.status) {
    throw new AppError(httpStatus.BAD_REQUEST, `User is already ${payload.status}`);
  }

  return prisma.$transaction(async (tx) => {
    const updated = await tx.user.update({
      where: { id },
      data: { status: payload.status },
      select: userPublicSelect,
    });
    // A blocked technician must not receive new jobs
    if (user.role === "TECHNICIAN" && payload.status === "BLOCKED") {
      await tx.technician.updateMany({ where: { userId: id }, data: { isAvailable: false } });
    }
    await writeAudit(
      {
        actorId,
        action: payload.status === "BLOCKED" ? "USER_BLOCKED" : "USER_UNBLOCKED",
        entity: "User",
        entityId: id,
        metadata: { from: user.status, to: payload.status, reason: payload.reason },
      },
      tx,
    );
    return updated;
  });
};

const softDeleteUser = async (actorId: string, id: string) => {
  if (id === actorId) throw new AppError(httpStatus.BAD_REQUEST, "You can't delete yourself");
  const user = await prisma.user.findFirst({ where: { id, isDeleted: false } });
  if (!user) throw new AppError(httpStatus.NOT_FOUND, "User not found");

  return prisma.$transaction(async (tx) => {
    const now = new Date();
    await tx.customer.updateMany({
      where: { userId: id },
      data: { isDeleted: true, deletedAt: now },
    });
    await tx.technician.updateMany({
      where: { userId: id },
      data: { isDeleted: true, deletedAt: now, isAvailable: false },
    });
    const deleted = await tx.user.update({
      where: { id },
      data: { isDeleted: true, deletedAt: now },
      select: userPublicSelect,
    });
    await writeAudit({ actorId, action: "USER_DELETED", entity: "User", entityId: id }, tx);
    return deleted;
  });
};

/** Admins create technician accounts (technicians can't self-register). */
const createTechnician = async (actorId: string, payload: TCreateTechnician) => {
  const { employeeId, zoneId, password, ...userData } = payload;
  const zone = await prisma.zone.findFirst({ where: { id: zoneId, isDeleted: false } });
  if (!zone) throw new AppError(httpStatus.NOT_FOUND, "Zone not found");

  const hashed = await bcrypt.hash(password, config.bcrypt_salt_rounds);
  return prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: { ...userData, password: hashed, role: "TECHNICIAN", isVerified: true },
      select: userPublicSelect,
    });
    const technician = await tx.technician.create({
      data: { userId: user.id, employeeId, zoneId },
    });
    await writeAudit(
      {
        actorId,
        action: "TECHNICIAN_CREATED",
        entity: "User",
        entityId: user.id,
        metadata: { zoneId },
      },
      tx,
    );
    return { ...user, technician };
  });
};

// ------------------------------------------------------------------ stats & logs

/** One dashboard call = many aggregate queries in parallel, cached for 60 s. */
const getDashboardStats = () =>
  remember("admin:dashboard", 60, async () => {
    await Promise.all([ScheduleServices.syncStatuses(), BillServices.syncOverdueBills()]);

    const now = new Date();
    // Day boundary in Bangladesh time (UTC+6), matching schedule generation
    const dhakaDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(now);
    const startOfDay = new Date(`${dhakaDate}T00:00:00+06:00`);
    const endOfDay = new Date(startOfDay.getTime() + 24 * 3600_000);

    const [
      usersByRole,
      outagesByStatus,
      outagesBySeverity,
      schedulesToday,
      activeNow,
      billsByStatus,
      revenue,
      avgRestoration,
      topAreas,
    ] = await Promise.all([
      prisma.user.groupBy({ by: ["role"], where: { isDeleted: false }, _count: { _all: true } }),
      prisma.outageReport.groupBy({
        by: ["status"],
        where: { isDeleted: false },
        _count: { _all: true },
      }),
      prisma.outageReport.groupBy({
        by: ["severity"],
        where: { isDeleted: false, status: { in: ["REPORTED", "ASSIGNED", "IN_PROGRESS"] } },
        _count: { _all: true },
      }),
      prisma.loadSheddingSchedule.count({
        where: {
          isDeleted: false,
          status: { not: "CANCELLED" },
          startTime: { lt: endOfDay },
          endTime: { gt: startOfDay },
        },
      }),
      prisma.loadSheddingSchedule.findMany({
        where: { isDeleted: false, status: "ACTIVE" },
        select: { feeder: { select: { loadMw: true } } },
      }),
      prisma.bill.groupBy({
        by: ["status"],
        where: { isDeleted: false },
        _count: { _all: true },
        _sum: { amount: true },
      }),
      prisma.payment.aggregate({ where: { status: "PAID" }, _sum: { amount: true }, _count: true }),
      // Raw SQL where Prisma's API can't express it: average minutes from report to resolution
      prisma.$queryRaw<{ avg_minutes: number | null }[]>`
        SELECT AVG(EXTRACT(EPOCH FROM ("resolvedAt" - "createdAt")) / 60)::float AS avg_minutes
        FROM outage_reports WHERE status = 'RESOLVED' AND "isDeleted" = false`,
      prisma.$queryRaw<{ area: string; reports: number }[]>`
        SELECT a.name AS area, COUNT(o.id)::int AS reports
        FROM outage_reports o JOIN areas a ON a.id = o."areaId"
        WHERE o."isDeleted" = false AND o."createdAt" > NOW() - INTERVAL '30 days'
        GROUP BY a.name ORDER BY reports DESC LIMIT 5`,
    ]);

    const toMap = <T extends string>(rows: { _count: { _all: number } }[], key: T) =>
      Object.fromEntries(
        rows.map((r) => [(r as unknown as Record<T, string>)[key], r._count._all]),
      );

    return {
      users: toMap(usersByRole, "role"),
      outages: {
        byStatus: toMap(outagesByStatus, "status"),
        openBySeverity: toMap(outagesBySeverity, "severity"),
        avgRestorationMinutes:
          avgRestoration[0]?.avg_minutes != null ? Math.round(avgRestoration[0].avg_minutes) : null,
        topAreasLast30Days: topAreas,
      },
      loadShedding: {
        schedulesToday,
        activeNow: activeNow.length,
        mwShedNow: activeNow.reduce((s, a) => s + a.feeder.loadMw, 0),
      },
      billing: {
        byStatus: Object.fromEntries(
          billsByStatus.map((b) => [
            b.status,
            { count: b._count._all, amount: Number(b._sum.amount ?? 0) },
          ]),
        ),
        revenueCollected: Number(revenue._sum.amount ?? 0),
        paymentsCount: revenue._count,
      },
      generatedAt: now,
    };
  });

const getAuditLogs = async (query: Record<string, unknown>) => {
  const { page, limit, skip, orderBy } = getPagination(query);
  const andConditions: Prisma.AuditLogWhereInput[] = [];
  const entity = queryString(query.entity);
  if (entity) andConditions.push({ entity });
  const entityId = queryString(query.entityId);
  if (entityId) andConditions.push({ entityId });
  const actorId = queryString(query.actorId);
  if (actorId) andConditions.push({ actorId });
  const action = queryString(query.action);
  if (action) andConditions.push({ action: { contains: action, mode: "insensitive" } });
  const from = queryDate(query.from, "from");
  if (from) andConditions.push({ createdAt: { gte: from } });
  const to = queryDate(query.to, "to");
  if (to) andConditions.push({ createdAt: { lte: to } });
  const where: Prisma.AuditLogWhereInput = { AND: andConditions };

  const [data, total] = await prisma.$transaction([
    prisma.auditLog.findMany({
      where,
      skip,
      take: limit,
      orderBy,
      include: { actor: { select: { id: true, name: true, role: true } } },
    }),
    prisma.auditLog.count({ where }),
  ]);
  return { data, meta: buildMeta(page, limit, total) };
};

export const AdminServices = {
  getUsers,
  getUserById,
  updateUserStatus,
  softDeleteUser,
  createTechnician,
  getDashboardStats,
  getAuditLogs,
};
