import { eq, sql } from "drizzle-orm";
import { db } from "../db/client";
import { phoneModels } from "../db/schema";

/**
 * In-stock IMEIs available to allocate to a specific open (draft/packed) order.
 *
 * Rule: nothing is reserved by draft requests. The available pool is the count
 * of in-stock IMEIs for a phone type minus units already scanned into *other*
 * open orders (scanned units are sold and tied to an order, so they are no
 * longer in stock anyway; units of the order being edited are excluded so its
 * own line never double-counts).
 */
export function availableInStockForType(
  phoneModelId: number,
  excludeOrderId: number | null,
): number {
  const row = db
    .select({
      inStock: sql<number>`(
        select count(*) from inventory_items ii
        where ii.phone_model_id = ${phoneModelId} and ii.status = 'in_stock'
      )`,
      allocatedElsewhere: sql<number>`(
        select count(*) from inventory_items ii
        where ii.phone_model_id = ${phoneModelId}
          and ii.status = 'sold'
          and ii.order_id is not null
          ${excludeOrderId !== null ? sql`and ii.order_id <> ${excludeOrderId}` : sql``}
          and exists (
            select 1 from orders o
            where o.id = ii.order_id and o.status in ('draft','packed')
          )
      )`,
    })
    .from(phoneModels)
    .where(eq(phoneModels.id, phoneModelId))
    .get();

  if (!row) return 0;
  return Math.max(0, Number(row.inStock) - Number(row.allocatedElsewhere));
}

/**
 * Phone types that have available stock for the given order, with the
 * available count (in-stock minus units scanned into other open orders).
 */
export function stockOptionsForOrder(excludeOrderId: number | null) {
  const rows = db
    .select({
      id: phoneModels.id,
      modelName: phoneModels.modelName,
      inStock: sql<number>`(
        select count(*) from inventory_items ii
        where ii.phone_model_id = ${phoneModels.id} and ii.status = 'in_stock'
      )`,
      allocatedElsewhere: sql<number>`(
        select count(*) from inventory_items ii
        where ii.phone_model_id = ${phoneModels.id}
          and ii.status = 'sold'
          and ii.order_id is not null
          ${excludeOrderId !== null ? sql`and ii.order_id <> ${excludeOrderId}` : sql``}
          and exists (
            select 1 from orders o
            where o.id = ii.order_id and o.status in ('draft','packed')
          )
      )`,
    })
    .from(phoneModels)
    .orderBy(phoneModels.modelName, phoneModels.id)
    .all();

  return rows
    .map((row) => ({
      id: row.id,
      modelName: row.modelName,
      availableStock: Math.max(
        0,
        Number(row.inStock ?? 0) - Number(row.allocatedElsewhere ?? 0),
      ),
    }))
    .filter((row) => row.availableStock > 0);
}
