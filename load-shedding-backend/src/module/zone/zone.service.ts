import httpStatus from "http-status";
import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { remember } from "../../lib/redis.js";
import { AppError } from "../../utils/AppError.js";
import { writeAudit } from "../../utils/auditLog.js";
import { GRID_CACHE_PREFIX, invalidateGridCache } from "../../utils/gridCache.js";
import { buildMeta, getPagination } from "../../utils/pagination.js";
import type { TCreateZone, TUpdateZone } from "./zone.interface.js";

const findActive = async (id: string) => {
  const zone = await prisma.zone.findFirst({ where: { id, isDeleted: false } });
  if (!zone) throw new AppError(httpStatus.NOT_FOUND, "Zone not found");
  return zone;
};

const create = async (actorId: string, payload: TCreateZone) => {
  const zone = await prisma.zone.create({ data: payload });
  await writeAudit({ actorId, action: "ZONE_CREATED", entity: "Zone", entityId: zone.id });
  await invalidateGridCache();
  return zone;
};

const getAll = async (query: Record<string, unknown>) => {
  const { page, limit, skip, orderBy } = getPagination(query, ["name", "code", "createdAt"]);

  // The list-endpoint recipe: collect conditions in an array, then AND them together.
  const andConditions: Prisma.ZoneWhereInput[] = [{ isDeleted: false }];
  if (typeof query.searchTerm === "string" && query.searchTerm) {
    andConditions.push({
      OR: ["name", "code", "description"].map((field) => ({
        [field]: { contains: query.searchTerm as string, mode: "insensitive" },
      })),
    });
  }
  const where: Prisma.ZoneWhereInput = { AND: andConditions };

  // findMany + count in one round-trip
  const [data, total] = await prisma.$transaction([
    prisma.zone.findMany({
      where,
      skip,
      take: limit,
      orderBy,
      include: { _count: { select: { substations: { where: { isDeleted: false } } } } },
    }),
    prisma.zone.count({ where }),
  ]);
  return { data, meta: buildMeta(page, limit, total) };
};

const getById = async (id: string) => {
  const zone = await prisma.zone.findFirst({
    where: { id, isDeleted: false },
    include: {
      substations: { where: { isDeleted: false }, select: { id: true, name: true, code: true } },
      _count: { select: { technicians: { where: { isDeleted: false } } } },
    },
  });
  if (!zone) throw new AppError(httpStatus.NOT_FOUND, "Zone not found");
  return zone;
};

/** The whole grid as a tree. Expensive (4 nested levels) so it is cached for 10 minutes. */
const getHierarchy = () =>
  remember(`${GRID_CACHE_PREFIX}hierarchy`, 600, () =>
    prisma.zone.findMany({
      where: { isDeleted: false },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        code: true,
        substations: {
          where: { isDeleted: false },
          select: {
            id: true,
            name: true,
            code: true,
            capacityMw: true,
            feeders: {
              where: { isDeleted: false },
              select: {
                id: true,
                name: true,
                code: true,
                priority: true,
                loadMw: true,
                areas: { where: { isDeleted: false }, select: { id: true, name: true } },
              },
            },
          },
        },
      },
    }),
  );

const update = async (actorId: string, id: string, payload: TUpdateZone) => {
  await findActive(id);
  const zone = await prisma.zone.update({ where: { id }, data: payload });
  await writeAudit({
    actorId,
    action: "ZONE_UPDATED",
    entity: "Zone",
    entityId: id,
    metadata: payload,
  });
  await invalidateGridCache();
  return zone;
};

const softDelete = async (actorId: string, id: string) => {
  await findActive(id);
  // Business rule: can't remove a zone that still has live substations or technicians under it
  const [substations, technicians] = await Promise.all([
    prisma.substation.count({ where: { zoneId: id, isDeleted: false } }),
    prisma.technician.count({ where: { zoneId: id, isDeleted: false } }),
  ]);
  if (substations) {
    throw new AppError(
      httpStatus.CONFLICT,
      `Zone still has ${substations} active substation(s). Delete or move them first.`,
    );
  }
  if (technicians) {
    throw new AppError(
      httpStatus.CONFLICT,
      `Zone still has ${technicians} active technician(s). Reassign or remove them first.`,
    );
  }
  const zone = await prisma.zone.update({
    where: { id },
    data: { isDeleted: true, deletedAt: new Date() },
  });
  await writeAudit({ actorId, action: "ZONE_DELETED", entity: "Zone", entityId: id });
  await invalidateGridCache();
  return zone;
};

export const ZoneServices = { create, getAll, getById, getHierarchy, update, softDelete };
