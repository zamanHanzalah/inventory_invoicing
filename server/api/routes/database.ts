import { Router } from "express";
import { z } from "zod";
import { eq } from "drizzle-orm";
import type { Database } from "better-sqlite3";
import { db, sqlite } from "../../db/client";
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
  "DROP TRIGGER IF EXISTS invoices_no_update",
  "DROP TRIGGER IF EXISTS invoices_no_delete",
];
const INVOICE_TRIGGER_CREATE_SQL = [
  "CREATE TRIGGER invoices_no_update BEFORE UPDATE ON invoices BEGIN SELECT RAISE(ABORT, 'invoices are immutable'); END",
  "CREATE TRIGGER invoices_no_delete BEFORE DELETE ON invoices BEGIN SELECT RAISE(ABORT, 'invoices are immutable'); END",
];

/**
 * Dropping the immutability triggers and hard-deleting invoice records is a
 * destructive capability that deliberately defeats the append-only guarantee
 * the schema enforces. It is therefore opt-in: unless an operator explicitly
 * enables it in the environment, any clear that would destroy an invoice is
 * refused.
 */
function destructiveInvoiceClearEnabled(): boolean {
  const raw = (process.env.ALLOW_DESTRUCTIVE_CLEAR ?? "").trim().toLowerCase();
  return raw === "true" || raw === "1" || raw === "yes";
}

class DestructiveClearDisabledError extends AppError {
  constructor() {
    super(
      403,
      "DESTRUCTIVE_CLEAR_DISABLED",
      "Deleting invoices is disabled. Set ALLOW_DESTRUCTIVE_CLEAR=true in the server environment to allow this test-only operation.",
    );
  }
}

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

type SqlRun = { changes: number };

function runQuery(sqlText: string, params: unknown[] = []): SqlRun {
  const stmt = sqlite.prepare(sqlText);
  const info = stmt.run(...params);
  return { changes: Number(info.changes ?? 0) };
}

function queryRows<T = Record<string, unknown>>(
  sqlText: string,
  params: unknown[] = [],
): T[] {
  return sqlite.prepare(sqlText).all(...params) as T[];
}

function runInTransaction<T>(fn: (client: Database) => T): T {
  const tx = sqlite.transaction((inner: Database) => fn(inner));
  return tx(sqlite);
}

function withoutInvoiceTriggers<T>(client: Database, fn: () => T): T {
  if (!destructiveInvoiceClearEnabled()) {
    // Fail closed and *before* touching the triggers.
    throw new DestructiveClearDisabledError();
  }
  for (const sqlText of INVOICE_TRIGGER_DROP_SQL) client.exec(sqlText);
  try {
    return fn();
  } finally {
    for (const sqlText of INVOICE_TRIGGER_CREATE_SQL) client.exec(sqlText);
  }
}

function countOf(client: Database, table: string): number {
  const row = client
    .prepare(`SELECT COUNT(*) AS count FROM ${quoteIdent(table)}`)
    .get() as { count: number } | undefined;
  return Number(row?.count ?? 0);
}

