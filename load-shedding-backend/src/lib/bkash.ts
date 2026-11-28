import httpStatus from "http-status";
import { config } from "../config/index.js";
import { AppError } from "../utils/AppError.js";
import { cache } from "./redis.js";

/**
 * bKash Tokenized Checkout (v1.2.0-beta), following the PH Healthcare reference project.
 *
 *   token/grant     app key/secret + username/password → id_token (1 h) + refresh_token (28 days)
 *   token/refresh   refresh_token → new id_token (no new grant needed)
 *   create          amount + callbackURL + merchantInvoiceNumber → paymentID + bkashURL
 *   execute         paymentID → trxID   (call after bKash redirects back to our callback)
 *   payment/status  paymentID → transactionStatus (recovery when execute is unclear)
 *   payment/refund  paymentID + trxID + amount → refundTrxID
 *
 * Every response carries statusCode: "0000" = success.
 */

const ID_TOKEN_KEY = "bkash:idToken";
const REFRESH_TOKEN_KEY = "bkash:refreshToken";
const TEN_MINUTES = 600;

export interface BkashResult {
  statusCode?: string;
  statusMessage?: string;
  paymentID?: string;
  bkashURL?: string;
  trxID?: string;
  transactionStatus?: string; // Initiated | Completed | Cancelled | Failed ...
  amount?: string;
  currency?: string;
  merchantInvoiceNumber?: string;
  paymentExecuteTime?: string;
  customerMsisdn?: string;
  refundTrxID?: string;
  originalTrxID?: string;
  completedTime?: string;
  errorCode?: string;
  errorMessage?: string;
}

const credentialHeaders = () => ({
  "Content-Type": "application/json",
  Accept: "application/json",
  username: config.bkash.username,
  password: config.bkash.password,
});

const post = async (path: string, headers: Record<string, string>, body: unknown) => {
  try {
    const response = await fetch(`${config.bkash.base_url}/tokenized/checkout/${path}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000), // bKash asks merchants to wait up to 30 s
    });
    return (await response.json()) as BkashResult & {
      id_token?: string;
      refresh_token?: string;
      expires_in?: number;
    };
  } catch (error) {
    throw new AppError(httpStatus.BAD_GATEWAY, `bKash is unreachable: ${(error as Error).message}`);
  }
};

/**
 * Same strategy as the reference `getBkashIdToken()`:
 *  1. id token still has > 10 min left            → reuse it
 *  2. id token (almost) expired, refresh token OK → token/refresh
 *  3. otherwise                                    → token/grant (and store both tokens)
 * Tokens live in Redis, so every server instance shares them and bKash isn't asked on every payment.
 */
export const getBkashIdToken = async (): Promise<string> => {
  if (!config.bkash.username || !config.bkash.app_key) {
    throw new AppError(httpStatus.SERVICE_UNAVAILABLE, "bKash payment is not configured");
  }

  const idToken = await cache.get(ID_TOKEN_KEY);
  const idTokenTTL = await cache.ttl(ID_TOKEN_KEY);
  const refreshToken = await cache.get(REFRESH_TOKEN_KEY);
  const refreshTokenTTL = await cache.ttl(REFRESH_TOKEN_KEY);

  if (idToken && idTokenTTL > TEN_MINUTES) return idToken;

  if (refreshToken && refreshTokenTTL > TEN_MINUTES) {
    const refreshed = await post("token/refresh", credentialHeaders(), {
      app_key: config.bkash.app_key,
      app_secret: config.bkash.app_secret,
      refresh_token: refreshToken,
    });
    if (refreshed.id_token) {
      await cache.set(ID_TOKEN_KEY, refreshed.id_token, 60 * 60);
      return refreshed.id_token;
    }
    // refresh failed (e.g. revoked) → fall through to a fresh grant
  }

  const granted = await post("token/grant", credentialHeaders(), {
    app_key: config.bkash.app_key,
    app_secret: config.bkash.app_secret,
  });
  if (!granted.id_token || !granted.refresh_token) {
    throw new AppError(
      httpStatus.BAD_GATEWAY,
      `bKash access token grant failed: ${granted.statusMessage ?? granted.errorMessage ?? "unknown"}`,
    );
  }
  await cache.set(ID_TOKEN_KEY, granted.id_token, 60 * 60); // 1 hour
  await cache.set(REFRESH_TOKEN_KEY, granted.refresh_token, 60 * 60 * 24 * 28); // 28 days
  return granted.id_token;
};

const authorizedPost = async (path: string, body: unknown) =>
  post(
    path,
    {
      "Content-Type": "application/json",
      Accept: "application/json",
      // bKash wants the raw token here — NOT "Bearer <token>"
      Authorization: await getBkashIdToken(),
      "X-App-Key": config.bkash.app_key,
    },
    body,
  );

export const isBkashSuccess = (r: BkashResult) => r.statusCode === "0000";

const callbackBase = () => config.bkash.callback_url.replace(/\/+$/, "");

export const bkash = {
  createPayment: (input: {
    amount: string;
    payerReference: string;
    merchantInvoiceNumber: string;
  }) =>
    authorizedPost("create", {
      mode: "0011", // checkout without saving the wallet (agreement-less)
      payerReference: input.payerReference,
      callbackURL: `${callbackBase()}/bills/payment/callback`,
      amount: input.amount,
      currency: "BDT",
      intent: "sale",
      merchantInvoiceNumber: input.merchantInvoiceNumber,
    }),

  executePayment: (paymentID: string) => authorizedPost("execute", { paymentID }),

  queryPayment: (paymentID: string) => authorizedPost("payment/status", { paymentID }),

  refundPayment: (input: { paymentID: string; trxID: string; amount: string; reason: string }) =>
    authorizedPost("payment/refund", { ...input, sku: "electricity-bill" }),
};
