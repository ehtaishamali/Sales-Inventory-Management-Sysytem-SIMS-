INSERT IGNORE INTO permissions (permission_name, module_name, action_name) VALUES
('Record Day Book Receipts & Payments', 'daybook', 'entry'),
('Open & Close Cash Registers', 'daybook', 'register');
--> statement-breakpoint

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT app_role.role_id, perm.permission_id
FROM roles AS app_role
CROSS JOIN permissions AS perm
WHERE app_role.role_name IN ('Super Admin', 'Administrator', 'Accountant')
  AND perm.module_name = 'daybook'
  AND perm.action_name IN ('entry', 'register');
