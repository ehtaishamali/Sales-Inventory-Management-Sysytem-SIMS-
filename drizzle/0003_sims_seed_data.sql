-- Non-destructive seed data for SIMS testing.
-- Use only in development, or replace values before production deployment.

INSERT IGNORE INTO branches (branch_code, branch_name, is_default)
VALUES ('HQ', 'Head Office', 1);

INSERT IGNORE INTO roles (role_name, description) VALUES
('Super Admin', 'Full system administration'),
('Administrator', 'Branch and operational administration'),
('Salesperson', 'Create and process sales'),
('Accountant', 'Accounting and financial reporting'),
('Inventory Manager', 'Inventory and warehouse operations');

INSERT IGNORE INTO permissions (permission_name, module_name, action_name) VALUES
('View Sales', 'sales', 'view'), ('Create Sale', 'sales', 'create'), ('Cancel Sale', 'sales', 'cancel'),
('View Purchases', 'purchases', 'view'), ('Create Purchase', 'purchases', 'create'),
('View Inventory', 'inventory', 'view'), ('Adjust Stock', 'inventory', 'adjust'),
('View Accounting', 'accounting', 'view'), ('Post Journal', 'accounting', 'post'),
('Manage Users', 'administration', 'manage');

INSERT IGNORE INTO payment_methods (method_code, method_name, affects_cash) VALUES
('CASH', 'Cash', 1), ('BANK', 'Bank Transfer', 1), ('CARD', 'Card', 1),
('MOBILE', 'Mobile Wallet', 1), ('CREDIT', 'Credit / On Account', 0);

INSERT IGNORE INTO tax_rates (tax_name, tax_percentage, tax_type)
VALUES ('Zero Rated', 0, 'BOTH'), ('Standard Tax', 15, 'BOTH');

INSERT IGNORE INTO units (unit_name, unit_symbol) VALUES
('Piece', 'pcs'), ('Kilogram', 'kg'), ('Liter', 'ltr'), ('Meter', 'm'), ('Box', 'box');

INSERT IGNORE INTO inventory_categories (category_name, description) VALUES
('General', 'General inventory category'), ('Raw Materials', 'Raw materials'), ('Finished Goods', 'Finished goods');

INSERT IGNORE INTO expense_categories (category_name, description) VALUES
('Rent', 'Premises rent'), ('Utilities', 'Electricity, water and internet'),
('Salaries', 'Employee salaries'), ('Transportation', 'Freight and travel'),
('Marketing', 'Advertising and promotion'), ('Maintenance', 'Repairs and maintenance');

INSERT IGNORE INTO account_groups (parent_id, group_name, account_type, normal_balance) VALUES
(NULL, 'Assets', 'ASSET', 'DEBIT'),
(NULL, 'Liabilities', 'LIABILITY', 'CREDIT'),
(NULL, 'Equity', 'EQUITY', 'CREDIT'),
(NULL, 'Revenue', 'REVENUE', 'CREDIT'),
(NULL, 'Expenses', 'EXPENSE', 'DEBIT');

INSERT IGNORE INTO chart_of_accounts
(branch_id, account_group_id, parent_account_id, account_code, account_name, account_type, normal_balance, is_system_account)
SELECT b.branch_id, g.account_group_id, NULL, '1000', 'Cash in Hand', 'ASSET', 'DEBIT', 1
FROM branches b JOIN account_groups g ON g.group_name = 'Assets' WHERE b.branch_code = 'HQ';

INSERT IGNORE INTO chart_of_accounts
(branch_id, account_group_id, parent_account_id, account_code, account_name, account_type, normal_balance, is_system_account)
SELECT b.branch_id, g.account_group_id, NULL, '1010', 'Bank Accounts', 'ASSET', 'DEBIT', 1
FROM branches b JOIN account_groups g ON g.group_name = 'Assets' WHERE b.branch_code = 'HQ';

INSERT IGNORE INTO chart_of_accounts
(branch_id, account_group_id, parent_account_id, account_code, account_name, account_type, normal_balance, is_system_account)
SELECT b.branch_id, g.account_group_id, NULL, '1200', 'Accounts Receivable', 'ASSET', 'DEBIT', 1
FROM branches b JOIN account_groups g ON g.group_name = 'Assets' WHERE b.branch_code = 'HQ';

INSERT IGNORE INTO chart_of_accounts
(branch_id, account_group_id, parent_account_id, account_code, account_name, account_type, normal_balance, is_system_account)
SELECT b.branch_id, g.account_group_id, NULL, '1300', 'Inventory', 'ASSET', 'DEBIT', 1
FROM branches b JOIN account_groups g ON g.group_name = 'Assets' WHERE b.branch_code = 'HQ';

INSERT IGNORE INTO chart_of_accounts
(branch_id, account_group_id, parent_account_id, account_code, account_name, account_type, normal_balance, is_system_account)
SELECT b.branch_id, g.account_group_id, NULL, '2000', 'Accounts Payable', 'LIABILITY', 'CREDIT', 1
FROM branches b JOIN account_groups g ON g.group_name = 'Liabilities' WHERE b.branch_code = 'HQ';

INSERT IGNORE INTO chart_of_accounts
(branch_id, account_group_id, parent_account_id, account_code, account_name, account_type, normal_balance, is_system_account)
SELECT b.branch_id, g.account_group_id, NULL, '3000', 'Owner Capital', 'EQUITY', 'CREDIT', 1
FROM branches b JOIN account_groups g ON g.group_name = 'Equity' WHERE b.branch_code = 'HQ';

INSERT IGNORE INTO chart_of_accounts
(branch_id, account_group_id, parent_account_id, account_code, account_name, account_type, normal_balance, is_system_account)
SELECT b.branch_id, g.account_group_id, NULL, '4000', 'Sales Revenue', 'REVENUE', 'CREDIT', 1
FROM branches b JOIN account_groups g ON g.group_name = 'Revenue' WHERE b.branch_code = 'HQ';

INSERT IGNORE INTO chart_of_accounts
(branch_id, account_group_id, parent_account_id, account_code, account_name, account_type, normal_balance, is_system_account)
SELECT b.branch_id, g.account_group_id, NULL, '5000', 'Cost of Goods Sold', 'EXPENSE', 'DEBIT', 1
FROM branches b JOIN account_groups g ON g.group_name = 'Expenses' WHERE b.branch_code = 'HQ';

INSERT IGNORE INTO chart_of_accounts
(branch_id, account_group_id, parent_account_id, account_code, account_name, account_type, normal_balance, is_system_account)
SELECT b.branch_id, g.account_group_id, NULL, '6000', 'Operating Expenses', 'EXPENSE', 'DEBIT', 1
FROM branches b JOIN account_groups g ON g.group_name = 'Expenses' WHERE b.branch_code = 'HQ';

INSERT IGNORE INTO warehouses (branch_id, warehouse_code, warehouse_name)
SELECT branch_id, 'MAIN', 'Main Warehouse' FROM branches WHERE branch_code = 'HQ';

INSERT IGNORE INTO financial_accounts (branch_id, gl_account_id, account_name, account_type, opening_balance)
SELECT b.branch_id, coa.account_id, 'Cash Register', 'CASH', 0
FROM branches b JOIN chart_of_accounts coa ON coa.account_code = '1000'
WHERE b.branch_code = 'HQ';
