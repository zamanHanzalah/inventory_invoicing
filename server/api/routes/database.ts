import { Router } from "express";
import { z } from "zod";
import { eq } from "drizzle-orm";
import type { PoolClient } from "pg";
import { db, pool } from "../../db/client";
import { users } from "../../db/schema";
import {
  CLEAR_DATA_CONFIRMATION,
  MESSAGES,
} from "../../../src/lib/validation";
import { AppError, badRequest, notFound, parseBody } from "../errors";
import { logAudit, logPermissionDenied } from "../audit";
import { currentUser, requireAdmin, requireAuth } from "../middleware/auth";
import { firstString, parseListQuery } from "../query";
import { verifyPassword } from "../../auth/passwords";

export const databaseRouter = Router();

databaseRouter.use("/admin/database", requireAuth, requireAdmin);

type DatabaseTableMeta = {
  name: string;
  label: string;
  clearable: boolean;
  lockedReason?: string;
  clearRule?: string;
};

const DATABASE_TABLES: DatabaseTableMeta[] = [
  {
    name: "customers",
    label: "Customers",
    clearable: true,
    clearRule:
      "Deletes every customer (their orders are removed first if needed, so FK stays valid). Hard delete — testing only.",
  },
  {
    name: "suppliers",
    label: "Suppliers",
    clearable: true,
    clearRule:
      "Deletes every supplier (their shipments are removed first if needed). Hard delete — testing only.",
  },
  {
    name: "users",
    label: "Users",
    clearable: false,
    lockedReason: "User accounts are protected and can never be cleared.",
  },
  {
    name: "shipment_phone_models",
    label: "Shipment phone types",
    clearable: false,
    lockedReason: "Shipment phone-type links are managed through Shipments.",
  },
  {
    name: "shipments",
    label: "Shipments",
    clearable: true,
    clearRule:
      "Deletes every shipment and its phone-type links. Hard delete — testing only.",
  },
  {
    name: "phone_models",
    label: "Phone types",
    clearable: true,
    clearRule:
      "Deletes every phone type (its shipment links cascade; inventory/order references are cleared first). Hard delete — testing only.",
  },
  {
    name: "inventory_items",
    label: "Inventory items",
    clearable: true,
    clearRule:
      "Deletes every inventory item (in-stock and sold). Hard delete — testing only.",
  },
  {
    name: "orders",
    label: "Orders",
    clearable: true,
    clearRule:
      "Deletes every order — including invoiced ones — along with their order items and invoices. Hard delete — testing only.",
  },
  {
    name: "order_items",
    label: "Order items",
    clearable: false,
    lockedReason: "Requested order items are managed through Orders or cleared with orders.",
  },
  {
    name: "invoices",
    label: "Invoices",
    clearable: true,
    clearRule:
      "Deletes every invoice and flips its order back to packed. Hard delete — testing only.",
  },
  {
    name: "audit_logs",
    label: "Audit logs",
    clearable: false,
    lockedReason: "Audit logs are append-only and can never be cleared.",
  },
];

const TABLE_META = new Map(DATABASE_TABLES.map((table) => [table.name, table]));

const PRESET_META = {
  wipe_all: {
    label: "Wipe all testing data",
    description:
      "Deletes every shipment, inventory item, phone type, order, invoice, customer and supplier so you can start fresh. Users and audit logs are kept. Hard delete — testing only.",
  },
  packing_queue: {
    label: "Clear packing queue",
    description:
      "Deletes all draft and packed orders, releases their IMEIs to stock, and leaves invoiced orders and invoices intact.",
  },
  unused_stock: {
    label: "Clear unused stock & records",
    description:
      "Deletes in-stock IMEIs, unused phone models, shipments with no protected models, and unreferenced customers and suppliers.",
  },
  safe_reset: {
    label: "Safe operational reset",
    description:
      "Clears the packing queue, then unused stock and records in FK-safe order. Users, invoices, audit logs, and everything an invoice depends on are preserved.",
  },
} as const;

type PresetKey = keyof typeof PRESET_META;

