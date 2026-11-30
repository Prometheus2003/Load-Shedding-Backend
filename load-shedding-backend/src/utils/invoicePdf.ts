import PDFDocument from "pdfkit";

export interface TInvoiceData {
  customerName: string;
  customerEmail: string;
  meterNumber: string;
  address: string;
  billingMonth: string;
  unitsConsumed: number;
  breakdown: { slab: string; units: number; rate: number; amount: number }[];
  vat: number;
  amount: string;
  currency: string;
  paymentIntentId: string;
  sessionId: string;
  paidAt: Date;
}

/**
 * Builds the payment receipt as a PDF in memory:
 * PDFKit emits "data" chunks; we collect them and resolve one Buffer on "end".
 * No file is written to disk, which matters on serverless hosts.
 */
export const buildInvoicePdf = (d: TInvoiceData) =>
  new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ margin: 50 });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const cur = d.currency.toUpperCase();

    doc.fontSize(20).text("Load Shedding & Power Management", { align: "center" });
    doc.fontSize(14).text("Electricity Bill Payment Receipt", { align: "center" });
    doc.moveDown(2);

    doc.fontSize(12).text(`Customer: ${d.customerName}`);
    doc.text(`Email: ${d.customerEmail}`);
    doc.text(`Meter number: ${d.meterNumber}`);
    doc.text(`Address: ${d.address}`);
    doc.moveDown();

    doc.text(`Billing month: ${d.billingMonth}`);
    doc.text(`Units consumed: ${d.unitsConsumed} kWh`);
    for (const line of d.breakdown) {
      doc.text(
        `   Slab ${line.slab}: ${line.units} kWh x ${line.rate} = ${line.amount.toFixed(2)} ${cur}`,
      );
    }
    doc.text(`   VAT (5%): ${d.vat.toFixed(2)} ${cur}`);
    doc.moveDown();

    doc.fontSize(13).text(`Amount paid: ${d.amount} ${cur}`);
    doc.fontSize(12).text("Payment method: Stripe");
    doc.text(`Payment Intent ID: ${d.paymentIntentId}`);
    doc.text(`Checkout Session ID: ${d.sessionId}`);
    doc.text(`Paid at: ${d.paidAt.toLocaleString("en-GB", { timeZone: "Asia/Dhaka" })}`);

    doc.end();
  });
