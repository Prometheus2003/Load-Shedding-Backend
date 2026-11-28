/**
 * Demo data for evaluation: `npm run db:seed` (runs via prisma.config.ts → migrations.seed).
 * Idempotent: every record is upserted by a unique key, so running it twice is safe.
 *
 * Logins created:
 *   ADMIN       admin@loadshedding.com       / Admin@12345   (from SUPER_ADMIN_* env)
 *   TECHNICIAN  technician@loadshedding.com  / Tech@12345
 *   CUSTOMER    customer@loadshedding.com    / Customer@123
 */
import bcrypt from "bcryptjs";
import { config } from "../config/index.js";
import type { FeederPriority } from "../generated/prisma/enums.js";
import { prisma } from "../lib/prisma.js";
import { calculateBill } from "../module/bill/bill.service.js";
import { seedSuperAdmin } from "./seed.js";

const hash = (p: string) => bcrypt.hash(p, config.bcrypt_salt_rounds);

const grid: {
  zone: { name: string; code: string };
  substations: {
    name: string;
    code: string;
    capacityMw: number;
    feeders: {
      name: string;
      code: string;
      loadMw: number;
      priority: FeederPriority;
      areas: string[];
    }[];
  }[];
}[] = [
  {
    zone: { name: "Dhaka North", code: "DHK-N" },
    substations: [
      {
        name: "Uttara 132/33kV",
        code: "UTR-132",
        capacityMw: 120,
        feeders: [
          {
            name: "Uttara Sector 7",
            code: "UTR-F07",
            loadMw: 30,
            priority: "LOW",
            areas: ["Sector 7", "Sector 6"],
          },
          {
            name: "Uttara Sector 3",
            code: "UTR-F03",
            loadMw: 20,
            priority: "NORMAL",
            areas: ["Sector 3", "Sector 4"],
          },
          {
            name: "Uttara Sector 11",
            code: "UTR-F11",
            loadMw: 25,
            priority: "HIGH",
            areas: ["Sector 11"],
          },
          {
            name: "Uttara Hospital Line",
            code: "UTR-HSP",
            loadMw: 10,
            priority: "CRITICAL",
            areas: ["Hospital Zone"],
          },
        ],
      },
      {
        name: "Mirpur 132/33kV",
        code: "MRP-132",
        capacityMw: 100,
        feeders: [
          {
            name: "Mirpur 10",
            code: "MRP-F10",
            loadMw: 35,
            priority: "NORMAL",
            areas: ["Mirpur 10", "Kazipara"],
          },
          { name: "Mirpur 1", code: "MRP-F01", loadMw: 25, priority: "LOW", areas: ["Mirpur 1"] },
        ],
      },
    ],
  },
  {
    zone: { name: "Dhaka South", code: "DHK-S" },
    substations: [
      {
        name: "Dhanmondi 132/33kV",
        code: "DMD-132",
        capacityMw: 90,
        feeders: [
          {
            name: "Dhanmondi 27",
            code: "DMD-F27",
            loadMw: 30,
            priority: "HIGH",
            areas: ["Road 27", "Road 15"],
          },
          { name: "Jigatola", code: "DMD-FJG", loadMw: 20, priority: "LOW", areas: ["Jigatola"] },
        ],
      },
    ],
  },
];