const INVOICE_TRIGGER_DROP_SQL = [
  "DROP TRIGGER IF EXISTS invoices_no_update ON invoices",
  "DROP TRIGGER IF EXISTS invoices_no_delete ON invoices",
];
const INVOICE_TRIGGER_CREATE_SQL = [
  "CREATE TRIGGER invoices_no_update BEFORE UPDATE ON invoices FOR EACH ROW EXECUTE FUNCTION invoices_immutable()",
  "CREATE TRIGGER invoices_no_delete BEFORE DELETE ON invoices FOR EACH ROW EXECUTE FUNCTION invoices_immutable()",
];

const clearSchema = z.object({
  target: z.enum(["table", "preset"]),
  table: z.string().trim().optional(),
  preset: z.string().trim().optional(),
  confirmation: z.string().optional(),
  password: z.string().optional(),
});

let lastClearAt = 0;
const CLEAR_COOLDOWN_MS = 2000;

function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

type Queryable = { query: PoolClient["query"] };

async function runInTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function withoutInvoiceTriggers<T>(
  client: PoolClient,
  fn: () => Promise<T>,
): Promise<T> {
  for (const sqlText of INVOICE_TRIGGER_DROP_SQL) await client.query(sqlText);
  try {
    return await fn();
  } finally {
    for (const sqlText of INVOICE_TRIGGER_CREATE_SQL) await client.query(sqlText);
  }
}

async function countOf(q: Queryable, table: string): Promise<number> {
  const res = await q.query(`SELECT COUNT(*)::int AS count FROM ${quoteIdent(table)}`);
  return Number(res.rows[0]?.count ?? 0);
}

async function tableList() {
  const out = [];
  for (const table of DATABASE_TABLES) {
    out.push({
      name: table.name,
      label: table.label,
      rowCount: await countOf(pool, table.name),
      clearable: table.clearable,
      lockedReason: table.lockedReason ?? null,
      clearRule: table.clearRule ?? null,
    });
  }
  return out;
}

type ClearOperationResult = {
  cleared: Record<string, number>;
  skipped: Record<string, number>;
  releasedImeis: number;
};

function emptyOperationResult(): ClearOperationResult {
  return { cleared: {}, skipped: {}, releasedImeis: 0 };
}

function addKeyCounts(target: Record<string, number>, source: Record<string, number>): void {
  for (const [key, value] of Object.entries(source)) {
    target[key] = (target[key] ?? 0) + value;
  }
}

function mergeOperations(results: ClearOperationResult[]): ClearOperationResult {
  const merged = emptyOperationResult();
  for (const result of results) {
    addKeyCounts(merged.cleared, result.cleared);
    addKeyCounts(merged.skipped, result.skipped);
    merged.releasedImeis += result.releasedImeis;
  }
  return merged;
}

async function clearPackingQueueRows(q: Queryable): Promise<ClearOperationResult> {
  const totalOrders = await countOf(q, "orders");
  const totalInventory = await countOf(q, "inventory_items");
  const candidateRes = await q.query(
    `SELECT COUNT(*)::int AS count FROM orders WHERE status IN ('draft','packed')`,
  );
  const candidateOrders = Number(candidateRes.rows[0]?.count ?? 0);

  if (candidateOrders === 0) {
    return {
      cleared: { orders: 0, order_items: 0 },
      skipped: { orders: totalOrders, inventory_items: totalInventory },
      releasedImeis: 0,
    };
  }

  const candidateWhere =
    "order_id IN (SELECT id FROM orders WHERE status IN ('draft','packed'))";
  const releasedRes = await q.query(
    `SELECT COUNT(*)::int AS count FROM inventory_items WHERE ${candidateWhere}`,
  );
  const releasedImeis = Number(releasedRes.rows[0]?.count ?? 0);
  const orderItemsRes = await q.query(
    `SELECT COUNT(*)::int AS count FROM order_items WHERE ${candidateWhere}`,
  );
  const orderItemsCount = Number(orderItemsRes.rows[0]?.count ?? 0);

  await q.query(
    `UPDATE inventory_items SET status = 'in_stock', sold_at = NULL, order_id = NULL WHERE ${candidateWhere}`,
  );
  await q.query(`DELETE FROM order_items WHERE ${candidateWhere}`);
  await q.query(`DELETE FROM orders WHERE status IN ('draft','packed')`);

  return {
    cleared: { orders: candidateOrders, order_items: orderItemsCount },
    skipped: {
      orders: totalOrders - candidateOrders,
      inventory_items: totalInventory - releasedImeis,
    },
    releasedImeis,
  };
}

