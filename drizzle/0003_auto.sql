CREATE TABLE `shipment_phone_models` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`shipment_id` integer NOT NULL,
	`phone_model_id` integer NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`phone_model_id`) REFERENCES `phone_models`(`id`) ON UPDATE cascade ON DELETE cascade
);

--> statement-breakpoint
CREATE INDEX `shipment_phone_models_shipment_idx` ON `shipment_phone_models` (`shipment_id`);
--> statement-breakpoint
CREATE INDEX `shipment_phone_models_model_idx` ON `shipment_phone_models` (`phone_model_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `shipment_phone_models_unique` ON `shipment_phone_models` (`shipment_id`,`phone_model_id`);
--> statement-breakpoint
PRAGMA foreign_keys=OFF;
--> statement-breakpoint
CREATE TABLE `__new_phone_models` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`model_name` text NOT NULL,
	`created_at` text NOT NULL,
	CONSTRAINT "phone_models_name_length" CHECK(length(trim(model_name)) BETWEEN 1 AND 100)
);

--> statement-breakpoint
INSERT INTO `__new_phone_models`("id", "model_name", "created_at") SELECT "id", "model_name", "created_at" FROM `phone_models`;
--> statement-breakpoint
DROP TABLE `phone_models`;
--> statement-breakpoint
ALTER TABLE `__new_phone_models` RENAME TO `phone_models`;
--> statement-breakpoint
PRAGMA foreign_keys=ON;
--> statement-breakpoint
CREATE UNIQUE INDEX `phone_models_model_name_unique` ON `phone_models` (`model_name`);
