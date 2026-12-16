ALTER TABLE `inventory_items` ADD `shipment_id` integer REFERENCES shipments(id);
--> statement-breakpoint
CREATE INDEX `inventory_items_shipment_idx` ON `inventory_items` (`shipment_id`);
