import { Router } from "express";
import { eq, sql } from "drizzle-orm";
import { db } from "../../db/client";
import { inventoryItems, orderItems, orders, shipments } from "../../db/schema";
import { round2 } from "../orderData";
import { currentUser, requireAuth } from "../middleware/auth";

export const statsRouter = Router();

statsRouter.get("/stats", requireAuth, async (req, res) => {
  const actor = currentUser(req);
  const isManager = actor.role === "admin" || actor.role === "manager";

  const stockRows = await db
    .select({
      inStock: sql<number>`coalesce(sum(case when status = 'in_stock' then 1 else 0 end), 0)`,
      sold: sql<number>`coalesce(sum(case when status = 'sold' then 1 else 0 end), 0)`,
    })
    .from(inventoryItems);
  const stock = stockRows[0];

  const orderCounts = { draft: 0, packed: 0, invoiced: 0 };
  const rows = await db
    .select({ status: orders.status, count: sql<number>`count(*)` })
    .from(orders)
    .groupBy(orders.status);
  for (const row of rows) {
    if (row.status in orderCounts) {
      orderCounts[row.status as keyof typeof orderCounts] = Number(row.count);
    }
  }

  // Employees get a limited work summary: no sales, financial totals or
  // management-oriented counts.
  if (!isManager) {
    const activeRows = await db
      .select({ count: sql<number>`count(*)` })
      .from(shipments)
      .where(eq(shipments.status, "active"));
    const activeShipments = activeRows[0];
    res.json({
      inStock: Number(stock?.inStock ?? 0),
      activeShipments: Number(activeShipments?.count ?? 0),
      draftOrders: orderCounts.draft,
    });
    return;
  }

  const invoicedRows = await db
    .select({
      value: sql<number>`coalesce(sum(${orderItems.quantity} * ${orderItems.unitPrice}), 0)`,
    })
    .from(orderItems)
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .where(eq(orders.status, "invoiced"));
  const invoicedValue = invoicedRows[0];

  const shipmentRows = await db
    .select({ count: sql<number>`count(*)` })
    .from(shipments);
  const shipmentRow = shipmentRows[0];

  res.json({
    inStock: Number(stock?.inStock ?? 0),
    sold: Number(stock?.sold ?? 0),
    invoicedValue: round2(Number(invoicedValue?.value ?? 0)),
    shipments: Number(shipmentRow?.count ?? 0),
    orders: orderCounts,
  });
});
