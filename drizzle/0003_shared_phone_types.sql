-- Migration 0003: shared phone types catalogue.
-- Hand-authored, data-preserving:
--   1. Merge phone_models with the same model_name (case-insensitive) into one shared type.
--   2. Recreate phone_models without shipment_id/unit_price (prices live on order_items).
--   3. Re-point inventory_items.phone_model_id to the surviving shared type.
--   4. Re-point order_items.phone_model_id, merging duplicate (order_id, phone_model_id)
--      lines by summing quantities and blending the unit price as a weighted average.
--   5. Rebuild shipment_phone_models links from the old phone_models.shipment_id.
-- Never rewrites 0000-0002. Existing invoices/audit triggers are untouched.
-- (orders.packed_at is added by the generated 0004_auto.sql migration.)

-- Map every old phone_model id to the surviving shared type id (lowest id per lower(trim(name))).
CREATE TABLE `phone_model_map` (
  `old_id` integer PRIMARY KEY NOT NULL,
  `new_id` integer NOT NULL,
  `shipment_id` integer NOT NULL,
  `model_name` text NOT NULL
);
--> statement-breakpoint
INSERT INTO `phone_model_map` (`old_id`, `new_id`, `shipment_id`, `model_name`)
SELECT pm.`id`,
       (SELECT MIN(p2.`id`) FROM `phone_models` p2
        WHERE lower(trim(p2.`model_name`)) = lower(trim(pm.`model_name`))),
       pm.`shipment_id`,
       pm.`model_name`
FROM `phone_models` pm;
--> statement-breakpoint
CREATE TABLE `phone_models_new` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `model_name` text NOT NULL,
  `created_at` text NOT NULL,
  CONSTRAINT "phone_models_name_length" CHECK(length(trim(model_name)) BETWEEN 1 AND 100)
);
--> statement-breakpoint
INSERT INTO `phone_models_new` (`id`, `model_name`, `created_at`)
SELECT pm.`id`, trim(pm.`model_name`), MIN(pm.`created_at`)
FROM `phone_models` pm
WHERE pm.`id` = (
  SELECT MIN(p2.`id`) FROM `phone_models` p2
  WHERE lower(trim(p2.`model_name`)) = lower(trim(pm.`model_name`))
)
GROUP BY pm.`id`, trim(pm.`model_name`);
--> statement-breakpoint
CREATE UNIQUE INDEX `phone_models_model_name_unique` ON `phone_models_new` (`model_name`);
--> statement-breakpoint
-- Build order_items backup with mapped phone_model_id and merged duplicate lines.
CREATE TABLE `order_items_new` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `order_id` integer NOT NULL,
  `phone_model_id` integer NOT NULL,
  `quantity` integer NOT NULL,
  `unit_price` real NOT NULL,
  FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON UPDATE cascade ON DELETE cascade,
  FOREIGN KEY (`phone_model_id`) REFERENCES `phone_models_new`(`id`) ON UPDATE cascade ON DELETE restrict,
  CONSTRAINT "order_items_quantity_positive" CHECK(quantity > 0),
  CONSTRAINT "order_items_price_range" CHECK(unit_price > 0 AND unit_price <= 10000)
);
--> statement-breakpoint
INSERT INTO `order_items_new` (`order_id`, `phone_model_id`, `quantity`, `unit_price`)
SELECT oi.`order_id`,
       COALESCE(m.`new_id`, oi.`phone_model_id`),
       SUM(oi.`quantity`),
       CASE
         WHEN SUM(oi.`quantity`) > 0
         THEN ROUND(SUM(oi.`quantity` * oi.`unit_price`) / SUM(oi.`quantity`), 2)
         ELSE MIN(oi.`unit_price`)
       END
