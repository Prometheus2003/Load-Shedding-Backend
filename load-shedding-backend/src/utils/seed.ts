import bcrypt from "bcryptjs";
import { config } from "../config/index.js";
import { prisma } from "../lib/prisma.js";

export const seedSuperAdmin = async () => {
  const exists = await prisma.user.findUnique({ where: { email: config.super_admin.email } });
  if (exists) return;

  await prisma.user.create({
    data: {
      name: "Super Admin",
      email: config.super_admin.email,
      password: await bcrypt.hash(config.super_admin.password, config.bcrypt_salt_rounds),
      role: "ADMIN",
      isVerified: true,
    },
  });
  console.log(`🌱 Super admin created: ${config.super_admin.email}`);
};
