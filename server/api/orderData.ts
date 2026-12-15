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

/** Order + customer record + priced line items + the scanned IMEI units. */
export function buildOrderDetail(orderId: number) {
  const order = db
    .select({
      id: orders.id,
      orderNumber: orders.orderNumber,
      customerId: orders.customerId,
      createdAt: orders.createdAt,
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

  const lineRows = db
    .select({
      id: orderItems.id,
      phoneModelId: orderItems.phoneModelId,
      modelName: phoneModels.modelName,
      quantity: orderItems.quantity,
      unitPrice: orderItems.unitPrice,
      assignedQuantity: sql<number>`(
        select count(*) from inventory_items ii
        where ii.order_id = ${orderItems.orderId}
          and ii.phone_model_id = ${orderItems.phoneModelId}
      )`,
    })
    .from(orderItems)
    .innerJoin(phoneModels, eq(phoneModels.id, orderItems.phoneModelId))
    .where(eq(orderItems.orderId, orderId))
    .orderBy(asc(phoneModels.modelName), asc(orderItems.id))
    .all();

  const lines = lineRows.map((line) => {
    const assignedQuantity = Number(line.assignedQuantity ?? 0);
    return {
      ...line,
      assignedQuantity,
      remainingQuantity: Math.max(0, line.quantity - assignedQuantity),
      lineTotal: round2(line.quantity * line.unitPrice),
    };
  });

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
  const assignedUnits = units.length;
  const isFullyPacked =
    lines.length > 0 &&
    lines.every((line) => line.assignedQuantity === line.quantity);

  return {
    ...order,
    invoiceNumber: order.invoiceNumber ?? null,
    lines,
    units,
    totalUnits,
    assignedUnits,
    isFullyPacked,
    grandTotal,
  };
}

/**
 * Invoice = page 1 summary lines + page 2+ IMEI manifest groups.
 * The grand total is always recomputed from order_items and checked against the
 * stored immutable invoice record, so it can never drift from the quantities.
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
