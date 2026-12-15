import { Router } from "express";
import { asc, desc, eq, sql } from "drizzle-orm";
import { db } from "../../db/client";
import { customers, invoices, orders, users } from "../../db/schema";
import { MESSAGES } from "../../../src/lib/validation";
import { conflict, notFound, parseId } from "../errors";
import { buildInvoicePayload } from "../orderData";
import { requireAuth, requireManager } from "../middleware/auth";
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

invoiceRouter.get("/orders/:id/invoice", requireAuth, (req, res) => {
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
});

/** Invoice register: search, date filter, sort and paginate (admin/manager). */
invoiceRouter.get("/invoices", requireAuth, requireManager, (req, res) => {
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
});
