import { Router } from "express";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db, pool } from "../../db/client";
import { users } from "../../db/schema";
import { dropInvoiceTriggers, ensureTriggers, type SqlClient } from "../../db/migrations";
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
  /**
   * Columns the read-only viewer may return. Redaction is an explicit
   * allowlist per table — never a `SELECT *` with a single hard-coded column
   * special-case — so schema growth cannot silently expose secret material.
   */
  viewableColumns: string[];
};

const DATABASE_TABLES: DatabaseTableMeta[] = [
  {
    name: "customers",
    label: "Customers",
    clearable: true,
    clearRule:
      "Deletes every customer (their orders are removed first if needed, so FK stays valid). Hard delete — testing only.",
    viewableColumns: [
      "id",
      "name",
      "contact_person",
      "phone",
      "email",
      "address",
      "notes",
      "created_at",
      "updated_at",
    ],
  },
  {
    name: "suppliers",
    label: "Suppliers",
    clearable: true,
    clearRule:
      "Deletes every supplier (their shipments are removed first if needed). Hard delete — testing only.",
    viewableColumns: [
      "id",
      "name",
      "contact_person",
      "phone",
      "email",
      "address",
      "notes",
      "created_at",
      "updated_at",
    ],
  },
  {
    name: "users",
    label: "Users",
    clearable: false,
    lockedReason: "User accounts are protected and can never be cleared.",
    // Credential material is never returned: no password_hash column at all.
    viewableColumns: ["id", "username", "role", "is_active", "created_at", "updated_at"],
  },
  {
    name: "shipment_phone_models",
    label: "Shipment phone types",
    clearable: false,
    lockedReason: "Shipment phone-type links are managed through Shipments.",
    viewableColumns: ["id", "shipment_id", "phone_model_id", "cost", "created_at"],
  },
  {
    name: "shipments",
    label: "Shipments",
    clearable: true,
    clearRule:
      "Deletes every shipment and its phone-type links. Hard delete — testing only.",
    viewableColumns: ["id", "shipment_date", "supplier_id", "notes", "status"],
  },
  {
    name: "phone_models",
    label: "Phone types",
    clearable: true,
    clearRule:
      "Deletes every phone type (its shipment links cascade; inventory/order references are cleared first). Hard delete — testing only.",
    viewableColumns: ["id", "model_name", "created_at"],
  },
  {
    name: "inventory_items",
    label: "Inventory items",
    clearable: true,
    clearRule:
      "Deletes every inventory item (in-stock and sold). Hard delete — testing only.",
    viewableColumns: [
      "id",
      "phone_model_id",
      "imei",
      "status",
      "received_at",
      "sold_at",
      "cost",
      "shipment_id",
      "order_id",
    ],
  },
  {
    name: "orders",
    label: "Orders",
    clearable: true,
    clearRule:
      "Deletes every order — including invoiced ones — along with their order items and invoices. Hard delete — testing only.",
    viewableColumns: ["id", "order_number", "customer_id", "created_at", "packed_at", "status"],
  },
  {
    name: "order_items",
    label: "Order items",
    clearable: false,
    lockedReason: "Requested order items are managed through Orders or cleared with orders.",
    viewableColumns: ["id", "order_id", "phone_model_id", "quantity", "unit_price"],
  },
  {
    name: "invoices",
    label: "Invoices",
    clearable: true,
    clearRule:
      "Deletes every invoice and flips its order back to packed. Hard delete — testing only.",
    viewableColumns: [
      "id",
      "order_id",
      "invoice_number",
      "total_units",
      "grand_total",
      "created_at",
      "created_by",
    ],
  },
  {
    name: "audit_logs",
    label: "Audit logs",
    clearable: false,
    lockedReason: "Audit logs are append-only and can never be cleared.",
    viewableColumns: ["id", "user_id", "action", "entity_type", "entity_id", "created_at"],
  },
  {
    name: "backups",
    label: "Backups",
    clearable: false,
    lockedReason: "Backups are managed from the Backups page.",
    // The snapshot payload is never projected here — only its metadata.
    viewableColumns: [
      "id",
      "name",
      "kind",
      "row_count",
      "size_bytes",
      "created_by",
      "created_at",
    ],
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

const clearSchema = z.object({
  target: z.enum(["table", "preset"]),
  table: z.string().trim().optional(),
  preset: z.string().trim().optional(),
  confirmation: z.string().optional(),
  password: z.string().optional(),
});

let lastClearAt = 0;
const CLEAR_COOLDOWN_MS = 2000;

/**
 * A destructive clear requires a session issued within this window, so a
 * stolen or lingering cookie cannot wipe the database without a fresh sign-in.
 */
const CLEAR_REAUTH_WINDOW_SECONDS = 30 * 60;

/**
 * Clears that destroy invoice rows have to drop the `invoices` immutability
 * triggers first. `DROP TRIGGER` causes an implicit commit in MySQL, so the
 * triggers are dropped *before* the delete transaction and recreated in a
 * `finally` — never inside the transaction.
 */
const TRIGGER_DROPPING_TABLES = new Set(["orders", "invoices", "customers"]);

/**
 * Clears that destroy invoice history have to drop the immutability triggers
 * for the duration of the delete, which leaves a (small) window where the
 * database itself does not enforce "invoices are immutable". That trade-off is
 * acceptable for a testing console, so it is refused in production.
 */
function triggerDroppingClearsAllowed(): boolean {
  return process.env.NODE_ENV !== "production";
}

/**
 * Serialises clears in this process: two clears must never interleave, or one
 * could re-create the triggers while the other is still deleting invoices.
 */
let clearQueue: Promise<unknown> = Promise.resolve();

function withClearLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = clearQueue.then(fn, fn);
  clearQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function quoteIdent(name: string): string {
  return `\`${name.replace(/`/g, "``")}\``;
}

