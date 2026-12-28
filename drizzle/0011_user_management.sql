DROP INDEX `idx_users_email_auth` ON `users`;--> statement-breakpoint
ALTER TABLE `users` ADD `is_active` tinyint DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `users` ADD CONSTRAINT `uq_users_email` UNIQUE(`email`);