const main = async () => {
  await seedSuperAdmin();
  const admin = await prisma.user.findUniqueOrThrow({ where: { email: config.super_admin.email } });

  // ---- grid
  const areaIds: Record<string, string> = {};
  const zoneIds: Record<string, string> = {};
  for (const { zone, substations } of grid) {
    const z = await prisma.zone.upsert({ where: { code: zone.code }, update: {}, create: zone });
    zoneIds[zone.code] = z.id;
    for (const { feeders, ...s } of substations) {
      const sub = await prisma.substation.upsert({
        where: { code: s.code },
        update: {},
        create: { ...s, zoneId: z.id },
      });
      for (const { areas, ...f } of feeders) {
        const feeder = await prisma.feeder.upsert({
          where: { code: f.code },
          update: {},
          create: { ...f, substationId: sub.id },
        });
        for (const name of areas) {
          const area = await prisma.area.upsert({
            where: { feederId_name: { feederId: feeder.id, name } },
            update: {},
            create: { name, feederId: feeder.id, postCode: "1230" },
          });
          areaIds[name] = area.id;
        }
      }
    }
  }

  // ---- technicians
  const technicians = [
    {
      name: "Karim Mia",
      email: "technician@loadshedding.com",
      employeeId: "DEMO-TECH-001",
      zone: "DHK-N",
    },
    {
      name: "Selim Reza",
      email: "selim.tech@loadshedding.com",
      employeeId: "DEMO-TECH-002",
      zone: "DHK-N",
    },
    {
      name: "Nasrin Akter",
      email: "nasrin.tech@loadshedding.com",
      employeeId: "DEMO-TECH-003",
      zone: "DHK-S",
    },
  ];
  for (const t of technicians) {
    await prisma.user.upsert({
      where: { email: t.email },
      update: {},
      create: {
        name: t.name,
        email: t.email,
        password: await hash("Tech@12345"),
        role: "TECHNICIAN",
        isVerified: true,
        technician: { create: { employeeId: t.employeeId, zoneId: zoneIds[t.zone] } },
      },
    });
  }

  // ---- customers
  const customers = [
    {
      name: "Rahim Uddin",
      email: "customer@loadshedding.com",
      meter: "DEMO-MTR-0001",
      area: "Sector 7",
      type: "RESIDENTIAL",
    },
    {
      name: "Fatema Begum",
      email: "fatema@loadshedding.com",
      meter: "DEMO-MTR-0002",
      area: "Sector 3",
      type: "RESIDENTIAL",
    },
    {
      name: "Dhanmondi Cafe",
      email: "cafe@loadshedding.com",
      meter: "DEMO-MTR-0003",
      area: "Road 27",
      type: "COMMERCIAL",
    },
  ] as const;
  for (const c of customers) {
    const user = await prisma.user.upsert({
      where: { email: c.email },
      update: {},
      create: {
        name: c.name,
        email: c.email,
        phone: "01712345678",
        password: await hash("Customer@123"),
        role: "CUSTOMER",
        isVerified: true,
        customer: {
          create: {
            meterNumber: c.meter,
            address: `House 12, ${c.area}, Dhaka`,
            areaId: areaIds[c.area],
            connectionType: c.type,
          },
        },
      },
      include: { customer: true },
    });

    // Two months of bills each: last month UNPAID (pay it in the demo), the one before PAID
    const customer =
      user.customer ?? (await prisma.customer.findUniqueOrThrow({ where: { userId: user.id } }));
    for (const [month, units, status] of [
      ["2026-09", 180, "PAID"],
      ["2026-10", 260, "UNPAID"],
    ] as const) {
      const calc = calculateBill(units, customer.connectionType);
      await prisma.bill.upsert({
        where: { customerId_billingMonth: { customerId: customer.id, billingMonth: month } },
        update: {},
        create: {
          customerId: customer.id,
          billingMonth: month,
          unitsConsumed: units,
          ratePerUnit: calc.effectiveRate,
          amount: calc.amount,
          dueDate: new Date(`${month}-28T17:59:59Z`),
          status,
          paidAt: status === "PAID" ? new Date(`${month}-20T10:00:00Z`) : null,
        },
      });
    }
  }

  await prisma.auditLog.create({
    data: { actorId: admin.id, action: "DEMO_DATA_SEEDED", entity: "System" },
  });

  console.log("🌱 Demo data ready:");
  console.log("   ADMIN      ", config.super_admin.email, "/", config.super_admin.password);
  console.log("   TECHNICIAN  technician@loadshedding.com / Tech@12345");
  console.log("   CUSTOMER    customer@loadshedding.com / Customer@123");
};

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
