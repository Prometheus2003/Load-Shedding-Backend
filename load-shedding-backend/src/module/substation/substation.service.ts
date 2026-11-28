import httpStatus from "http-status";
import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { AppError } from "../../utils/AppError.js";
import { writeAudit } from "../../utils/auditLog.js";
import { invalidateGridCache } from "../../utils/gridCache.js";
import { buildMeta, getPagination, queryString } from "../../utils/pagination.js";
import type { TCreateSubstation, TUpdateSubstation } from "./substation.interface.js";

const findActive = async (id: string) => {
  const substation = await prisma.substation.findFirst({ where: { id, isDeleted: false } });
  if (!substation) throw new AppError(httpStatus.NOT_FOUND, "Substation not found");
  return substation;
};

const assertZone = async (zoneId: string) => {
  const zone = await prisma.zone.findFirst({ where: { id: zoneId, isDeleted: false } });
  if (!zone) throw new AppError(httpStatus.NOT_FOUND, "Zone not found");
};

/**
 * A substation can't promise more power to its feeders than it can supply.
 * Returns the sum of loadMw of its active feeders.
 */
export const feederLoadOf = async (substationId: string, excludeFeederId?: string) => {
  const agg = await prisma.feeder.aggregate({
    where: {
      substationId,
      isDeleted: false,
      id: excludeFeederId ? { not: excludeFeederId } : undefined,
    },
    _sum: { loadMw: true },
  });
  return agg._sum.loadMw ?? 0;
};

const create = async (actorId: string, payload: TCreateSubstation) => {
  await assertZone(payload.zoneId);
  const substation = await prisma.substation.create({ data: payload });
  await writeAudit({
    actorId,
    action: "SUBSTATION_CREATED",
    entity: "Substation",
    entityId: substation.id,
  });
  await invalidateGridCache();
  return substation;
};

const getAll = async (query: Record<string, unknown>) => {
  const { page, limit, skip, orderBy } = getPagination(query, [
    "name",
    "code",
    "capacityMw",
    "createdAt",
  ]);

  const andConditions: Prisma.SubstationWhereInput[] = [{ isDeleted: false }];
  const searchTerm = queryString(query.searchTerm);
  if (searchTerm) {
    andConditions.push({
      OR: [
        { name: { contains: searchTerm, mode: "insensitive" } },
        { code: { contains: searchTerm, mode: "insensitive" } },
      ],
    });
  }
  const zoneId = queryString(query.zoneId);
  if (zoneId) andConditions.push({ zoneId });
  const where: Prisma.SubstationWhereInput = { AND: andConditions };

  const [data, total] = await prisma.$transaction([
    prisma.substation.findMany({
      where,
      skip,
      take: limit,
      orderBy,
      include: {
        zone: { select: { id: true, name: true } },
        _count: { select: { feeders: { where: { isDeleted: false } } } },
      },
    }),
    prisma.substation.count({ where }),
  ]);
  return { data, meta: buildMeta(page, limit, total) };
};

const getById = async (id: string) => {
  const substation = await prisma.substation.findFirst({
    where: { id, isDeleted: false },
    include: {
      zone: { select: { id: true, name: true, code: true } },
      feeders: {
        where: { isDeleted: false },
        select: { id: true, name: true, code: true, loadMw: true, priority: true },
      },
    },
  });
  if (!substation) throw new AppError(httpStatus.NOT_FOUND, "Substation not found");
  const connectedLoadMw = substation.feeders.reduce((sum, f) => sum + f.loadMw, 0);
  return { ...substation, connectedLoadMw, headroomMw: substation.capacityMw - connectedLoadMw };
};

const update = async (actorId: string, id: string, payload: TUpdateSubstation) => {
  await findActive(id);
  if (payload.zoneId) await assertZone(payload.zoneId);
  if (payload.capacityMw !== undefined) {
    const load = await feederLoadOf(id);
    if (payload.capacityMw < load) {
      throw new AppError(
        httpStatus.BAD_REQUEST,
        `Capacity can't be below the connected feeder load (${load} MW)`,
      );
    }
  }
  const substation = await prisma.substation.update({ where: { id }, data: payload });
  await writeAudit({
    actorId,
    action: "SUBSTATION_UPDATED",
    entity: "Substation",
    entityId: id,
    metadata: payload,
  });
  await invalidateGridCache();
  return substation;
};

const softDelete = async (actorId: string, id: string) => {
  await findActive(id);
  const children = await prisma.feeder.count({ where: { substationId: id, isDeleted: false } });
  if (children) {
    throw new AppError(httpStatus.CONFLICT, `Substation still has ${children} active feeder(s)`);
  }
  const substation = await prisma.substation.update({
    where: { id },
    data: { isDeleted: true, deletedAt: new Date() },
  });
  await writeAudit({ actorId, action: "SUBSTATION_DELETED", entity: "Substation", entityId: id });
  await invalidateGridCache();
  return substation;
};

export const SubstationServices = { create, getAll, getById, update, softDelete };
