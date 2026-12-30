ALTER TABLE `product_variants` ADD `size_label` varchar(64);--> statement-breakpoint
ALTER TABLE `product_variants` ADD `color_label` varchar(64);--> statement-breakpoint
ALTER TABLE `sale_items` ADD `unit_id` bigint unsigned;--> statement-breakpoint
ALTER TABLE `sale_items` ADD `unit_quantity` decimal(15,3);--> statement-breakpoint
ALTER TABLE `sale_items` ADD `conversion_factor` decimal(15,3) DEFAULT '1.000' NOT NULL;--> statement-breakpoint
ALTER TABLE `purchase_items` ADD `unit_id` bigint unsigned;--> statement-breakpoint
ALTER TABLE `purchase_items` ADD `unit_quantity` decimal(15,3);--> statement-breakpoint
ALTER TABLE `purchase_items` ADD `conversion_factor` decimal(15,3) DEFAULT '1.000' NOT NULL;--> statement-breakpoint
CREATE TABLE `unit_conversions` (
	`conversion_id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`product_id` bigint unsigned,
	`from_unit_id` bigint unsigned NOT NULL,
	`to_unit_id` bigint unsigned NOT NULL,
	`conversion_factor` decimal(15,3) NOT NULL,
	`status` tinyint NOT NULL DEFAULT 1,
	`created_at` timestamp NOT NULL DEFAULT (CURRENT_TIMESTAMP),
	CONSTRAINT `unit_conversions_conversion_id` PRIMARY KEY(`conversion_id`),
	CONSTRAINT `chk_unit_conversion_units` CHECK (`from_unit_id` <> `to_unit_id`),
	CONSTRAINT `chk_unit_conversion_factor` CHECK (`conversion_factor` > 0)
);
--> statement-breakpoint
ALTER TABLE `sale_items` ADD CONSTRAINT `fk_sale_items_unit` FOREIGN KEY (`unit_id`) REFERENCES `units`(`unit_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `purchase_items` ADD CONSTRAINT `fk_purchase_items_unit` FOREIGN KEY (`unit_id`) REFERENCES `units`(`unit_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `unit_conversions` ADD CONSTRAINT `fk_unit_conversions_product` FOREIGN KEY (`product_id`) REFERENCES `products`(`product_id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `unit_conversions` ADD CONSTRAINT `fk_unit_conversions_from` FOREIGN KEY (`from_unit_id`) REFERENCES `units`(`unit_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `unit_conversions` ADD CONSTRAINT `fk_unit_conversions_to` FOREIGN KEY (`to_unit_id`) REFERENCES `units`(`unit_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `idx_unit_conversions_lookup` ON `unit_conversions` (`product_id`,`from_unit_id`,`to_unit_id`,`status`);--> statement-breakpoint

INSERT IGNORE INTO units (unit_name, unit_symbol) VALUES
('Dozen', 'dz'),
('Carton', 'ctn');--> statement-breakpoint

INSERT INTO unit_conversions (product_id, from_unit_id, to_unit_id, conversion_factor)
SELECT NULL, dz.unit_id, pcs.unit_id, '12.000'
FROM units AS dz
JOIN units AS pcs ON pcs.unit_name = 'Piece'
WHERE dz.unit_name = 'Dozen'
  AND NOT EXISTS (
    SELECT 1 FROM unit_conversions existing
    WHERE existing.product_id IS NULL
      AND existing.from_unit_id = dz.unit_id
      AND existing.to_unit_id = pcs.unit_id
      AND existing.status = 1
  );
