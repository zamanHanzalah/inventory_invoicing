import { Router } from "express";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db, sqlite } from "../../db/client";
import { users } from "../../db/schema";
import {
  CLEAR_DATA_CONFIRMATION,
  MESSAGES,
} from "../../../src/lib/validation";
import {
  AppError,
  badRequest,
  notFound,
  parseBody,
} from "../errors";
import { logAudit, logPermissionDenied } from "../audit";
import { currentUser, requireAdmin, requireAuth } from "../middleware/auth";
import { firstString, parseListQuery } from "../query";
import { verifyPassword } from "../../auth/passwords";

export const databaseRouter = Router();

// Every database console endpoint is strictly admin-only.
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

/**
 * The invoice immutability triggers, kept in sync with drizzle/0001_customers_auth.sql.
 * They are dropped and recreated *inside one transaction* only for the admin-only
 * hard-wipe paths, so the database is never left without them. The audit-log
 * triggers are never touched — audit rows stay permanently append-only.
 */
const INVOICE_TRIGGER_DROP_SQL = [
  "DROP TRIGGER IF EXISTS `invoices_no_update`",
  "DROP TRIGGER IF EXISTS `invoices_no_delete`",
];
const INVOICE_TRIGGER_CREATE_SQL = [
  "CREATE TRIGGER `invoices_no_update` BEFORE UPDATE ON `invoices` BEGIN SELECT RAISE(ABORT, 'invoices are immutable'); END",
  "CREATE TRIGGER `invoices_no_delete` BEFORE DELETE ON `invoices` BEGIN SELECT RAISE(ABORT, 'invoices are immutable'); END",
];

/**
 * Runs `fn` with the invoice triggers temporarily dropped, then always recreates
 * them — inside the caller's transaction. The audit-log triggers are untouched.
 */