async function withConnection<T>(fn: (client: SqlClient) => Promise<T>): Promise<T> {
  const connection = await pool.getConnection();
  try {
    return await fn(connection as unknown as SqlClient);
  } finally {
    connection.release();
  }
}

async function runInTransaction<T>(fn: (client: SqlClient) => Promise<T>): Promise<T> {
  const connection = await pool.getConnection();
  const client = connection as unknown as SqlClient;
  try {
    await connection.beginTransaction();
    const result = await fn(client);
    await connection.commit();
    return result;
  } catch (error) {
    try {
      await connection.rollback();
    } catch (rollbackError) {
      console.error("[api] rollback failed:", rollbackError);
    }
    throw error;
  } finally {
    connection.release();
  }
}

async function runQuery(
  client: SqlClient,
  sqlText: string,
  params: unknown[] = [],
): Promise<{ changes: number }> {
  const [result] = await client.query(sqlText, params);
  const changes = Number((result as { affectedRows?: number } | undefined)?.affectedRows ?? 0);
  return { changes };
}

async function queryRows<T = Record<string, unknown>>(
  client: SqlClient,
  sqlText: string,
  params: unknown[] = [],
): Promise<T[]> {
  const [rows] = await client.query(sqlText, params);
  return (rows as T[]) ?? [];
}

async function countOf(client: SqlClient, table: string): Promise<number> {
  const rows = await queryRows<{ count: number }>(
    client,
    `SELECT COUNT(*) AS count FROM ${quoteIdent(table)}`,
  );
  return Number(rows[0]?.count ?? 0);
}

async function tableList() {
  return withConnection(async (client) => {
    const out = [];
    for (const table of DATABASE_TABLES) {
      out.push({
        name: table.name,
        label: table.label,
        rowCount: await countOf(client, table.name),
        clearable: table.clearable,
        lockedReason: table.lockedReason ?? null,
        clearRule: table.clearRule ?? null,
      });
    }
    return out;
  });
}

type ClearOperationResult = {
  cleared: Record<string, number>;
  skipped: Record<string, number>;
  releasedImeis: number;
  invoiceArchive?: Array<Record<string, unknown>>;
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
    if (result.invoiceArchive && result.invoiceArchive.length > 0) {
      merged.invoiceArchive = [...(merged.invoiceArchive ?? []), ...result.invoiceArchive];
    }
  }
  return merged;
}

