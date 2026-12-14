import { Router } from "express";
import { eq, sql } from "drizzle-orm";
import { db } from "../../db/client";
import { inventoryItems, orderItems, orders, shipments } from "../../db/schema";
import { round2 } from "../orderData";

export const statsRouter = Router();

statsRouter.get("/stats", (_req, res) => {
  const stock = db
    .select({
      inStock: sql<number>`coalesce(sum(case when status = 'in_stock' then 1 else 0 end), 0)`,
      sold: sql<number>`coalesce(sum(case when status = 'sold' then 1 else 0 end), 0)`,
    })
    .from(inventoryItems)
    .get();

  const invoicedValue = db
    .select({
      value: sql<number>`coalesce(sum(${orderItems.quantity} * ${orderItems.unitPrice}), 0)`,
    })
    .from(orderItems)
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .where(eq(orders.status, "invoiced"))
    .get();

  const orderCounts = { draft: 0, packed: 0, invoiced: 0 };
  const rows = db
    .select({ status: orders.status, count: sql<number>`count(*)` })
    .from(orders)
    .groupBy(orders.status)
    .all();
  for (const row of rows) {
    if (row.status in orderCounts) {
      orderCounts[row.status as keyof typeof orderCounts] = Number(row.count);
    }
  }

  const shipmentRow = db
    .select({ count: sql<number>`count(*)` })
    .from(shipments)
    .get();

  res.json({
    inStock: Number(stock?.inStock ?? 0),
    sold: Number(stock?.sold ?? 0),
    invoicedValue: round2(Number(invoicedValue?.value ?? 0)),
    shipments: Number(shipmentRow?.count ?? 0),
    orders: orderCounts,
  });
});