async function clearInStockInventory(q: Queryable): Promise<ClearOperationResult> {
  const total = await countOf(q, "inventory_items");
  const res = await q.query(
    `DELETE FROM inventory_items
     WHERE status = 'in_stock'
       AND order_id IS NULL
       AND NOT EXISTS (
         SELECT 1 FROM order_items oi WHERE oi.phone_model_id = inventory_items.phone_model_id
       )`,
  );
  const deleted = res.rowCount ?? 0;
  return {
    cleared: { inventory_items: deleted },
    skipped: { inventory_items: total - deleted },
    releasedImeis: 0,
  };
}

async function clearUnusedPhoneModels(q: Queryable): Promise<ClearOperationResult> {
  const total = await countOf(q, "phone_models");
  const res = await q.query(
    `DELETE FROM phone_models
     WHERE NOT EXISTS (
       SELECT 1 FROM inventory_items ii WHERE ii.phone_model_id = phone_models.id
     )
     AND NOT EXISTS (
       SELECT 1 FROM order_items oi WHERE oi.phone_model_id = phone_models.id
     )`,
  );
  const deleted = res.rowCount ?? 0;
  return {
    cleared: { phone_models: deleted },
    skipped: { phone_models: total - deleted },
    releasedImeis: 0,
  };
}

async function clearDeletableShipments(q: Queryable): Promise<ClearOperationResult> {
  const total = await countOf(q, "shipments");
  const candidatesRes = await q.query(
    `SELECT s.id AS id
     FROM shipments s
     WHERE NOT EXISTS (
       SELECT 1 FROM shipment_phone_models spm
       JOIN phone_models pm ON pm.id = spm.phone_model_id
       WHERE spm.shipment_id = s.id
         AND (
           EXISTS (SELECT 1 FROM inventory_items ii WHERE ii.phone_model_id = pm.id)
           OR EXISTS (SELECT 1 FROM order_items oi WHERE oi.phone_model_id = pm.id)
         )
     )`,
  );
  const ids = (candidatesRes.rows as Array<{ id: number }>).map((row) => row.id);

  if (ids.length === 0) {
    return {
      cleared: { shipments: 0, shipment_phone_models: 0 },
      skipped: { shipments: total },
      releasedImeis: 0,
    };
  }

  const placeholders = ids.map((_, i) => `$${i + 1}`).join(", ");
  const linkRes = await q.query(
    `SELECT COUNT(*)::int AS count FROM shipment_phone_models WHERE shipment_id IN (${placeholders})`,
    ids,
  );
  const cascadedLinks = Number(linkRes.rows[0]?.count ?? 0);

  await q.query(`DELETE FROM shipment_phone_models WHERE shipment_id IN (${placeholders})`, ids);
  await q.query(`DELETE FROM shipments WHERE id IN (${placeholders})`, ids);

  return {
    cleared: { shipments: ids.length, shipment_phone_models: cascadedLinks },
    skipped: { shipments: total - ids.length },
    releasedImeis: 0,
  };
}

async function clearUnreferencedCustomers(q: Queryable): Promise<ClearOperationResult> {
  const total = await countOf(q, "customers");
  const res = await q.query(
    `DELETE FROM customers
     WHERE NOT EXISTS (SELECT 1 FROM orders o WHERE o.customer_id = customers.id)`,
  );
  const deleted = res.rowCount ?? 0;
  return {
    cleared: { customers: deleted },
    skipped: { customers: total - deleted },
    releasedImeis: 0,
  };
}

