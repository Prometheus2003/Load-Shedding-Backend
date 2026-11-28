import httpStatus from "http-status";
import type { FeederPriority, Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { AppError } from "../../utils/AppError.js";
import { writeAudit } from "../../utils/auditLog.js";
import { invalidateGridCache } from "../../utils/gridCache.js";
import { buildMeta, getPagination, queryEnum, queryString } from "../../utils/pagination.js";
import { feederLoadOf } from "../substation/substation.service.js";
import type { TCreateFeeder, TUpdateFeeder } from "./feeder.interface.js";

const findActive = async (id: string) => {
  const feeder = await prisma.feeder.findFirst({ where: { id, isDeleted: false } });
  if (!feeder) throw new AppError(httpStatus.NOT_FOUND, "Feeder not found");
  return feeder;
};

/** Business rule: total feeder load on a substation must fit inside its capacity. */
const assertCapacity = async (substationId: string, loadMw: number, excludeFeederId?: string) => {
  const substation = await prisma.substation.findFirst({
    where: { id: substationId, isDeleted: false },
  });
  if (!substation) throw new AppError(httpStatus.NOT_FOUND, "Substation not found");
  const used = await feederLoadOf(substationId, excludeFeederId);
  if (used + loadMw > substation.capacityMw) {
    throw new AppError(
      httpStatus.BAD_REQUEST,
      `Substation capacity exceeded: ${used} MW used + ${loadMw} MW > ${substation.capacityMw} MW`,
    );
  }
};

const create = async (actorId: string, payload: TCreateFeeder) => {
  await assertCapacity(payload.substationId, payload.loadMw);
  const feeder = await prisma.feeder.create({ data: payload });
  await writeAudit({ actorId, action: "FEEDER_CREATED", entity: "Feeder", entityId: feeder.id });
  await invalidateGridCache();
  return feeder;
};

const getAll = async (query: Record<string, unknown>) => {
  const { page, limit, skip, orderBy } = getPagination(query, [
    "name",
    "code",
    "loadMw",
    "priority",
    "createdAt",
  ]);

  const andConditions: Prisma.FeederWhereInput[] = [{ isDeleted: false }];
  const searchTerm = queryString(query.searchTerm);
  if (searchTerm) {
    andConditions.push({
      OR: [
        { name: { contains: searchTerm, mode: "insensitive" } },
        { code: { contains: searchTerm, mode: "insensitive" } },
      ],
    });
  }
  const substationId = queryString(query.substationId);
  if (substationId) andConditions.push({ substationId });
  const zoneId = queryString(query.zoneId);
  if (zoneId) andConditions.push({ substation: { zoneId } });
  const priority = queryEnum<FeederPriority>(
    query.priority,
    ["CRITICAL", "HIGH", "NORMAL", "LOW"],
    "priority",
  );
  if (priority) andConditions.push({ priority });
  const where: Prisma.FeederWhereInput = { AND: andConditions };

  const [data, total] = await prisma.$transaction([
    prisma.feeder.findMany({
      where,
      skip,
      take: limit,
      orderBy,
      include: {
        substation: { select: { id: true, name: true, code: true } },
        _count: { select: { areas: { where: { isDeleted: false } } } },
      },
    }),
    prisma.feeder.count({ where }),
  ]);
  return { data, meta: buildMeta(page, limit, total) };
};

const getById = async (id: string) => {
  const feeder = await prisma.feeder.findFirst({
    where: { id, isDeleted: false },
    include: {
      substation: { select: { id: true, name: true, zone: { select: { id: true, name: true } } } },
      areas: { where: { isDeleted: false }, select: { id: true, name: true, postCode: true } },
      schedules: {
        where: { isDeleted: false, endTime: { gte: new Date() }, status: { not: "CANCELLED" } },
        orderBy: { startTime: "asc" },
        take: 10,
        select: { id: true, startTime: true, endTime: true, status: true, reason: true },
      },
    },
  });
  if (!feeder) throw new AppError(httpStatus.NOT_FOUND, "Feeder not found");
  return feeder;
};

const update = async (actorId: string, id: string, payload: TUpdateFeeder) => {
  const current = await findActive(id);
  if (payload.loadMw !== undefined || payload.substationId) {
    await assertCapacity(
      payload.substationId ?? current.substationId,
      payload.loadMw ?? current.loadMw,
      id,
    );
  }
  const feeder = await prisma.feeder.update({ where: { id }, data: payload });
  await writeAudit({
    actorId,
    action: "FEEDER_UPDATED",
    entity: "Feeder",
    entityId: id,
    metadata: payload,
  });
  await invalidateGridCache();
  return feeder;
};

const softDelete = async (actorId: string, id: string) => {
  await findActive(id);
  const [areas, upcoming] = await Promise.all([
    prisma.area.count({ where: { feederId: id, isDeleted: false } }),
    prisma.loadSheddingSchedule.count({
      where: { feederId: id, isDeleted: false, status: { in: ["SCHEDULED", "ACTIVE"] } },
    }),
  ]);
  if (areas) throw new AppError(httpStatus.CONFLICT, `Feeder still supplies ${areas} area(s)`);
  if (upcoming) {
    throw new AppError(httpStatus.CONFLICT, `Feeder has ${upcoming} upcoming schedule(s)`);
  }
  const feeder = await prisma.feeder.update({
    where: { id },
    data: { isDeleted: true, deletedAt: new Date() },
  });
  await writeAudit({ actorId, action: "FEEDER_DELETED", entity: "Feeder", entityId: id });
  await invalidateGridCache();
  return feeder;
};

export const FeederServices = { create, getAll, getById, update, softDelete };
