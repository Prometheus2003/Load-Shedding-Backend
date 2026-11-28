import httpStatus from "http-status";
import type {
  OutageSeverity,
  OutageStatus,
  Prisma,
  UserRole,
} from "../../generated/prisma/client.js";
import { uploadToCloudinary } from "../../lib/cloudinary.js";
import { prisma } from "../../lib/prisma.js";
import { AppError } from "../../utils/AppError.js";
import { writeAudit } from "../../utils/auditLog.js";
import { notifyUsers } from "../../utils/notify.js";
import { buildMeta, getPagination, queryEnum, queryString } from "../../utils/pagination.js";
import {
  OPEN_OUTAGE_STATUSES,
  OUTAGE_TRANSITIONS,
  type TCreateOutage,
  type TUpdateOutageStatus,
} from "./outage.interface.js";

type Tx = Prisma.TransactionClient;
type TActor = { userId: string; role: UserRole };

const assertTransition = (from: OutageStatus, to: OutageStatus) => {
  if (!OUTAGE_TRANSITIONS[from].includes(to)) {
    throw new AppError(httpStatus.BAD_REQUEST, `Can't change outage from ${from} to ${to}`);
  }
};

/**
 * Changes status ONLY if it is still `from` (optimistic concurrency).
 * If someone else changed it a millisecond earlier, count is 0 and we refuse
 * instead of silently overwriting their change.
 */
const moveStatus = async (
  tx: Tx,
  outageId: string,
  from: OutageStatus,
  to: OutageStatus,
  changedById: string,
  data: Prisma.OutageReportUncheckedUpdateManyInput = {},
  note?: string,
) => {
  assertTransition(from, to);
  const { count } = await tx.outageReport.updateMany({
    where: { id: outageId, status: from, isDeleted: false },
    data: { ...data, status: to },
  });
  if (!count) {
    throw new AppError(httpStatus.CONFLICT, "Outage was updated by someone else, please refresh");
  }
  await tx.outageStatusHistory.create({
    data: { outageId, fromStatus: from, toStatus: to, changedById, note },
  });
};

const adminUserIds = async () =>
  (
    await prisma.user.findMany({
      where: { role: "ADMIN", isDeleted: false, status: "ACTIVE" },
      select: { id: true },
    })
  ).map((u) => u.id);

const outageInclude = {
  area: {
    select: {
      id: true,
      name: true,
      feeder: {
        select: { id: true, code: true, substation: { select: { zoneId: true, name: true } } },
      },
    },
  },
  customer: {
    select: {
      id: true,
      meterNumber: true,
      user: { select: { id: true, name: true, phone: true } },
    },
  },
  technician: {
    select: { id: true, employeeId: true, user: { select: { id: true, name: true, phone: true } } },
  },
} satisfies Prisma.OutageReportInclude;

// ------------------------------------------------------------------ create

const create = async (userId: string, payload: TCreateOutage, file?: Express.Multer.File) => {
  const customer = await prisma.customer.findUnique({
    where: { userId },
    include: { area: { select: { feederId: true, name: true } } },
  });
  if (!customer) throw new AppError(httpStatus.NOT_FOUND, "Complete your customer profile first");

  // Rule 1: if the area is in planned load shedding right now, this is not a fault
  const now = new Date();
  const planned = await prisma.loadSheddingSchedule.findFirst({
    where: {
      feederId: customer.area.feederId,
      isDeleted: false,
      status: { in: ["SCHEDULED", "ACTIVE"] },
      startTime: { lte: now },
      endTime: { gt: now },
    },
  });
  if (planned) {
    throw new AppError(
      httpStatus.BAD_REQUEST,
      `Your area is under planned load shedding until ${planned.endTime.toISOString()}. No report needed.`,
    );
  }

  // Rule 2: one open report per customer — prevents duplicate spam
  const open = await prisma.outageReport.findFirst({
    where: { customerId: customer.id, status: { in: OPEN_OUTAGE_STATUSES }, isDeleted: false },
    select: { id: true, status: true },
  });
  if (open) {
    throw new AppError(
      httpStatus.CONFLICT,
      `You already have an open report (${open.status}). Id: ${open.id}`,
    );
  }

  const imageUrl = file ? await uploadToCloudinary(file, "outages") : undefined;

  const outage = await prisma.$transaction(async (tx) => {
    const created = await tx.outageReport.create({
      data: { ...payload, imageUrl, customerId: customer.id, areaId: customer.areaId },
    });
    await tx.outageStatusHistory.create({
      data: { outageId: created.id, toStatus: "REPORTED", changedById: userId },
    });
    await notifyUsers(
      await adminUserIds(),
      "OUTAGE",
      "New outage reported",
      `${payload.title} — ${customer.area.name}`,
      tx,
    );
    return created;
  });
  return outage;
};

// ------------------------------------------------------------------ reads (role-scoped)