FROM `order_items` oi
LEFT JOIN `phone_model_map` m ON m.`old_id` = oi.`phone_model_id`
GROUP BY oi.`order_id`, COALESCE(m.`new_id`, oi.`phone_model_id`);
--> statement-breakpoint
CREATE TABLE `inventory_items_new` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `phone_model_id` integer NOT NULL,
  `imei` text NOT NULL,
  `status` text DEFAULT 'in_stock' NOT NULL,
  `received_at` text NOT NULL,
  `sold_at` text,
  `order_id` integer,
  FOREIGN KEY (`phone_model_id`) REFERENCES `phone_models_new`(`id`) ON UPDATE cascade ON DELETE restrict,
  FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON UPDATE cascade ON DELETE set null,
  CONSTRAINT "inventory_items_imei_format" CHECK(length(imei) = 15 AND imei NOT GLOB '*[^0-9]*'),
  CONSTRAINT "inventory_items_status_valid" CHECK(status IN ('in_stock','sold')),
  CONSTRAINT "inventory_items_status_consistency" CHECK((status = 'in_stock' AND order_id IS NULL) OR (status = 'sold' AND order_id IS NOT NULL))
);
--> statement-breakpoint
INSERT INTO `inventory_items_new` (`id`, `phone_model_id`, `imei`, `status`, `received_at`, `sold_at`, `order_id`)
SELECT ii.`id`, COALESCE(m.`new_id`, ii.`phone_model_id`), ii.`imei`, ii.`status`,
       ii.`received_at`, ii.`sold_at`, ii.`order_id`
FROM `inventory_items` ii
LEFT JOIN `phone_model_map` m ON m.`old_id` = ii.`phone_model_id`;
--> statement-breakpoint
CREATE TABLE `shipment_phone_models_new` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `shipment_id` integer NOT NULL,
  `phone_model_id` integer NOT NULL,
  `created_at` text NOT NULL,
  FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON UPDATE cascade ON DELETE cascade,
  FOREIGN KEY (`phone_model_id`) REFERENCES `phone_models_new`(`id`) ON UPDATE cascade ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `shipment_phone_models_new` (`shipment_id`, `phone_model_id`, `created_at`)
SELECT DISTINCT m.`shipment_id`, m.`new_id`, COALESCE(pm.`created_at`,
  strftime('%Y-%m-%dT%H:%M:%fZ','now'))
FROM `phone_model_map` m
LEFT JOIN `phone_models` pm ON pm.`id` = m.`old_id`;
--> statement-breakpoint
-- Swap tables. Foreign keys are suspended around the rebuild so dropping
-- phone_models (referenced by inventory_items/order_items and the pre-existing
-- shipment_phone_models) never cascades. Rows were copied above; relations are
-- re-created on the renamed tables. This mirrors drizzle-kit's own SQLite
-- table-rebuild output (see 0003_auto.sql).
PRAGMA foreign_keys=OFF;
--> statement-breakpoint
DROP TABLE `order_items`;
--> statement-breakpoint
DROP TABLE `inventory_items`;
--> statement-breakpoint
DROP TABLE `shipment_phone_models`;
--> statement-breakpoint
DROP TABLE `phone_models`;
--> statement-breakpoint
ALTER TABLE `phone_models_new` RENAME TO `phone_models`;
--> statement-breakpoint
ALTER TABLE `inventory_items_new` RENAME TO `inventory_items`;
--> statement-breakpoint
ALTER TABLE `order_items_new` RENAME TO `order_items`;
--> statement-breakpoint
ALTER TABLE `shipment_phone_models_new` RENAME TO `shipment_phone_models`;
--> statement-breakpoint
PRAGMA foreign_keys=ON;
--> statement-breakpoint
CREATE UNIQUE INDEX `inventory_items_imei_unique` ON `inventory_items` (`imei`);
--> statement-breakpoint
CREATE INDEX `inventory_items_status_idx` ON `inventory_items` (`status`);
--> statement-breakpoint
CREATE INDEX `inventory_items_order_idx` ON `inventory_items` (`order_id`);
--> statement-breakpoint
CREATE INDEX `inventory_items_model_idx` ON `inventory_items` (`phone_model_id`);
--> statement-breakpoint
CREATE INDEX `order_items_order_idx` ON `order_items` (`order_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `order_items_order_model_unique` ON `order_items` (`order_id`,`phone_model_id`);
--> statement-breakpoint
CREATE INDEX `shipment_phone_models_shipment_idx` ON `shipment_phone_models` (`shipment_id`);
--> statement-breakpoint
CREATE INDEX `shipment_phone_models_model_idx` ON `shipment_phone_models` (`phone_model_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `shipment_phone_models_unique` ON `shipment_phone_models` (`shipment_id`,`phone_model_id`);
--> statement-breakpoint
DROP TABLE `phone_model_map`;
--> statement-breakpoint
-- Note: orders.packed_at is added by the generated 0004_auto.sql migration.
