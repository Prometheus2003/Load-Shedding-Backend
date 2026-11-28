import httpStatus from "http-status";
import Stripe from "stripe";
import { config } from "../config/index.js";
import { AppError } from "../utils/AppError.js";

let client: Stripe | null = null;

/** Lazily creates the Stripe client so the app still boots when keys are missing. */
export const getStripe = () => {
  if (!config.stripe.secret_key) {
    throw new AppError(httpStatus.SERVICE_UNAVAILABLE, "Payment gateway is not configured");
  }
  client ??= new Stripe(config.stripe.secret_key);
  return client;
};