/**
 * Snapshot of the invoice records that a destructive clear is about to remove.
 * The snapshot is written to the append-only audit log by the caller, so the
 * financial record survives as an immutable audit entry even though the row is
 * gone.
 */
async function snapshotInvoices(client: SqlClient): Promise<Array<Record<string, unknown>>> {
  const invoiceRows = await queryRows<Record<string, unknown>>(
    client,
    `SELECT i.id AS id, i.order_id AS order_id, i.invoice_number AS invoice_number,
            i.total_units AS total_units, i.grand_total AS grand_total,
            i.created_at AS created_at, i.created_by AS created_by,
            o.order_number AS order_number, o.customer_id AS customer_id,
            o.status AS order_status
       FROM invoices i
       LEFT JOIN orders o ON o.id = i.order_id
       ORDER BY i.id`,
  );
  const lineRows = await queryRows<{
    order_id: number;
    phone_model_id: number;
    quantity: number;
    unit_price: number;
  }>(
    client,
    `SELECT order_id, phone_model_id, quantity, unit_price
       FROM order_items
       ORDER BY order_id, id`,
  );

  const linesByOrder = new Map<
    number,
    Array<{ phoneModelId: number; quantity: number; unitPrice: number }>
  >();
  for (const row of lineRows) {
    const key = Number(row.order_id);
    const list = linesByOrder.get(key) ?? [];
    list.push({
      phoneModelId: Number(row.phone_model_id),
      quantity: Number(row.quantity),
      unitPrice: Number(row.unit_price),
    });
    linesByOrder.set(key, list);
  }

  return invoiceRows.map((row) => ({
    ...row,
    lines: linesByOrder.get(Number(row.order_id)) ?? [],
  }));
}

async function scalarCount(
  client: SqlClient,
  sqlText: string,
  params: unknown[] = [],
): Promise<number> {
  const rows = await queryRows<{ count: number }>(client, sqlText, params);
  return Number(rows[0]?.count ?? 0);
}

async function clearPackingQueueRows(client: SqlClient): Promise<ClearOperationResult> {
  const totalOrders = await countOf(client, "orders");
  const totalInventory = await countOf(client, "inventory_items");
  const candidateOrders = await scalarCount(
    client,
    `SELECT COUNT(*) AS count FROM orders WHERE status IN ('draft','packed')`,
  );

  if (candidateOrders === 0) {
    return {
      cleared: { orders: 0, order_items: 0 },
      skipped: { orders: totalOrders, inventory_items: totalInventory },
      releasedImeis: 0,
    };
  }

  const candidateWhere =
    "order_id IN (SELECT id FROM orders WHERE status IN ('draft','packed'))";
  const releasedImeis = await scalarCount(
    client,
    `SELECT COUNT(*) AS count FROM inventory_items WHERE ${candidateWhere}`,
  );
  const orderItemsCount = await scalarCount(
    client,
    `SELECT COUNT(*) AS count FROM order_items WHERE ${candidateWhere}`,
  );

  await runQuery(
    client,
    `UPDATE inventory_items SET status = 'in_stock', sold_at = NULL, order_id = NULL WHERE ${candidateWhere}`,
  );
  await runQuery(client, `DELETE FROM order_items WHERE ${candidateWhere}`);
  await runQuery(client, `DELETE FROM orders WHERE status IN ('draft','packed')`);

  return {
    cleared: { orders: candidateOrders, order_items: orderItemsCount },
    skipped: {
      orders: totalOrders - candidateOrders,
      inventory_items: totalInventory - releasedImeis,
    },
    releasedImeis,
  };
}

async function clearInStockInventory(client: SqlClient): Promise<ClearOperationResult> {
  const total = await countOf(client, "inventory_items");
  const deleted = (
    await runQuery(
      client,
      `DELETE FROM inventory_items
       WHERE status = 'in_stock'
         AND order_id IS NULL
         AND NOT EXISTS (
           SELECT 1 FROM order_items oi WHERE oi.phone_model_id = inventory_items.phone_model_id
         )`,
    )
  ).changes;
  return {
    cleared: { inventory_items: deleted },
    skipped: { inventory_items: total - deleted },
    releasedImeis: 0,
  };
}

