import httpStatus from "http-status";
import type { Prisma, ScheduleStatus } from "../../generated/prisma/client.js";
import { sendEmail } from "../../lib/mailer.js";
import { prisma } from "../../lib/prisma.js";
import { cache, remember } from "../../lib/redis.js";
import { AppError } from "../../utils/AppError.js";
import { writeAudit } from "../../utils/auditLog.js";
import { notifyUsers } from "../../utils/notify.js";
import {
  buildMeta,
  getPagination,
  queryDate,
  queryEnum,
  queryString,
} from "../../utils/pagination.js";
import type {
  TCreateSchedule,
  TGenerateSchedule,
  TPlannedSlot,
  TReschedule,
} from "./schedule.interface.js";

type Tx = Prisma.TransactionClient;

const OPEN_STATUSES: ScheduleStatus[] = ["SCHEDULED", "ACTIVE"];
const PRIORITY_ORDER = { LOW: 0, NORMAL: 1, HIGH: 2, CRITICAL: 3 } as const;

const feederCacheKey = (feederId: string) => `schedules:feeder:${feederId}`;

const fmt = (d: Date) =>
  d.toLocaleString("en-GB", { timeZone: "Asia/Dhaka", dateStyle: "medium", timeStyle: "short" });

// ------------------------------------------------------------------ helpers

/**
 * Locks the feeder row (SELECT … FOR UPDATE) for the rest of the transaction.
 * Two admins scheduling the same feeder at the same moment now run one after the other,
 * so the overlap check below can't be fooled by a race condition (no double-booking).
 */
