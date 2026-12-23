CREATE TABLE `goods_receipt_items` (
	`receipt_item_id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`receipt_id` bigint unsigned NOT NULL,
	`purchase_item_id` bigint unsigned NOT NULL,
	`product_id` bigint unsigned NOT NULL,
	`variant_id` bigint unsigned,
	`quantity_received` decimal(15,3) NOT NULL,
	`unit_cost` decimal(15,2) NOT NULL,
	CONSTRAINT `goods_receipt_items_receipt_item_id` PRIMARY KEY(`receipt_item_id`),
	CONSTRAINT `uq_goods_receipt_item` UNIQUE(`receipt_id`,`purchase_item_id`),
	CONSTRAINT `chk_goods_receipt_item_quantity` CHECK((`quantity_received` > 0))
);
--> statement-breakpoint
ALTER TABLE `goods_receipt_items` ADD CONSTRAINT `fk_goods_receipt_items_product` FOREIGN KEY (`product_id`) REFERENCES `products`(`product_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `goods_receipt_items` ADD CONSTRAINT `fk_goods_receipt_items_purchase_item` FOREIGN KEY (`purchase_item_id`) REFERENCES `purchase_items`(`purchase_item_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `goods_receipt_items` ADD CONSTRAINT `fk_goods_receipt_items_receipt` FOREIGN KEY (`receipt_id`) REFERENCES `goods_receipts`(`receipt_id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `goods_receipt_items` ADD CONSTRAINT `fk_goods_receipt_items_variant` FOREIGN KEY (`variant_id`) REFERENCES `product_variants`(`variant_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `idx_goods_receipt_items_purchase_item` ON `goods_receipt_items` (`purchase_item_id`);