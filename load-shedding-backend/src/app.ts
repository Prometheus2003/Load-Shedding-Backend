import cookieParser from "cookie-parser";
import cors from "cors";
import express, { type Application } from "express";
import helmet from "helmet";
import { config } from "./config/index.js";
import { globalErrorHandler } from "./middleware/globalErrorHandler.js";
import { notFound } from "./middleware/notFound.js";
import { apiLimiter } from "./middleware/rateLimiter.js";
import { PaymentController } from "./module/payment/payment.controller.js";
import router from "./routes/index.js";

const app: Application = express();

// Behind Vercel/Render's proxy: trust X-Forwarded-For so rate limiting sees the real client IP
app.set("trust proxy", 1);

// ---- Security middleware ----
app.use(helmet()); // sets safe HTTP headers (no sniffing, no clickjacking, HSTS…)
app.use(
  cors({
    origin: config.client_url.split(",").map((o) => o.trim()),
    credentials: true, // allow cookies to be sent cross-origin
  }),
);

// ---- Stripe webhook ----
// Mounted *before* express.json(): Stripe signs the exact bytes it sent, so the signature
// check needs the raw, unparsed body. Once JSON-parsed, those bytes are gone.
app.post(
  "/api/v1/payments/webhook",
  express.raw({ type: "application/json" }),
  PaymentController.stripeWebhook,
);

// ---- Body parsers ----
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

app.get("/", (_req, res) => {
  res.json({
    success: true,
    message: "⚡ Load Shedding & Power Management API is running",
    data: { version: "v1", docs: "/api/v1" },
  });
});

app.use("/api/v1", apiLimiter, router);

// ---- Must be last ----
app.use(notFound);
app.use(globalErrorHandler);

export default app;
