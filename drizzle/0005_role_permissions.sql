-- Add the permissions used by the ERP API and conservative role grants.
-- Users receive no role automatically; access remains denied until an admin
-- assigns a role to that user and branch.

INSERT IGNORE INTO permissions (permission_name, module_name, action_name) VALUES
('View Dashboard', 'dashboard', 'view'),
('Create Inventory Items', 'inventory', 'create'),
('View Contacts', 'contacts', 'view'),
('Create Contacts', 'contacts', 'create'),
('View Expenses', 'expenses', 'view'),
('Create Expenses', 'expenses', 'create'),
('View Day Book', 'daybook', 'view'),
('View Administration', 'administration', 'view');
--> statement-breakpoint

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT app_role.role_id, perm.permission_id
FROM roles AS app_role
CROSS JOIN permissions AS perm
WHERE app_role.role_name IN ('Super Admin', 'Administrator');
--> statement-breakpoint

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT app_role.role_id, perm.permission_id
FROM roles AS app_role
JOIN permissions AS perm ON (
  (perm.module_name = 'inventory' AND perm.action_name = 'view')
  OR (perm.module_name = 'contacts' AND perm.action_name IN ('view', 'create'))
  OR (perm.module_name = 'sales' AND perm.action_name IN ('view', 'create'))
)
WHERE app_role.role_name = 'Salesperson';
--> statement-breakpoint

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT app_role.role_id, perm.permission_id
FROM roles AS app_role
JOIN permissions AS perm ON (
  (perm.module_name = 'dashboard' AND perm.action_name = 'view')
  OR (perm.module_name = 'sales' AND perm.action_name = 'view')
  OR (perm.module_name = 'purchases' AND perm.action_name = 'view')
  OR (perm.module_name = 'contacts' AND perm.action_name = 'view')
  OR (perm.module_name = 'expenses' AND perm.action_name = 'view')
  OR (perm.module_name = 'daybook' AND perm.action_name = 'view')
  OR (perm.module_name = 'accounting' AND perm.action_name = 'view')
)
WHERE app_role.role_name = 'Accountant';
--> statement-breakpoint

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT app_role.role_id, perm.permission_id
FROM roles AS app_role
JOIN permissions AS perm ON (
  (perm.module_name = 'inventory' AND perm.action_name IN ('view', 'create', 'adjust'))
  OR (perm.module_name = 'purchases' AND perm.action_name IN ('view', 'create'))
)
WHERE app_role.role_name = 'Inventory Manager';
