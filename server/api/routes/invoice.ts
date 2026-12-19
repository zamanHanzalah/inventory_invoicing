import { Router } from "express";
import { asc, desc, eq, sql } from "drizzle-orm";
import { db } from "../../db/client";
import {
  customers,
  inventoryItems,
  invoices,
  orderItems,
  orders,
  users,
} from "../../db/schema";
import { MESSAGES } from "../../../src/lib/validation";
import { badRequest, conflict, notFound, parseId } from "../errors";
import { buildInvoicePayload, round2 } from "../orderData";
import { logAudit } from "../audit";
import { currentUser, requireAuth, requireManager } from "../middleware/auth";
import { nextInvoiceNumber } from "../../db/invoiceNumber";
import {
  combine,
  dateRangeFilter,
  offsetOf,
  paged,
  parseListQuery,
  resolveSort,
  textMatch,
} from "../query";

export const invoiceRouter = Router();

invoiceRouter.get(
  "/orders/:id/invoice",
  requireAuth,
  requireManager,
  async (req, res) => {
    const orderId = parseId(req.params.id, "order id");

    const order = (
      await db.select({ status: orders.status }).from(orders).where(eq(orders.id, orderId))
    )[0];
    if (!order) throw notFound(MESSAGES.orderNotFound, "ORDER_NOT_FOUND");

    if (order.status !== "invoiced") {
      throw conflict(
        "This invoice is only available once the order has been invoiced.",
        "ORDER_NOT_INVOICED",
      );
    }

    const invoice = await buildInvoicePayload(orderId);
    if (!invoice) throw notFound(MESSAGES.orderNotFound, "ORDER_NOT_FOUND");
    res.json(invoice);
  },
);

invoiceRouter.post(
  "/orders/:id/invoice",
  requireAuth,
  requireManager,
  async (req, res) => {
    const actor = currentUser(req);
    const orderId = parseId(req.params.id, "order id");
    let orderNumber = "";
    let invoiceNumber = "";
    let totalUnits = 0;
    let grandTotal = 0;

    db.transaction((tx) => {
      const order = tx.select().from(orders).where(eq(orders.id, orderId)).get();
      if (!order) throw notFound(MESSAGES.orderNotFound, "ORDER_NOT_FOUND");
      if (order.status === "invoiced") {
        throw conflict(
          "This order has already been invoiced.",
          "ORDER_ALREADY_INVOICED",
        );
      }
      if (order.status !== "packed") {
        throw conflict(
          "Only packed orders can be invoiced. Mark the order as packed first.",
          "ORDER_NOT_PACKED",
        );
      }
      orderNumber = order.orderNumber;

      const scannedGroups = tx
        .select({
          phoneModelId: inventoryItems.phoneModelId,
          count: sql<number>`count(*)`,
        })
        .from(inventoryItems)
        .where(eq(inventoryItems.orderId, orderId))
        .groupBy(inventoryItems.phoneModelId)
        .all();

      if (scannedGroups.length === 0) {
        throw badRequest(
          "An order cannot be invoiced without any scanned IMEIs.",
          "items",
        );
      }

      const lines = tx
        .select({
          phoneModelId: orderItems.phoneModelId,
          quantity: orderItems.quantity,
          unitPrice: orderItems.unitPrice,
        })
        .from(orderItems)
        .where(eq(orderItems.orderId, orderId))
        .all();

      for (const group of scannedGroups) {
        const line = lines.find((candidate) => candidate.phoneModelId === group.phoneModelId);
        if (!line || !Number.isFinite(line.unitPrice) || line.unitPrice <= 0) {
          throw badRequest(MESSAGES.orderPricesIncomplete, "items");
        }
        if (line.quantity !== Number(group.count)) {
          throw badRequest(
            "Line quantities must match the scanned IMEI counts before invoicing.",
            "items",
          );
        }
      }

      totalUnits = scannedGroups.reduce((sum, group) => sum + Number(group.count), 0);

      grandTotal = round2(
        scannedGroups.reduce((sum, group) => {
          const line = lines.find((candidate) => candidate.phoneModelId === group.phoneModelId);
          return sum + Number(group.count) * (line?.unitPrice ?? 0);
        }, 0),
      );

      const now = new Date();
      invoiceNumber = nextInvoiceNumber(tx, now);
      tx.insert(invoices)
        .values({
          orderId,
          invoiceNumber,
          totalUnits,
          grandTotal,
          createdAt: now.toISOString(),
          createdBy: actor.id,
        })
        .run();

      tx.update(orders).set({ status: "invoiced" }).where(eq(orders.id, orderId)).run();
    });

    void logAudit({
      userId: actor.id,
      action: "order.invoice",
      entityType: "order",
      entityId: orderId,
      details: { orderNumber, invoiceNumber, totalUnits, grandTotal },
    });

    const invoice = await buildInvoicePayload(orderId);
    if (!invoice) throw notFound(MESSAGES.orderNotFound, "ORDER_NOT_FOUND");
    res.json(invoice);
  },
);

/** Invoice register: search, date filter, sort and paginate (admin/manager only). */
invoiceRouter.get(
  "/invoices",
  requireAuth,
  requireManager,
  async (req, res) => {
    const list = parseListQuery(req);

    const filters = combine([
      textMatch(list.q, [
        invoices.invoiceNumber,
        orders.orderNumber,
        customers.name,
      ]),
      dateRangeFilter(invoices.createdAt, list),
    ]);

    const sort = resolveSort(
      {
        createdAt: invoices.createdAt,
        invoiceNumber: invoices.invoiceNumber,
        orderNumber: orders.orderNumber,
        grandTotal: invoices.grandTotal,
        totalUnits: invoices.totalUnits,
      },
      req,
      "createdAt",
      "desc",
    );

    const totalRows = await db
      .select({ count: sql<number>`count(*)` })
      .from(invoices)
      .innerJoin(orders, eq(orders.id, invoices.orderId))
      .innerJoin(customers, eq(customers.id, orders.customerId))
      .where(filters);
    const totalRow = totalRows[0];

    const items = await db
      .select({
        id: invoices.id,
        invoiceNumber: invoices.invoiceNumber,
        orderId: invoices.orderId,
        orderNumber: orders.orderNumber,
        customerId: orders.customerId,
        customerName: customers.name,
        totalUnits: invoices.totalUnits,
        grandTotal: invoices.grandTotal,
        createdAt: invoices.createdAt,
        createdBy: invoices.createdBy,
        createdByUsername: users.username,
      })
      .from(invoices)
      .innerJoin(orders, eq(orders.id, invoices.orderId))
      .innerJoin(customers, eq(customers.id, orders.customerId))
      .leftJoin(users, eq(users.id, invoices.createdBy))
      .where(filters)
      .orderBy(
        sort.dir === "asc" ? asc(sort.column) : desc(sort.column),
        desc(invoices.id),
      )
      .limit(list.pageSize)
      .offset(offsetOf(list));

    res.json(paged(items, Number(totalRow?.count ?? 0), list));
  },
);
