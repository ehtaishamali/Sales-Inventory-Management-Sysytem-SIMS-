INSERT IGNORE INTO permissions (permission_name, module_name, action_name) VALUES
('Receive Customer Payments', 'sales', 'receive_payment'),
('Pay Suppliers', 'purchases', 'pay_supplier');
--> statement-breakpoint

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT app_role.role_id, perm.permission_id
FROM roles AS app_role
CROSS JOIN permissions AS perm
WHERE app_role.role_name IN ('Super Admin', 'Administrator')
  AND (
    (perm.module_name = 'sales' AND perm.action_name = 'receive_payment')
    OR (perm.module_name = 'purchases' AND perm.action_name = 'pay_supplier')
  );
--> statement-breakpoint

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT app_role.role_id, perm.permission_id
FROM roles AS app_role
JOIN permissions AS perm ON (
  (perm.module_name = 'sales' AND perm.action_name = 'receive_payment')
  OR (perm.module_name = 'purchases' AND perm.action_name = 'pay_supplier')
)
WHERE app_role.role_name = 'Accountant';
