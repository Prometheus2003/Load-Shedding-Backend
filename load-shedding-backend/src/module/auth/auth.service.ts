import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { OAuth2Client } from "google-auth-library";
import httpStatus from "http-status";
import { config } from "../../config/index.js";
import type { User } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { cache } from "../../lib/redis.js";
import { AppError } from "../../utils/AppError.js";
import { writeAudit } from "../../utils/auditLog.js";
import { jwtUtils } from "../../utils/jwtUtils.js";
import { issueOtp, verifyOtp } from "../../utils/otp.js";
import type {
  TChangePasswordPayload,
  TLoginPayload,
  TRegisterPayload,
  TResetPasswordPayload,
} from "./auth.interface.js";

const googleRedirectUri = () =>
  `${config.backend_url.replace(/\/+$/, "")}/api/v1/auth/google/callback`;

const googleClient = () => {
  if (!config.google.client_id) {
    throw new AppError(httpStatus.SERVICE_UNAVAILABLE, "Google login is not configured");
  }
  return new OAuth2Client(
    config.google.client_id,
    config.google.client_secret,
    googleRedirectUri(),
  );
};

/** Never send the password hash to the client. */
const safeUser = ({ password: _password, ...user }: User) => user;

const issueTokens = (user: Pick<User, "id" | "email" | "role">) => {
  const payload = { userId: user.id, email: user.email, role: user.role };
  return {
    accessToken: jwtUtils.createAccessToken(payload),
    refreshToken: jwtUtils.createRefreshToken(payload),
  };
};

const assertCanLogin = (user: User | null): User => {
  if (!user || user.isDeleted) throw new AppError(httpStatus.NOT_FOUND, "User not found");
  if (user.status === "BLOCKED")
    throw new AppError(httpStatus.FORBIDDEN, "Your account is blocked");
  return user;
};

// ---------------------------------------------------------------- register / verify

const register = async (payload: TRegisterPayload) => {
  const { name, email, password, phone, meterNumber, address, areaId, connectionType } = payload;

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing)
    throw new AppError(httpStatus.CONFLICT, "An account with this email already exists");

  const area = await prisma.area.findFirst({ where: { id: areaId, isDeleted: false } });
  if (!area) throw new AppError(httpStatus.NOT_FOUND, "Area not found");

  const hashed = await bcrypt.hash(password, config.bcrypt_salt_rounds);

  // User + Customer profile must be created together: if the profile insert fails
  // (e.g. duplicate meter number) the user row is rolled back too.
  const user = await prisma.$transaction(async (tx) => {
    const created = await tx.user.create({
      data: { name, email, phone, password: hashed, role: "CUSTOMER" },
    });
    await tx.customer.create({
      data: { userId: created.id, meterNumber, address, areaId, connectionType },
    });
    await writeAudit(
      { actorId: created.id, action: "USER_REGISTERED", entity: "User", entityId: created.id },
      tx,
    );
    return created;
  });

  await issueOtp("email-verification", email, name);
  return safeUser(user);
};

const verifyEmail = async (email: string, otp: string) => {
  const user = assertCanLogin(await prisma.user.findUnique({ where: { email } }));
  if (user.isVerified) throw new AppError(httpStatus.BAD_REQUEST, "Email is already verified");

  await verifyOtp("email-verification", email, otp);
  const updated = await prisma.user.update({ where: { id: user.id }, data: { isVerified: true } });
  return { user: safeUser(updated), ...issueTokens(updated) };
};

const resendOtp = async (email: string) => {
  const user = assertCanLogin(await prisma.user.findUnique({ where: { email } }));
  if (user.isVerified) throw new AppError(httpStatus.BAD_REQUEST, "Email is already verified");
  await issueOtp("email-verification", email, user.name);
};

// ---------------------------------------------------------------- login / tokens

const login = async ({ email, password }: TLoginPayload) => {
  const user = await prisma.user.findUnique({ where: { email } });

  // Same message for "no such user" and "wrong password" so attackers can't probe which emails exist
  if (!user?.password || user.isDeleted || !(await bcrypt.compare(password, user.password))) {
    throw new AppError(httpStatus.UNAUTHORIZED, "Invalid email or password");
  }
  if (user.status === "BLOCKED")
    throw new AppError(httpStatus.FORBIDDEN, "Your account is blocked");
  if (!user.isVerified) {
    throw new AppError(httpStatus.FORBIDDEN, "Please verify your email before logging in");
  }

  return { user: safeUser(user), ...issueTokens(user) };
};

const refreshToken = async (token?: string) => {
  if (!token) throw new AppError(httpStatus.UNAUTHORIZED, "Refresh token is missing");
  const decoded = jwtUtils.verifyRefreshToken(token);
  const user = assertCanLogin(await prisma.user.findUnique({ where: { id: decoded.userId } }));
  // Issue a fresh pair (rotation): the role in the new token reflects any admin change
  return issueTokens(user);
};

