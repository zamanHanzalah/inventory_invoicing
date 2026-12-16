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
    clearRule: "Deletes customers that have no orders. Customers with orders are skipped.",
  },
  {
    name: "suppliers",
    label: "Suppliers",
    clearable: true,
    clearRule: "Deletes suppliers that have no shipments. Suppliers with shipments are skipped.",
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
      "Deletes shipments whose linked phone types have no inventory or order references. Protected shipments are skipped.",
  },
  {
    name: "phone_models",
    label: "Phone types",
    clearable: true,
    clearRule:
      "Deletes shared phone types that have no inventory items and are not used by an order (their shipment links cascade). Types in use are skipped.",
  },
  {
    name: "inventory_items",
    label: "Inventory items",
    clearable: true,
    clearRule:
      "Deletes in-stock IMEIs only. Sold units, including those attached to invoiced orders, are protected.",
  },
  {
    name: "orders",
    label: "Orders",
    clearable: true,
    clearRule:
      "Deletes draft and packed orders only, releasing their IMEIs to stock. Invoiced orders are protected.",
  },
  {
    name: "order_items",
    label: "Order items",
    clearable: false,
    lockedReason: "Requested order items are managed through Orders or cleared with draft/packed orders.",
  },
  {
    name: "invoices",
    label: "Invoices",
    clearable: false,
    lockedReason: "Invoices are immutable once generated and can never be cleared.",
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

function runTableClear(table: string): ClearOperationResult {
  switch (table) {
    case "customers":
      return clearUnreferencedCustomers();
    case "suppliers":
      return clearUnreferencedSuppliers();
    case "shipments":
      return clearDeletableShipments();
    case "phone_models":
      return clearUnusedPhoneModels();
    case "orders":
      return clearPackingQueueRows();
    case "inventory_items":
      return clearInStockInventory();
    default:
      throw new AppError(403, "TABLE_PROTECTED", MESSAGES.protectedTable);
  }
}

function runPresetClear(preset: PresetKey): ClearOperationResult {
  switch (preset) {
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
    auditAction = preset === "safe_reset" ? "database.reset" : "database.clear";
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