async function clearUnreferencedSuppliers(q: Queryable): Promise<ClearOperationResult> {
  const total = await countOf(q, "suppliers");
  const res = await q.query(
    `DELETE FROM suppliers
     WHERE NOT EXISTS (SELECT 1 FROM shipments s WHERE s.supplier_id = suppliers.id)`,
  );
  const deleted = res.rowCount ?? 0;
  return {
    cleared: { suppliers: deleted },
    skipped: { suppliers: total - deleted },
    releasedImeis: 0,
  };
}

async function clearUnusedStockAndRecords(q: Queryable): Promise<ClearOperationResult> {
  return mergeOperations([
    await clearInStockInventory(q),
    await clearDeletableShipments(q),
    await clearUnusedPhoneModels(q),
    await clearUnreferencedCustomers(q),
    await clearUnreferencedSuppliers(q),
  ]);
}

async function deleteAllRows(q: Queryable, table: string): Promise<number> {
  const count = await countOf(q, table);
  if (count > 0) await q.query(`DELETE FROM ${quoteIdent(table)}`);
  return count;
}

async function hardClearOrders(client: PoolClient): Promise<ClearOperationResult> {
  return withoutInvoiceTriggers(client, async () => {
    const invoices = await deleteAllRows(client, "invoices");
    const orderItems = await deleteAllRows(client, "order_items");
    const released = await client.query(
      "UPDATE inventory_items SET status = 'in_stock', sold_at = NULL, order_id = NULL WHERE order_id IS NOT NULL",
    );
    const releasedImeis = released.rowCount ?? 0;
    const orders = await deleteAllRows(client, "orders");
    return { cleared: { orders, order_items: orderItems, invoices }, skipped: {}, releasedImeis };
  });
}

async function hardClearInvoices(client: PoolClient): Promise<ClearOperationResult> {
  return withoutInvoiceTriggers(client, async () => {
    const affected = await client.query(
      "SELECT COUNT(*)::int AS count FROM orders WHERE status = 'invoiced'",
    );
    const invoices = await deleteAllRows(client, "invoices");
    await client.query("UPDATE orders SET status = 'packed' WHERE status = 'invoiced'");
    return {
      cleared: { invoices, orders_uninvoiced: Number(affected.rows[0]?.count ?? 0) },
      skipped: {},
      releasedImeis: 0,
    };
  });
}

async function hardClearShipments(q: Queryable): Promise<ClearOperationResult> {
  const links = await deleteAllRows(q, "shipment_phone_models");
  const shipments = await deleteAllRows(q, "shipments");
  return { cleared: { shipments, shipment_phone_models: links }, skipped: {}, releasedImeis: 0 };
}

async function hardClearPhoneModels(q: Queryable): Promise<ClearOperationResult> {
  const inventory = await deleteAllRows(q, "inventory_items");
  const orderItems = await deleteAllRows(q, "order_items");
  const links = await countOf(q, "shipment_phone_models");
  const phoneModels = await deleteAllRows(q, "phone_models");
  return {
    cleared: {
      phone_models: phoneModels,
      inventory_items: inventory,
      order_items: orderItems,
      shipment_phone_models: links,
    },
    skipped: {},
    releasedImeis: 0,
  };
}

async function hardClearInventory(q: Queryable): Promise<ClearOperationResult> {
  const inventory = await deleteAllRows(q, "inventory_items");
  return { cleared: { inventory_items: inventory }, skipped: {}, releasedImeis: 0 };
}

async function hardClearCustomers(client: PoolClient): Promise<ClearOperationResult> {
  const ordersResult = await hardClearOrders(client);
  const customers = await deleteAllRows(client, "customers");
  return mergeOperations([
    ordersResult,
    { cleared: { customers }, skipped: {}, releasedImeis: 0 },
  ]);
}

async function hardClearSuppliers(client: PoolClient): Promise<ClearOperationResult> {
  const shipmentsResult = await hardClearShipments(client);
  const suppliers = await deleteAllRows(client, "suppliers");
  return mergeOperations([
    shipmentsResult,
    { cleared: { suppliers }, skipped: {}, releasedImeis: 0 },
  ]);
}

