import { like } from "drizzle-orm";
import type { LedgerDb } from "./schema";
import { invoices } from "./schema";

/**
 * Next sequential immutable invoice number for the day: INV-YYYYMMDD-NNN.
 * Async so it can run inside a drizzle MySQL transaction (and on the pool).
 */
export async function nextInvoiceNumber(
  db: LedgerDb,
  date: Date = new Date(),
): Promise<string> {
  const day = date.toISOString().slice(0, 10).replace(/-/g, "");
  const prefix = `INV-${day}-`;
  const rows = await db
    .select({ invoiceNumber: invoices.invoiceNumber })
    .from(invoices)
    .where(like(invoices.invoiceNumber, `${prefix}%`));

  let highest = 0;
  for (const row of rows) {
    const suffix = Number(row.invoiceNumber.slice(prefix.length));
    if (Number.isInteger(suffix) && suffix > highest) highest = suffix;
  }

  return `${prefix}${String(highest + 1).padStart(3, "0")}`;
}
