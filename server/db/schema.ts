import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

/**
 * SQLite schema for the inventory + invoicing system.
 *
 * Timestamps are stored as ISO-8601 `text` strings. Costs and prices are
 * `real`. Constraints (CHECK / UNIQUE / FOREIGN KEY) are the last line of
 * defence: the same rules are validated in the UI (src/lib/validation.ts) and
 * on the API. Check bodies are written as raw SQL fragments so drizzle-kit
 * emits them verbatim.
 */

export const suppliers = sqliteTable(
  "suppliers",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    name: text("name").notNull(),
    contactPerson: text("contact_person"),
    phone: text("phone"),
    email: text("email"),
    address: text("address"),
    notes: text("notes"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    index("suppliers_name_idx").on(table.name),
    index("suppliers_created_at_idx").on(table.createdAt),
    check("suppliers_name_not_empty", sql`length(trim(name)) > 0`),
    check(
      "suppliers_email_format",
      sql`email IS NULL OR trim(email) = '' OR email GLOB '*@*.*'`,
    ),
  ],
);

export const customers = sqliteTable(
  "customers",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    name: text("name").notNull(),
    contactPerson: text("contact_person"),
    phone: text("phone"),
    email: text("email"),
    address: text("address"),
    notes: text("notes"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    index("customers_name_idx").on(table.name),
    index("customers_created_at_idx").on(table.createdAt),
    check("customers_name_not_empty", sql`length(trim(name)) > 0`),
    check(
      "customers_email_format",
      sql`email IS NULL OR trim(email) = '' OR email GLOB '*@*.*'`,
    ),
  ],
);

export const users = sqliteTable(
  "users",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    username: text("username").notNull().unique(),
    passwordHash: text("password_hash").notNull(),
    role: text("role").notNull().default("employee"),
    isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
    /**
     * True when the password was set for the account by someone (or something)
     * else — the seeded one-time admin password and admin/manager password
     * resets. The account must rotate it before using the app.
     */
    mustChangePassword: integer("must_change_password", { mode: "boolean" })
      .notNull()
      .default(false),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    index("users_role_idx").on(table.role),
    check("users_role_valid", sql`role IN ('admin','manager','employee')`),
    check("users_username_not_empty", sql`length(trim(username)) > 0`),
    check("users_password_not_empty", sql`length(password_hash) > 0`),
  ],
);

export const shipments = sqliteTable(
  "shipments",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    shipmentDate: text("shipment_date").notNull(),
    supplierId: integer("supplier_id")
      .notNull()
      .references(() => suppliers.id, { onDelete: "restrict", onUpdate: "cascade" }),
    notes: text("notes"),
    status: text("status").notNull().default("active"),
  },
  (table) => [
    index("shipments_supplier_idx").on(table.supplierId),
    index("shipments_status_idx").on(table.status),
    check(
      "shipments_date_format",
      sql`shipment_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'`,
    ),
    check("shipments_status_valid", sql`status IN ('active','completed')`),
  ],
);

/**
 * Shared phone type catalogue. A phone type is created inline while receiving
 * a shipment (POST /shipments/:id/models) and reused by name across shipments,
 * inventory and orders. Selling prices live only on order_items.
 */
export const phoneModels = sqliteTable(
  "phone_models",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    modelName: text("model_name").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    uniqueIndex("phone_models_model_name_unique").on(table.modelName),
    check(
      "phone_models_name_length",
      sql`length(trim(model_name)) BETWEEN 1 AND 100`,
    ),
  ],
);

/** Which phone types were received on each shipment (many-to-many link). */
export const shipmentPhoneModels = sqliteTable(
  "shipment_phone_models",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    shipmentId: integer("shipment_id")
      .notNull()
      .references(() => shipments.id, { onDelete: "cascade", onUpdate: "cascade" }),
    phoneModelId: integer("phone_model_id")
      .notNull()
      .references(() => phoneModels.id, { onDelete: "cascade", onUpdate: "cascade" }),
    /** Buy cost per unit for this phone type on this shipment (nullable for legacy rows). */
    cost: real("cost"),
    createdAt: text("created_at").notNull(),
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

export const orders = sqliteTable(
  "orders",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    orderNumber: text("order_number").notNull().unique(),
    customerId: integer("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "restrict", onUpdate: "cascade" }),
    createdAt: text("created_at").notNull(),
    packedAt: text("packed_at"),
    status: text("status").notNull().default("draft"),
  },
  (table) => [
    index("orders_customer_idx").on(table.customerId),
    index("orders_status_idx").on(table.status),
    index("orders_created_at_idx").on(table.createdAt),
    check("orders_status_valid", sql`status IN ('draft','packed','invoiced')`),
    check("orders_number_not_empty", sql`length(trim(order_number)) > 0`),
  ],
);

export const invoices = sqliteTable(
  "invoices",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    orderId: integer("order_id")
      .notNull()
      .unique()
      .references(() => orders.id, { onDelete: "restrict", onUpdate: "cascade" }),
    invoiceNumber: text("invoice_number").notNull().unique(),
    totalUnits: integer("total_units").notNull(),
    grandTotal: real("grand_total").notNull(),
    createdAt: text("created_at").notNull(),
    createdBy: integer("created_by").references(() => users.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
  },
  (table) => [
    index("invoices_created_at_idx").on(table.createdAt),
    check("invoices_number_not_empty", sql`length(trim(invoice_number)) > 0`),
    check("invoices_units_positive", sql`total_units > 0`),
    check("invoices_total_non_negative", sql`grand_total >= 0`),
  ],
);

export const inventoryItems = sqliteTable(
  "inventory_items",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    phoneModelId: integer("phone_model_id")
      .notNull()
      .references(() => phoneModels.id, { onDelete: "restrict", onUpdate: "cascade" }),
    imei: text("imei").notNull().unique(),
    status: text("status").notNull().default("in_stock"),
    receivedAt: text("received_at").notNull(),
    soldAt: text("sold_at"),
    /** Snapshot of the unit's buy cost at scan time (nullable for legacy rows). */
    cost: real("cost"),
    /** The shipment this IMEI actually arrived on (nullable for legacy rows). */
    shipmentId: integer("shipment_id").references(() => shipments.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    orderId: integer("order_id").references(() => orders.id, {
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
      sql`length(imei) = 15 AND imei NOT GLOB '*[^0-9]*'`,
    ),
    check("inventory_items_status_valid", sql`status IN ('in_stock','sold')`),
    check(
      "inventory_items_status_consistency",
      sql`(status = 'in_stock' AND order_id IS NULL) OR (status = 'sold' AND order_id IS NOT NULL)`,
    ),
  ],
);

export const orderItems = sqliteTable(
  "order_items",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    orderId: integer("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade", onUpdate: "cascade" }),
    phoneModelId: integer("phone_model_id")
      .notNull()
      .references(() => phoneModels.id, { onDelete: "restrict", onUpdate: "cascade" }),
    quantity: integer("quantity").notNull(),
    unitPrice: real("unit_price").notNull(),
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

export const auditLogs = sqliteTable(
  "audit_logs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id").references(() => users.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id"),
    details: text("details"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    index("audit_logs_created_at_idx").on(table.createdAt),
    index("audit_logs_user_idx").on(table.userId),
    index("audit_logs_action_idx").on(table.action),
    index("audit_logs_entity_idx").on(table.entityType, table.entityId),
    check("audit_logs_action_not_empty", sql`length(trim(action)) > 0`),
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