/** Who can see what: admins everything, technicians their jobs, customers their own reports. */
const scopeFor = async (actor: TActor): Promise<Prisma.OutageReportWhereInput> => {
  if (actor.role === "ADMIN") return {};
  if (actor.role === "TECHNICIAN") {
    const tech = await prisma.technician.findUnique({ where: { userId: actor.userId } });
    return { technicianId: tech?.id ?? "none" };
  }
  const customer = await prisma.customer.findUnique({ where: { userId: actor.userId } });
  return { customerId: customer?.id ?? "none" };
};

const getAll = async (actor: TActor, query: Record<string, unknown>) => {
  const { page, limit, skip, orderBy } = getPagination(query, [
    "createdAt",
    "severity",
    "status",
    "resolvedAt",
  ]);

  const andConditions: Prisma.OutageReportWhereInput[] = [
    { isDeleted: false },
    await scopeFor(actor),
  ];
  const status = queryEnum<OutageStatus>(
    query.status,
    ["REPORTED", "ASSIGNED", "IN_PROGRESS", "RESOLVED", "CANCELLED", "REJECTED"],
    "status",
  );
  if (status) andConditions.push({ status });
  const severity = queryEnum<OutageSeverity>(
    query.severity,
    ["LOW", "MEDIUM", "HIGH", "CRITICAL"],
    "severity",
  );
  if (severity) andConditions.push({ severity });
  const areaId = queryString(query.areaId);
  if (areaId) andConditions.push({ areaId });
  const zoneId = queryString(query.zoneId);
  if (zoneId) andConditions.push({ area: { feeder: { substation: { zoneId } } } });
  const searchTerm = queryString(query.searchTerm);
  if (searchTerm) {
    andConditions.push({
      OR: [
        { title: { contains: searchTerm, mode: "insensitive" } },
        { description: { contains: searchTerm, mode: "insensitive" } },
        { area: { name: { contains: searchTerm, mode: "insensitive" } } },
      ],
    });
  }
  const where: Prisma.OutageReportWhereInput = { AND: andConditions };

  const [data, total] = await prisma.$transaction([
    prisma.outageReport.findMany({ where, skip, take: limit, orderBy, include: outageInclude }),
    prisma.outageReport.count({ where }),
  ]);
  return { data, meta: buildMeta(page, limit, total) };
};

const getById = async (actor: TActor, id: string) => {
  const outage = await prisma.outageReport.findFirst({
    where: { AND: [{ id, isDeleted: false }, await scopeFor(actor)] },
    include: {
      ...outageInclude,
      history: {
        orderBy: { createdAt: "asc" },
        select: {
          fromStatus: true,
          toStatus: true,
          note: true,
          createdAt: true,
          changedBy: { select: { name: true, role: true } },
        },
      },
    },
  });
  // 404 (not 403) for someone else's report: don't reveal that it exists
  if (!outage) throw new AppError(httpStatus.NOT_FOUND, "Outage report not found");

  const restorationMinutes = outage.resolvedAt
    ? Math.round((outage.resolvedAt.getTime() - outage.createdAt.getTime()) / 60000)
    : null;
  return { ...outage, restorationMinutes };
};

// ------------------------------------------------------------------ workflow

/** Least busy available technician in the outage's zone. */
const pickTechnician = async (tx: Tx, zoneId: string) => {
  const candidates = await tx.technician.findMany({
    where: {
      zoneId,
      isAvailable: true,
      isDeleted: false,
      user: { status: "ACTIVE", isDeleted: false },
    },
    select: {
      id: true,
      _count: { select: { outages: { where: { status: { in: ["ASSIGNED", "IN_PROGRESS"] } } } } },
    },
  });
  if (!candidates.length) {
    throw new AppError(httpStatus.UNPROCESSABLE_ENTITY, "No available technician in this zone");
  }
  candidates.sort((a, b) => a._count.outages - b._count.outages);
  return candidates[0].id;
};

const assign = async (actorId: string, id: string, technicianId?: string) => {
  const outage = await prisma.outageReport.findFirst({
    where: { id, isDeleted: false },
    include: {
      area: {
        select: { name: true, feeder: { select: { substation: { select: { zoneId: true } } } } },
      },
      customer: { select: { userId: true } },
    },
  });
  if (!outage) throw new AppError(httpStatus.NOT_FOUND, "Outage report not found");
  const zoneId = outage.area.feeder.substation.zoneId;

  return prisma.$transaction(async (tx) => {
    let chosenId = technicianId;
    if (chosenId) {
      const tech = await tx.technician.findFirst({
        where: { id: chosenId, isDeleted: false, user: { status: "ACTIVE", isDeleted: false } },
      });
      if (!tech) throw new AppError(httpStatus.NOT_FOUND, "Technician not found");
      if (!tech.isAvailable)
        throw new AppError(httpStatus.BAD_REQUEST, "Technician is not available");
      if (tech.zoneId !== zoneId) {
        throw new AppError(httpStatus.BAD_REQUEST, "Technician works in a different zone");
      }
    } else {
      chosenId = await pickTechnician(tx, zoneId);
    }
    if (outage.technicianId === chosenId) {
      throw new AppError(httpStatus.BAD_REQUEST, "Outage is already assigned to this technician");
    }

    await moveStatus(
      tx,
      id,
      outage.status,
      "ASSIGNED",
      actorId,
      { technicianId: chosenId, assignedAt: new Date() },
      outage.technicianId ? "Re-assigned" : undefined,
    );

    const tech = await tx.technician.findUniqueOrThrow({
      where: { id: chosenId },
      select: { userId: true, user: { select: { name: true } } },
    });
    await notifyUsers(
      [tech.userId],
      "OUTAGE",
      "New job assigned",
      `${outage.title} — ${outage.area.name}`,
      tx,
    );
    await notifyUsers(
      [outage.customer.userId],
      "OUTAGE",
      "Technician assigned",
      `${tech.user.name} is assigned to your report "${outage.title}"`,
      tx,
    );
    await writeAudit(
      {
        actorId,
        action: "OUTAGE_ASSIGNED",
        entity: "OutageReport",
        entityId: id,
        metadata: { technicianId: chosenId, auto: !technicianId, previous: outage.technicianId },
      },
      tx,
    );
    return tx.outageReport.findUniqueOrThrow({ where: { id }, include: outageInclude });
  });
};

