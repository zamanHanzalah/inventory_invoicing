-- Migration 0001: customers, suppliers, users, invoices, audit_logs
-- plus FK migration of orders.customer_id / shipments.supplier_id.
-- Hand-authored so existing free-text names are preserved and backfilled.

CREATE TABLE `users` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`username` text NOT NULL,
	`password_hash` text NOT NULL,
	`role` text DEFAULT 'employee' NOT NULL,
	`is_active` integer DEFAULT 1 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "users_role_valid" CHECK(role IN ('admin','manager','employee')),
	CONSTRAINT "users_username_not_empty" CHECK(length(trim(username)) > 0),
	CONSTRAINT "users_password_not_empty" CHECK(length(password_hash) > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_username_unique` ON `users` (`username`);
--> statement-breakpoint
CREATE INDEX `users_role_idx` ON `users` (`role`);
--> statement-breakpoint
CREATE TABLE `customers` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`contact_person` text,
	`phone` text,
	`email` text,
	`address` text,
	`notes` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "customers_name_not_empty" CHECK(length(trim(name)) > 0),
	CONSTRAINT "customers_email_format" CHECK(email IS NULL OR trim(email) = '' OR email GLOB '*@*.*')
);
--> statement-breakpoint
CREATE INDEX `customers_name_idx` ON `customers` (`name`);
--> statement-breakpoint
CREATE INDEX `customers_created_at_idx` ON `customers` (`created_at`);
--> statement-breakpoint
CREATE TABLE `suppliers` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`contact_person` text,
	`phone` text,
	`email` text,
	`address` text,
	`notes` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "suppliers_name_not_empty" CHECK(length(trim(name)) > 0),
	CONSTRAINT "suppliers_email_format" CHECK(email IS NULL OR trim(email) = '' OR email GLOB '*@*.*')
);
--> statement-breakpoint
CREATE INDEX `suppliers_name_idx` ON `suppliers` (`name`);
--> statement-breakpoint
CREATE INDEX `suppliers_created_at_idx` ON `suppliers` (`created_at`);
--> statement-breakpoint
CREATE TABLE `invoices` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`order_id` integer NOT NULL,
	`invoice_number` text NOT NULL,
	`total_units` integer NOT NULL,
	`grand_total` real NOT NULL,
	`created_at` text NOT NULL,
	`created_by` integer,
	FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON UPDATE cascade ON DELETE restrict,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE cascade ON DELETE set null,
	CONSTRAINT "invoices_number_not_empty" CHECK(length(trim(invoice_number)) > 0),
	CONSTRAINT "invoices_units_positive" CHECK(total_units > 0),
	CONSTRAINT "invoices_total_non_negative" CHECK(grand_total >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `invoices_order_id_unique` ON `invoices` (`order_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `invoices_invoice_number_unique` ON `invoices` (`invoice_number`);
--> statement-breakpoint
CREATE INDEX `invoices_created_at_idx` ON `invoices` (`created_at`);
--> statement-breakpoint
CREATE TABLE `audit_logs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer,
	`action` text NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text,
	`details` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE cascade ON DELETE set null,
	CONSTRAINT "audit_logs_action_not_empty" CHECK(length(trim(action)) > 0)
);
--> statement-breakpoint
CREATE INDEX `audit_logs_created_at_idx` ON `audit_logs` (`created_at`);
--> statement-breakpoint
CREATE INDEX `audit_logs_user_idx` ON `audit_logs` (`user_id`);
--> statement-breakpoint
CREATE INDEX `audit_logs_action_idx` ON `audit_logs` (`action`);
--> statement-breakpoint
CREATE INDEX `audit_logs_entity_idx` ON `audit_logs` (`entity_type`,`entity_id`);
--> statement-breakpoint
CREATE TRIGGER `audit_logs_no_update` BEFORE UPDATE ON `audit_logs` BEGIN SELECT RAISE(ABORT, 'audit_logs is append-only'); END;
--> statement-breakpoint
CREATE TRIGGER `audit_logs_no_delete` BEFORE DELETE ON `audit_logs` BEGIN SELECT RAISE(ABORT, 'audit_logs is append-only'); END;
--> statement-breakpoint
CREATE TRIGGER `invoices_no_update` BEFORE UPDATE ON `invoices` BEGIN SELECT RAISE(ABORT, 'invoices are immutable'); END;
--> statement-breakpoint
CREATE TRIGGER `invoices_no_delete` BEFORE DELETE ON `invoices` BEGIN SELECT RAISE(ABORT, 'invoices are immutable'); END;
--> statement-breakpoint
INSERT INTO `suppliers` (`name`, `created_at`, `updated_at`)
SELECT trim(`supplier_name`),
	strftime('%Y-%m-%dT%H:%M:%fZ','now'),
	strftime('%Y-%m-%dT%H:%M:%fZ','now')
FROM `shipments`
WHERE length(trim(`supplier_name`)) > 0
GROUP BY trim(`supplier_name`);
--> statement-breakpoint
INSERT INTO `customers` (`name`, `email`, `phone`, `created_at`, `updated_at`)
SELECT trim(`customer_name`) AS customer_key,
	CASE
		WHEN max(trim(coalesce(`customer_contact`, ''))) LIKE '%@%.%'
		THEN max(trim(coalesce(`customer_contact`, '')))
		ELSE NULL
	END,
	CASE
		WHEN max(trim(coalesce(`customer_contact`, ''))) <> ''
			AND max(trim(coalesce(`customer_contact`, ''))) NOT LIKE '%@%.%'
		THEN max(trim(coalesce(`customer_contact`, '')))
		ELSE NULL
	END,
	min(`created_at`),
	min(`created_at`)
FROM `orders`
WHERE length(trim(`customer_name`)) > 0
GROUP BY trim(`customer_name`);
--> statement-breakpoint
CREATE TABLE `order_items_bak` AS SELECT * FROM `order_items`;
--> statement-breakpoint
CREATE TABLE `inventory_items_bak` AS SELECT * FROM `inventory_items`;
--> statement-breakpoint
CREATE TABLE `phone_models_bak` AS SELECT * FROM `phone_models`;
--> statement-breakpoint
DROP TABLE `order_items`;
--> statement-breakpoint
DROP TABLE `inventory_items`;
--> statement-breakpoint
DROP TABLE `phone_models`;
--> statement-breakpoint
CREATE TABLE `orders_new` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`order_number` text NOT NULL,
	`customer_id` integer NOT NULL,
	`created_at` text NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE cascade ON DELETE restrict,
	CONSTRAINT "orders_status_valid" CHECK(status IN ('draft','packed','invoiced')),
	CONSTRAINT "orders_number_not_empty" CHECK(length(trim(order_number)) > 0)
);
--> statement-breakpoint
INSERT INTO `orders_new` (`id`, `order_number`, `customer_id`, `created_at`, `status`)
SELECT o.`id`, o.`order_number`, c.`id`, o.`created_at`, o.`status`
FROM `orders` o
JOIN `customers` c ON c.`name` = trim(o.`customer_name`);
--> statement-breakpoint
DROP TABLE `orders`;
--> statement-breakpoint
ALTER TABLE `orders_new` RENAME TO `orders`;
--> statement-breakpoint
CREATE UNIQUE INDEX `orders_order_number_unique` ON `orders` (`order_number`);
--> statement-breakpoint
CREATE INDEX `orders_customer_idx` ON `orders` (`customer_id`);
--> statement-breakpoint
CREATE INDEX `orders_status_idx` ON `orders` (`status`);
--> statement-breakpoint
CREATE INDEX `orders_created_at_idx` ON `orders` (`created_at`);
--> statement-breakpoint
CREATE TABLE `shipments_new` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`shipment_date` text NOT NULL,
	`supplier_id` integer NOT NULL,
	`notes` text,
	FOREIGN KEY (`supplier_id`) REFERENCES `suppliers`(`id`) ON UPDATE cascade ON DELETE restrict,
	CONSTRAINT "shipments_date_format" CHECK(shipment_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]')
);
--> statement-breakpoint
INSERT INTO `shipments_new` (`id`, `shipment_date`, `supplier_id`, `notes`)
SELECT s.`id`, s.`shipment_date`, sup.`id`, s.`notes`
FROM `shipments` s
JOIN `suppliers` sup ON sup.`name` = trim(s.`supplier_name`);
--> statement-breakpoint
DROP TABLE `shipments`;
--> statement-breakpoint
ALTER TABLE `shipments_new` RENAME TO `shipments`;
--> statement-breakpoint
CREATE INDEX `shipments_supplier_idx` ON `shipments` (`supplier_id`);
--> statement-breakpoint
CREATE TABLE `phone_models` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`shipment_id` integer NOT NULL,
	`model_name` text NOT NULL,
	`unit_price` real NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON UPDATE cascade ON DELETE cascade,
	CONSTRAINT "phone_models_price_range" CHECK(unit_price > 0 AND unit_price <= 10000),
	CONSTRAINT "phone_models_name_length" CHECK(length(trim(model_name)) BETWEEN 1 AND 100)
);
--> statement-breakpoint
CREATE INDEX `phone_models_shipment_idx` ON `phone_models` (`shipment_id`);
--> statement-breakpoint
INSERT INTO `phone_models` (`id`, `shipment_id`, `model_name`, `unit_price`, `created_at`)
SELECT `id`, `shipment_id`, `model_name`, `unit_price`, `created_at` FROM `phone_models_bak`;
--> statement-breakpoint
CREATE TABLE `inventory_items` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`phone_model_id` integer NOT NULL,
	`imei` text NOT NULL,
	`status` text DEFAULT 'in_stock' NOT NULL,
	`received_at` text NOT NULL,
	`sold_at` text,
	`order_id` integer,
	FOREIGN KEY (`phone_model_id`) REFERENCES `phone_models`(`id`) ON UPDATE cascade ON DELETE restrict,
	FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON UPDATE cascade ON DELETE set null,
	CONSTRAINT "inventory_items_imei_format" CHECK(length(imei) = 15 AND imei NOT GLOB '*[^0-9]*'),
	CONSTRAINT "inventory_items_status_valid" CHECK(status IN ('in_stock','sold')),
	CONSTRAINT "inventory_items_status_consistency" CHECK((status = 'in_stock' AND order_id IS NULL) OR (status = 'sold' AND order_id IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `inventory_items_imei_unique` ON `inventory_items` (`imei`);
--> statement-breakpoint
CREATE INDEX `inventory_items_status_idx` ON `inventory_items` (`status`);
--> statement-breakpoint
CREATE INDEX `inventory_items_order_idx` ON `inventory_items` (`order_id`);
--> statement-breakpoint
CREATE INDEX `inventory_items_model_idx` ON `inventory_items` (`phone_model_id`);
--> statement-breakpoint
INSERT INTO `inventory_items` (`id`, `phone_model_id`, `imei`, `status`, `received_at`, `sold_at`, `order_id`)
SELECT `id`, `phone_model_id`, `imei`, `status`, `received_at`, `sold_at`, `order_id` FROM `inventory_items_bak`;
--> statement-breakpoint
CREATE TABLE `order_items` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`order_id` integer NOT NULL,
	`phone_model_id` integer NOT NULL,
	`quantity` integer NOT NULL,
	`unit_price` real NOT NULL,
	FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`phone_model_id`) REFERENCES `phone_models`(`id`) ON UPDATE cascade ON DELETE restrict,
	CONSTRAINT "order_items_quantity_positive" CHECK(quantity > 0),
	CONSTRAINT "order_items_price_range" CHECK(unit_price > 0 AND unit_price <= 10000)
);
--> statement-breakpoint
CREATE INDEX `order_items_order_idx` ON `order_items` (`order_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `order_items_order_model_unique` ON `order_items` (`order_id`,`phone_model_id`);
--> statement-breakpoint
INSERT INTO `order_items` (`id`, `order_id`, `phone_model_id`, `quantity`, `unit_price`)
SELECT `id`, `order_id`, `phone_model_id`, `quantity`, `unit_price` FROM `order_items_bak`;
--> statement-breakpoint
DROP TABLE `order_items_bak`;
--> statement-breakpoint
DROP TABLE `inventory_items_bak`;
--> statement-breakpoint
DROP TABLE `phone_models_bak`;
