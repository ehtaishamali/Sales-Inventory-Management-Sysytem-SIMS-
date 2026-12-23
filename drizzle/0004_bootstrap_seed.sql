-- Repeatable non-transactional bootstrap data for a fresh SIMS installation.
-- Do not seed tax rates here: applicable Pakistan tax rules must be configured
-- for the business and tax period instead of assuming a rate.

INSERT IGNORE INTO branches (branch_code, branch_name, is_default)
VALUES ('HQ', 'Head Office', 1);
--> statement-breakpoint

INSERT IGNORE INTO roles (role_name, description) VALUES
('Super Admin', 'Full system administration'),
('Administrator', 'Branch and operational administration'),
('Salesperson', 'Create and process sales'),
('Accountant', 'Accounting and financial reporting'),
('Inventory Manager', 'Inventory and warehouse operations');
--> statement-breakpoint

INSERT IGNORE INTO permissions (permission_name, module_name, action_name) VALUES
('View Sales', 'sales', 'view'),
('Create Sale', 'sales', 'create'),
('Cancel Sale', 'sales', 'cancel'),
('View Purchases', 'purchases', 'view'),
('Create Purchase', 'purchases', 'create'),
('View Inventory', 'inventory', 'view'),
('Adjust Stock', 'inventory', 'adjust'),
('View Accounting', 'accounting', 'view'),
('Post Journal', 'accounting', 'post'),
('Manage Users', 'administration', 'manage');
--> statement-breakpoint

INSERT IGNORE INTO payment_methods (method_code, method_name, affects_cash) VALUES
('CASH', 'Cash', 1),
('BANK', 'Bank Transfer', 1),
('CARD', 'Card', 1),
('MOBILE', 'Mobile Wallet', 1),
('CREDIT', 'Credit / On Account', 0);
--> statement-breakpoint

INSERT IGNORE INTO units (unit_name, unit_symbol) VALUES
('Piece', 'pcs'),
('Kilogram', 'kg'),
('Liter', 'ltr'),
('Meter', 'm'),
('Box', 'box');
--> statement-breakpoint

INSERT INTO inventory_categories (category_name, description)
SELECT seed.category_name, seed.description
FROM (
  SELECT 'General' AS category_name, 'General inventory category' AS description
  UNION ALL SELECT 'Raw Materials', 'Raw materials'
  UNION ALL SELECT 'Finished Goods', 'Finished goods'
) AS seed
WHERE NOT EXISTS (
  SELECT 1 FROM inventory_categories existing
  WHERE existing.category_name = seed.category_name
);
--> statement-breakpoint

INSERT INTO expense_categories (category_name, description)
SELECT seed.category_name, seed.description
FROM (
  SELECT 'Rent' AS category_name, 'Premises rent' AS description
  UNION ALL SELECT 'Utilities', 'Electricity, water and internet'
  UNION ALL SELECT 'Salaries', 'Employee salaries'
  UNION ALL SELECT 'Transportation', 'Freight and travel'
  UNION ALL SELECT 'Marketing', 'Advertising and promotion'
  UNION ALL SELECT 'Maintenance', 'Repairs and maintenance'
) AS seed
WHERE NOT EXISTS (
  SELECT 1 FROM expense_categories existing
  WHERE existing.category_name = seed.category_name
);
--> statement-breakpoint

INSERT IGNORE INTO account_groups (parent_id, group_name, account_type, normal_balance) VALUES
(NULL, 'Assets', 'ASSET', 'DEBIT'),
(NULL, 'Liabilities', 'LIABILITY', 'CREDIT'),
(NULL, 'Equity', 'EQUITY', 'CREDIT'),
(NULL, 'Revenue', 'REVENUE', 'CREDIT'),
(NULL, 'Expenses', 'EXPENSE', 'DEBIT');
--> statement-breakpoint

INSERT INTO chart_of_accounts
(branch_id, account_group_id, parent_account_id, account_code, account_name, account_type, normal_balance, is_system_account)
SELECT branch.branch_id, acct_group.account_group_id, NULL, seed.account_code, seed.account_name,
       seed.account_type, seed.normal_balance, 1
FROM branches AS branch
JOIN (
  SELECT '1000' AS account_code, 'Cash in Hand' AS account_name, 'ASSET' AS account_type, 'DEBIT' AS normal_balance, 'Assets' AS group_name
  UNION ALL SELECT '1010', 'Bank Accounts', 'ASSET', 'DEBIT', 'Assets'
  UNION ALL SELECT '1200', 'Accounts Receivable', 'ASSET', 'DEBIT', 'Assets'
  UNION ALL SELECT '1300', 'Inventory', 'ASSET', 'DEBIT', 'Assets'
  UNION ALL SELECT '2000', 'Accounts Payable', 'LIABILITY', 'CREDIT', 'Liabilities'
  UNION ALL SELECT '3000', 'Owner Capital', 'EQUITY', 'CREDIT', 'Equity'
  UNION ALL SELECT '4000', 'Sales Revenue', 'REVENUE', 'CREDIT', 'Revenue'
  UNION ALL SELECT '5000', 'Cost of Goods Sold', 'EXPENSE', 'DEBIT', 'Expenses'
  UNION ALL SELECT '6000', 'Operating Expenses', 'EXPENSE', 'DEBIT', 'Expenses'
) AS seed
JOIN account_groups AS acct_group ON acct_group.group_name = seed.group_name
WHERE branch.branch_code = 'HQ'
  AND NOT EXISTS (
    SELECT 1 FROM chart_of_accounts existing
    WHERE existing.branch_id = branch.branch_id
      AND existing.account_code = seed.account_code
  );
--> statement-breakpoint

INSERT INTO warehouses (branch_id, warehouse_code, warehouse_name)
SELECT branch.branch_id, 'MAIN', 'Main Warehouse'
FROM branches AS branch
WHERE branch.branch_code = 'HQ'
  AND NOT EXISTS (
    SELECT 1 FROM warehouses existing
    WHERE existing.branch_id = branch.branch_id AND existing.warehouse_code = 'MAIN'
  );
--> statement-breakpoint

INSERT INTO financial_accounts (branch_id, gl_account_id, account_name, account_type, opening_balance)
SELECT branch.branch_id, cash.account_id, 'Cash Register', 'CASH', 0
FROM branches AS branch
JOIN chart_of_accounts AS cash
  ON cash.branch_id = branch.branch_id AND cash.account_code = '1000'
WHERE branch.branch_code = 'HQ'
  AND NOT EXISTS (
    SELECT 1 FROM financial_accounts existing
    WHERE existing.branch_id = branch.branch_id
      AND (existing.account_name = 'Cash Register' OR existing.gl_account_id = cash.account_id)
  );
