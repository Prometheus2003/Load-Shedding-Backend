import httpStatus from "http-status";
import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { remember } from "../../lib/redis.js";
import { AppError } from "../../utils/AppError.js";
import { writeAudit } from "../../utils/auditLog.js";
import { GRID_CACHE_PREFIX, invalidateGridCache } from "../../utils/gridCache.js";
import { buildMeta, getPagination } from "../../utils/pagination.js";
import type { TCreateArea, TUpdateArea } from "./area.interface.js";

const findActive = async (id: string) => {
  const area = await prisma.area.findFirst({ where: { id, isDeleted: false } });
  if (!area) throw new AppError(httpStatus.NOT_FOUND, "Area not found");
  return area;
};

const assertFeeder = async (feederId: string) => {
  const feeder = await prisma.feeder.findFirst({ where: { id: feederId, isDeleted: false } });
  if (!feeder) throw new AppError(httpStatus.NOT_FOUND, "Feeder not found");
};

const create = async (actorId: string, payload: TCreateArea) => {
  await assertFeeder(payload.feederId);
  const area = await prisma.area.create({ data: payload });
  await writeAudit({ actorId, action: "AREA_CREATED", entity: "Area", entityId: area.id });
  await invalidateGridCache();
  return area;
};

/** Public + hit on every registration form → cached per unique query string for 5 minutes. */
const getAll = (query: Record<string, unknown>) => {
  const cacheKey = `${GRID_CACHE_PREFIX}areas:${JSON.stringify(query)}`;
  return remember(cacheKey, 300, async () => {
    const { page, limit, skip, orderBy } = getPagination(query, ["name", "postCode", "createdAt"]);

    const andConditions: Prisma.AreaWhereInput[] = [{ isDeleted: false }];
    if (typeof query.searchTerm === "string" && query.searchTerm) {
      andConditions.push({
        OR: [
          { name: { contains: query.searchTerm, mode: "insensitive" } },
          { postCode: { contains: query.searchTerm } },
        ],
      });
    }
    if (typeof query.feederId === "string") andConditions.push({ feederId: query.feederId });
    if (typeof query.zoneId === "string") {
      andConditions.push({ feeder: { substation: { zoneId: query.zoneId } } });
    }
    const where: Prisma.AreaWhereInput = { AND: andConditions };

    const [data, total] = await prisma.$transaction([
      prisma.area.findMany({
        where,
        skip,
        take: limit,
        orderBy,
        include: {
          feeder: {
            select: {
              id: true,
              name: true,
              code: true,
              substation: { select: { name: true, zone: { select: { name: true } } } },
            },
          },
        },
      }),
      prisma.area.count({ where }),
    ]);
    return { data, meta: buildMeta(page, limit, total) };
  });
};

const getById = async (id: string) => {
  const area = await prisma.area.findFirst({
    where: { id, isDeleted: false },
    include: {
      feeder: {
        select: {
          id: true,
          name: true,
          code: true,
          priority: true,
          substation: {
            select: { id: true, name: true, zone: { select: { id: true, name: true } } },
          },
        },
      },
      _count: { select: { customers: { where: { isDeleted: false } } } },
    },
  });
  if (!area) throw new AppError(httpStatus.NOT_FOUND, "Area not found");
  return area;
};

const update = async (actorId: string, id: string, payload: TUpdateArea) => {
  await findActive(id);
  if (payload.feederId) await assertFeeder(payload.feederId);
  const area = await prisma.area.update({ where: { id }, data: payload });
  await writeAudit({
    actorId,
    action: "AREA_UPDATED",
    entity: "Area",
    entityId: id,
    metadata: payload,
  });
  await invalidateGridCache();
  return area;
};

const softDelete = async (actorId: string, id: string) => {
  await findActive(id);
  const customers = await prisma.customer.count({ where: { areaId: id, isDeleted: false } });
  if (customers) {
    throw new AppError(httpStatus.CONFLICT, `Area still has ${customers} registered customer(s)`);
  }
  const area = await prisma.area.update({
    where: { id },
    data: { isDeleted: true, deletedAt: new Date() },
  });
  await writeAudit({ actorId, action: "AREA_DELETED", entity: "Area", entityId: id });
  await invalidateGridCache();
  return area;
};

export const AreaServices = { create, getAll, getById, update, softDelete };
