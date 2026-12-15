ALTER TABLE `shipments` ADD `status` text DEFAULT 'active' NOT NULL CONSTRAINT "shipments_status_valid" CHECK(status IN ('active','completed'));
--> statement-breakpoint
CREATE INDEX `shipments_status_idx` ON `shipments` (`status`);
