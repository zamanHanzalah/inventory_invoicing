import { Router } from "express";
import { and, asc, desc, eq, sql } from "drizzle-orm";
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
  (req, res) => {
    const orderId = parseId(req.params.id, "order id");

    const order = db
      .select({ status: orders.status })
      .from(orders)
      .where(eq(orders.id, orderId))
      .get();
    if (!order) throw notFound(MESSAGES.orderNotFound, "ORDER_NOT_FOUND");

    if (order.status !== "invoiced") {
      throw conflict(
        "This invoice is only available once the order has been invoiced.",
        "ORDER_NOT_INVOICED",
      );
    }

    const invoice = buildInvoicePayload(orderId);
    if (!invoice) throw notFound(MESSAGES.orderNotFound, "ORDER_NOT_FOUND");
    res.json(invoice);
  },
);

invoiceRouter.post(
  "/orders/:id/invoice",
  requireAuth,
  requireManager,
  (req, res) => {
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

      const lines = tx
        .select({
          phoneModelId: orderItems.phoneModelId,
          quantity: orderItems.quantity,
          unitPrice: orderItems.unitPrice,
        })
        .from(orderItems)
        .where(eq(orderItems.orderId, orderId))
        .all();

      totalUnits = lines.reduce((sum, line) => sum + line.quantity, 0);
      if (totalUnits <= 0) {
        throw badRequest("An order cannot be invoiced without any items.", "items");
      }

      for (const line of lines) {
        const assigned = tx
          .select({ count: sql<number>`count(*)` })
          .from(inventoryItems)
          .where(
            and(
              eq(inventoryItems.orderId, orderId),
              eq(inventoryItems.phoneModelId, line.phoneModelId),
            ),
          )
          .get();
        if (Number(assigned?.count ?? 0) !== line.quantity) {
          throw badRequest(
            "Scan every requested unit before invoicing this order.",
            "items",
          );
        }
      }

      const totalAssigned = tx
        .select({ count: sql<number>`count(*)` })
        .from(inventoryItems)
        .where(eq(inventoryItems.orderId, orderId))
        .get();
      if (Number(totalAssigned?.count ?? 0) !== totalUnits) {
        throw badRequest(
          "Scan every requested unit before invoicing this order.",
          "items",
        );
      }

      grandTotal = round2(
        lines.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0),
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

      tx.update(orders)
        .set({ status: "invoiced" })
        .where(eq(orders.id, orderId))
        .run();
    });

    logAudit({
      userId: actor.id,
      action: "order.invoice",
      entityType: "order",
      entityId: orderId,
      details: { orderNumber, invoiceNumber, totalUnits, grandTotal },
    });

    const invoice = buildInvoicePayload(orderId);
    if (!invoice) throw notFound(MESSAGES.orderNotFound, "ORDER_NOT_FOUND");
    res.json(invoice);
  },
);

/** Invoice register: search, date filter, sort and paginate (admin/manager only). */
invoiceRouter.get(
  "/invoices",
  requireAuth,
  requireManager,
  (req, res) => {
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

    const totalRow = db
      .select({ count: sql<number>`count(*)` })
      .from(invoices)
      .innerJoin(orders, eq(orders.id, invoices.orderId))
      .innerJoin(customers, eq(customers.id, orders.customerId))
      .where(filters)
      .get();

    const items = db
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
      .offset(offsetOf(list))
      .all();

    res.json(paged(items, Number(totalRow?.count ?? 0), list));
  },
);
