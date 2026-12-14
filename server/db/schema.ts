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
 * The CHECK / UNIQUE / FOREIGN KEY constraints here are the last line of defence:
 * the same rules are validated in the UI (src/lib/validation.ts) and on the API.
 * Check bodies are written as raw SQL fragments so drizzle-kit emits them verbatim.
 */

export const shipments = sqliteTable(
  "shipments",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    shipmentDate: text("shipment_date").notNull(),
    supplierName: text("supplier_name").notNull(),
    notes: text("notes"),
  },
  () => [
    check(
      "shipments_date_format",
      sql`shipment_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'`,
    ),
    check("shipments_supplier_not_empty", sql`length(trim(supplier_name)) > 0`),
  ],
);

export const phoneModels = sqliteTable(
  "phone_models",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    shipmentId: integer("shipment_id")
      .notNull()
      .references(() => shipments.id, { onDelete: "cascade", onUpdate: "cascade" }),
    modelName: text("model_name").notNull(),
    unitPrice: real("unit_price").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    index("phone_models_shipment_idx").on(table.shipmentId),
    check(
      "phone_models_price_range",
      sql`unit_price > 0 AND unit_price <= 10000`,
    ),
    check(
      "phone_models_name_length",
      sql`length(trim(model_name)) BETWEEN 1 AND 100`,
    ),
  ],
);

export const orders = sqliteTable(
  "orders",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    orderNumber: text("order_number").notNull().unique(),
    customerName: text("customer_name").notNull(),
    customerContact: text("customer_contact"),
    createdAt: text("created_at").notNull(),
    status: text("status").notNull().default("draft"),
  },
  (table) => [
    index("orders_status_idx").on(table.status),
    index("orders_created_at_idx").on(table.createdAt),
    check(
      "orders_status_valid",
      sql`status IN ('draft','packed','invoiced')`,
    ),
    check("orders_number_not_empty", sql`length(trim(order_number)) > 0`),
    check("orders_customer_not_empty", sql`length(trim(customer_name)) > 0`),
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
    orderId: integer("order_id").references(() => orders.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
  },
  (table) => [
    index("inventory_items_status_idx").on(table.status),
    index("inventory_items_order_idx").on(table.orderId),
    index("inventory_items_model_idx").on(table.phoneModelId),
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
    check(
      "order_items_price_range",
      sql`unit_price > 0 AND unit_price <= 10000`,
    ),
  ],
);

export type Shipment = typeof shipments.$inferSelect;
export type PhoneModel = typeof phoneModels.$inferSelect;
export type InventoryItem = typeof inventoryItems.$inferSelect;
export type Order = typeof orders.$inferSelect;
export type OrderItem = typeof orderItems.$inferSelect;
export type OrderStatus = Order["status"];
