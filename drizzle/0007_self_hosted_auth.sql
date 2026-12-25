ALTER TABLE `users` ADD `auth_password_hash` varchar(255);--> statement-breakpoint
ALTER TABLE `users` ADD `failed_login_attempts` int DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `users` ADD `locked_until` datetime;--> statement-breakpoint
CREATE INDEX `idx_users_email_auth` ON `users` (`email`);