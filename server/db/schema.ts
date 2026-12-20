import type { ExtractTablesWithRelations } from "drizzle-orm";
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  decimal,
  index,
  int,
  longtext,
  mysqlTable,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";
import type { MySql2Database } from "drizzle-orm/mysql2";
import type {
  MySql2PreparedQueryHKT,
  MySql2QueryResultHKT,
} from "drizzle-orm/mysql2/session";
import type { MySqlTransaction } from "drizzle-orm/mysql-core";

/**
 * MySQL schema for the inventory + invoicing system.
 *
 * Timestamps and dates are stored as ISO-8601 `varchar` strings so every date
 * comparison, filter and UI formatter works unchanged. Costs and prices are
 * `decimal(12,2)` with drizzle's `mode: "number"`, so the API keeps receiving
 * plain JS numbers. Constraints (CHECK / UNIQUE / FOREIGN KEY) are the last
 * line of defence: the same rules are validated in the UI
 * (src/lib/validation.ts) and on the API.
 */

const money = (name: string) =>
  decimal(name, { precision: 12, scale: 2, mode: "number" });

export const suppliers = mysqlTable(
  "suppliers",
  {
    id: int("id").autoincrement().primaryKey(),
    name: varchar("name", { length: 120 }).notNull(),
    contactPerson: varchar("contact_person", { length: 120 }),
    phone: varchar("phone", { length: 40 }),
    email: varchar("email", { length: 160 }),
    address: varchar("address", { length: 300 }),
    notes: varchar("notes", { length: 1000 }),
    createdAt: varchar("created_at", { length: 32 }).notNull(),
    updatedAt: varchar("updated_at", { length: 32 }).notNull(),
  },
  (table) => [
    index("suppliers_name_idx").on(table.name),
    index("suppliers_created_at_idx").on(table.createdAt),
    check("suppliers_name_not_empty", sql`char_length(trim(name)) > 0`),
    check(
      "suppliers_email_format",
      sql`email IS NULL OR trim(email) = '' OR email LIKE '%@%.%'`,
    ),
  ],
);

export const customers = mysqlTable(
  "customers",
  {
    id: int("id").autoincrement().primaryKey(),
    name: varchar("name", { length: 120 }).notNull(),
    contactPerson: varchar("contact_person", { length: 120 }),
    phone: varchar("phone", { length: 40 }),
    email: varchar("email", { length: 160 }),
    address: varchar("address", { length: 300 }),
    notes: varchar("notes", { length: 1000 }),
    createdAt: varchar("created_at", { length: 32 }).notNull(),
    updatedAt: varchar("updated_at", { length: 32 }).notNull(),
  },
  (table) => [
    index("customers_name_idx").on(table.name),
    index("customers_created_at_idx").on(table.createdAt),
    check("customers_name_not_empty", sql`char_length(trim(name)) > 0`),
    check(
      "customers_email_format",
      sql`email IS NULL OR trim(email) = '' OR email LIKE '%@%.%'`,
    ),
  ],
);

export const users = mysqlTable(
  "users",
  {
    id: int("id").autoincrement().primaryKey(),
    username: varchar("username", { length: 32 }).notNull().unique(),
    passwordHash: varchar("password_hash", { length: 100 }).notNull(),
    role: varchar("role", { length: 16 }).notNull().default("employee"),
    isActive: boolean("is_active").notNull().default(true),
    /**
     * True when the password was set for the account by someone (or something)
     * else — the seeded one-time admin password and admin/manager password
     * resets. The account must rotate it before using the app.
     */
    mustChangePassword: boolean("must_change_password").notNull().default(false),
    createdAt: varchar("created_at", { length: 32 }).notNull(),
    updatedAt: varchar("updated_at", { length: 32 }).notNull(),
  },
  (table) => [
    index("users_role_idx").on(table.role),
    check("users_role_valid", sql`role IN ('admin','manager','employee')`),
    check("users_username_not_empty", sql`char_length(trim(username)) > 0`),
    check("users_password_not_empty", sql`char_length(password_hash) > 0`),
  ],
);

export const shipments = mysqlTable(
  "shipments",
  {
    id: int("id").autoincrement().primaryKey(),
    shipmentDate: varchar("shipment_date", { length: 10 }).notNull(),
    supplierId: int("supplier_id")
      .notNull()
      .references(() => suppliers.id, { onDelete: "restrict", onUpdate: "cascade" }),
    notes: varchar("notes", { length: 500 }),
    status: varchar("status", { length: 16 }).notNull().default("active"),
  },
  (table) => [
    index("shipments_supplier_idx").on(table.supplierId),
    index("shipments_status_idx").on(table.status),
    check("shipments_status_valid", sql`status IN ('active','completed')`),
  ],
);

