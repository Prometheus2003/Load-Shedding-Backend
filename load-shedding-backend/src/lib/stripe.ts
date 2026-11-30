import httpStatus from "http-status";
import Stripe from "stripe";
import { config } from "../config/index.js";
import { AppError } from "../utils/AppError.js";

let client: Stripe | null = null;

/**
 * Lazily creates the shared Stripe client so the server still boots in local dev
 * even before STRIPE_SECRET_KEY is configured.
 */
export const getStripe = () => {
  if (!config.stripe.secret_key) {
    throw new AppError(httpStatus.SERVICE_UNAVAILABLE, "Stripe payment gateway is not configured");
  }
  client ??= new Stripe(config.stripe.secret_key);
  return client;
};
