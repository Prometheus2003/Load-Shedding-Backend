import type { Prisma } from "../generated/prisma/client.js";
import { prisma } from "../lib/prisma.js";

type Db = Prisma.TransactionClient | typeof prisma;

interface TAudit {
  actorId?: string | null;
  action: string;
  entity: string;
  entityId?: string;
  metadata?: Prisma.InputJsonValue;
}

export const writeAudit = (data: TAudit, db: Db = prisma) => db.auditLog.create({ data });
