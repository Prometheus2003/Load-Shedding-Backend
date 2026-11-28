import httpStatus from "http-status";
import { uploadToCloudinary } from "../../lib/cloudinary.js";
import { prisma } from "../../lib/prisma.js";
import { AppError } from "../../utils/AppError.js";
import { compact } from "../../utils/compact.js";
import type { TCompleteCustomerProfile, TUpdateMePayload } from "./user.interface.js";

// `select` returns only what the client needs, and guarantees the password hash never leaks.
export const userPublicSelect = {
  id: true,
  name: true,
  email: true,
  phone: true,
  avatarUrl: true,
  role: true,
  status: true,
  authProvider: true,
  isVerified: true,
  createdAt: true,
} as const;

const getMe = async (userId: string) => {
  return prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: {
      ...userPublicSelect,
      customer: {
        select: {
          id: true,
          meterNumber: true,
          address: true,
          connectionType: true,
          area: {
            select: {
              id: true,
              name: true,
              feeder: {
                select: {
                  id: true,
                  name: true,
                  code: true,
                  substation: {
                    select: { id: true, name: true, zone: { select: { id: true, name: true } } },
                  },
                },
              },
            },
          },
        },
      },
      technician: {
        select: {
          id: true,
          employeeId: true,
          isAvailable: true,
          zone: { select: { id: true, name: true } },
        },
      },
    },
  });
};

const updateMe = async (userId: string, payload: TUpdateMePayload, file?: Express.Multer.File) => {
  const { address, ...userFields } = payload;
  const avatarUrl = file ? await uploadToCloudinary(file, "avatars") : undefined;

  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: userId }, data: compact({ ...userFields, avatarUrl }) });
    if (address) {
      // updateMany so it's a no-op for non-customers instead of throwing "not found"
      await tx.customer.updateMany({ where: { userId }, data: { address } });
    }
  });
  return getMe(userId);
};

/** Google sign-ups have no meter/area yet. This creates their Customer profile. */
const completeCustomerProfile = async (userId: string, payload: TCompleteCustomerProfile) => {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    include: { customer: true },
  });
  if (user.role !== "CUSTOMER") {
    throw new AppError(httpStatus.FORBIDDEN, "Only customers have a customer profile");
  }
  if (user.customer) throw new AppError(httpStatus.CONFLICT, "Customer profile already exists");

  const area = await prisma.area.findFirst({ where: { id: payload.areaId, isDeleted: false } });
  if (!area) throw new AppError(httpStatus.NOT_FOUND, "Area not found");

  await prisma.customer.create({ data: { userId, ...payload } });
  return getMe(userId);
};

const setAvailability = async (userId: string, isAvailable: boolean) => {
  const technician = await prisma.technician.findUnique({ where: { userId } });
  if (!technician) throw new AppError(httpStatus.NOT_FOUND, "Technician profile not found");
  return prisma.technician.update({
    where: { id: technician.id },
    data: { isAvailable },
    select: { id: true, employeeId: true, isAvailable: true },
  });
};

export const UserServices = { getMe, updateMe, completeCustomerProfile, setAvailability };
