import type { z } from "zod";
import type { BillValidation } from "./bill.validation.js";

export type TCreateBill = z.infer<typeof BillValidation.create>;

/**
 * Residential tariff is progressive (like income tax): each slab's units are charged at that slab's rate.
 * Rates in BDT per kWh, modelled on the Bangladesh residential tariff.
 */
export const RESIDENTIAL_SLABS = [
  { upTo: 75, rate: 5.26 },
  { upTo: 200, rate: 7.2 },
  { upTo: 300, rate: 7.59 },
  { upTo: 400, rate: 8.02 },
  { upTo: 600, rate: 12.67 },
  { upTo: Number.POSITIVE_INFINITY, rate: 14.61 },
] as const;

export const FLAT_RATES = { COMMERCIAL: 12.0, INDUSTRIAL: 10.5 } as const;
export const VAT_RATE = 0.05;