async function clearUnusedPhoneModels(client: SqlClient): Promise<ClearOperationResult> {
  const total = await countOf(client, "phone_models");
  const deleted = (
    await runQuery(
      client,
      `DELETE FROM phone_models
       WHERE NOT EXISTS (
         SELECT 1 FROM inventory_items ii WHERE ii.phone_model_id = phone_models.id
       )
       AND NOT EXISTS (
         SELECT 1 FROM order_items oi WHERE oi.phone_model_id = phone_models.id
       )`,
    )
  ).changes;
  return {
    cleared: { phone_models: deleted },
    skipped: { phone_models: total - deleted },
    releasedImeis: 0,
  };
}

async function clearDeletableShipments(client: SqlClient): Promise<ClearOperationResult> {
  const total = await countOf(client, "shipments");
  const rows = await queryRows<{ id: number }>(
    client,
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
  const ids = rows.map((row) => row.id);

  if (ids.length === 0) {
    return {
      cleared: { shipments: 0, shipment_phone_models: 0 },
      skipped: { shipments: total },
      releasedImeis: 0,
    };
  }

  const placeholders = ids.map(() => "?").join(", ");
  const cascadedLinks = await scalarCount(
    client,
    `SELECT COUNT(*) AS count FROM shipment_phone_models WHERE shipment_id IN (${placeholders})`,
    ids,
  );

  await runQuery(
    client,
    `DELETE FROM shipment_phone_models WHERE shipment_id IN (${placeholders})`,
    ids,
  );
  await runQuery(client, `DELETE FROM shipments WHERE id IN (${placeholders})`, ids);

  return {
    cleared: { shipments: ids.length, shipment_phone_models: cascadedLinks },
    skipped: { shipments: total - ids.length },
    releasedImeis: 0,
  };
}

async function clearUnreferencedCustomers(client: SqlClient): Promise<ClearOperationResult> {
  const total = await countOf(client, "customers");
  const deleted = (
    await runQuery(
      client,
      `DELETE FROM customers
       WHERE NOT EXISTS (SELECT 1 FROM orders o WHERE o.customer_id = customers.id)`,
    )
  ).changes;
  return {
    cleared: { customers: deleted },
    skipped: { customers: total - deleted },
    releasedImeis: 0,
  };
}

async function clearUnreferencedSuppliers(client: SqlClient): Promise<ClearOperationResult> {
  const total = await countOf(client, "suppliers");
  const deleted = (
    await runQuery(
      client,
      `DELETE FROM suppliers
       WHERE NOT EXISTS (SELECT 1 FROM shipments s WHERE s.supplier_id = suppliers.id)`,
    )
  ).changes;
  return {
    cleared: { suppliers: deleted },
    skipped: { suppliers: total - deleted },
    releasedImeis: 0,
  };
}

async function clearUnusedStockAndRecords(client: SqlClient): Promise<ClearOperationResult> {
  return mergeOperations([
    await clearInStockInventory(client),
    await clearDeletableShipments(client),
    await clearUnusedPhoneModels(client),
    await clearUnreferencedCustomers(client),
    await clearUnreferencedSuppliers(client),
  ]);
}

async function deleteAllRows(client: SqlClient, table: string): Promise<number> {
  const count = await countOf(client, table);
  if (count > 0) await runQuery(client, `DELETE FROM ${quoteIdent(table)}`);
  return count;
}

async function hardClearOrders(client: SqlClient): Promise<ClearOperationResult> {
  const invoiceArchive = await snapshotInvoices(client);
  const invoices = await deleteAllRows(client, "invoices");
  const orderItems = await deleteAllRows(client, "order_items");
  const releasedImeis = (
    await runQuery(
      client,
      "UPDATE inventory_items SET status = 'in_stock', sold_at = NULL, order_id = NULL WHERE order_id IS NOT NULL",
    )
  ).changes;
  const orders = await deleteAllRows(client, "orders");
  return {
    cleared: { orders, order_items: orderItems, invoices },
    skipped: {},
    releasedImeis,
    ...(invoiceArchive.length > 0 ? { invoiceArchive } : {}),
  };
}

async function hardClearInvoices(client: SqlClient): Promise<ClearOperationResult> {
  const invoiceArchive = await snapshotInvoices(client);
  const affected = await scalarCount(
    client,
    "SELECT COUNT(*) AS count FROM orders WHERE status = 'invoiced'",
  );
  const invoices = await deleteAllRows(client, "invoices");
  await runQuery(client, "UPDATE orders SET status = 'packed' WHERE status = 'invoiced'");
  return {
    cleared: { invoices, orders_uninvoiced: affected },
    skipped: {},
    releasedImeis: 0,
    ...(invoiceArchive.length > 0 ? { invoiceArchive } : {}),
  };
}

async function hardClearShipments(client: SqlClient): Promise<ClearOperationResult> {
  const links = await deleteAllRows(client, "shipment_phone_models");
  const shipments = await deleteAllRows(client, "shipments");
  return { cleared: { shipments, shipment_phone_models: links }, skipped: {}, releasedImeis: 0 };
}

async function hardClearPhoneModels(client: SqlClient): Promise<ClearOperationResult> {
  const inventory = await deleteAllRows(client, "inventory_items");
  const orderItems = await deleteAllRows(client, "order_items");
  const links = await countOf(client, "shipment_phone_models");
  const phoneModels = await deleteAllRows(client, "phone_models");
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

async function hardClearInventory(client: SqlClient): Promise<ClearOperationResult> {
  const inventory = await deleteAllRows(client, "inventory_items");
  return { cleared: { inventory_items: inventory }, skipped: {}, releasedImeis: 0 };
}

async function hardClearCustomers(client: SqlClient): Promise<ClearOperationResult> {
  const ordersResult = await hardClearOrders(client);
  const customers = await deleteAllRows(client, "customers");
  return mergeOperations([
    ordersResult,
    { cleared: { customers }, skipped: {}, releasedImeis: 0 },
  ]);
}

async function hardClearSuppliers(client: SqlClient): Promise<ClearOperationResult> {
  const shipmentsResult = await hardClearShipments(client);
  const suppliers = await deleteAllRows(client, "suppliers");
  return mergeOperations([
    shipmentsResult,
    { cleared: { suppliers }, skipped: {}, releasedImeis: 0 },
  ]);
}

async function wipeAllTestingData(client: SqlClient): Promise<ClearOperationResult> {
  const invoiceArchive = await snapshotInvoices(client);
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
  return {
    cleared,
    skipped: {},
    releasedImeis: 0,
    ...(invoiceArchive.length > 0 ? { invoiceArchive } : {}),
  };
}

async function runTableClear(
  client: SqlClient,
  table: string,
): Promise<ClearOperationResult> {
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
  client: SqlClient,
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

/**
 * Runs a clear inside a transaction. When the clear destroys invoice rows the
 * immutability triggers are dropped first (outside the transaction, because
 * `DROP TRIGGER` implicitly commits) and put back in a `finally`.
 */
async function runClear(
  needsTriggerDrop: boolean,
  fn: (client: SqlClient) => Promise<ClearOperationResult>,
): Promise<ClearOperationResult> {
  if (!needsTriggerDrop) {
    return runInTransaction(fn);
  }
  await withConnection((client) => dropInvoiceTriggers(client));
  try {
    return await runInTransaction(fn);
  } finally {
    await withConnection((client) => ensureTriggers(client));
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
  const colRows = await withConnection((client) =>
    queryRows<{ name: string; type: string }>(
      client,
      `SELECT COLUMN_NAME AS name, COLUMN_TYPE AS type
         FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?
        ORDER BY ORDINAL_POSITION`,
      [meta.name],
    ),
  );
  if (colRows.length === 0) {
    throw notFound("Database table not found.", "TABLE_NOT_FOUND");
  }

  // Only explicitly allowlisted columns are ever projected — the viewer can
  // never return credential material or any column that is not vetted here.
  const allowed = new Set(meta.viewableColumns);
  const columns = colRows
    .filter((column) => allowed.has(column.name))
    .map((column) => ({ name: column.name, type: column.type || "" }));
  const columnNames = columns.map((column) => column.name);
  if (columnNames.length === 0) {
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

  const selectList = columnNames.map((column) => quoteIdent(column)).join(", ");
  const orderParts = [`${quoteIdent(sortBy)} ${sortDir}`];
  if (sortBy !== "id" && columnNames.includes("id")) {
    orderParts.push(`${quoteIdent("id")} ${sortDir}`);
  }

  const { total, rows } = await withConnection(async (client) => ({
    total: await countOf(client, meta.name),
    rows: await queryRows(
      client,
      `SELECT ${selectList} FROM ${quotedTable}
       ORDER BY ${orderParts.join(", ")}
       LIMIT ? OFFSET ?`,
      [list.pageSize, (list.page - 1) * list.pageSize],
    ),
  }));

  const items = rows.map((row) => {
    const output: Record<string, unknown> = {};
    for (const column of columnNames) {
      output[column] = row[column] ?? null;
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

  // A destructive clear is the one action that can erase the business data, so
  // it also requires a freshly-signed-in session. A cookie stolen hours ago
  // (or left behind on a shared machine) cannot wipe the database on its own.
  const sessionAgeSeconds = Math.floor(Date.now() / 1000) - actor.issuedAt;
  if (sessionAgeSeconds > CLEAR_REAUTH_WINDOW_SECONDS) {
    logPermissionDenied(req, {
      entityType: "database",
      entityId: null,
      details: { reason: "clear_stale_session", target: input.target },
    });
    throw new AppError(
      401,
      "REAUTH_REQUIRED",
      "For this action, sign in again so the session is fresh, then retry.",
    );
  }

  let needsTriggerDrop = false;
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
    needsTriggerDrop = TRIGGER_DROPPING_TABLES.has(tableName);
  } else {
    const presetName = input.preset ?? "";
    if (!Object.prototype.hasOwnProperty.call(PRESET_META, presetName)) {
      throw badRequest("Choose a valid reset preset.", "preset");
    }
    needsTriggerDrop = presetName === "wipe_all";
  }

  if (needsTriggerDrop && !triggerDroppingClearsAllowed()) {
    logPermissionDenied(req, {
      entityType: "database",
      entityId: null,
      details: {
        reason: "trigger_drop_disabled_in_production",
        target: input.target,
        table: input.table ?? null,
        preset: input.preset ?? null,
      },
    });
    throw new AppError(
      403,
      "CLEAR_DISABLED",
      "Clears that destroy invoices are disabled in production. Use a safe preset instead.",
    );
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

  const result = await withClearLock(() =>
    runClear(needsTriggerDrop, (client) =>
      input.target === "table"
        ? runTableClear(client, input.table ?? "")
        : runPresetClear(client, (input.preset ?? "") as PresetKey),
    ),
  );

  const changedTables = Object.entries(result.cleared)
    .filter(([, count]) => count > 0)
    .map(([table]) => table);

  let auditAction = "database.clear";
  let details: Record<string, unknown>;
  if (input.target === "table") {
    details = {
      target: "table",
      table: input.table,
      clearedTables: changedTables,
      cleared: result.cleared,
      skipped: result.skipped,
      releasedImeis: result.releasedImeis,
    };
  } else {
    const preset = (input.preset ?? "") as PresetKey;
    auditAction =
      preset === "safe_reset" || preset === "wipe_all"
        ? "database.reset"
        : "database.clear";
    details = {
      target: "preset",
      preset,
      clearedTables: changedTables,
      cleared: result.cleared,
      skipped: result.skipped,
      releasedImeis: result.releasedImeis,
    };
  }

  // Invoices are immutable records: when a destructive clear did delete them,
  // keep an append-only snapshot of what was destroyed in the audit log.
  if (result.invoiceArchive && result.invoiceArchive.length > 0) {
    details.invoicesDestroyed = result.invoiceArchive.length;
    details.invoiceArchive = result.invoiceArchive;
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
