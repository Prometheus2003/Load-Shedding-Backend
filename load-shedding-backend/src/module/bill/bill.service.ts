import httpStatus from "http-status";
import type {
  BillStatus,
  ConnectionType,
  Prisma,
  UserRole,
} from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { AppError } from "../../utils/AppError.js";
import { writeAudit } from "../../utils/auditLog.js";
import { notifyUsers } from "../../utils/notify.js";
import { buildMeta, getPagination } from "../../utils/pagination.js";
import { FLAT_RATES, RESIDENTIAL_SLABS, type TCreateBill, VAT_RATE } from "./bill.interface.js";

type TActor = { userId: string; role: UserRole };

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Energy charge + 5 % VAT. Returns a line-by-line breakdown so the customer can see the maths. */
export const calculateBill = (units: number, type: ConnectionType) => {
  const lines: { slab: string; units: number; rate: number; amount: number }[] = [];

  if (type === "RESIDENTIAL") {
    let remaining = units;
    let lower = 0;
    for (const { upTo, rate } of RESIDENTIAL_SLABS) {
      if (remaining <= 0) break;
      const inSlab = Math.min(remaining, upTo - lower);
      lines.push({
        slab: `${lower + 1}-${upTo === Number.POSITIVE_INFINITY ? "∞" : upTo}`,
        units: inSlab,
        rate,
        amount: round2(inSlab * rate),
      });
      remaining -= inSlab;
      lower = upTo;
    }
  } else {
    const rate = FLAT_RATES[type];
    lines.push({ slab: "flat", units, rate, amount: round2(units * rate) });
  }

  const energyCharge = round2(lines.reduce((s, l) => s + l.amount, 0));
  const vat = round2(energyCharge * VAT_RATE);
  const amount = round2(energyCharge + vat);
  const effectiveRate = units ? round2(energyCharge / units) : 0;
  return { lines, energyCharge, vat, amount, effectiveRate };
};

const nextMonth15th = (billingMonth: string) => {
  const [y, m] = billingMonth.split("-").map(Number);
  return new Date(Date.UTC(m === 12 ? y + 1 : y, m % 12, 15, 17, 59, 59)); // 23:59 Dhaka time
};

const create = async (actorId: string, payload: TCreateBill) => {
  const customer = await prisma.customer.findFirst({
    where: { id: payload.customerId, isDeleted: false },
    select: { id: true, userId: true, connectionType: true, meterNumber: true },
  });
  if (!customer) throw new AppError(httpStatus.NOT_FOUND, "Customer not found");

  const calc = calculateBill(payload.unitsConsumed, customer.connectionType);

  // The @@unique([customerId, billingMonth]) constraint makes double billing impossible (409)
  const bill = await prisma.$transaction(async (tx) => {
    const created = await tx.bill.create({
      data: {
        customerId: customer.id,
        billingMonth: payload.billingMonth,
        unitsConsumed: payload.unitsConsumed,
        ratePerUnit: calc.effectiveRate,
        amount: calc.amount,
        dueDate: payload.dueDate ?? nextMonth15th(payload.billingMonth),
      },
    });
    await notifyUsers(
      [customer.userId],
      "BILL",
      `Bill for ${payload.billingMonth}`,
      `৳${calc.amount} for ${payload.unitsConsumed} kWh. Due ${created.dueDate.toDateString()}.`,
      tx,
    );
    await writeAudit(
      {
        actorId,
        action: "BILL_CREATED",
        entity: "Bill",
        entityId: created.id,
        metadata: { amount: calc.amount, billingMonth: payload.billingMonth },
      },
      tx,
    );
    return created;
  });
  return { ...bill, breakdown: calc };
};

const scopeFor = async (actor: TActor): Promise<Prisma.BillWhereInput> => {
  if (actor.role === "ADMIN") return {};
  const customer = await prisma.customer.findUnique({ where: { userId: actor.userId } });
  return { customerId: customer?.id ?? "none" };
};

const getAll = async (actor: TActor, query: Record<string, unknown>) => {
  const { page, limit, skip, orderBy } = getPagination(
    query,
    ["createdAt", "billingMonth", "amount", "dueDate"],
    "billingMonth",
  );
  const andConditions: Prisma.BillWhereInput[] = [{ isDeleted: false }, await scopeFor(actor)];
  if (typeof query.status === "string") andConditions.push({ status: query.status as BillStatus });
  if (typeof query.billingMonth === "string") {
    andConditions.push({ billingMonth: query.billingMonth });
  }
  if (typeof query.customerId === "string") andConditions.push({ customerId: query.customerId });
  if (typeof query.searchTerm === "string" && query.searchTerm) {
    andConditions.push({
      customer: {
        OR: [
          { meterNumber: { contains: query.searchTerm, mode: "insensitive" } },
          { user: { name: { contains: query.searchTerm, mode: "insensitive" } } },
        ],
      },
    });
  }
  const where: Prisma.BillWhereInput = { AND: andConditions };

  const [data, total] = await prisma.$transaction([
    prisma.bill.findMany({
      where,
      skip,
      take: limit,
      orderBy,
      include: {
        customer: { select: { meterNumber: true, user: { select: { name: true } } } },
      },
    }),
    prisma.bill.count({ where }),
  ]);
  return { data, meta: buildMeta(page, limit, total) };
};

const getById = async (actor: TActor, id: string) => {
  const bill = await prisma.bill.findFirst({
    where: { AND: [{ id, isDeleted: false }, await scopeFor(actor)] },
    include: {
      customer: {
        select: {
          meterNumber: true,
          connectionType: true,
          address: true,
          user: { select: { name: true, email: true } },
        },
      },
      payments: {
        orderBy: { createdAt: "desc" },
        select: { id: true, status: true, amount: true, paidAt: true, createdAt: true },
      },
    },
  });
  if (!bill) throw new AppError(httpStatus.NOT_FOUND, "Bill not found");
  return { ...bill, breakdown: calculateBill(bill.unitsConsumed, bill.customer.connectionType) };
};

const softDelete = async (actorId: string, id: string) => {
  const bill = await prisma.bill.findFirst({ where: { id, isDeleted: false } });
  if (!bill) throw new AppError(httpStatus.NOT_FOUND, "Bill not found");
  if (bill.status === "PAID")
    throw new AppError(httpStatus.BAD_REQUEST, "A paid bill can't be deleted");
  const deleted = await prisma.bill.update({
    where: { id },
    data: { isDeleted: true, deletedAt: new Date() },
  });
  await writeAudit({ actorId, action: "BILL_DELETED", entity: "Bill", entityId: id });
  return deleted;
};

export const BillServices = { create, getAll, getById, softDelete };