const updateStatus = async (userId: string, id: string, payload: TUpdateOutageStatus) => {
  const tech = await prisma.technician.findUnique({ where: { userId } });
  const outage = await prisma.outageReport.findFirst({
    where: { id, isDeleted: false },
    include: { customer: { select: { userId: true } } },
  });
  if (!outage || !tech || outage.technicianId !== tech.id) {
    throw new AppError(httpStatus.NOT_FOUND, "Outage report not found in your jobs");
  }

  return prisma.$transaction(async (tx) => {
    const resolving = payload.status === "RESOLVED";
    await moveStatus(
      tx,
      id,
      outage.status,
      payload.status,
      userId,
      resolving ? { resolvedAt: new Date(), resolutionNote: payload.note } : {},
      payload.note,
    );
    await notifyUsers(
      [outage.customer.userId],
      "OUTAGE",
      resolving ? "Power restored" : "Repair started",
      resolving
        ? `Your report "${outage.title}" was resolved: ${payload.note}`
        : `A technician started working on "${outage.title}"`,
      tx,
    );
    await writeAudit(
      {
        actorId: userId,
        action: `OUTAGE_${payload.status}`,
        entity: "OutageReport",
        entityId: id,
        metadata: { from: outage.status },
      },
      tx,
    );
    return tx.outageReport.findUniqueOrThrow({ where: { id }, include: outageInclude });
  });
};

const cancel = async (userId: string, id: string, note?: string) => {
  const customer = await prisma.customer.findUnique({ where: { userId } });
  const outage = await prisma.outageReport.findFirst({
    where: { id, isDeleted: false, customerId: customer?.id ?? "none" },
    include: { technician: { select: { userId: true } } },
  });
  if (!outage) throw new AppError(httpStatus.NOT_FOUND, "Outage report not found");

  return prisma.$transaction(async (tx) => {
    await moveStatus(
      tx,
      id,
      outage.status,
      "CANCELLED",
      userId,
      {},
      note ?? "Cancelled by customer",
    );
    if (outage.technician) {
      await notifyUsers([outage.technician.userId], "OUTAGE", "Job cancelled", outage.title, tx);
    }
    await writeAudit(
      { actorId: userId, action: "OUTAGE_CANCELLED", entity: "OutageReport", entityId: id },
      tx,
    );
    return tx.outageReport.findUniqueOrThrow({ where: { id } });
  });
};

const reject = async (actorId: string, id: string, note: string) => {
  const outage = await prisma.outageReport.findFirst({
    where: { id, isDeleted: false },
    include: { customer: { select: { userId: true } } },
  });
  if (!outage) throw new AppError(httpStatus.NOT_FOUND, "Outage report not found");

  return prisma.$transaction(async (tx) => {
    await moveStatus(tx, id, outage.status, "REJECTED", actorId, {}, note);
    await notifyUsers([outage.customer.userId], "OUTAGE", "Report rejected", note, tx);
    await writeAudit(
      {
        actorId,
        action: "OUTAGE_REJECTED",
        entity: "OutageReport",
        entityId: id,
        metadata: { note },
      },
      tx,
    );
    return tx.outageReport.findUniqueOrThrow({ where: { id } });
  });
};

const softDelete = async (actorId: string, id: string) => {
  const outage = await prisma.outageReport.findFirst({ where: { id, isDeleted: false } });
  if (!outage) throw new AppError(httpStatus.NOT_FOUND, "Outage report not found");
  if (OPEN_OUTAGE_STATUSES.includes(outage.status)) {
    throw new AppError(httpStatus.BAD_REQUEST, "Only closed reports can be deleted");
  }
  const deleted = await prisma.outageReport.update({
    where: { id },
    data: { isDeleted: true, deletedAt: new Date() },
  });
  await writeAudit({ actorId, action: "OUTAGE_DELETED", entity: "OutageReport", entityId: id });
  return deleted;
};

export const OutageServices = {
  create,
  getAll,
  getById,
  assign,
  updateStatus,
  cancel,
  reject,
  softDelete,
};
