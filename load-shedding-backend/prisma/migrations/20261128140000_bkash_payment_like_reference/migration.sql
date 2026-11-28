-- Reshape payments to the PH-Healthcare bKash pattern: one payment per bill,
-- merchantInvoiceNumber = bill id, bkash* columns, refund columns, UNPAID/PAID/FAILED/CANCELLED/REFUNDED.
-- Existing rows are MAPPED (not deleted): PENDING -> UNPAID, gatewayRef -> bkashPaymentId, etc.

-- 1. New status enum (PENDING no longer exists -> UNPAID)
CREATE TYPE "PaymentStatus_new" AS ENUM ('UNPAID', 'PAID', 'FAILED', 'CANCELLED', 'REFUNDED');
ALTER TABLE "payments" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "payments" ALTER COLUMN "status" TYPE "PaymentStatus_new"
  USING (CASE WHEN "status"::text = 'PENDING' THEN 'UNPAID' ELSE "status"::text END)::"PaymentStatus_new";
DROP TYPE "PaymentStatus";
ALTER TYPE "PaymentStatus_new" RENAME TO "PaymentStatus";
ALTER TABLE "payments" ALTER COLUMN "status" SET DEFAULT 'UNPAID';

-- 2. New columns, filled from the old ones
ALTER TABLE "payments"
  ADD COLUMN "paymentGateway"        TEXT NOT NULL DEFAULT 'bkash',
  ADD COLUMN "merchantInvoiceNumber" TEXT,
  ADD COLUMN "bkashPaymentId"        TEXT,
  ADD COLUMN "bkashTrxId"            TEXT,
  ADD COLUMN "payerReference"        TEXT,
  ADD COLUMN "refundTrxId"           TEXT,
  ADD COLUMN "refundAmount"          DECIMAL(12,2),
  ADD COLUMN "refundReason"          TEXT,
  ADD COLUMN "refundedAt"            TIMESTAMP(3);

UPDATE "payments" SET
  "paymentGateway"        = lower("provider"::text),
  "merchantInvoiceNumber" = "billId",
  "bkashPaymentId"        = CASE WHEN "provider" = 'BKASH' THEN "gatewayRef" END,
  "bkashTrxId"            = CASE WHEN "provider" = 'BKASH' THEN "transactionId" END;

-- One payment per bill: keep the newest row per bill
DELETE FROM "payments" p USING "payments" q
  WHERE p."billId" = q."billId" AND p."createdAt" < q."createdAt";

ALTER TABLE "payments" ALTER COLUMN "merchantInvoiceNumber" SET NOT NULL;
ALTER TABLE "payments" ALTER COLUMN "currency" SET DEFAULT 'BDT';

-- 3. Drop the old gateway-neutral columns
DROP INDEX "payments_billId_status_idx";
DROP INDEX "payments_gatewayRef_key";
ALTER TABLE "payments" DROP COLUMN "gatewayRef", DROP COLUMN "provider", DROP COLUMN "transactionId";
DROP TYPE "PaymentProvider";

-- 4. Indexes / constraints
CREATE UNIQUE INDEX "payments_merchantInvoiceNumber_key" ON "payments"("merchantInvoiceNumber");
CREATE UNIQUE INDEX "payments_bkashPaymentId_key" ON "payments"("bkashPaymentId");
CREATE UNIQUE INDEX "payments_billId_key" ON "payments"("billId");
CREATE INDEX "payments_status_idx" ON "payments"("status");