async function wipeAllTestingData(client: PoolClient): Promise<ClearOperationResult> {
  return withoutInvoiceTriggers(client, async () => {
    const cleared: Record<string, number> = {};
    cleared.invoices = await deleteAllRows(client, "invoices");
    cleared.order_items = await deleteAllRows(client, "order_items");
    cleared.inventory_items = await deleteAllRows(client, "inventory_items");
    cleared.orders = await deleteAllRows(client, "orders");
    cleared.shipment_phone_models = await deleteAllRows(client, "shipment_phone_models");
    cleared.shipments = await deleteAllRows(client, "shipments");
    cleared.phone_models = await deleteAllRows(client, "phone_models");
    cleared.customers = await deleteAllRows(client, "customers");
    cleared.suppliers = await deleteAllRows(client, "suppliers");
    return { cleared, skipped: {}, releasedImeis: 0 };
  });
}

async function runTableClear(client: PoolClient, table: string): Promise<ClearOperationResult> {
  switch (table) {
    case "customers":
      return hardClearCustomers(client);
    case "suppliers":
      return hardClearSuppliers(client);
    case "shipments":
      return hardClearShipments(client);
    case "phone_models":
      return hardClearPhoneModels(client);
    case "orders":
      return hardClearOrders(client);
    case "invoices":
      return hardClearInvoices(client);
    case "inventory_items":
      return hardClearInventory(client);
    default:
      throw new AppError(403, "TABLE_PROTECTED", MESSAGES.protectedTable);
  }
}

async function runPresetClear(
  client: PoolClient,
  preset: PresetKey,
): Promise<ClearOperationResult> {
  switch (preset) {
    case "wipe_all":
      return wipeAllTestingData(client);
    case "packing_queue":
      return clearPackingQueueRows(client);
    case "unused_stock":
      return clearUnusedStockAndRecords(client);
    case "safe_reset":
      return mergeOperations([
        await clearPackingQueueRows(client),
        await clearUnusedStockAndRecords(client),
      ]);
  }
}

databaseRouter.get("/admin/database/tables", async (_req, res) => {
  res.json({ tables: await tableList() });
});

databaseRouter.get("/admin/database/tables/:table", async (req, res) => {
  const table = String(req.params.table ?? "");
  const meta = TABLE_META.get(table);
  if (!meta) {
    throw notFound("Database table not found.", "TABLE_NOT_FOUND");
  }

  const quotedTable = quoteIdent(meta.name);
  const colRes = await pool.query(
    `SELECT column_name AS name, data_type AS type
     FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = $1
     ORDER BY ordinal_position`,
    [meta.name],
  );
  const columns = (colRes.rows as Array<{ name: string; type: string }>).map((column) => ({
    name: column.name,
    type: column.type || "",
  }));
  const columnNames = columns.map((column) => column.name);
  if (columns.length === 0) {
    throw notFound("Database table not found.", "TABLE_NOT_FOUND");
  }

  const list = parseListQuery(req);
  const requestedSort = firstString(req.query.sortBy).trim();
  const sortBy = columnNames.includes(requestedSort)
    ? requestedSort
    : columnNames.includes("id")
      ? "id"
      : columnNames[0];
  const requestedDir = firstString(req.query.sortDir).toLowerCase();
  const sortDir = requestedDir === "asc" ? "asc" : "desc";

  const total = await countOf(pool, meta.name);
  const orderParts = [`${quoteIdent(sortBy)} ${sortDir}`];
  if (sortBy !== "id" && columnNames.includes("id")) {
    orderParts.push(`${quoteIdent("id")} ${sortDir}`);
  }

  const rowsRes = await pool.query(
    `SELECT * FROM ${quotedTable}
     ORDER BY ${orderParts.join(", ")}
     LIMIT $1 OFFSET $2`,
    [list.pageSize, (list.page - 1) * list.pageSize],
  );
  const rows = rowsRes.rows as Array<Record<string, unknown>>;

  const items = rows.map((row) => {
    const output: Record<string, unknown> = {};
    for (const column of columnNames) {
      if (meta.name === "users" && column === "password_hash") {
        output[column] = "[redacted]";
      } else {
        output[column] = row[column] ?? null;
      }
    }
    return output;
  });

  res.json({
    table: meta.name,
    label: meta.label,
    columns,
    items,
    total,
    page: list.page,
    pageSize: list.pageSize,
    clearable: meta.clearable,
    lockedReason: meta.lockedReason ?? null,
    clearRule: meta.clearRule ?? null,
  });
});

