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
CREATE TABLE `orders` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`order_number` text NOT NULL,
	`customer_name` text NOT NULL,
	`customer_contact` text,
	`created_at` text NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	CONSTRAINT "orders_status_valid" CHECK(status IN ('draft','packed','invoiced')),
	CONSTRAINT "orders_number_not_empty" CHECK(length(trim(order_number)) > 0),
	CONSTRAINT "orders_customer_not_empty" CHECK(length(trim(customer_name)) > 0)
);

--> statement-breakpoint
CREATE UNIQUE INDEX `orders_order_number_unique` ON `orders` (`order_number`);
--> statement-breakpoint
CREATE INDEX `orders_status_idx` ON `orders` (`status`);
--> statement-breakpoint
CREATE INDEX `orders_created_at_idx` ON `orders` (`created_at`);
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
CREATE TABLE `shipments` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`shipment_date` text NOT NULL,
	`supplier_name` text NOT NULL,
	`notes` text,
	CONSTRAINT "shipments_date_format" CHECK(shipment_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
	CONSTRAINT "shipments_supplier_not_empty" CHECK(length(trim(supplier_name)) > 0)
);