function tableList() {
  const out = [];
  for (const table of DATABASE_TABLES) {
    out.push({
      name: table.name,
      label: table.label,
      rowCount: countOf(sqlite, table.name),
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
function snapshotInvoices(client: Database): Array<Record<string, unknown>> {
  return client
    .prepare(
      `SELECT i.id AS id, i.order_id AS order_id, i.invoice_number AS invoice_number,
              i.total_units AS total_units, i.grand_total AS grand_total,
              i.created_at AS created_at, i.created_by AS created_by,
              o.order_number AS order_number, o.customer_id AS customer_id,
              o.status AS order_status,
              (SELECT json_group_array(json_object('phoneModelId', oi.phone_model_id,
                                                   'quantity', oi.quantity,
                                                   'unitPrice', oi.unit_price))
                 FROM order_items oi WHERE oi.order_id = i.order_id) AS lines
       FROM invoices i
       LEFT JOIN orders o ON o.id = i.order_id
       ORDER BY i.id`,
    )
    .all() as Array<Record<string, unknown>>;
}

function scalarCount(client: Database, sqlText: string, params: unknown[] = []): number {
  const row = client.prepare(sqlText).get(...params) as { count: number } | undefined;
  return Number(row?.count ?? 0);
}

function clearPackingQueueRows(client: Database): ClearOperationResult {
  const totalOrders = countOf(client, "orders");
  const totalInventory = countOf(client, "inventory_items");
  const candidateOrders = scalarCount(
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
  const releasedImeis = scalarCount(
    client,
    `SELECT COUNT(*) AS count FROM inventory_items WHERE ${candidateWhere}`,
  );
  const orderItemsCount = scalarCount(
    client,
    `SELECT COUNT(*) AS count FROM order_items WHERE ${candidateWhere}`,
  );

  runQuery(
    `UPDATE inventory_items SET status = 'in_stock', sold_at = NULL, order_id = NULL WHERE ${candidateWhere}`,
  );
  runQuery(`DELETE FROM order_items WHERE ${candidateWhere}`);
  runQuery(`DELETE FROM orders WHERE status IN ('draft','packed')`);

  return {
    cleared: { orders: candidateOrders, order_items: orderItemsCount },
    skipped: {
      orders: totalOrders - candidateOrders,
      inventory_items: totalInventory - releasedImeis,
    },
    releasedImeis,
  };
}

function clearInStockInventory(client: Database): ClearOperationResult {
  const total = countOf(client, "inventory_items");
  const deleted = runQuery(
    `DELETE FROM inventory_items
     WHERE status = 'in_stock'
       AND order_id IS NULL
       AND NOT EXISTS (
         SELECT 1 FROM order_items oi WHERE oi.phone_model_id = inventory_items.phone_model_id
       )`,
  ).changes;
  return {
    cleared: { inventory_items: deleted },
    skipped: { inventory_items: total - deleted },
    releasedImeis: 0,
  };
}

function clearUnusedPhoneModels(client: Database): ClearOperationResult {
  const total = countOf(client, "phone_models");
  const deleted = runQuery(
    `DELETE FROM phone_models
     WHERE NOT EXISTS (
       SELECT 1 FROM inventory_items ii WHERE ii.phone_model_id = phone_models.id
     )
     AND NOT EXISTS (
       SELECT 1 FROM order_items oi WHERE oi.phone_model_id = phone_models.id
     )`,
  ).changes;
  return {
    cleared: { phone_models: deleted },
    skipped: { phone_models: total - deleted },
    releasedImeis: 0,
  };
}

function clearDeletableShipments(client: Database): ClearOperationResult {
  const total = countOf(client, "shipments");
  const rows = queryRows<{ id: number }>(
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
  const cascadedLinks = scalarCount(
    client,
    `SELECT COUNT(*) AS count FROM shipment_phone_models WHERE shipment_id IN (${placeholders})`,
    ids,
  );

  runQuery(`DELETE FROM shipment_phone_models WHERE shipment_id IN (${placeholders})`, ids);
  runQuery(`DELETE FROM shipments WHERE id IN (${placeholders})`, ids);

  return {
    cleared: { shipments: ids.length, shipment_phone_models: cascadedLinks },
    skipped: { shipments: total - ids.length },
    releasedImeis: 0,
  };
}

function clearUnreferencedCustomers(client: Database): ClearOperationResult {
  const total = countOf(client, "customers");
  const deleted = runQuery(
    `DELETE FROM customers
     WHERE NOT EXISTS (SELECT 1 FROM orders o WHERE o.customer_id = customers.id)`,
  ).changes;
  return {
    cleared: { customers: deleted },
    skipped: { customers: total - deleted },
    releasedImeis: 0,
  };
}

function clearUnreferencedSuppliers(client: Database): ClearOperationResult {
  const total = countOf(client, "suppliers");
  const deleted = runQuery(
    `DELETE FROM suppliers
     WHERE NOT EXISTS (SELECT 1 FROM shipments s WHERE s.supplier_id = suppliers.id)`,
  ).changes;
  return {
    cleared: { suppliers: deleted },
    skipped: { suppliers: total - deleted },
    releasedImeis: 0,
  };
}

function clearUnusedStockAndRecords(client: Database): ClearOperationResult {
  return mergeOperations([
    clearInStockInventory(client),
    clearDeletableShipments(client),
    clearUnusedPhoneModels(client),
    clearUnreferencedCustomers(client),
    clearUnreferencedSuppliers(client),
  ]);
}

function deleteAllRows(client: Database, table: string): number {
  const count = countOf(client, table);
  if (count > 0) runQuery(`DELETE FROM ${quoteIdent(table)}`);
  return count;
}

function hardClearOrders(client: Database): ClearOperationResult {
  return withoutInvoiceTriggers(client, () => {
    const invoiceArchive = snapshotInvoices(client);
    const invoices = deleteAllRows(client, "invoices");
    const orderItems = deleteAllRows(client, "order_items");
    const releasedImeis = runQuery(
      "UPDATE inventory_items SET status = 'in_stock', sold_at = NULL, order_id = NULL WHERE order_id IS NOT NULL",
    ).changes;
    const orders = deleteAllRows(client, "orders");
    return {
      cleared: { orders, order_items: orderItems, invoices },
      skipped: {},
      releasedImeis,
      ...(invoiceArchive.length > 0 ? { invoiceArchive } : {}),
    };
  });
}

function hardClearInvoices(client: Database): ClearOperationResult {
  return withoutInvoiceTriggers(client, () => {
    const invoiceArchive = snapshotInvoices(client);
    const affected = scalarCount(
      client,
      "SELECT COUNT(*) AS count FROM orders WHERE status = 'invoiced'",
    );
    const invoices = deleteAllRows(client, "invoices");
    runQuery("UPDATE orders SET status = 'packed' WHERE status = 'invoiced'");
    return {
      cleared: { invoices, orders_uninvoiced: affected },
      skipped: {},
      releasedImeis: 0,
      ...(invoiceArchive.length > 0 ? { invoiceArchive } : {}),
    };
  });
}

function hardClearShipments(client: Database): ClearOperationResult {
  const links = deleteAllRows(client, "shipment_phone_models");
  const shipments = deleteAllRows(client, "shipments");
  return { cleared: { shipments, shipment_phone_models: links }, skipped: {}, releasedImeis: 0 };
}

function hardClearPhoneModels(client: Database): ClearOperationResult {
  const inventory = deleteAllRows(client, "inventory_items");
  const orderItems = deleteAllRows(client, "order_items");
  const links = countOf(client, "shipment_phone_models");
  const phoneModels = deleteAllRows(client, "phone_models");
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

function hardClearInventory(client: Database): ClearOperationResult {
  const inventory = deleteAllRows(client, "inventory_items");
  return { cleared: { inventory_items: inventory }, skipped: {}, releasedImeis: 0 };
}

function hardClearCustomers(client: Database): ClearOperationResult {
  const ordersResult = hardClearOrders(client);
  const customers = deleteAllRows(client, "customers");
  return mergeOperations([
    ordersResult,
    { cleared: { customers }, skipped: {}, releasedImeis: 0 },
  ]);
}

function hardClearSuppliers(client: Database): ClearOperationResult {
  const shipmentsResult = hardClearShipments(client);
  const suppliers = deleteAllRows(client, "suppliers");
  return mergeOperations([
    shipmentsResult,
    { cleared: { suppliers }, skipped: {}, releasedImeis: 0 },
  ]);
}

function wipeAllTestingData(client: Database): ClearOperationResult {
  return withoutInvoiceTriggers(client, () => {
    const invoiceArchive = snapshotInvoices(client);
    const cleared: Record<string, number> = {};
    cleared.invoices = deleteAllRows(client, "invoices");
    cleared.order_items = deleteAllRows(client, "order_items");
    cleared.inventory_items = deleteAllRows(client, "inventory_items");
    cleared.orders = deleteAllRows(client, "orders");
    cleared.shipment_phone_models = deleteAllRows(client, "shipment_phone_models");
    cleared.shipments = deleteAllRows(client, "shipments");
    cleared.phone_models = deleteAllRows(client, "phone_models");
    cleared.customers = deleteAllRows(client, "customers");
    cleared.suppliers = deleteAllRows(client, "suppliers");
    return {
      cleared,
      skipped: {},
      releasedImeis: 0,
      ...(invoiceArchive.length > 0 ? { invoiceArchive } : {}),
    };
  });
}

function runTableClear(client: Database, table: string): ClearOperationResult {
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

function runPresetClear(client: Database, preset: PresetKey): ClearOperationResult {
  switch (preset) {
    case "wipe_all":
      return wipeAllTestingData(client);
    case "packing_queue":
      return clearPackingQueueRows(client);
    case "unused_stock":
      return clearUnusedStockAndRecords(client);
    case "safe_reset":
      return mergeOperations([
        clearPackingQueueRows(client),
        clearUnusedStockAndRecords(client),
      ]);
  }
}

databaseRouter.get("/admin/database/tables", async (_req, res) => {
  res.json({ tables: tableList() });
});

databaseRouter.get("/admin/database/tables/:table", async (req, res) => {
  const table = String(req.params.table ?? "");
  const meta = TABLE_META.get(table);
  if (!meta) {
    throw notFound("Database table not found.", "TABLE_NOT_FOUND");
  }

  const quotedTable = quoteIdent(meta.name);
  const colRows = queryRows<{ name: string; type: string }>(
    `PRAGMA table_info(${quotedTable})`,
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

  const total = countOf(sqlite, meta.name);
  const selectList = columnNames.map((column) => quoteIdent(column)).join(", ");
  const orderParts = [`${quoteIdent(sortBy)} ${sortDir}`];
  if (sortBy !== "id" && columnNames.includes("id")) {
    orderParts.push(`${quoteIdent("id")} ${sortDir}`);
  }

  const rows = queryRows(
    `SELECT ${selectList} FROM ${quotedTable}
     ORDER BY ${orderParts.join(", ")}
     LIMIT ? OFFSET ?`,
    [list.pageSize, (list.page - 1) * list.pageSize],
  );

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

  // Fail closed *before* any cooldown bookkeeping: a clear that would drop the
  // invoice immutability triggers is refused unless explicitly enabled.
  if (
    !destructiveInvoiceClearEnabled() &&
    (input.target === "preset"
      ? input.preset === "wipe_all"
      : input.table === "invoices" ||
        input.table === "orders" ||
        input.table === "customers")
  ) {
    logPermissionDenied(req, {
      entityType: "database",
      entityId: input.target === "table" ? (input.table ?? null) : null,
      details: {
        reason: "destructive_clear_disabled",
        target: input.target,
        table: input.table,
        preset: input.preset,
      },
    });
    throw new DestructiveClearDisabledError();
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
    result = runInTransaction((client) => runTableClear(client, tableName));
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
    result = runInTransaction((client) => runPresetClear(client, preset));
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
