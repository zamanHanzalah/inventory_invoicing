import { asc, eq, sql } from "drizzle-orm";
import { db } from "../db/client";
import {
  customers,
  inventoryItems,
  invoices,
  orderItems,
  orders,
  phoneModels,
} from "../db/schema";
import { AppError } from "./errors";

export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export type OrderDetail = NonNullable<ReturnType<typeof buildOrderDetail>>;
export type InvoicePayload = ReturnType<typeof buildInvoicePayload>;

/**
 * Order + customer record + the scanned IMEIs grouped per phone type.
 *
 * Orders are built by scanning IMEIs into them, so the scanned units are the
 * source of truth. A phone type group has a `lineId` / `unitPrice` only once
 * the manager has set a selling price for it (order_items row).
 */
export function buildOrderDetail(orderId: number) {
  const order = db
    .select({
      id: orders.id,
      orderNumber: orders.orderNumber,
      customerId: orders.customerId,
      createdAt: orders.createdAt,
      packedAt: orders.packedAt,
      status: orders.status,
      customerName: customers.name,
      customerContactPerson: customers.contactPerson,
      customerPhone: customers.phone,
      customerEmail: customers.email,
      invoiceNumber: invoices.invoiceNumber,
    })
    .from(orders)
    .innerJoin(customers, eq(customers.id, orders.customerId))
    .leftJoin(invoices, eq(invoices.orderId, orders.id))
    .where(eq(orders.id, orderId))
    .get();
  if (!order) return null;

  const units = db
    .select({
      id: inventoryItems.id,
      imei: inventoryItems.imei,
      status: inventoryItems.status,
      soldAt: inventoryItems.soldAt,
      phoneModelId: inventoryItems.phoneModelId,
      modelName: phoneModels.modelName,
    })
    .from(inventoryItems)
    .innerJoin(phoneModels, eq(phoneModels.id, inventoryItems.phoneModelId))
    .where(eq(inventoryItems.orderId, orderId))
    .orderBy(asc(phoneModels.modelName), asc(inventoryItems.imei))
    .all();

  const lineRows = db
    .select({
      id: orderItems.id,
      phoneModelId: orderItems.phoneModelId,
      quantity: orderItems.quantity,
      unitPrice: orderItems.unitPrice,
    })
    .from(orderItems)
    .where(eq(orderItems.orderId, orderId))
    .all();
  const linesByModel = new Map(lineRows.map((line) => [line.phoneModelId, line]));

  const modelIds = Array.from(new Set(units.map((unit) => unit.phoneModelId)));
  const scannedGroups = modelIds.map((phoneModelId) => {
    const modelUnits = units.filter((unit) => unit.phoneModelId === phoneModelId);
    const line = linesByModel.get(phoneModelId);
    const unitPrice = line ? line.unitPrice : null;
    const scannedCount = modelUnits.length;
    return {
      phoneModelId,
      modelName: modelUnits[0]?.modelName ?? "",
      scannedCount,
      lineId: line ? line.id : null,
      unitPrice,
      lineTotal: unitPrice !== null ? round2(scannedCount * unitPrice) : null,
      imeis: modelUnits.map((unit) => unit.imei),
    };
  });

  // Priced lines for phone types that still have scanned IMEIs (invoicing
  // integrity relies on these quantities matching the scanned units).
  const lines = scannedGroups
    .filter((group) => group.lineId !== null && group.unitPrice !== null)
    .map((group) => ({
      id: group.lineId as number,
      phoneModelId: group.phoneModelId,
      modelName: group.modelName,
      quantity: group.scannedCount,
      unitPrice: group.unitPrice as number,
      lineTotal: round2(group.scannedCount * (group.unitPrice as number)),
    }));

  const pricedCount = scannedGroups.filter((group) => group.unitPrice !== null).length;
  const totalUnits = units.length;
  const grandTotal = round2(
    scannedGroups.reduce((sum, group) => sum + (group.lineTotal ?? 0), 0),
  );
  const missingPrices = scannedGroups.filter((group) => group.unitPrice === null).length;

  return {
    ...order,
    invoiceNumber: order.invoiceNumber ?? null,
    lines,
    scannedGroups,
    units: units.map((unit) => {
      const line = linesByModel.get(unit.phoneModelId);
      return { ...unit, unitPrice: line ? line.unitPrice : null };
    }),
    totalUnits,
    scannedUnits: totalUnits,
    phoneCount: scannedGroups.length,
    pricedCount,
    missingPrices,
    isReadyToPack: totalUnits > 0 && missingPrices === 0,
    grandTotal,
  };
}

/**
 * Invoice = page 1 summary lines + page 2+ IMEI manifest groups.
 * The grand total is always recomputed from the scanned IMEIs and their
 * selling prices, and checked against the stored immutable invoice record, so
 * it can never drift from the units.
 */
export function buildInvoicePayload(orderId: number) {
  const detail = buildOrderDetail(orderId);
  if (!detail) return null;

  const invoice = db
    .select()
    .from(invoices)
    .where(eq(invoices.orderId, orderId))
    .get();
  if (!invoice) {
    throw new AppError(
      500,
      "INVOICE_MISSING",
      "Invoice record is missing for this order.",
    );
  }

  const sumOfLineTotals = round2(
    detail.lines.reduce((sum, line) => sum + round2(line.quantity * line.unitPrice), 0),
  );

  if (detail.missingPrices > 0) {
    throw new AppError(
      500,
      "INVOICE_PRICES_MISSING",
      "Every scanned phone type must have a selling price on the invoice.",
    );
  }

  if (Math.abs(sumOfLineTotals - detail.grandTotal) > 0.005) {
    throw new AppError(
      500,
      "INVOICE_TOTAL_MISMATCH",
      "Invoice total does not match the sum of its line items.",
    );
  }

  if (
    detail.totalUnits !== invoice.totalUnits ||
    Math.abs(detail.grandTotal - invoice.grandTotal) > 0.005
  ) {
    throw new AppError(
      500,
      "INVOICE_TOTAL_MISMATCH",
      "Stored invoice totals do not match the order.",
    );
  }

  const groups = detail.scannedGroups.map((group) => {
    if (group.unitPrice === null) {
      throw new AppError(
        500,
        "INVOICE_PRICES_MISSING",
        `Selling price for "${group.modelName}" is missing.`,
      );
    }
    return {
      phoneModelId: group.phoneModelId,
      modelName: group.modelName,
      quantity: group.scannedCount,
      unitPrice: group.unitPrice,
      lineTotal: round2(group.scannedCount * group.unitPrice),
      imeis: [...group.imeis].sort(),
    };
  });

  return {
    invoice: {
      id: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      createdAt: invoice.createdAt,
      totalUnits: invoice.totalUnits,
      grandTotal: invoice.grandTotal,
      createdBy: invoice.createdBy,
    },
    invoiceNumber: invoice.invoiceNumber,
    order: {
      id: detail.id,
      orderNumber: detail.orderNumber,
      customerId: detail.customerId,
      customerName: detail.customerName,
      customerContactPerson: detail.customerContactPerson,
      customerPhone: detail.customerPhone,
      customerEmail: detail.customerEmail,
      createdAt: detail.createdAt,
      status: detail.status,
    },
    invoiceDate: invoice.createdAt,
    lines: detail.lines,
    groups,
    totalUnits: detail.totalUnits,
    grandTotal: detail.grandTotal,
  };
}