const lockFeeder = async (tx: Tx, feederId: string) => {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM feeders WHERE id = ${feederId} AND "isDeleted" = false FOR UPDATE`;
  if (!rows.length) throw new AppError(httpStatus.NOT_FOUND, "Feeder not found");
};

/** Two windows overlap when each one starts before the other ends. */
const findConflict = (
  tx: Tx,
  feederId: string,
  startTime: Date,
  endTime: Date,
  excludeId?: string,
) =>
  tx.loadSheddingSchedule.findFirst({
    where: {
      feederId,
      isDeleted: false,
      status: { in: OPEN_STATUSES },
      id: excludeId ? { not: excludeId } : undefined,
      startTime: { lt: endTime },
      endTime: { gt: startTime },
    },
    select: { id: true, startTime: true, endTime: true },
  });

/** Every customer on a feeder gets an in-app notification. */
const notifyFeederCustomers = async (tx: Tx, feederId: string, title: string, message: string) => {
  const customers = await tx.customer.findMany({
    where: { isDeleted: false, area: { feederId, isDeleted: false } },
    select: { userId: true },
  });
  await notifyUsers(
    customers.map((c) => c.userId),
    "SCHEDULE",
    title,
    message,
    tx,
  );
};

/**
 * Moves schedules along their lifecycle based on the clock:
 * SCHEDULED → ACTIVE when start passes, SCHEDULED/ACTIVE → COMPLETED when end passes.
 * Runs every minute from cron, and before list reads so data is right on serverless too.
 */
const syncStatuses = async () => {
  const now = new Date();
  const [activated, completed] = await prisma.$transaction([
    prisma.loadSheddingSchedule.updateMany({
      where: {
        status: "SCHEDULED",
        startTime: { lte: now },
        endTime: { gt: now },
        isDeleted: false,
      },
      data: { status: "ACTIVE" },
    }),
    prisma.loadSheddingSchedule.updateMany({
      where: { status: { in: OPEN_STATUSES }, endTime: { lte: now }, isDeleted: false },
      data: { status: "COMPLETED" },
    }),
  ]);
  if (activated.count || completed.count) await cache.delByPrefix("schedules:");
  return { activated: activated.count, completed: completed.count };
};

/** Best-effort email notice using `src/templates/schedule.ejs` (never blocks or rolls back creation). */
const emailFeederCustomers = async (
  feederId: string,
  startTime: Date,
  endTime: Date,
  reason: string,
) => {
  const customers = await prisma.customer.findMany({
    where: { isDeleted: false, area: { feederId, isDeleted: false } },
    select: { area: { select: { name: true } }, user: { select: { name: true, email: true } } },
  });
  await Promise.allSettled(
    customers.map((c) =>
      sendEmail(c.user.email, `Planned load shedding — ${c.area.name}`, "schedule", {
        name: c.user.name,
        area: c.area.name,
        start: fmt(startTime),
        end: fmt(endTime),
        reason,
      }),
    ),
  );
};

// ------------------------------------------------------------------ create / generate

const create = async (actorId: string, payload: TCreateSchedule) => {
  const { feederId, startTime, endTime, reason } = payload;

  const schedule = await prisma.$transaction(async (tx) => {
    await lockFeeder(tx, feederId);

    const feeder = await tx.feeder.findUniqueOrThrow({ where: { id: feederId } });
    if (feeder.priority === "CRITICAL") {
      throw new AppError(
        httpStatus.BAD_REQUEST,
        "CRITICAL feeders (hospitals, water supply) can't be load-shed",
      );
    }

    const conflict = await findConflict(tx, feederId, startTime, endTime);
    if (conflict) {
      throw new AppError(
        httpStatus.CONFLICT,
        `Feeder ${feeder.code} already has load shedding ${fmt(conflict.startTime)} – ${fmt(conflict.endTime)}`,
      );
    }

    const created = await tx.loadSheddingSchedule.create({
      data: { feederId, startTime, endTime, reason, createdById: actorId },
    });
    await notifyFeederCustomers(
      tx,
      feederId,
      "Planned load shedding",
      `Power will be off ${fmt(startTime)} – ${fmt(endTime)}. Reason: ${reason}`,
    );
    await writeAudit(
      { actorId, action: "SCHEDULE_CREATED", entity: "LoadSheddingSchedule", entityId: created.id },
      tx,
    );
    return created;
  });

  await cache.del(feederCacheKey(feederId));
  await emailFeederCustomers(feederId, startTime, endTime, reason).catch((e) =>
    console.error("Schedule email failed:", e.message),
  );
  return schedule;
};

/**
 * Automatic schedule generation for one substation and one day.
 *
 * For each time slot we must switch off enough feeders to cover `deficitMw`:
 *  1. CRITICAL feeders are never candidates.
 *  2. Feeders already busy (an existing schedule overlaps the slot) are skipped.
 *  3. Fairness: feeders shed in fewer earlier slots *today* go first (rotation),
 *     then LOW before NORMAL before HIGH priority,
 *     then the feeder with the fewest shed-minutes in the last 7 days.
 *  4. Greedily take feeders until their loadMw adds up to the deficit.
 * If even every eligible feeder isn't enough, the request fails with 422.
 */
const generate = async (actorId: string, payload: TGenerateSchedule) => {
  const { substationId, date, deficitMw, fromHour, toHour, slotHours, reason, dryRun } = payload;

  const substation = await prisma.substation.findFirst({
    where: { id: substationId, isDeleted: false },
    include: { feeders: { where: { isDeleted: false, priority: { not: "CRITICAL" } } } },
  });
  if (!substation) throw new AppError(httpStatus.NOT_FOUND, "Substation not found");
  if (!substation.feeders.length) {
    throw new AppError(httpStatus.UNPROCESSABLE_ENTITY, "Substation has no sheddable feeders");
  }

  const totalSheddable = substation.feeders.reduce((s, f) => s + f.loadMw, 0);
  if (deficitMw > totalSheddable) {
    throw new AppError(
      httpStatus.UNPROCESSABLE_ENTITY,
      `Deficit ${deficitMw} MW is more than all non-critical feeders draw (${totalSheddable} MW)`,
    );
  }

  // Dates are interpreted in Bangladesh time (UTC+6)
  const slotStart = (hour: number) =>
    new Date(`${date}T${String(hour).padStart(2, "0")}:00:00+06:00`);
  if (slotStart(fromHour) <= new Date()) {
    throw new AppError(httpStatus.BAD_REQUEST, "The generation window must start in the future");
  }

  const feederIds = substation.feeders.map((f) => f.id);
  const weekAgo = new Date(Date.now() - 7 * 24 * 3600_000);
  const windowStart = slotStart(fromHour);
  const windowEnd = new Date(windowStart.getTime() + (toHour - fromHour) * 3600_000);

  // Recent history (fairness) + existing bookings that day (conflicts) — 2 queries total
  const [history, existing] = await Promise.all([
    prisma.loadSheddingSchedule.findMany({
      where: {
        feederId: { in: feederIds },
        isDeleted: false,
        status: { not: "CANCELLED" },
        startTime: { gte: weekAgo },
      },
      select: { feederId: true, startTime: true, endTime: true },
    }),
    prisma.loadSheddingSchedule.findMany({
      where: {
        feederId: { in: feederIds },
        isDeleted: false,
        status: { in: OPEN_STATUSES },
        startTime: { lt: windowEnd },
        endTime: { gt: windowStart },
      },
      select: { feederId: true, startTime: true, endTime: true },
    }),
  ]);

  const shedMinutes = new Map<string, number>(feederIds.map((id) => [id, 0]));
  for (const h of history) {
    shedMinutes.set(
      h.feederId,
      (shedMinutes.get(h.feederId) ?? 0) + (h.endTime.getTime() - h.startTime.getTime()) / 60000,
    );
  }
  const shedToday = new Map<string, number>(feederIds.map((id) => [id, 0]));

  const plan: TPlannedSlot[] = [];
  for (let hour = fromHour; hour < toHour; hour += slotHours) {
    const startTime = new Date(windowStart.getTime() + (hour - fromHour) * 3600_000);
    const endTime = new Date(startTime.getTime() + slotHours * 3600_000);

    const candidates = substation.feeders
      .filter(
        (f) =>
          !existing.some(
            (e) => e.feederId === f.id && e.startTime < endTime && e.endTime > startTime,
          ),
      )
      .sort(
        (a, b) =>
          (shedToday.get(a.id) ?? 0) - (shedToday.get(b.id) ?? 0) ||
          PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority] ||
          (shedMinutes.get(a.id) ?? 0) - (shedMinutes.get(b.id) ?? 0),
      );

    const chosen: typeof candidates = [];
    let shedMw = 0;
    for (const feeder of candidates) {
      if (shedMw >= deficitMw) break;
      chosen.push(feeder);
      shedMw += feeder.loadMw;
    }
    if (shedMw < deficitMw) {
      throw new AppError(
        httpStatus.UNPROCESSABLE_ENTITY,
        `Not enough free feeders to cover ${deficitMw} MW at ${fmt(startTime)} (max ${shedMw} MW)`,
      );
    }

    for (const f of chosen) {
      shedToday.set(f.id, (shedToday.get(f.id) ?? 0) + 1);
      shedMinutes.set(f.id, (shedMinutes.get(f.id) ?? 0) + slotHours * 60);
    }
    plan.push({
      startTime,
      endTime,
      shedMw,
      feeders: chosen.map(({ id, code, name, priority, loadMw }) => ({
        id,
        code,
        name,
        priority,
        loadMw,
      })),
    });
  }

  if (dryRun) return { saved: false, slots: plan };

  // Save the whole plan atomically: all slots or none.
  // Lock feeders in sorted ID order so concurrent transactions can never deadlock.
  const sortedFeederIds = [...feederIds].sort();
  const created = await prisma.$transaction(async (tx) => {
    for (const id of sortedFeederIds) await lockFeeder(tx, id);
    const rows = [];
    for (const slot of plan) {
      for (const f of slot.feeders) {
        // Re-check inside the lock in case someone booked a slot since we planned
        if (await findConflict(tx, f.id, slot.startTime, slot.endTime)) {
          throw new AppError(httpStatus.CONFLICT, `Feeder ${f.code} was booked meanwhile, retry`);
        }
        rows.push({
          feederId: f.id,
          startTime: slot.startTime,
          endTime: slot.endTime,
          reason,
          isGenerated: true,
          createdById: actorId,
        });
      }
    }
    const result = await tx.loadSheddingSchedule.createManyAndReturn({ data: rows });
    for (const r of result) {
      await notifyFeederCustomers(
        tx,
        r.feederId,
        "Planned load shedding",
        `Power will be off ${fmt(r.startTime)} – ${fmt(r.endTime)}. Reason: ${reason}`,
      );
    }
    await writeAudit(
      {
        actorId,
        action: "SCHEDULE_GENERATED",
        entity: "Substation",
        entityId: substationId,
        metadata: { date, deficitMw, slots: plan.length, schedules: result.length },
      },
      tx,
    );
    return result;
  });

  await cache.delByPrefix("schedules:");
  return { saved: true, slots: plan, created: created.length };
};

// ------------------------------------------------------------------ reads

const getAll = async (query: Record<string, unknown>) => {
  await syncStatuses();
  const { page, limit, skip, orderBy } = getPagination(
    query,
    ["startTime", "endTime", "createdAt"],
    "startTime",
  );

  const andConditions: Prisma.LoadSheddingScheduleWhereInput[] = [{ isDeleted: false }];
  const status = queryEnum<ScheduleStatus>(
    query.status,
    ["SCHEDULED", "ACTIVE", "COMPLETED", "CANCELLED"],
    "status",
  );
  if (status) andConditions.push({ status });
  const feederId = queryString(query.feederId);
  if (feederId) andConditions.push({ feederId });
  const substationId = queryString(query.substationId);
  if (substationId) andConditions.push({ feeder: { substationId } });
  const zoneId = queryString(query.zoneId);
  if (zoneId) andConditions.push({ feeder: { substation: { zoneId } } });
  const from = queryDate(query.from, "from");
  if (from) andConditions.push({ endTime: { gte: from } });
  const to = queryDate(query.to, "to");
  if (to) andConditions.push({ startTime: { lte: to } });
  const searchTerm = queryString(query.searchTerm);
  if (searchTerm) {
    andConditions.push({
      OR: [
        { reason: { contains: searchTerm, mode: "insensitive" } },
        { feeder: { name: { contains: searchTerm, mode: "insensitive" } } },
        { feeder: { code: { contains: searchTerm, mode: "insensitive" } } },
      ],
    });
  }
  const where: Prisma.LoadSheddingScheduleWhereInput = { AND: andConditions };

  const [data, total] = await prisma.$transaction([
    prisma.loadSheddingSchedule.findMany({
      where,
      skip,
      take: limit,
      orderBy,
      include: {
        feeder: { select: { id: true, name: true, code: true, priority: true } },
        createdBy: { select: { id: true, name: true } },
      },
    }),
    prisma.loadSheddingSchedule.count({ where }),
  ]);
  return { data, meta: buildMeta(page, limit, total) };
};

/** Upcoming + active schedules of one feeder. Cached until a schedule on that feeder changes. */
const upcomingForFeeder = (feederId: string) =>
  remember(feederCacheKey(feederId), 300, () =>
    prisma.loadSheddingSchedule.findMany({
      where: {
        feederId,
        isDeleted: false,
        status: { in: OPEN_STATUSES },
        endTime: { gt: new Date() },
      },
      orderBy: { startTime: "asc" },
      take: 20,
      select: { id: true, startTime: true, endTime: true, status: true, reason: true },
    }),
  );

const getByArea = async (areaId: string) => {
  const area = await prisma.area.findFirst({
    where: { id: areaId, isDeleted: false },
    select: { id: true, name: true, feeder: { select: { id: true, name: true, code: true } } },
  });
  if (!area) throw new AppError(httpStatus.NOT_FOUND, "Area not found");
  await syncStatuses();
  return { area, schedules: await upcomingForFeeder(area.feeder.id) };
};

const getMyArea = async (userId: string) => {
  const customer = await prisma.customer.findUnique({ where: { userId } });
  if (!customer) {
    throw new AppError(httpStatus.NOT_FOUND, "Complete your customer profile to see your area");
  }
  return getByArea(customer.areaId);
};

const getById = async (id: string) => {
  const schedule = await prisma.loadSheddingSchedule.findFirst({
    where: { id, isDeleted: false },
    include: {
      feeder: {
        select: {
          id: true,
          name: true,
          code: true,
          loadMw: true,
          priority: true,
          areas: { where: { isDeleted: false }, select: { id: true, name: true } },
        },
      },
      createdBy: { select: { id: true, name: true, email: true } },
    },
  });
  if (!schedule) throw new AppError(httpStatus.NOT_FOUND, "Schedule not found");
  return schedule;
};

// ------------------------------------------------------------------ change state

const reschedule = async (actorId: string, id: string, payload: TReschedule) => {
  const existing = await prisma.loadSheddingSchedule.findFirst({ where: { id, isDeleted: false } });
  if (!existing) throw new AppError(httpStatus.NOT_FOUND, "Schedule not found");
  if (existing.status !== "SCHEDULED") {
    throw new AppError(httpStatus.BAD_REQUEST, `A ${existing.status} schedule can't be changed`);
  }

  const updated = await prisma.$transaction(async (tx) => {
    await lockFeeder(tx, existing.feederId);
    const conflict = await findConflict(
      tx,
      existing.feederId,
      payload.startTime,
      payload.endTime,
      id,
    );
    if (conflict) {
      throw new AppError(
        httpStatus.CONFLICT,
        "The new time overlaps another schedule on this feeder",
      );
    }
    const result = await tx.loadSheddingSchedule.update({
      where: { id },
      data: { startTime: payload.startTime, endTime: payload.endTime, reason: payload.reason },
    });
    await notifyFeederCustomers(
      tx,
      existing.feederId,
      "Load shedding rescheduled",
      `New time: ${fmt(payload.startTime)} – ${fmt(payload.endTime)}`,
    );
    await writeAudit(
      {
        actorId,
        action: "SCHEDULE_RESCHEDULED",
        entity: "LoadSheddingSchedule",
        entityId: id,
        metadata: {
          from: { startTime: existing.startTime, endTime: existing.endTime },
          to: { startTime: payload.startTime, endTime: payload.endTime },
        },
      },
      tx,
    );
    return result;
  });

  await cache.del(feederCacheKey(existing.feederId));
  return updated;
};

