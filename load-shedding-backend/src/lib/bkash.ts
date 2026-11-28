import httpStatus from "http-status";
import { config } from "../config/index.js";
import { AppError } from "../utils/AppError.js";
import { cache } from "./redis.js";

/**
 * bKash Tokenized Checkout (API v1.2.0-beta) — a thin client over its 5 endpoints.
 *
 *   1. token/grant      app credentials → id_token (valid 1 h) + refresh_token
 *   2. token/refresh    refresh_token → new id_token (no password needed)
 *   3. create           amount + callbackURL → paymentID + bkashURL (the customer pays there)
 *   4. execute          paymentID → trxID   (actually moves the money, call after the callback)
 *   5. payment/status   paymentID → current transactionStatus (recovery when execute is unclear)
 *
 * Every response carries statusCode: "0000" means success, anything else is an error.
 */

export interface BkashCreateResponse {
  paymentID: string;
  bkashURL: string;
  transactionStatus: string;
  amount: string;
  merchantInvoiceNumber: string;
  statusCode: string;
  statusMessage: string;
}

export interface BkashPaymentResult {
  paymentID: string;
  trxID?: string;
  transactionStatus: string; // "Initiated" | "Completed" | "Cancelled" | "Failed" | ...
  amount: string;
  currency: string;
  merchantInvoiceNumber?: string;
  customerMsisdn?: string;
  statusCode: string;
  statusMessage: string;
}

const TOKEN_KEY = "bkash:id_token";
const REFRESH_KEY = "bkash:refresh_token";

const isConfigured = () =>
  Boolean(
    config.bkash.username &&
      config.bkash.password &&
      config.bkash.app_key &&
      config.bkash.app_secret,
  );

const call = async <T>(path: string, body: unknown, headers: Record<string, string>) => {
  const res = await fetch(`${config.bkash.base_url}/tokenized/checkout/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000), // bKash asks merchants to wait up to 30 s
  });
  const data = (await res.json().catch(() => ({}))) as T & {
    statusCode?: string;
    statusMessage?: string;
    errorCode?: string;
    errorMessage?: string;
  };
  return data;
};

const assertOk = <T extends { statusCode?: string; statusMessage?: string; errorMessage?: string }>(
  data: T,
  action: string,
) => {
  if (data.statusCode !== "0000") {
    throw new AppError(
      httpStatus.BAD_GATEWAY,
      `bKash ${action} failed: ${data.statusMessage ?? data.errorMessage ?? "unknown error"} (${data.statusCode ?? "no code"})`,
    );
  }
  return data;
};

/**
 * Returns a valid id_token. Tokens are cached in Redis for 55 min (they live 60), so we call
 * grant about once an hour instead of on every payment — bKash rate-limits grant calls.
 */
const getToken = async (): Promise<string> => {
  if (!isConfigured()) {
    throw new AppError(httpStatus.SERVICE_UNAVAILABLE, "bKash payment is not configured");
  }
  const cached = await cache.get(TOKEN_KEY);
  if (cached) return cached;

  const credentials = { username: config.bkash.username, password: config.bkash.password };
  const refreshToken = await cache.get(REFRESH_KEY);

  type TokenRes = { id_token: string; refresh_token: string; expires_in: number };
  let data = refreshToken
    ? await call<TokenRes>(
        "token/refresh",
        {
          app_key: config.bkash.app_key,
          app_secret: config.bkash.app_secret,
          refresh_token: refreshToken,
        },
        credentials,
      )
    : null;

  if (data?.statusCode !== "0000") {
    data = assertOk(
      await call<TokenRes>(
        "token/grant",
        { app_key: config.bkash.app_key, app_secret: config.bkash.app_secret },
        credentials,
      ),
      "token grant",
    );
  }

  await cache.set(TOKEN_KEY, data.id_token, Math.max(data.expires_in - 300, 60));
  await cache.set(REFRESH_KEY, data.refresh_token, 28 * 24 * 3600);
  return data.id_token;
};

const authHeaders = async () => ({
  // Note: bKash wants the raw token here, NOT "Bearer <token>"
  Authorization: await getToken(),
  "X-APP-Key": config.bkash.app_key,
});

const createPayment = async (input: {
  amount: number;
  invoice: string;
  payerReference: string;
  callbackURL: string;
}) =>
  assertOk(
    await call<BkashCreateResponse>(
      "create",
      {
        mode: "0011", // 0011 = checkout without saving the wallet (agreement-less)
        payerReference: input.payerReference,
        callbackURL: input.callbackURL,
        amount: input.amount.toFixed(2),
        currency: "BDT",
        intent: "sale",
        merchantInvoiceNumber: input.invoice,
      },
      await authHeaders(),
    ),
    "create payment",
  );

/** Execute returns the result even on business failure, so the caller inspects transactionStatus. */
const executePayment = async (paymentID: string) =>
  call<BkashPaymentResult>("execute", { paymentID }, await authHeaders());

const queryPayment = async (paymentID: string) =>
  assertOk(
    await call<BkashPaymentResult>("payment/status", { paymentID }, await authHeaders()),
    "query payment",
  );

export const bkash = { isConfigured, createPayment, executePayment, queryPayment };