const changePassword = async (userId: string, payload: TChangePasswordPayload) => {
  const user = assertCanLogin(await prisma.user.findUnique({ where: { id: userId } }));
  if (!user.password) {
    throw new AppError(
      httpStatus.BAD_REQUEST,
      "This account signs in with Google and has no password",
    );
  }
  if (!(await bcrypt.compare(payload.oldPassword, user.password))) {
    throw new AppError(httpStatus.UNAUTHORIZED, "Old password is incorrect");
  }
  await prisma.user.update({
    where: { id: userId },
    data: { password: await bcrypt.hash(payload.newPassword, config.bcrypt_salt_rounds) },
  });
  await writeAudit({
    actorId: userId,
    action: "PASSWORD_CHANGED",
    entity: "User",
    entityId: userId,
  });
};

const forgotPassword = async (email: string) => {
  const user = await prisma.user.findUnique({ where: { email } });
  // Respond the same whether or not the email exists (no account enumeration)
  if (!user || user.isDeleted || user.status === "BLOCKED") return;
  await issueOtp("password-reset", email, user.name);
};

const resetPassword = async ({ email, otp, newPassword }: TResetPasswordPayload) => {
  const user = assertCanLogin(await prisma.user.findUnique({ where: { email } }));
  await verifyOtp("password-reset", email, otp);
  await prisma.user.update({
    where: { id: user.id },
    data: {
      password: await bcrypt.hash(newPassword, config.bcrypt_salt_rounds),
      isVerified: true, // they proved they own the inbox
    },
  });
  await writeAudit({
    actorId: user.id,
    action: "PASSWORD_RESET",
    entity: "User",
    entityId: user.id,
  });
};

// ---------------------------------------------------------------- Google (GCP OAuth 2.0)

/** Step 1: build Google's consent-screen URL. `state` is a random value we check on return (CSRF protection). */
const getGoogleAuthUrl = async () => {
  const state = randomBytes(16).toString("hex");
  await cache.set(`google-oauth-state:${state}`, "1", 10 * 60);
  return googleClient().generateAuthUrl({
    access_type: "online",
    scope: ["openid", "email", "profile"],
    prompt: "select_account",
    state,
  });
};

/** Finds the user by googleId or email, or creates a CUSTOMER account. */
const loginWithGoogleIdToken = async (idToken: string) => {
  const ticket = await googleClient()
    .verifyIdToken({ idToken, audience: config.google.client_id })
    .catch(() => {
      throw new AppError(httpStatus.UNAUTHORIZED, "Invalid or expired Google ID token");
    });
  const profile = ticket.getPayload();
  if (!profile?.email || !profile.email_verified) {
    throw new AppError(httpStatus.UNAUTHORIZED, "Google account email is not verified");
  }
  const email = profile.email.toLowerCase();

  let user = await prisma.user.findFirst({
    where: { OR: [{ googleId: profile.sub }, { email }] },
  });

  if (user) {
    assertCanLogin(user);
    // Link Google to an existing email/password account the first time they use Google
    if (!user.googleId) {
      user = await prisma.user.update({
        where: { id: user.id },
        data: {
          googleId: profile.sub,
          isVerified: true,
          avatarUrl: user.avatarUrl ?? profile.picture,
        },
      });
    }
  } else {
    user = await prisma.user.create({
      data: {
        name: profile.name ?? email.split("@")[0],
        email,
        googleId: profile.sub,
        avatarUrl: profile.picture,
        authProvider: "GOOGLE",
        isVerified: true,
        role: "CUSTOMER",
      },
    });
    await writeAudit({
      actorId: user.id,
      action: "USER_REGISTERED_GOOGLE",
      entity: "User",
      entityId: user.id,
    });
  }

  const customer = await prisma.customer.findUnique({ where: { userId: user.id } });
  return {
    user: safeUser(user),
    // Google gives us no meter number/area, so new Google customers must finish their profile
    needsProfileCompletion: user.role === "CUSTOMER" && !customer,
    ...issueTokens(user),
  };
};

/** Step 2: Google redirects back with ?code&state. Exchange the code for an id_token and log in. */
const handleGoogleCallback = async (code: string, state: string) => {
  const stateKey = `google-oauth-state:${state}`;
  if (!(await cache.get(stateKey))) {
    throw new AppError(httpStatus.BAD_REQUEST, "Invalid or expired OAuth state");
  }
  await cache.del(stateKey);

  const { tokens } = await googleClient()
    .getToken(code)
    .catch(() => {
      throw new AppError(httpStatus.UNAUTHORIZED, "Invalid or expired Google authorization code");
    });
  if (!tokens.id_token)
    throw new AppError(httpStatus.UNAUTHORIZED, "Google did not return an id token");
  return loginWithGoogleIdToken(tokens.id_token);
};

export const AuthServices = {
  register,
  verifyEmail,
  resendOtp,
  login,
  refreshToken,
  changePassword,
  forgotPassword,
  resetPassword,
  getGoogleAuthUrl,
  handleGoogleCallback,
  loginWithGoogleIdToken,
};
