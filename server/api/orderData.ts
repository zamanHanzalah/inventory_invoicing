import { asc, eq } from "drizzle-orm";
import { db } from "../db/client";
import { inventoryItems, orderItems, orders, phoneModels } from "../db/schema";
import { AppError } from "./errors";

export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export type OrderDetail = NonNullable<ReturnType<typeof buildOrderDetail>>;
export type InvoicePayload = ReturnType<typeof buildInvoicePayload>;

/** Order + priced line items + the scanned IMEI units. */
export function buildOrderDetail(orderId: number) {
  const order = db.select().from(orders).where(eq(orders.id, orderId)).get();
  if (!order) return null;

  const lineRows = db
    .select({
      id: orderItems.id,
      phoneModelId: orderItems.phoneModelId,
      modelName: phoneModels.modelName,
      quantity: orderItems.quantity,
      unitPrice: orderItems.unitPrice,
    })
    .from(orderItems)
    .innerJoin(phoneModels, eq(phoneModels.id, orderItems.phoneModelId))
    .where(eq(orderItems.orderId, orderId))
    .orderBy(asc(phoneModels.modelName), asc(orderItems.id))
    .all();

  const lines = lineRows.map((line) => ({
    ...line,
    lineTotal: round2(line.quantity * line.unitPrice),
  }));

  const units = db
    .select({
      id: inventoryItems.id,
      imei: inventoryItems.imei,
      status: inventoryItems.status,
      soldAt: inventoryItems.soldAt,
      phoneModelId: inventoryItems.phoneModelId,
      modelName: phoneModels.modelName,
      unitPrice: phoneModels.unitPrice,
    })
    .from(inventoryItems)
    .innerJoin(phoneModels, eq(phoneModels.id, inventoryItems.phoneModelId))
    .where(eq(inventoryItems.orderId, orderId))
    .orderBy(asc(phoneModels.modelName), asc(inventoryItems.imei))
    .all();

  const totalUnits = lines.reduce((sum, line) => sum + line.quantity, 0);
  const grandTotal = round2(
    lines.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0),
  );

  return { ...order, lines, units, totalUnits, grandTotal };
}

/**
 * Invoice = page 1 summary lines + page 2+ IMEI manifest groups.
 * The grand total is always recomputed from order_items and checked against the
 * sum of the line totals, so it can never drift from the stored quantities.
 */
export function buildInvoicePayload(orderId: number) {
  const detail = buildOrderDetail(orderId);
  if (!detail) return null;

  const sumOfLineTotals = round2(
    detail.lines.reduce((sum, line) => sum + round2(line.quantity * line.unitPrice), 0),
  );

  if (Math.abs(sumOfLineTotals - detail.grandTotal) > 0.005) {
    throw new AppError(
      500,
      "INVOICE_TOTAL_MISMATCH",
      "Invoice total does not match the sum of its line items.",
    );
  }

  if (detail.units.length !== detail.totalUnits) {
    throw new AppError(
      500,
      "INVOICE_ITEM_MISMATCH",
      "Invoice IMEI count does not match the invoiced quantities.",
    );
  }

  const groups = detail.lines.map((line) => {
    const imeis = detail.units
      .filter((unit) => unit.phoneModelId === line.phoneModelId)
      .map((unit) => unit.imei)
      .sort();

    if (imeis.length !== line.quantity) {
      throw new AppError(
        500,
        "INVOICE_ITEM_MISMATCH",
        `IMEI count for "${line.modelName}" does not match its quantity.`,
      );
    }

    return {
      phoneModelId: line.phoneModelId,
      modelName: line.modelName,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      lineTotal: line.lineTotal,
      imeis,
    };
  });

  return {
    order: {
      id: detail.id,
      orderNumber: detail.orderNumber,
      customerName: detail.customerName,
      customerContact: detail.customerContact,
      createdAt: detail.createdAt,
      status: detail.status,
    },
    invoiceDate: new Date().toISOString(),
    lines: detail.lines,
    groups,
    totalUnits: detail.totalUnits,
    grandTotal: detail.grandTotal,
  };
}