/**
 * Shared phone type catalogue. A phone type is created inline while receiving
 * a shipment (POST /shipments/:id/models) and reused by name across shipments,
 * inventory and orders. Selling prices live only on order_items.
 */
export const phoneModels = mysqlTable(
  "phone_models",
  {
    id: int("id").autoincrement().primaryKey(),
    modelName: varchar("model_name", { length: 100 }).notNull(),
    createdAt: varchar("created_at", { length: 32 }).notNull(),
  },
  (table) => [
    uniqueIndex("phone_models_model_name_unique").on(table.modelName),
    check(
      "phone_models_name_length",
      sql`char_length(trim(model_name)) BETWEEN 1 AND 100`,
    ),
  ],
);

/** Which phone types were received on each shipment (many-to-many link). */
export const shipmentPhoneModels = mysqlTable(
  "shipment_phone_models",
  {
    id: int("id").autoincrement().primaryKey(),
    shipmentId: int("shipment_id")
      .notNull()
      .references(() => shipments.id, { onDelete: "cascade", onUpdate: "cascade" }),
    phoneModelId: int("phone_model_id")
      .notNull()
      .references(() => phoneModels.id, { onDelete: "cascade", onUpdate: "cascade" }),
    /** Buy cost per unit for this phone type on this shipment (nullable for legacy rows). */
    cost: money("cost"),
    createdAt: varchar("created_at", { length: 32 }).notNull(),
  },
  (table) => [
    index("shipment_phone_models_shipment_idx").on(table.shipmentId),
    index("shipment_phone_models_model_idx").on(table.phoneModelId),
    uniqueIndex("shipment_phone_models_unique").on(
      table.shipmentId,
      table.phoneModelId,
    ),
  ],
);

