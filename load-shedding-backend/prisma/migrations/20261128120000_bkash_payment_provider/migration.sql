-- Generalize payments for multiple gateways (bKash + Stripe).
-- Columns are RENAMED (not dropped + re-added) so existing payment rows keep their data.

CREATE TYPE "PaymentProvider" AS ENUM ('BKASH', 'STRIPE');

ALTER TABLE "payments" RENAME COLUMN "stripeSessionId" TO "gatewayRef";
ALTER TABLE "payments" RENAME COLUMN "stripePaymentId" TO "transactionId";
ALTER INDEX "payments_stripeSessionId_key" RENAME TO "payments_gatewayRef_key";

ALTER TABLE "payments"
  ADD COLUMN "provider" "PaymentProvider" NOT NULL DEFAULT 'BKASH',
  ADD COLUMN "gatewayResponse" JSONB;

-- Every payment created before this migration went through Stripe
UPDATE "payments" SET "provider" = 'STRIPE';
