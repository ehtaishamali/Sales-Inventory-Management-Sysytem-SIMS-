CREATE TABLE IF NOT EXISTS `business_records` (
  `id` int AUTO_INCREMENT NOT NULL,
  `userId` int NOT NULL,
  `module` varchar(32) NOT NULL,
  `title` varchar(180) NOT NULL,
  `reference` varchar(80) NOT NULL,
  `amount` double NOT NULL DEFAULT 0,
  `status` varchar(32) NOT NULL DEFAULT 'Open',
  `details` text,
  `createdAt` timestamp NOT NULL DEFAULT (now()),
  `updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT `business_records_id` PRIMARY KEY(`id`),
  INDEX `business_records_user_module_idx` (`userId`, `module`),
  INDEX `business_records_user_reference_idx` (`userId`, `reference`)
);
