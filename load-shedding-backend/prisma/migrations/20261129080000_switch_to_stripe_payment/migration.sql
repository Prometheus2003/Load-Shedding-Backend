-- Switch payment gateway columns from bKash to Stripe while preserving existing rows.
ALTER TABLE "payments" RENAME COLUMN "bkashPaymentId" TO "stripeSessionId";
ALTER TABLE "payments" RENAME COLUMN "bkashTrxId" TO "stripePaymentIntentId";
ALTER TABLE "payments" RENAME COLUMN "refundTrxId" TO "refundId";
ALTER INDEX "payments_bkashPaymentId_key" RENAME TO "payments_stripeSessionId_key";

ALTER TABLE "payments"
  ALTER COLUMN "paymentGateway" SET DEFAULT 'stripe',
  ALTER COLUMN "currency" SET DEFAULT 'bdt';
