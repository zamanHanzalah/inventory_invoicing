import { like } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "./schema";
import { invoices } from "./schema";

type DbLike = Pick<BetterSQLite3Database<typeof schema>, "select">;

/** Next sequential immutable invoice number for the day: INV-YYYYMMDD-NNN. */
export async function nextInvoiceNumber(
  db: DbLike,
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
