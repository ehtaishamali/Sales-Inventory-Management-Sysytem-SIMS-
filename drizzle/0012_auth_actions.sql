CREATE TABLE `auth_action_tokens` (
	`auth_action_token_id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`user_id` int NOT NULL,
	`purpose` enum('EMAIL_VERIFICATION','PASSWORD_RESET') NOT NULL,
	`token_hash` varchar(64) NOT NULL,
	`expires_at` datetime NOT NULL,
	`used_at` datetime,
	`created_at` timestamp NOT NULL DEFAULT (CURRENT_TIMESTAMP),
	CONSTRAINT `auth_action_tokens_auth_action_token_id` PRIMARY KEY(`auth_action_token_id`),
	CONSTRAINT `uq_auth_action_tokens_hash` UNIQUE(`token_hash`)
);
--> statement-breakpoint
ALTER TABLE `users` ADD `email_verified_at` datetime;--> statement-breakpoint
UPDATE `users` SET `email_verified_at` = CURRENT_TIMESTAMP WHERE `email` IS NOT NULL;--> statement-breakpoint
ALTER TABLE `users` ADD `auth_session_version` int unsigned DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `auth_action_tokens` ADD CONSTRAINT `fk_auth_action_tokens_user` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `idx_auth_action_tokens_user_purpose_date` ON `auth_action_tokens` (`user_id`,`purpose`,`created_at`);