export const orders = mysqlTable(
  "orders",
  {
    id: int("id").autoincrement().primaryKey(),
    orderNumber: varchar("order_number", { length: 40 }).notNull().unique(),
    customerId: int("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "restrict", onUpdate: "cascade" }),
    createdAt: varchar("created_at", { length: 32 }).notNull(),
    packedAt: varchar("packed_at", { length: 32 }),
    status: varchar("status", { length: 16 }).notNull().default("draft"),
  },
  (table) => [
    index("orders_customer_idx").on(table.customerId),
    index("orders_status_idx").on(table.status),
    index("orders_created_at_idx").on(table.createdAt),
    check("orders_status_valid", sql`status IN ('draft','packed','invoiced')`),
    check("orders_number_not_empty", sql`char_length(trim(order_number)) > 0`),
  ],
);

export const invoices = mysqlTable(
  "invoices",
  {
    id: int("id").autoincrement().primaryKey(),
    orderId: int("order_id")
      .notNull()
      .unique()
      .references(() => orders.id, { onDelete: "restrict", onUpdate: "cascade" }),
    invoiceNumber: varchar("invoice_number", { length: 40 }).notNull().unique(),
    totalUnits: int("total_units").notNull(),
    grandTotal: money("grand_total").notNull(),
    createdAt: varchar("created_at", { length: 32 }).notNull(),
    createdBy: int("created_by").references(() => users.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
  },
  (table) => [
    index("invoices_created_at_idx").on(table.createdAt),
    check("invoices_number_not_empty", sql`char_length(trim(invoice_number)) > 0`),
    check("invoices_units_positive", sql`total_units > 0`),
    check("invoices_total_non_negative", sql`grand_total >= 0`),
  ],
);

export const inventoryItems = mysqlTable(
  "inventory_items",
  {
    id: int("id").autoincrement().primaryKey(),
    phoneModelId: int("phone_model_id")
      .notNull()
      .references(() => phoneModels.id, { onDelete: "restrict", onUpdate: "cascade" }),
    imei: varchar("imei", { length: 15 }).notNull().unique(),
    status: varchar("status", { length: 16 }).notNull().default("in_stock"),
    receivedAt: varchar("received_at", { length: 32 }).notNull(),
    soldAt: varchar("sold_at", { length: 32 }),
    /** Snapshot of the unit's buy cost at scan time (nullable for legacy rows). */
    cost: money("cost"),
    /** The shipment this IMEI actually arrived on (nullable for legacy rows). */
    shipmentId: int("shipment_id").references(() => shipments.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    orderId: int("order_id").references(() => orders.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
  },
  (table) => [
    index("inventory_items_status_idx").on(table.status),
    index("inventory_items_order_idx").on(table.orderId),
    index("inventory_items_model_idx").on(table.phoneModelId),
    index("inventory_items_shipment_idx").on(table.shipmentId),
    check(
      "inventory_items_imei_format",
      sql`char_length(imei) = 15 AND imei REGEXP '^[0-9]{15}$'`,
    ),
    check("inventory_items_status_valid", sql`status IN ('in_stock','sold')`),
    // status/order consistency cannot be a CHECK on MariaDB (order_id is part
    // of a foreign key) — enforced by the inventory_items_consistency_* triggers
    // in server/db/migrations.ts.
  ],
);

export const orderItems = mysqlTable(
  "order_items",
  {
    id: int("id").autoincrement().primaryKey(),
    orderId: int("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade", onUpdate: "cascade" }),
    phoneModelId: int("phone_model_id")
      .notNull()
      .references(() => phoneModels.id, { onDelete: "restrict", onUpdate: "cascade" }),
    quantity: int("quantity").notNull(),
    unitPrice: money("unit_price").notNull(),
  },
  (table) => [
    index("order_items_order_idx").on(table.orderId),
    uniqueIndex("order_items_order_model_unique").on(
      table.orderId,
      table.phoneModelId,
    ),
    check("order_items_quantity_positive", sql`quantity > 0`),
    check("order_items_price_range", sql`unit_price > 0 AND unit_price <= 10000`),
  ],
);

/**
 * Admin-created snapshots of the business data. `payload` is a JSON document of
 * the business tables only (no `users`, no `audit_logs`), stored so an admin
 * can download or keep it. Automatic backups are taken every 24 hours and
 * pruned to the newest few (`BACKUP_RETENTION`).
 */
export const backups = mysqlTable(
  "backups",
  {
    id: int("id").autoincrement().primaryKey(),
    /** Optional admin-supplied label; automatic backups have none. */
    name: varchar("name", { length: 80 }),
    kind: varchar("kind", { length: 16 }).notNull().default("manual"),
    payload: longtext("payload").notNull(),
    rowCount: int("row_count").notNull().default(0),
    sizeBytes: int("size_bytes").notNull().default(0),
    createdBy: int("created_by").references(() => users.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: varchar("created_at", { length: 32 }).notNull(),
  },
  (table) => [
    index("backups_created_at_idx").on(table.createdAt),
    index("backups_kind_idx").on(table.kind),
    check("backups_kind_valid", sql`kind IN ('automatic','manual')`),
  ],
);

export const auditLogs = mysqlTable(
  "audit_logs",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("user_id").references(() => users.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    action: varchar("action", { length: 100 }).notNull(),
    entityType: varchar("entity_type", { length: 100 }).notNull(),
    entityId: varchar("entity_id", { length: 100 }),
    details: longtext("details"),
    createdAt: varchar("created_at", { length: 32 }).notNull(),
  },
  (table) => [
    index("audit_logs_created_at_idx").on(table.createdAt),
    index("audit_logs_user_idx").on(table.userId),
    index("audit_logs_action_idx").on(table.action),
    index("audit_logs_entity_idx").on(table.entityType, table.entityId),
    check("audit_logs_action_not_empty", sql`char_length(trim(action)) > 0`),
  ],
);

export type Supplier = typeof suppliers.$inferSelect;
export type Customer = typeof customers.$inferSelect;
export type User = typeof users.$inferSelect;
export type UserRole = User["role"];
export type Shipment = typeof shipments.$inferSelect;
export type PhoneModel = typeof phoneModels.$inferSelect;
export type ShipmentPhoneModel = typeof shipmentPhoneModels.$inferSelect;
export type InventoryItem = typeof inventoryItems.$inferSelect;
export type Order = typeof orders.$inferSelect;
export type OrderItem = typeof orderItems.$inferSelect;
export type OrderStatus = Order["status"];
export type Invoice = typeof invoices.$inferSelect;
export type AuditLog = typeof auditLogs.$inferSelect;
export type Backup = typeof backups.$inferSelect;

/** The root database handle. */
export type LedgerDatabase = MySql2Database<LedgerSchema>;

/** The table map passed to `drizzle(pool, { schema })`. */
type LedgerSchema = {
  suppliers: typeof suppliers;
  customers: typeof customers;
  users: typeof users;
  shipments: typeof shipments;
  phoneModels: typeof phoneModels;
  shipmentPhoneModels: typeof shipmentPhoneModels;
  orders: typeof orders;
  invoices: typeof invoices;
  inventoryItems: typeof inventoryItems;
  orderItems: typeof orderItems;
  backups: typeof backups;
  auditLogs: typeof auditLogs;
};

/** A drizzle transaction on the root handle (handed to `db.transaction` callbacks). */
export type LedgerTransaction = MySqlTransaction<
  MySql2QueryResultHKT,
  MySql2PreparedQueryHKT,
  LedgerSchema,
  ExtractTablesWithRelations<LedgerSchema>
>;

/** Either the root handle or a transaction — what shared helpers accept. */
export type LedgerDb = LedgerDatabase | LedgerTransaction;