function withoutInvoiceTriggers<T>(fn: () => T): T {
  for (const sql of INVOICE_TRIGGER_DROP_SQL) sqlite.prepare(sql).run();
  try {
    return fn();
  } finally {
    for (const sql of INVOICE_TRIGGER_CREATE_SQL) sqlite.prepare(sql).run();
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

function countOf(table: string): number {
  const row = sqlite
    .prepare(`SELECT COUNT(*) AS count FROM ${quoteIdent(table)}`)
    .get() as { count: number };
  return Number(row.count);
}

function tableList() {
  return DATABASE_TABLES.map((table) => ({
    name: table.name,
    label: table.label,
    rowCount: countOf(table.name),
    clearable: table.clearable,
    lockedReason: table.lockedReason ?? null,
    clearRule: table.clearRule ?? null,
  }));
}

type ClearOperationResult = {
  cleared: Record<string, number>;
  skipped: Record<string, number>;
  releasedImeis: number;
};

function emptyOperationResult(): ClearOperationResult {
  return { cleared: {}, skipped: {}, releasedImeis: 0 };
}

function addKeyCounts(
  target: Record<string, number>,
  source: Record<string, number>,
): void {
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

function clearPackingQueueRows(): ClearOperationResult {
  const totalOrders = countOf("orders");
  const totalInventory = countOf("inventory_items");
  const candidateOrders = (
    sqlite
      .prepare(
        "SELECT COUNT(*) AS count FROM orders WHERE status IN ('draft', 'packed')",
      )
      .get() as { count: number }
  ).count;

  if (candidateOrders === 0) {
    return {
      cleared: { orders: 0, order_items: 0 },
      skipped: { orders: totalOrders, inventory_items: totalInventory },
      releasedImeis: 0,
    };
  }

  const candidateWhere =
    "order_id IN (SELECT id FROM orders WHERE status IN ('draft', 'packed'))";
  const releasedImeis = (
    sqlite
      .prepare(`SELECT COUNT(*) AS count FROM inventory_items WHERE ${candidateWhere}`)
      .get() as { count: number }
  ).count;
  const orderItemsCount = (
    sqlite
      .prepare(`SELECT COUNT(*) AS count FROM order_items WHERE ${candidateWhere}`)
      .get() as { count: number }
  ).count;

  sqlite
    .prepare(
      `UPDATE inventory_items
       SET status = 'in_stock', sold_at = NULL, order_id = NULL
       WHERE ${candidateWhere}`,
    )
    .run();
  sqlite
    .prepare(`DELETE FROM order_items WHERE ${candidateWhere}`)
    .run();
  sqlite
    .prepare("DELETE FROM orders WHERE status IN ('draft', 'packed')")
    .run();

  return {
    cleared: {
      orders: candidateOrders,
      order_items: orderItemsCount,
    },
    skipped: {
      orders: totalOrders - candidateOrders,
      inventory_items: totalInventory - releasedImeis,
    },
    releasedImeis,
  };
}

function clearInStockInventory(): ClearOperationResult {
  const total = countOf("inventory_items");
  const deleted = sqlite
    .prepare(
      `DELETE FROM inventory_items
       WHERE status = 'in_stock'
         AND order_id IS NULL
         AND NOT EXISTS (
           SELECT 1 FROM order_items oi WHERE oi.phone_model_id = inventory_items.phone_model_id
         )`,
    )
    .run().changes;
  return {
    cleared: { inventory_items: deleted },
    skipped: { inventory_items: total - deleted },
    releasedImeis: 0,
  };
}

function clearUnusedPhoneModels(): ClearOperationResult {
  const total = countOf("phone_models");
  // A shared type is unused when no inventory or order references it. Shipment
  // links cascade when a type is deleted, so removable shipments become
  // deletable once the type is gone.
  const deleted = sqlite
    .prepare(
      `DELETE FROM phone_models
       WHERE NOT EXISTS (
         SELECT 1 FROM inventory_items ii WHERE ii.phone_model_id = phone_models.id
       )
       AND NOT EXISTS (
         SELECT 1 FROM order_items oi WHERE oi.phone_model_id = phone_models.id
       )`,
    )
    .run().changes;
  return {
    cleared: { phone_models: deleted },
    skipped: { phone_models: total - deleted },
    releasedImeis: 0,
  };
}

function clearDeletableShipments(): ClearOperationResult {
  const total = countOf("shipments");
  const candidates = sqlite
    .prepare(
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
    )
    .all() as Array<{ id: number }>;

  if (candidates.length === 0) {
    return {
      cleared: { shipments: 0, shipment_phone_models: 0 },
      skipped: { shipments: total },
      releasedImeis: 0,
    };
  }

  const ids = candidates.map((row) => row.id);
  const placeholders = ids.map(() => "?").join(", ");
  const cascadedLinks = (
    sqlite
      .prepare(
        `SELECT COUNT(*) AS count FROM shipment_phone_models WHERE shipment_id IN (${placeholders})`,
      )
      .get(...ids) as { count: number }
  ).count;

  sqlite
    .prepare(`DELETE FROM shipment_phone_models WHERE shipment_id IN (${placeholders})`)
    .run(...ids);
  sqlite
    .prepare(`DELETE FROM shipments WHERE id IN (${placeholders})`)
    .run(...ids);

  return {
    cleared: { shipments: ids.length, shipment_phone_models: cascadedLinks },
    skipped: { shipments: total - ids.length },
    releasedImeis: 0,
  };
}

function clearUnreferencedCustomers(): ClearOperationResult {
  const total = countOf("customers");
  const deleted = sqlite
    .prepare(
      `DELETE FROM customers
       WHERE NOT EXISTS (SELECT 1 FROM orders o WHERE o.customer_id = customers.id)`,
    )
    .run().changes;
  return {
    cleared: { customers: deleted },
    skipped: { customers: total - deleted },
    releasedImeis: 0,
  };
}

function clearUnreferencedSuppliers(): ClearOperationResult {
  const total = countOf("suppliers");
  const deleted = sqlite
    .prepare(
      `DELETE FROM suppliers
       WHERE NOT EXISTS (SELECT 1 FROM shipments s WHERE s.supplier_id = suppliers.id)`,
    )
    .run().changes;
  return {
    cleared: { suppliers: deleted },
    skipped: { suppliers: total - deleted },
    releasedImeis: 0,
  };
}

function clearUnusedStockAndRecords(): ClearOperationResult {
  return mergeOperations([
    clearInStockInventory(),
    clearDeletableShipments(),
    clearUnusedPhoneModels(),
    clearUnreferencedCustomers(),
    clearUnreferencedSuppliers(),
  ]);
}

/* ----------------------------------------------------------------------------
 * Hard-delete helpers (testing only, admin Database console).
 *
 * These really remove rows — including invoiced orders and their immutable
 * invoices — by temporarily dropping the invoice triggers inside the caller's
 * transaction (see withoutInvoiceTriggers). They always run inside
 * sqlite.transaction(...) from the route handler, so a failure rolls everything
 * back and the triggers are guaranteed to be recreated.
 * -------------------------------------------------------------------------- */

/** Counts rows in `table` before deleting it, then deletes the whole table. */
function deleteAllRows(table: string): number {
  const count = countOf(table);
  if (count > 0) sqlite.prepare(`DELETE FROM ${quoteIdent(table)}`).run();
  return count;
}

/** Deletes every order (incl. invoiced) with their invoices and order items. */
function hardClearOrders(): ClearOperationResult {
  return withoutInvoiceTriggers(() => {
    const invoices = deleteAllRows("invoices");
    const orderItems = deleteAllRows("order_items");
    // Release inventory linked to orders back to stock before the orders go.
    const releasedImeis = sqlite
      .prepare(
        "UPDATE inventory_items SET status = 'in_stock', sold_at = NULL, order_id = NULL WHERE order_id IS NOT NULL",
      )
      .run().changes;
    const orders = deleteAllRows("orders");
    return {
      cleared: { orders, order_items: orderItems, invoices },
      skipped: {},
      releasedImeis,
    };
  });
}

/** Deletes every invoice and flips its order back to packed. */
function hardClearInvoices(): ClearOperationResult {
  return withoutInvoiceTriggers(() => {
    const affectedOrders = sqlite
      .prepare(
        "SELECT COUNT(*) AS count FROM orders WHERE status = 'invoiced'",
      )
      .get() as { count: number };
    const invoices = deleteAllRows("invoices");
    sqlite
      .prepare("UPDATE orders SET status = 'packed' WHERE status = 'invoiced'")
      .run();
    return {
      cleared: { invoices, orders_uninvoiced: Number(affectedOrders.count) },
      skipped: {},
      releasedImeis: 0,
    };
  });
}

/** Deletes every shipment and its shipment-phone-type links. */
function hardClearShipments(): ClearOperationResult {
  const links = deleteAllRows("shipment_phone_models");
  const shipments = deleteAllRows("shipments");
  return {
    cleared: { shipments, shipment_phone_models: links },
    skipped: {},
    releasedImeis: 0,
  };
}

/** Deletes every phone type; inventory + order items referencing it go first. */
function hardClearPhoneModels(): ClearOperationResult {
  const inventory = deleteAllRows("inventory_items");
  const orderItems = deleteAllRows("order_items");
  // Shipment links cascade on phone_models delete; count them first for the report.
  const links = countOf("shipment_phone_models");
  const phoneModels = deleteAllRows("phone_models");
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

function hardClearInventory(): ClearOperationResult {
  const inventory = deleteAllRows("inventory_items");
  return {
    cleared: { inventory_items: inventory },
    skipped: {},
    releasedImeis: 0,
  };
}

function hardClearCustomers(): ClearOperationResult {
  // Orders reference customers with ON DELETE restrict, so clear orders first.
  const ordersResult = hardClearOrders();
  const customers = deleteAllRows("customers");
  return mergeOperations([
    ordersResult,
    { cleared: { customers }, skipped: {}, releasedImeis: 0 },
  ]);
}

function hardClearSuppliers(): ClearOperationResult {
  // Shipments reference suppliers with ON DELETE restrict, so clear them first.
  const shipmentsResult = hardClearShipments();
  const suppliers = deleteAllRows("suppliers");
  return mergeOperations([
    shipmentsResult,
    { cleared: { suppliers }, skipped: {}, releasedImeis: 0 },
  ]);
}

/**
 * Wipes every business table in FK-safe, child-first order. Users and audit
 * logs are untouched. Runs inside the caller's transaction.
 */
function wipeAllTestingData(): ClearOperationResult {
  return withoutInvoiceTriggers(() => {
    const cleared: Record<string, number> = {};
    // Child-first so foreign keys stay satisfied throughout.
    cleared.invoices = deleteAllRows("invoices");
    cleared.order_items = deleteAllRows("order_items");
    cleared.inventory_items = deleteAllRows("inventory_items");
    cleared.orders = deleteAllRows("orders");
    cleared.shipment_phone_models = deleteAllRows("shipment_phone_models");
    cleared.shipments = deleteAllRows("shipments");
    cleared.phone_models = deleteAllRows("phone_models");
    cleared.customers = deleteAllRows("customers");
    cleared.suppliers = deleteAllRows("suppliers");
    return { cleared, skipped: {}, releasedImeis: 0 };
  });
}

function runTableClear(table: string): ClearOperationResult {
  switch (table) {
    case "customers":
      return hardClearCustomers();
    case "suppliers":
      return hardClearSuppliers();
    case "shipments":
      return hardClearShipments();
    case "phone_models":
      return hardClearPhoneModels();
    case "orders":
      return hardClearOrders();
    case "invoices":
      return hardClearInvoices();
    case "inventory_items":
      return hardClearInventory();
    default:
      throw new AppError(403, "TABLE_PROTECTED", MESSAGES.protectedTable);
  }
}

function runPresetClear(preset: PresetKey): ClearOperationResult {
  switch (preset) {
    case "wipe_all":
      return wipeAllTestingData();
    case "packing_queue":
      return clearPackingQueueRows();
    case "unused_stock":
      return clearUnusedStockAndRecords();
    case "safe_reset":
      return mergeOperations([
        clearPackingQueueRows(),
        clearUnusedStockAndRecords(),
      ]);
  }
}

databaseRouter.get("/admin/database/tables", (_req, res) => {
  res.json({ tables: tableList() });
});

databaseRouter.get("/admin/database/tables/:table", (req, res) => {
  const table = String(req.params.table ?? "");
  const meta = TABLE_META.get(table);
  if (!meta) {
    throw notFound("Database table not found.", "TABLE_NOT_FOUND");
  }
  // Inspect requests are strictly read-only and only whitelisted metadata is used.

  const quotedTable = quoteIdent(meta.name);
  const columnRows = sqlite
    .prepare(`PRAGMA table_info(${quotedTable})`)
    .all() as Array<{ name: string; type: string }>;
  const columns = columnRows.map((column) => ({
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

  const total = countOf(meta.name);
  const orderParts = [`${quoteIdent(sortBy)} ${sortDir}`];
  if (sortBy !== "id" && columnNames.includes("id")) {
    orderParts.push(`${quoteIdent("id")} ${sortDir}`);
  }

  const rows = sqlite
    .prepare(
      `SELECT * FROM ${quotedTable}
       ORDER BY ${orderParts.join(", ")}
       LIMIT ? OFFSET ?`,
    )
    .all(list.pageSize, (list.page - 1) * list.pageSize) as Array<
    Record<string, unknown>
  >;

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

databaseRouter.post("/admin/database/clear", (req, res) => {
  const actor = currentUser(req);
  const input = parseBody(clearSchema, req.body);

  if ((input.confirmation ?? "").trim() !== CLEAR_DATA_CONFIRMATION) {
    throw badRequest(MESSAGES.databaseConfirmation, "confirmation");
  }

  // Destructive clears require the admin to re-enter their password, so a
  // hijacked session cookie alone cannot wipe operational data.
  const password = (input.password ?? "").trim();
  if (!password) {
    throw badRequest(MESSAGES.databasePasswordRequired, "password");
  }
  const actorRow = db.select().from(users).where(eq(users.id, actor.id)).get();
  if (!actorRow || !verifyPassword(password, actorRow.passwordHash)) {
    logPermissionDenied(req, {
      entityType: "database",
      entityId: null,
      details: { reason: "clear_password_mismatch", target: input.target },
    });
    throw badRequest("That password is incorrect.", "password");
  }

  // Validate the target before touching the cooldown: a rejected request
  // (unknown table/preset, or a protected table) must not consume the clear
  // cooldown, otherwise a few bad attempts would rate-limit real clears.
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
    result = sqlite.transaction(() => runTableClear(tableName))();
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
    result = sqlite.transaction(() => runPresetClear(preset))();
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

  logAudit({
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