databaseRouter.post("/admin/database/clear", async (req, res) => {
  const actor = currentUser(req);
  const input = parseBody(clearSchema, req.body);

  if ((input.confirmation ?? "").trim() !== CLEAR_DATA_CONFIRMATION) {
    throw badRequest(MESSAGES.databaseConfirmation, "confirmation");
  }

  const password = (input.password ?? "").trim();
  if (!password) {
    throw badRequest(MESSAGES.databasePasswordRequired, "password");
  }
  const actorRow = (await db.select().from(users).where(eq(users.id, actor.id)))[0];
  if (!actorRow || !verifyPassword(password, actorRow.passwordHash)) {
    logPermissionDenied(req, {
      entityType: "database",
      entityId: null,
      details: { reason: "clear_password_mismatch", target: input.target },
    });
    throw badRequest("That password is incorrect.", "password");
  }

  if (input.target === "table") {
    const tableName = input.table ?? "";
    const meta = TABLE_META.get(tableName);
    if (!meta) {
      throw badRequest("Choose a valid table to clear.", "table");
    }
    if (!meta.clearable) {
      logPermissionDenied(req, {
        entityType: "database_table",
        entityId: tableName,
        details: { reason: "protected_table", target: "table" },
      });
      throw new AppError(403, "TABLE_PROTECTED", MESSAGES.protectedTable);
    }
  } else {
    const presetName = input.preset ?? "";
    if (!Object.prototype.hasOwnProperty.call(PRESET_META, presetName)) {
      throw badRequest("Choose a valid reset preset.", "preset");
    }
  }

  const nowMs = Date.now();
  if (nowMs - lastClearAt < CLEAR_COOLDOWN_MS) {
    throw new AppError(
      429,
      "RATE_LIMITED",
      "Please wait a moment before running another clear.",
    );
  }
  lastClearAt = nowMs;

  let result: ClearOperationResult;
  let auditAction = "database.clear";
  let details: Record<string, unknown> = { target: input.target };

  if (input.target === "table") {
    const tableName = input.table ?? "";
    result = await runInTransaction((client) => runTableClear(client, tableName));
    const changedTables = Object.entries(result.cleared)
      .filter(([, count]) => count > 0)
      .map(([table]) => table);
    details = {
      target: "table",
      table: tableName,
      clearedTables: changedTables,
      cleared: result.cleared,
      skipped: result.skipped,
      releasedImeis: result.releasedImeis,
    };
  } else {
    const presetName = input.preset ?? "";
    const preset = presetName as PresetKey;
    result = await runInTransaction((client) => runPresetClear(client, preset));
    auditAction =
      preset === "safe_reset" || preset === "wipe_all"
        ? "database.reset"
        : "database.clear";
    const changedTables = Object.entries(result.cleared)
      .filter(([, count]) => count > 0)
      .map(([table]) => table);
    details = {
      target: "preset",
      preset,
      clearedTables: changedTables,
      cleared: result.cleared,
      skipped: result.skipped,
      releasedImeis: result.releasedImeis,
    };
  }

  void logAudit({
    userId: actor.id,
    action: auditAction,
    entityType: "database",
    entityId: null,
    details: { ...details, ip: req.ip ?? "unknown" },
  });

  res.json({
    ok: true,
    target: input.target,
    table: input.target === "table" ? input.table : undefined,
    preset: input.target === "preset" ? input.preset : undefined,
    cleared: result.cleared,
    skipped: result.skipped,
    releasedImeis: result.releasedImeis,
  });
});