const cancel = async (actorId: string, id: string, reason?: string) => {
  const existing = await prisma.loadSheddingSchedule.findFirst({ where: { id, isDeleted: false } });
  if (!existing) throw new AppError(httpStatus.NOT_FOUND, "Schedule not found");
  if (!OPEN_STATUSES.includes(existing.status)) {
    throw new AppError(httpStatus.BAD_REQUEST, `A ${existing.status} schedule can't be cancelled`);
  }

  const updated = await prisma.$transaction(async (tx) => {
    const result = await tx.loadSheddingSchedule.update({
      where: { id },
      data: { status: "CANCELLED" },
    });
    await notifyFeederCustomers(
      tx,
      existing.feederId,
      existing.status === "ACTIVE" ? "Power restored early" : "Load shedding cancelled",
      `The load shedding planned for ${fmt(existing.startTime)} has been cancelled.`,
    );
    await writeAudit(
      {
        actorId,
        action: "SCHEDULE_CANCELLED",
        entity: "LoadSheddingSchedule",
        entityId: id,
        metadata: { previousStatus: existing.status, reason },
      },
      tx,
    );
    return result;
  });

  await cache.del(feederCacheKey(existing.feederId));
  return updated;
};

const softDelete = async (actorId: string, id: string) => {
  await syncStatuses();
  const existing = await prisma.loadSheddingSchedule.findFirst({ where: { id, isDeleted: false } });
  if (!existing) throw new AppError(httpStatus.NOT_FOUND, "Schedule not found");
  if (OPEN_STATUSES.includes(existing.status)) {
    throw new AppError(
      httpStatus.BAD_REQUEST,
      `Cancel or complete a ${existing.status} schedule before deleting it`,
    );
  }
  const deleted = await prisma.loadSheddingSchedule.update({
    where: { id },
    data: { isDeleted: true, deletedAt: new Date() },
  });
  await writeAudit({
    actorId,
    action: "SCHEDULE_DELETED",
    entity: "LoadSheddingSchedule",
    entityId: id,
  });
  await cache.del(feederCacheKey(existing.feederId));
  return deleted;
};

export const ScheduleServices = {
  create,
  generate,
  getAll,
  getByArea,
  getMyArea,
  getById,
  reschedule,
  cancel,
  softDelete,
  syncStatuses,
};
