-- SIMS complete ERP schema for MySQL 8+
-- InnoDB, utf8mb4, additive migration. Existing users/business_records tables are preserved.

SET NAMES utf8mb4;
--> statement-breakpoint
SET FOREIGN_KEY_CHECKS = 0;
--> statement-breakpoint

/* =========================================================
   Administration, branches, configuration and audit
   ========================================================= */
CREATE TABLE IF NOT EXISTS branches (
  branch_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  branch_code VARCHAR(50) NOT NULL,
  branch_name VARCHAR(200) NOT NULL,
  address TEXT NULL,
  phone VARCHAR(30) NULL,
  is_default TINYINT(1) NOT NULL DEFAULT 0,
  status TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at TIMESTAMP NULL,
  PRIMARY KEY (branch_id),
  UNIQUE KEY uq_branches_code (branch_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS roles (
  role_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  role_name VARCHAR(100) NOT NULL,
  description VARCHAR(255) NULL,
  status TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at TIMESTAMP NULL,
  PRIMARY KEY (role_id),
  UNIQUE KEY uq_roles_name (role_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS permissions (
  permission_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  permission_name VARCHAR(150) NOT NULL,
  module_name VARCHAR(100) NOT NULL,
  action_name VARCHAR(50) NOT NULL,
  description VARCHAR(255) NULL,
  PRIMARY KEY (permission_id),
  UNIQUE KEY uq_permissions_name (permission_name),
  UNIQUE KEY uq_permissions_module_action (module_name, action_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS role_permissions (
  role_permission_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  role_id BIGINT UNSIGNED NOT NULL,
  permission_id BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (role_permission_id),
  UNIQUE KEY uq_role_permissions (role_id, permission_id),
  CONSTRAINT fk_role_permissions_role FOREIGN KEY (role_id) REFERENCES roles(role_id),
  CONSTRAINT fk_role_permissions_permission FOREIGN KEY (permission_id) REFERENCES permissions(permission_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS user_roles (
  user_role_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id INT NOT NULL,
  role_id BIGINT UNSIGNED NOT NULL,
  branch_id BIGINT UNSIGNED NULL,
  PRIMARY KEY (user_role_id),
  UNIQUE KEY uq_user_roles_scope (user_id, role_id, branch_id),
  CONSTRAINT fk_user_roles_user FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT fk_user_roles_role FOREIGN KEY (role_id) REFERENCES roles(role_id),
  CONSTRAINT fk_user_roles_branch FOREIGN KEY (branch_id) REFERENCES branches(branch_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS user_permissions (
  user_permission_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id INT NOT NULL,
  permission_id BIGINT UNSIGNED NOT NULL,
  branch_id BIGINT UNSIGNED NULL,
  is_allowed TINYINT(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (user_permission_id),
  UNIQUE KEY uq_user_permissions_scope (user_id, permission_id, branch_id),
  CONSTRAINT fk_user_permissions_user FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT fk_user_permissions_permission FOREIGN KEY (permission_id) REFERENCES permissions(permission_id),
  CONSTRAINT fk_user_permissions_branch FOREIGN KEY (branch_id) REFERENCES branches(branch_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS company_settings (
  setting_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  branch_id BIGINT UNSIGNED NULL,
  setting_key VARCHAR(150) NOT NULL,
  setting_value TEXT NULL,
  setting_group VARCHAR(100) NOT NULL,
  updated_by INT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (setting_id),
  UNIQUE KEY uq_company_settings_scope (branch_id, setting_key),
  CONSTRAINT fk_company_settings_branch FOREIGN KEY (branch_id) REFERENCES branches(branch_id),
  CONSTRAINT fk_company_settings_user FOREIGN KEY (updated_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS fiscal_years (
  fiscal_year_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  branch_id BIGINT UNSIGNED NULL,
  year_name VARCHAR(50) NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  status ENUM('OPEN','CLOSED','LOCKED') NOT NULL DEFAULT 'OPEN',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (fiscal_year_id),
  UNIQUE KEY uq_fiscal_years (branch_id, year_name),
  CONSTRAINT fk_fiscal_years_branch FOREIGN KEY (branch_id) REFERENCES branches(branch_id),
  CONSTRAINT chk_fiscal_year_dates CHECK (end_date >= start_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS tax_rates (
  tax_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  tax_name VARCHAR(100) NOT NULL,
  tax_percentage DECIMAL(7,3) NOT NULL,
  tax_type ENUM('SALES','PURCHASE','BOTH') NOT NULL DEFAULT 'BOTH',
  status TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (tax_id),
  UNIQUE KEY uq_tax_rates_name (tax_name),
  CONSTRAINT chk_tax_percentage CHECK (tax_percentage >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS payment_methods (
  payment_method_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  method_code VARCHAR(50) NOT NULL,
  method_name VARCHAR(100) NOT NULL,
  affects_cash TINYINT(1) NOT NULL DEFAULT 0,
  status TINYINT(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (payment_method_id),
  UNIQUE KEY uq_payment_methods_code (method_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS audit_logs (
  audit_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id INT NULL,
  branch_id BIGINT UNSIGNED NULL,
  action VARCHAR(100) NOT NULL,
  module_name VARCHAR(100) NOT NULL,
  record_type VARCHAR(100) NULL,
  record_id VARCHAR(100) NULL,
  old_values JSON NULL,
  new_values JSON NULL,
  ip_address VARCHAR(45) NULL,
  user_agent VARCHAR(500) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (audit_id),
  KEY idx_audit_user_date (user_id, created_at),
  KEY idx_audit_record (record_type, record_id),
  CONSTRAINT fk_audit_user FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT fk_audit_branch FOREIGN KEY (branch_id) REFERENCES branches(branch_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS notifications (
  notification_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id INT NOT NULL,
  title VARCHAR(200) NOT NULL,
  message TEXT NOT NULL,
  notification_type VARCHAR(50) NOT NULL,
  is_read TINYINT(1) NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (notification_id),
  KEY idx_notifications_user_read (user_id, is_read, created_at),
  CONSTRAINT fk_notifications_user FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

/* =========================================================
   Contacts
   ========================================================= */
CREATE TABLE IF NOT EXISTS contacts (
  contact_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  branch_id BIGINT UNSIGNED NULL,
  contact_code VARCHAR(50) NOT NULL,
  contact_type ENUM('CUSTOMER','SUPPLIER','BOTH') NOT NULL,
  contact_name VARCHAR(200) NOT NULL,
  company_name VARCHAR(200) NULL,
  phone VARCHAR(30) NULL,
  email VARCHAR(150) NULL,
  tax_number VARCHAR(100) NULL,
  opening_balance DECIMAL(15,2) NOT NULL DEFAULT 0,
  opening_balance_type ENUM('DEBIT','CREDIT') NULL,
  status TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at TIMESTAMP NULL,
  PRIMARY KEY (contact_id),
  UNIQUE KEY uq_contacts_code (branch_id, contact_code),
  KEY idx_contacts_name (contact_name),
  CONSTRAINT fk_contacts_branch FOREIGN KEY (branch_id) REFERENCES branches(branch_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS customer_profiles (
  customer_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  contact_id BIGINT UNSIGNED NOT NULL,
  credit_limit DECIMAL(15,2) NOT NULL DEFAULT 0,
  customer_group VARCHAR(100) NULL,
  price_group VARCHAR(100) NULL,
  notes TEXT NULL,
  PRIMARY KEY (customer_id),
  UNIQUE KEY uq_customer_profiles_contact (contact_id),
  CONSTRAINT fk_customer_profiles_contact FOREIGN KEY (contact_id) REFERENCES contacts(contact_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS supplier_profiles (
  supplier_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  contact_id BIGINT UNSIGNED NOT NULL,
  payment_terms VARCHAR(100) NULL,
  supplier_category VARCHAR(100) NULL,
  notes TEXT NULL,
  PRIMARY KEY (supplier_id),
  UNIQUE KEY uq_supplier_profiles_contact (contact_id),
  CONSTRAINT fk_supplier_profiles_contact FOREIGN KEY (contact_id) REFERENCES contacts(contact_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS contact_addresses (
  address_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  contact_id BIGINT UNSIGNED NOT NULL,
  address_type ENUM('BILLING','SHIPPING','OFFICE','OTHER') NOT NULL,
  address_line TEXT NOT NULL,
  city VARCHAR(100) NULL,
  postal_code VARCHAR(20) NULL,
  is_default TINYINT(1) NOT NULL DEFAULT 0,
  PRIMARY KEY (address_id),
  KEY idx_contact_addresses_contact (contact_id),
  CONSTRAINT fk_contact_addresses_contact FOREIGN KEY (contact_id) REFERENCES contacts(contact_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

/* =========================================================
   Inventory
   ========================================================= */
CREATE TABLE IF NOT EXISTS inventory_categories (
  category_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  parent_id BIGINT UNSIGNED NULL,
  category_name VARCHAR(150) NOT NULL,
  description TEXT NULL,
  status TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at TIMESTAMP NULL,
  PRIMARY KEY (category_id),
  KEY idx_inventory_categories_parent (parent_id),
  CONSTRAINT fk_inventory_categories_parent FOREIGN KEY (parent_id) REFERENCES inventory_categories(category_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS brands (
  brand_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  brand_name VARCHAR(150) NOT NULL,
  description TEXT NULL,
  status TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at TIMESTAMP NULL,
  PRIMARY KEY (brand_id),
  UNIQUE KEY uq_brands_name (brand_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS units (
  unit_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  unit_name VARCHAR(100) NOT NULL,
  unit_symbol VARCHAR(20) NOT NULL,
  status TINYINT(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (unit_id),
  UNIQUE KEY uq_units_name (unit_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS warehouses (
  warehouse_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  branch_id BIGINT UNSIGNED NULL,
  warehouse_code VARCHAR(50) NOT NULL,
  warehouse_name VARCHAR(200) NOT NULL,
  address TEXT NULL,
  contact_number VARCHAR(30) NULL,
  status TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at TIMESTAMP NULL,
  PRIMARY KEY (warehouse_id),
  UNIQUE KEY uq_warehouses_code (branch_id, warehouse_code),
  CONSTRAINT fk_warehouses_branch FOREIGN KEY (branch_id) REFERENCES branches(branch_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS products (
  product_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  category_id BIGINT UNSIGNED NOT NULL,
  brand_id BIGINT UNSIGNED NULL,
  unit_id BIGINT UNSIGNED NOT NULL,
  sku VARCHAR(100) NOT NULL,
  barcode VARCHAR(100) NULL,
  product_name VARCHAR(200) NOT NULL,
  description TEXT NULL,
  purchase_price DECIMAL(15,2) NOT NULL DEFAULT 0,
  selling_price DECIMAL(15,2) NOT NULL DEFAULT 0,
  wholesale_price DECIMAL(15,2) NOT NULL DEFAULT 0,
  minimum_stock DECIMAL(15,3) NOT NULL DEFAULT 0,
  product_image VARCHAR(255) NULL,
  is_taxable TINYINT(1) NOT NULL DEFAULT 1,
  status TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at TIMESTAMP NULL,
  PRIMARY KEY (product_id),
  UNIQUE KEY uq_products_sku (sku),
  UNIQUE KEY uq_products_barcode (barcode),
  KEY idx_products_category (category_id),
  KEY idx_products_name (product_name),
  CONSTRAINT fk_products_category FOREIGN KEY (category_id) REFERENCES inventory_categories(category_id),
  CONSTRAINT fk_products_brand FOREIGN KEY (brand_id) REFERENCES brands(brand_id),
  CONSTRAINT fk_products_unit FOREIGN KEY (unit_id) REFERENCES units(unit_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS product_variants (
  variant_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  product_id BIGINT UNSIGNED NOT NULL,
  variant_name VARCHAR(150) NOT NULL,
  variant_sku VARCHAR(100) NOT NULL,
  barcode VARCHAR(100) NULL,
  purchase_price DECIMAL(15,2) NOT NULL DEFAULT 0,
  selling_price DECIMAL(15,2) NOT NULL DEFAULT 0,
  status TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at TIMESTAMP NULL,
  PRIMARY KEY (variant_id),
  UNIQUE KEY uq_product_variants_sku (variant_sku),
  UNIQUE KEY uq_product_variants_barcode (barcode),
  CONSTRAINT fk_product_variants_product FOREIGN KEY (product_id) REFERENCES products(product_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS stock_balances (
  stock_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  branch_id BIGINT UNSIGNED NULL,
  warehouse_id BIGINT UNSIGNED NOT NULL,
  product_id BIGINT UNSIGNED NOT NULL,
  variant_id BIGINT UNSIGNED NULL,
  quantity_on_hand DECIMAL(15,3) NOT NULL DEFAULT 0,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (stock_id),
  UNIQUE KEY uq_stock_product_warehouse_variant (warehouse_id, product_id, variant_id),
  KEY idx_stock_balances_product (product_id),
  CONSTRAINT fk_stock_balances_branch FOREIGN KEY (branch_id) REFERENCES branches(branch_id),
  CONSTRAINT fk_stock_balances_warehouse FOREIGN KEY (warehouse_id) REFERENCES warehouses(warehouse_id),
  CONSTRAINT fk_stock_balances_product FOREIGN KEY (product_id) REFERENCES products(product_id),
  CONSTRAINT fk_stock_balances_variant FOREIGN KEY (variant_id) REFERENCES product_variants(variant_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS stock_movements (
  movement_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  branch_id BIGINT UNSIGNED NULL,
  warehouse_id BIGINT UNSIGNED NOT NULL,
  product_id BIGINT UNSIGNED NOT NULL,
  variant_id BIGINT UNSIGNED NULL,
  movement_type ENUM('IN','OUT','TRANSFER','ADJUSTMENT','RETURN','REVERSAL') NOT NULL,
  quantity DECIMAL(15,3) NOT NULL,
  unit_cost DECIMAL(15,2) NOT NULL DEFAULT 0,
  reference_type VARCHAR(100) NOT NULL,
  reference_id BIGINT UNSIGNED NOT NULL,
  movement_date DATETIME NOT NULL,
  created_by INT NULL,
  notes TEXT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (movement_id),
  KEY idx_stock_movements_product_date (product_id, movement_date),
  KEY idx_stock_movements_reference (reference_type, reference_id),
  KEY idx_stock_movements_warehouse_date (warehouse_id, movement_date),
  CONSTRAINT fk_stock_movements_branch FOREIGN KEY (branch_id) REFERENCES branches(branch_id),
  CONSTRAINT fk_stock_movements_warehouse FOREIGN KEY (warehouse_id) REFERENCES warehouses(warehouse_id),
  CONSTRAINT fk_stock_movements_product FOREIGN KEY (product_id) REFERENCES products(product_id),
  CONSTRAINT fk_stock_movements_variant FOREIGN KEY (variant_id) REFERENCES product_variants(variant_id),
  CONSTRAINT fk_stock_movements_user FOREIGN KEY (created_by) REFERENCES users(id),
  CONSTRAINT chk_stock_movement_quantity CHECK (quantity > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS opening_stock (
  opening_stock_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  fiscal_year_id BIGINT UNSIGNED NOT NULL,
  warehouse_id BIGINT UNSIGNED NOT NULL,
  product_id BIGINT UNSIGNED NOT NULL,
  variant_id BIGINT UNSIGNED NULL,
  quantity DECIMAL(15,3) NOT NULL,
  unit_cost DECIMAL(15,2) NOT NULL,
  opening_date DATE NOT NULL,
  created_by INT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (opening_stock_id),
  UNIQUE KEY uq_opening_stock (fiscal_year_id, warehouse_id, product_id, variant_id),
  CONSTRAINT fk_opening_stock_year FOREIGN KEY (fiscal_year_id) REFERENCES fiscal_years(fiscal_year_id),
  CONSTRAINT fk_opening_stock_warehouse FOREIGN KEY (warehouse_id) REFERENCES warehouses(warehouse_id),
  CONSTRAINT fk_opening_stock_product FOREIGN KEY (product_id) REFERENCES products(product_id),
  CONSTRAINT fk_opening_stock_variant FOREIGN KEY (variant_id) REFERENCES product_variants(variant_id),
  CONSTRAINT fk_opening_stock_user FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS stock_transfers (
  transfer_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  branch_id BIGINT UNSIGNED NULL,
  transfer_number VARCHAR(50) NOT NULL,
  source_warehouse_id BIGINT UNSIGNED NOT NULL,
  destination_warehouse_id BIGINT UNSIGNED NOT NULL,
  transfer_date DATETIME NOT NULL,
  status ENUM('DRAFT','IN_TRANSIT','COMPLETED','CANCELLED') NOT NULL DEFAULT 'DRAFT',
  created_by INT NULL,
  notes TEXT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (transfer_id),
  UNIQUE KEY uq_stock_transfer_number (branch_id, transfer_number),
  CONSTRAINT fk_stock_transfers_branch FOREIGN KEY (branch_id) REFERENCES branches(branch_id),
  CONSTRAINT fk_stock_transfers_source FOREIGN KEY (source_warehouse_id) REFERENCES warehouses(warehouse_id),
  CONSTRAINT fk_stock_transfers_destination FOREIGN KEY (destination_warehouse_id) REFERENCES warehouses(warehouse_id),
  CONSTRAINT fk_stock_transfers_user FOREIGN KEY (created_by) REFERENCES users(id),
  CONSTRAINT chk_stock_transfer_warehouses CHECK (source_warehouse_id <> destination_warehouse_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS stock_transfer_items (
  transfer_item_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  transfer_id BIGINT UNSIGNED NOT NULL,
  product_id BIGINT UNSIGNED NOT NULL,
  variant_id BIGINT UNSIGNED NULL,
  quantity DECIMAL(15,3) NOT NULL,
  PRIMARY KEY (transfer_item_id),
  KEY idx_stock_transfer_items_transfer (transfer_id),
  CONSTRAINT fk_stock_transfer_items_transfer FOREIGN KEY (transfer_id) REFERENCES stock_transfers(transfer_id) ON DELETE CASCADE,
  CONSTRAINT fk_stock_transfer_items_product FOREIGN KEY (product_id) REFERENCES products(product_id),
  CONSTRAINT fk_stock_transfer_items_variant FOREIGN KEY (variant_id) REFERENCES product_variants(variant_id),
  CONSTRAINT chk_stock_transfer_quantity CHECK (quantity > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS stock_adjustments (
  adjustment_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  branch_id BIGINT UNSIGNED NULL,
  adjustment_number VARCHAR(50) NOT NULL,
  warehouse_id BIGINT UNSIGNED NOT NULL,
  adjustment_date DATETIME NOT NULL,
  adjustment_reason VARCHAR(255) NOT NULL,
  status ENUM('DRAFT','POSTED','CANCELLED') NOT NULL DEFAULT 'DRAFT',
  created_by INT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (adjustment_id),
  UNIQUE KEY uq_stock_adjustment_number (branch_id, adjustment_number),
  CONSTRAINT fk_stock_adjustments_branch FOREIGN KEY (branch_id) REFERENCES branches(branch_id),
  CONSTRAINT fk_stock_adjustments_warehouse FOREIGN KEY (warehouse_id) REFERENCES warehouses(warehouse_id),
  CONSTRAINT fk_stock_adjustments_user FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS stock_adjustment_items (
  adjustment_item_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  adjustment_id BIGINT UNSIGNED NOT NULL,
  product_id BIGINT UNSIGNED NOT NULL,
  variant_id BIGINT UNSIGNED NULL,
  system_quantity DECIMAL(15,3) NOT NULL,
  actual_quantity DECIMAL(15,3) NOT NULL,
  difference_quantity DECIMAL(15,3) NOT NULL,
  unit_cost DECIMAL(15,2) NOT NULL,
  PRIMARY KEY (adjustment_item_id),
  KEY idx_stock_adjustment_items_adjustment (adjustment_id),
  CONSTRAINT fk_stock_adjustment_items_adjustment FOREIGN KEY (adjustment_id) REFERENCES stock_adjustments(adjustment_id) ON DELETE CASCADE,
  CONSTRAINT fk_stock_adjustment_items_product FOREIGN KEY (product_id) REFERENCES products(product_id),
  CONSTRAINT fk_stock_adjustment_items_variant FOREIGN KEY (variant_id) REFERENCES product_variants(variant_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

/* =========================================================
   Accounting and financial core (must precede posting modules)
   ========================================================= */
CREATE TABLE IF NOT EXISTS account_groups (
  account_group_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  parent_id BIGINT UNSIGNED NULL,
  group_name VARCHAR(150) NOT NULL,
  account_type ENUM('ASSET','LIABILITY','EQUITY','REVENUE','EXPENSE') NOT NULL,
  normal_balance ENUM('DEBIT','CREDIT') NOT NULL,
  PRIMARY KEY (account_group_id),
  UNIQUE KEY uq_account_groups_name (group_name),
  CONSTRAINT fk_account_groups_parent FOREIGN KEY (parent_id) REFERENCES account_groups(account_group_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS chart_of_accounts (
  account_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  branch_id BIGINT UNSIGNED NULL,
  account_group_id BIGINT UNSIGNED NOT NULL,
  parent_account_id BIGINT UNSIGNED NULL,
  account_code VARCHAR(50) NOT NULL,
  account_name VARCHAR(200) NOT NULL,
  account_type ENUM('ASSET','LIABILITY','EQUITY','REVENUE','EXPENSE') NOT NULL,
  normal_balance ENUM('DEBIT','CREDIT') NOT NULL,
  is_system_account TINYINT(1) NOT NULL DEFAULT 0,
  status TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at TIMESTAMP NULL,
  PRIMARY KEY (account_id),
  UNIQUE KEY uq_chart_accounts_code (branch_id, account_code),
  KEY idx_chart_accounts_group (account_group_id),
  CONSTRAINT fk_chart_accounts_branch FOREIGN KEY (branch_id) REFERENCES branches(branch_id),
  CONSTRAINT fk_chart_accounts_group FOREIGN KEY (account_group_id) REFERENCES account_groups(account_group_id),
  CONSTRAINT fk_chart_accounts_parent FOREIGN KEY (parent_account_id) REFERENCES chart_of_accounts(account_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS accounting_periods (
  period_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  fiscal_year_id BIGINT UNSIGNED NOT NULL,
  period_name VARCHAR(50) NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  period_status ENUM('OPEN','CLOSED','LOCKED') NOT NULL DEFAULT 'OPEN',
  PRIMARY KEY (period_id),
  UNIQUE KEY uq_accounting_period (fiscal_year_id, period_name),
  CONSTRAINT fk_accounting_periods_year FOREIGN KEY (fiscal_year_id) REFERENCES fiscal_years(fiscal_year_id),
  CONSTRAINT chk_accounting_period_dates CHECK (end_date >= start_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS financial_accounts (
  account_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  branch_id BIGINT UNSIGNED NULL,
  gl_account_id BIGINT UNSIGNED NOT NULL,
  account_name VARCHAR(200) NOT NULL,
  account_type ENUM('CASH','BANK','MOBILE_WALLET','CARD','OTHER') NOT NULL,
  account_number VARCHAR(100) NULL,
  bank_name VARCHAR(150) NULL,
  opening_balance DECIMAL(15,2) NOT NULL DEFAULT 0,
  current_balance DECIMAL(15,2) NOT NULL DEFAULT 0,
  status TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (account_id),
  UNIQUE KEY uq_financial_accounts_name (branch_id, account_name),
  UNIQUE KEY uq_financial_accounts_gl (gl_account_id),
  CONSTRAINT fk_financial_accounts_branch FOREIGN KEY (branch_id) REFERENCES branches(branch_id),
  CONSTRAINT fk_financial_accounts_gl FOREIGN KEY (gl_account_id) REFERENCES chart_of_accounts(account_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS journal_entries (
  journal_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  branch_id BIGINT UNSIGNED NULL,
  fiscal_year_id BIGINT UNSIGNED NULL,
  accounting_period_id BIGINT UNSIGNED NULL,
  journal_number VARCHAR(50) NOT NULL,
  journal_date DATE NOT NULL,
  source_type VARCHAR(100) NULL,
  source_id BIGINT UNSIGNED NULL,
  description VARCHAR(255) NULL,
  posting_status ENUM('DRAFT','POSTED','REVERSED') NOT NULL DEFAULT 'DRAFT',
  reversal_of_journal_id BIGINT UNSIGNED NULL,
  created_by INT NULL,
  posted_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (journal_id),
  UNIQUE KEY uq_journal_number (branch_id, journal_number),
  UNIQUE KEY uq_journal_source (source_type, source_id),
  KEY idx_journal_date_status (journal_date, posting_status),
  CONSTRAINT fk_journal_entries_branch FOREIGN KEY (branch_id) REFERENCES branches(branch_id),
  CONSTRAINT fk_journal_entries_year FOREIGN KEY (fiscal_year_id) REFERENCES fiscal_years(fiscal_year_id),
  CONSTRAINT fk_journal_entries_period FOREIGN KEY (accounting_period_id) REFERENCES accounting_periods(period_id),
  CONSTRAINT fk_journal_entries_reversal FOREIGN KEY (reversal_of_journal_id) REFERENCES journal_entries(journal_id),
  CONSTRAINT fk_journal_entries_user FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS journal_lines (
  journal_line_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  journal_id BIGINT UNSIGNED NOT NULL,
  account_id BIGINT UNSIGNED NOT NULL,
  contact_id BIGINT UNSIGNED NULL,
  debit DECIMAL(15,2) NOT NULL DEFAULT 0,
  credit DECIMAL(15,2) NOT NULL DEFAULT 0,
  description VARCHAR(255) NULL,
  PRIMARY KEY (journal_line_id),
  KEY idx_journal_lines_account (account_id),
  KEY idx_journal_lines_contact (contact_id),
  CONSTRAINT fk_journal_lines_journal FOREIGN KEY (journal_id) REFERENCES journal_entries(journal_id) ON DELETE CASCADE,
  CONSTRAINT fk_journal_lines_account FOREIGN KEY (account_id) REFERENCES chart_of_accounts(account_id),
  CONSTRAINT fk_journal_lines_contact FOREIGN KEY (contact_id) REFERENCES contacts(contact_id),
  CONSTRAINT chk_journal_line_values CHECK ((debit >= 0 AND credit >= 0) AND NOT (debit > 0 AND credit > 0))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS bank_reconciliations (
  reconciliation_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  financial_account_id BIGINT UNSIGNED NOT NULL,
  statement_date DATE NOT NULL,
  statement_balance DECIMAL(15,2) NOT NULL,
  book_balance DECIMAL(15,2) NOT NULL,
  difference DECIMAL(15,2) NOT NULL,
  reconciliation_status ENUM('OPEN','MATCHED','ADJUSTED','CLOSED') NOT NULL DEFAULT 'OPEN',
  created_by INT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (reconciliation_id),
  CONSTRAINT fk_bank_reconciliations_account FOREIGN KEY (financial_account_id) REFERENCES financial_accounts(account_id),
  CONSTRAINT fk_bank_reconciliations_user FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS bank_reconciliation_items (
  item_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  reconciliation_id BIGINT UNSIGNED NOT NULL,
  journal_line_id BIGINT UNSIGNED NOT NULL,
  cleared TINYINT(1) NOT NULL DEFAULT 0,
  cleared_date DATE NULL,
  PRIMARY KEY (item_id),
  UNIQUE KEY uq_reconciliation_journal_line (reconciliation_id, journal_line_id),
  CONSTRAINT fk_bank_reconciliation_items_reconciliation FOREIGN KEY (reconciliation_id) REFERENCES bank_reconciliations(reconciliation_id) ON DELETE CASCADE,
  CONSTRAINT fk_bank_reconciliation_items_line FOREIGN KEY (journal_line_id) REFERENCES journal_lines(journal_line_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

/* =========================================================
   Sales and POS
   ========================================================= */
CREATE TABLE IF NOT EXISTS discounts (
  discount_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  discount_name VARCHAR(150) NOT NULL,
  discount_type ENUM('PERCENT','FIXED') NOT NULL,
  discount_value DECIMAL(15,2) NOT NULL,
  status TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (discount_id),
  CONSTRAINT chk_discount_value CHECK (discount_value >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS sales (
  sale_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  branch_id BIGINT UNSIGNED NULL,
  warehouse_id BIGINT UNSIGNED NOT NULL,
  customer_id BIGINT UNSIGNED NULL,
  invoice_number VARCHAR(50) NOT NULL,
  sale_date DATETIME NOT NULL,
  subtotal DECIMAL(15,2) NOT NULL DEFAULT 0,
  discount_amount DECIMAL(15,2) NOT NULL DEFAULT 0,
  tax_amount DECIMAL(15,2) NOT NULL DEFAULT 0,
  grand_total DECIMAL(15,2) NOT NULL DEFAULT 0,
  paid_amount DECIMAL(15,2) NOT NULL DEFAULT 0,
  due_amount DECIMAL(15,2) NOT NULL DEFAULT 0,
  payment_status ENUM('UNPAID','PARTIAL','PAID','REFUNDED') NOT NULL DEFAULT 'UNPAID',
  sale_status ENUM('DRAFT','FINALIZED','CANCELLED','RETURNED') NOT NULL DEFAULT 'DRAFT',
  journal_id BIGINT UNSIGNED NULL,
  created_by INT NULL,
  notes TEXT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at TIMESTAMP NULL,
  PRIMARY KEY (sale_id),
  UNIQUE KEY uq_sales_invoice (branch_id, invoice_number),
  KEY idx_sales_customer_date (customer_id, sale_date),
  KEY idx_sales_status (sale_status, sale_date),
  CONSTRAINT fk_sales_branch FOREIGN KEY (branch_id) REFERENCES branches(branch_id),
  CONSTRAINT fk_sales_warehouse FOREIGN KEY (warehouse_id) REFERENCES warehouses(warehouse_id),
  CONSTRAINT fk_sales_customer FOREIGN KEY (customer_id) REFERENCES customer_profiles(customer_id),
  CONSTRAINT fk_sales_journal FOREIGN KEY (journal_id) REFERENCES journal_entries(journal_id),
  CONSTRAINT fk_sales_user FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS sale_items (
  sale_item_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  sale_id BIGINT UNSIGNED NOT NULL,
  product_id BIGINT UNSIGNED NOT NULL,
  variant_id BIGINT UNSIGNED NULL,
  quantity DECIMAL(15,3) NOT NULL,
  unit_price DECIMAL(15,2) NOT NULL,
  discount DECIMAL(15,2) NOT NULL DEFAULT 0,
  tax_amount DECIMAL(15,2) NOT NULL DEFAULT 0,
  line_total DECIMAL(15,2) NOT NULL,
  cost_price_snapshot DECIMAL(15,2) NOT NULL DEFAULT 0,
  PRIMARY KEY (sale_item_id),
  KEY idx_sale_items_sale (sale_id),
  CONSTRAINT fk_sale_items_sale FOREIGN KEY (sale_id) REFERENCES sales(sale_id) ON DELETE CASCADE,
  CONSTRAINT fk_sale_items_product FOREIGN KEY (product_id) REFERENCES products(product_id),
  CONSTRAINT fk_sale_items_variant FOREIGN KEY (variant_id) REFERENCES product_variants(variant_id),
  CONSTRAINT chk_sale_item_quantity CHECK (quantity > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS sale_discounts (
  sale_discount_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  sale_id BIGINT UNSIGNED NOT NULL,
  sale_item_id BIGINT UNSIGNED NULL,
  discount_id BIGINT UNSIGNED NOT NULL,
  discount_amount DECIMAL(15,2) NOT NULL,
  PRIMARY KEY (sale_discount_id),
  CONSTRAINT fk_sale_discounts_sale FOREIGN KEY (sale_id) REFERENCES sales(sale_id) ON DELETE CASCADE,
  CONSTRAINT fk_sale_discounts_item FOREIGN KEY (sale_item_id) REFERENCES sale_items(sale_item_id) ON DELETE CASCADE,
  CONSTRAINT fk_sale_discounts_discount FOREIGN KEY (discount_id) REFERENCES discounts(discount_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS pos_sessions (
  session_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  branch_id BIGINT UNSIGNED NULL,
  warehouse_id BIGINT UNSIGNED NULL,
  user_id INT NOT NULL,
  opening_cash DECIMAL(15,2) NOT NULL DEFAULT 0,
  closing_cash DECIMAL(15,2) NULL,
  expected_cash DECIMAL(15,2) NULL,
  actual_cash DECIMAL(15,2) NULL,
  cash_difference DECIMAL(15,2) NULL,
  opened_at DATETIME NOT NULL,
  closed_at DATETIME NULL,
  session_status ENUM('OPEN','CLOSED','FORCE_CLOSED') NOT NULL DEFAULT 'OPEN',
  PRIMARY KEY (session_id),
  KEY idx_pos_sessions_user_status (user_id, session_status),
  CONSTRAINT fk_pos_sessions_branch FOREIGN KEY (branch_id) REFERENCES branches(branch_id),
  CONSTRAINT fk_pos_sessions_warehouse FOREIGN KEY (warehouse_id) REFERENCES warehouses(warehouse_id),
  CONSTRAINT fk_pos_sessions_user FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS pos_session_transactions (
  transaction_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  session_id BIGINT UNSIGNED NOT NULL,
  sale_id BIGINT UNSIGNED NULL,
  transaction_type ENUM('SALE','REFUND','CASH_IN','CASH_OUT') NOT NULL,
  amount DECIMAL(15,2) NOT NULL,
  transaction_date DATETIME NOT NULL,
  notes TEXT NULL,
  PRIMARY KEY (transaction_id),
  KEY idx_pos_transactions_session (session_id, transaction_date),
  CONSTRAINT fk_pos_transactions_session FOREIGN KEY (session_id) REFERENCES pos_sessions(session_id) ON DELETE CASCADE,
  CONSTRAINT fk_pos_transactions_sale FOREIGN KEY (sale_id) REFERENCES sales(sale_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS sale_payments (
  payment_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  sale_id BIGINT UNSIGNED NOT NULL,
  financial_account_id BIGINT UNSIGNED NULL,
  payment_method_id BIGINT UNSIGNED NULL,
  amount DECIMAL(15,2) NOT NULL,
  payment_date DATETIME NOT NULL,
  reference_number VARCHAR(100) NULL,
  received_by INT NULL,
  status ENUM('PENDING','COMPLETED','CANCELLED','REFUNDED') NOT NULL DEFAULT 'COMPLETED',
  journal_id BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (payment_id),
  KEY idx_sale_payments_sale_date (sale_id, payment_date),
  CONSTRAINT fk_sale_payments_sale FOREIGN KEY (sale_id) REFERENCES sales(sale_id) ON DELETE CASCADE,
  CONSTRAINT fk_sale_payments_account FOREIGN KEY (financial_account_id) REFERENCES financial_accounts(account_id),
  CONSTRAINT fk_sale_payments_method FOREIGN KEY (payment_method_id) REFERENCES payment_methods(payment_method_id),
  CONSTRAINT fk_sale_payments_user FOREIGN KEY (received_by) REFERENCES users(id),
  CONSTRAINT fk_sale_payments_journal FOREIGN KEY (journal_id) REFERENCES journal_entries(journal_id),
  CONSTRAINT chk_sale_payment_amount CHECK (amount > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS sales_returns (
  return_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  branch_id BIGINT UNSIGNED NULL,
  sale_id BIGINT UNSIGNED NOT NULL,
  customer_id BIGINT UNSIGNED NULL,
  return_number VARCHAR(50) NOT NULL,
  return_date DATETIME NOT NULL,
  return_reason VARCHAR(255) NULL,
  refund_amount DECIMAL(15,2) NOT NULL DEFAULT 0,
  return_status ENUM('DRAFT','APPROVED','COMPLETED','CANCELLED') NOT NULL DEFAULT 'DRAFT',
  journal_id BIGINT UNSIGNED NULL,
  created_by INT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (return_id),
  UNIQUE KEY uq_sales_return_number (branch_id, return_number),
  CONSTRAINT fk_sales_returns_branch FOREIGN KEY (branch_id) REFERENCES branches(branch_id),
  CONSTRAINT fk_sales_returns_sale FOREIGN KEY (sale_id) REFERENCES sales(sale_id),
  CONSTRAINT fk_sales_returns_customer FOREIGN KEY (customer_id) REFERENCES customer_profiles(customer_id),
  CONSTRAINT fk_sales_returns_journal FOREIGN KEY (journal_id) REFERENCES journal_entries(journal_id),
  CONSTRAINT fk_sales_returns_user FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS sales_return_items (
  return_item_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  return_id BIGINT UNSIGNED NOT NULL,
  sale_item_id BIGINT UNSIGNED NOT NULL,
  product_id BIGINT UNSIGNED NOT NULL,
  variant_id BIGINT UNSIGNED NULL,
  quantity DECIMAL(15,3) NOT NULL,
  refund_price DECIMAL(15,2) NOT NULL,
  restock_status ENUM('PENDING','RESTOCKED','REJECTED') NOT NULL DEFAULT 'PENDING',
  PRIMARY KEY (return_item_id),
  CONSTRAINT fk_sales_return_items_return FOREIGN KEY (return_id) REFERENCES sales_returns(return_id) ON DELETE CASCADE,
  CONSTRAINT fk_sales_return_items_sale_item FOREIGN KEY (sale_item_id) REFERENCES sale_items(sale_item_id),
  CONSTRAINT fk_sales_return_items_product FOREIGN KEY (product_id) REFERENCES products(product_id),
  CONSTRAINT fk_sales_return_items_variant FOREIGN KEY (variant_id) REFERENCES product_variants(variant_id),
  CONSTRAINT chk_sales_return_quantity CHECK (quantity > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS sales_refunds (
  refund_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  return_id BIGINT UNSIGNED NOT NULL,
  financial_account_id BIGINT UNSIGNED NULL,
  refund_amount DECIMAL(15,2) NOT NULL,
  refund_method VARCHAR(50) NOT NULL,
  refund_date DATETIME NOT NULL,
  reference_number VARCHAR(100) NULL,
  status ENUM('PENDING','COMPLETED','CANCELLED') NOT NULL DEFAULT 'COMPLETED',
  journal_id BIGINT UNSIGNED NULL,
  PRIMARY KEY (refund_id),
  CONSTRAINT fk_sales_refunds_return FOREIGN KEY (return_id) REFERENCES sales_returns(return_id),
  CONSTRAINT fk_sales_refunds_account FOREIGN KEY (financial_account_id) REFERENCES financial_accounts(account_id),
  CONSTRAINT fk_sales_refunds_journal FOREIGN KEY (journal_id) REFERENCES journal_entries(journal_id),
  CONSTRAINT chk_sales_refund_amount CHECK (refund_amount > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

/* =========================================================
   Purchase management
   ========================================================= */
CREATE TABLE IF NOT EXISTS purchase_orders (
  purchase_order_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  branch_id BIGINT UNSIGNED NULL,
  supplier_id BIGINT UNSIGNED NOT NULL,
  warehouse_id BIGINT UNSIGNED NOT NULL,
  po_number VARCHAR(50) NOT NULL,
  order_date DATE NOT NULL,
  expected_date DATE NULL,
  subtotal DECIMAL(15,2) NOT NULL DEFAULT 0,
  discount_amount DECIMAL(15,2) NOT NULL DEFAULT 0,
  tax_amount DECIMAL(15,2) NOT NULL DEFAULT 0,
  total_amount DECIMAL(15,2) NOT NULL DEFAULT 0,
  order_status ENUM('DRAFT','APPROVED','PARTIAL','RECEIVED','CANCELLED','CLOSED') NOT NULL DEFAULT 'DRAFT',
  created_by INT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (purchase_order_id),
  UNIQUE KEY uq_purchase_orders_number (branch_id, po_number),
  CONSTRAINT fk_purchase_orders_branch FOREIGN KEY (branch_id) REFERENCES branches(branch_id),
  CONSTRAINT fk_purchase_orders_supplier FOREIGN KEY (supplier_id) REFERENCES supplier_profiles(supplier_id),
  CONSTRAINT fk_purchase_orders_warehouse FOREIGN KEY (warehouse_id) REFERENCES warehouses(warehouse_id),
  CONSTRAINT fk_purchase_orders_user FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS purchase_order_items (
  po_item_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  purchase_order_id BIGINT UNSIGNED NOT NULL,
  product_id BIGINT UNSIGNED NOT NULL,
  variant_id BIGINT UNSIGNED NULL,
  quantity DECIMAL(15,3) NOT NULL,
  unit_cost DECIMAL(15,2) NOT NULL,
  discount DECIMAL(15,2) NOT NULL DEFAULT 0,
  tax_amount DECIMAL(15,2) NOT NULL DEFAULT 0,
  line_total DECIMAL(15,2) NOT NULL,
  PRIMARY KEY (po_item_id),
  CONSTRAINT fk_purchase_order_items_po FOREIGN KEY (purchase_order_id) REFERENCES purchase_orders(purchase_order_id) ON DELETE CASCADE,
  CONSTRAINT fk_purchase_order_items_product FOREIGN KEY (product_id) REFERENCES products(product_id),
  CONSTRAINT fk_purchase_order_items_variant FOREIGN KEY (variant_id) REFERENCES product_variants(variant_id),
  CONSTRAINT chk_po_item_quantity CHECK (quantity > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS purchase_invoices (
  purchase_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  branch_id BIGINT UNSIGNED NULL,
  supplier_id BIGINT UNSIGNED NOT NULL,
  purchase_order_id BIGINT UNSIGNED NULL,
  warehouse_id BIGINT UNSIGNED NOT NULL,
  purchase_invoice_number VARCHAR(50) NOT NULL,
  purchase_date DATETIME NOT NULL,
  subtotal DECIMAL(15,2) NOT NULL DEFAULT 0,
  discount_amount DECIMAL(15,2) NOT NULL DEFAULT 0,
  tax_amount DECIMAL(15,2) NOT NULL DEFAULT 0,
  grand_total DECIMAL(15,2) NOT NULL DEFAULT 0,
  paid_amount DECIMAL(15,2) NOT NULL DEFAULT 0,
  due_amount DECIMAL(15,2) NOT NULL DEFAULT 0,
  payment_status ENUM('UNPAID','PARTIAL','PAID','REFUNDED') NOT NULL DEFAULT 'UNPAID',
  purchase_status ENUM('DRAFT','FINALIZED','CANCELLED','RETURNED') NOT NULL DEFAULT 'DRAFT',
  journal_id BIGINT UNSIGNED NULL,
  created_by INT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at TIMESTAMP NULL,
  PRIMARY KEY (purchase_id),
  UNIQUE KEY uq_purchase_invoices_number (branch_id, supplier_id, purchase_invoice_number),
  CONSTRAINT fk_purchase_invoices_branch FOREIGN KEY (branch_id) REFERENCES branches(branch_id),
  CONSTRAINT fk_purchase_invoices_supplier FOREIGN KEY (supplier_id) REFERENCES supplier_profiles(supplier_id),
  CONSTRAINT fk_purchase_invoices_po FOREIGN KEY (purchase_order_id) REFERENCES purchase_orders(purchase_order_id),
  CONSTRAINT fk_purchase_invoices_warehouse FOREIGN KEY (warehouse_id) REFERENCES warehouses(warehouse_id),
  CONSTRAINT fk_purchase_invoices_journal FOREIGN KEY (journal_id) REFERENCES journal_entries(journal_id),
  CONSTRAINT fk_purchase_invoices_user FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS goods_receipts (
  receipt_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  purchase_id BIGINT UNSIGNED NOT NULL,
  purchase_order_id BIGINT UNSIGNED NULL,
  warehouse_id BIGINT UNSIGNED NOT NULL,
  receipt_number VARCHAR(50) NOT NULL,
  receipt_date DATETIME NOT NULL,
  received_by INT NULL,
  status ENUM('DRAFT','RECEIVED','CANCELLED') NOT NULL DEFAULT 'DRAFT',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (receipt_id),
  UNIQUE KEY uq_goods_receipt_number (receipt_number),
  CONSTRAINT fk_goods_receipts_purchase FOREIGN KEY (purchase_id) REFERENCES purchase_invoices(purchase_id),
  CONSTRAINT fk_goods_receipts_po FOREIGN KEY (purchase_order_id) REFERENCES purchase_orders(purchase_order_id),
  CONSTRAINT fk_goods_receipts_warehouse FOREIGN KEY (warehouse_id) REFERENCES warehouses(warehouse_id),
  CONSTRAINT fk_goods_receipts_user FOREIGN KEY (received_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS purchase_items (
  purchase_item_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  purchase_id BIGINT UNSIGNED NOT NULL,
  product_id BIGINT UNSIGNED NOT NULL,
  variant_id BIGINT UNSIGNED NULL,
  quantity DECIMAL(15,3) NOT NULL,
  unit_cost DECIMAL(15,2) NOT NULL,
  discount DECIMAL(15,2) NOT NULL DEFAULT 0,
  tax_amount DECIMAL(15,2) NOT NULL DEFAULT 0,
  line_total DECIMAL(15,2) NOT NULL,
  PRIMARY KEY (purchase_item_id),
  KEY idx_purchase_items_purchase (purchase_id),
  CONSTRAINT fk_purchase_items_purchase FOREIGN KEY (purchase_id) REFERENCES purchase_invoices(purchase_id) ON DELETE CASCADE,
  CONSTRAINT fk_purchase_items_product FOREIGN KEY (product_id) REFERENCES products(product_id),
  CONSTRAINT fk_purchase_items_variant FOREIGN KEY (variant_id) REFERENCES product_variants(variant_id),
  CONSTRAINT chk_purchase_item_quantity CHECK (quantity > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS purchase_payments (
  payment_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  purchase_id BIGINT UNSIGNED NOT NULL,
  financial_account_id BIGINT UNSIGNED NULL,
  payment_method_id BIGINT UNSIGNED NULL,
  amount DECIMAL(15,2) NOT NULL,
  payment_method VARCHAR(50) NULL,
  payment_date DATETIME NOT NULL,
  reference_number VARCHAR(100) NULL,
  status ENUM('PENDING','COMPLETED','CANCELLED','REFUNDED') NOT NULL DEFAULT 'COMPLETED',
  paid_by INT NULL,
  journal_id BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (payment_id),
  KEY idx_purchase_payments_purchase_date (purchase_id, payment_date),
  CONSTRAINT fk_purchase_payments_purchase FOREIGN KEY (purchase_id) REFERENCES purchase_invoices(purchase_id) ON DELETE CASCADE,
  CONSTRAINT fk_purchase_payments_account FOREIGN KEY (financial_account_id) REFERENCES financial_accounts(account_id),
  CONSTRAINT fk_purchase_payments_method FOREIGN KEY (payment_method_id) REFERENCES payment_methods(payment_method_id),
  CONSTRAINT fk_purchase_payments_user FOREIGN KEY (paid_by) REFERENCES users(id),
  CONSTRAINT fk_purchase_payments_journal FOREIGN KEY (journal_id) REFERENCES journal_entries(journal_id),
  CONSTRAINT chk_purchase_payment_amount CHECK (amount > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS purchase_returns (
  purchase_return_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  branch_id BIGINT UNSIGNED NULL,
  purchase_id BIGINT UNSIGNED NOT NULL,
  supplier_id BIGINT UNSIGNED NOT NULL,
  return_number VARCHAR(50) NOT NULL,
  return_date DATETIME NOT NULL,
  reason VARCHAR(255) NULL,
  total_amount DECIMAL(15,2) NOT NULL DEFAULT 0,
  return_status ENUM('DRAFT','APPROVED','COMPLETED','CANCELLED') NOT NULL DEFAULT 'DRAFT',
  journal_id BIGINT UNSIGNED NULL,
  created_by INT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (purchase_return_id),
  UNIQUE KEY uq_purchase_returns_number (branch_id, return_number),
  CONSTRAINT fk_purchase_returns_branch FOREIGN KEY (branch_id) REFERENCES branches(branch_id),
  CONSTRAINT fk_purchase_returns_purchase FOREIGN KEY (purchase_id) REFERENCES purchase_invoices(purchase_id),
  CONSTRAINT fk_purchase_returns_supplier FOREIGN KEY (supplier_id) REFERENCES supplier_profiles(supplier_id),
  CONSTRAINT fk_purchase_returns_journal FOREIGN KEY (journal_id) REFERENCES journal_entries(journal_id),
  CONSTRAINT fk_purchase_returns_user FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS purchase_return_items (
  return_item_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  purchase_return_id BIGINT UNSIGNED NOT NULL,
  purchase_item_id BIGINT UNSIGNED NOT NULL,
  product_id BIGINT UNSIGNED NOT NULL,
  variant_id BIGINT UNSIGNED NULL,
  quantity DECIMAL(15,3) NOT NULL,
  unit_cost DECIMAL(15,2) NOT NULL,
  line_total DECIMAL(15,2) NOT NULL,
  PRIMARY KEY (return_item_id),
  CONSTRAINT fk_purchase_return_items_return FOREIGN KEY (purchase_return_id) REFERENCES purchase_returns(purchase_return_id) ON DELETE CASCADE,
  CONSTRAINT fk_purchase_return_items_purchase_item FOREIGN KEY (purchase_item_id) REFERENCES purchase_items(purchase_item_id),
  CONSTRAINT fk_purchase_return_items_product FOREIGN KEY (product_id) REFERENCES products(product_id),
  CONSTRAINT fk_purchase_return_items_variant FOREIGN KEY (variant_id) REFERENCES product_variants(variant_id),
  CONSTRAINT chk_purchase_return_quantity CHECK (quantity > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS purchase_debit_notes (
  debit_note_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  purchase_return_id BIGINT UNSIGNED NOT NULL,
  debit_note_number VARCHAR(50) NOT NULL,
  supplier_id BIGINT UNSIGNED NOT NULL,
  debit_amount DECIMAL(15,2) NOT NULL,
  debit_date DATE NOT NULL,
  status ENUM('ISSUED','APPLIED','CANCELLED') NOT NULL DEFAULT 'ISSUED',
  journal_id BIGINT UNSIGNED NULL,
  PRIMARY KEY (debit_note_id),
  UNIQUE KEY uq_purchase_debit_note_number (debit_note_number),
  CONSTRAINT fk_purchase_debit_notes_return FOREIGN KEY (purchase_return_id) REFERENCES purchase_returns(purchase_return_id),
  CONSTRAINT fk_purchase_debit_notes_supplier FOREIGN KEY (supplier_id) REFERENCES supplier_profiles(supplier_id),
  CONSTRAINT fk_purchase_debit_notes_journal FOREIGN KEY (journal_id) REFERENCES journal_entries(journal_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS purchase_refunds (
  refund_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  purchase_return_id BIGINT UNSIGNED NOT NULL,
  financial_account_id BIGINT UNSIGNED NULL,
  amount DECIMAL(15,2) NOT NULL,
  refund_method VARCHAR(50) NOT NULL,
  refund_date DATETIME NOT NULL,
  reference_number VARCHAR(100) NULL,
  status ENUM('PENDING','COMPLETED','CANCELLED') NOT NULL DEFAULT 'COMPLETED',
  journal_id BIGINT UNSIGNED NULL,
  PRIMARY KEY (refund_id),
  CONSTRAINT fk_purchase_refunds_return FOREIGN KEY (purchase_return_id) REFERENCES purchase_returns(purchase_return_id),
  CONSTRAINT fk_purchase_refunds_account FOREIGN KEY (financial_account_id) REFERENCES financial_accounts(account_id),
  CONSTRAINT fk_purchase_refunds_journal FOREIGN KEY (journal_id) REFERENCES journal_entries(journal_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

/* =========================================================
   Expenses and Day Book
   ========================================================= */
CREATE TABLE IF NOT EXISTS expense_categories (
  category_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  parent_id BIGINT UNSIGNED NULL,
  category_name VARCHAR(150) NOT NULL,
  description TEXT NULL,
  status TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at TIMESTAMP NULL,
  PRIMARY KEY (category_id),
  KEY idx_expense_categories_parent (parent_id),
  CONSTRAINT fk_expense_categories_parent FOREIGN KEY (parent_id) REFERENCES expense_categories(category_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS expenses (
  expense_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  branch_id BIGINT UNSIGNED NULL,
  category_id BIGINT UNSIGNED NOT NULL,
  financial_account_id BIGINT UNSIGNED NULL,
  payee_contact_id BIGINT UNSIGNED NULL,
  expense_number VARCHAR(50) NOT NULL,
  expense_date DATE NOT NULL,
  description VARCHAR(255) NULL,
  subtotal DECIMAL(15,2) NOT NULL DEFAULT 0,
  tax_amount DECIMAL(15,2) NOT NULL DEFAULT 0,
  total_amount DECIMAL(15,2) NOT NULL,
  payment_method VARCHAR(50) NULL,
  reference_number VARCHAR(100) NULL,
  approval_status ENUM('DRAFT','PENDING','APPROVED','REJECTED','CANCELLED') NOT NULL DEFAULT 'PENDING',
  expense_status ENUM('UNPAID','PARTIAL','PAID') NOT NULL DEFAULT 'UNPAID',
  journal_id BIGINT UNSIGNED NULL,
  created_by INT NULL,
  approved_by INT NULL,
  approved_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at TIMESTAMP NULL,
  PRIMARY KEY (expense_id),
  UNIQUE KEY uq_expenses_number (branch_id, expense_number),
  KEY idx_expenses_category_date (category_id, expense_date),
  CONSTRAINT fk_expenses_branch FOREIGN KEY (branch_id) REFERENCES branches(branch_id),
  CONSTRAINT fk_expenses_category FOREIGN KEY (category_id) REFERENCES expense_categories(category_id),
  CONSTRAINT fk_expenses_account FOREIGN KEY (financial_account_id) REFERENCES financial_accounts(account_id),
  CONSTRAINT fk_expenses_payee FOREIGN KEY (payee_contact_id) REFERENCES contacts(contact_id),
  CONSTRAINT fk_expenses_journal FOREIGN KEY (journal_id) REFERENCES journal_entries(journal_id),
  CONSTRAINT fk_expenses_created_by FOREIGN KEY (created_by) REFERENCES users(id),
  CONSTRAINT fk_expenses_approved_by FOREIGN KEY (approved_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS expense_attachments (
  attachment_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  expense_id BIGINT UNSIGNED NOT NULL,
  file_name VARCHAR(255) NOT NULL,
  file_path VARCHAR(500) NOT NULL,
  uploaded_by INT NULL,
  uploaded_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (attachment_id),
  CONSTRAINT fk_expense_attachments_expense FOREIGN KEY (expense_id) REFERENCES expenses(expense_id) ON DELETE CASCADE,
  CONSTRAINT fk_expense_attachments_user FOREIGN KEY (uploaded_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS recurring_expenses (
  recurring_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  branch_id BIGINT UNSIGNED NULL,
  category_id BIGINT UNSIGNED NOT NULL,
  financial_account_id BIGINT UNSIGNED NULL,
  expense_title VARCHAR(200) NOT NULL,
  amount DECIMAL(15,2) NOT NULL,
  frequency ENUM('DAILY','WEEKLY','MONTHLY','QUARTERLY','YEARLY') NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NULL,
  next_due_date DATE NOT NULL,
  status ENUM('ACTIVE','PAUSED','COMPLETED','CANCELLED') NOT NULL DEFAULT 'ACTIVE',
  created_by INT NULL,
  PRIMARY KEY (recurring_id),
  CONSTRAINT fk_recurring_expenses_branch FOREIGN KEY (branch_id) REFERENCES branches(branch_id),
  CONSTRAINT fk_recurring_expenses_category FOREIGN KEY (category_id) REFERENCES expense_categories(category_id),
  CONSTRAINT fk_recurring_expenses_account FOREIGN KEY (financial_account_id) REFERENCES financial_accounts(account_id),
  CONSTRAINT fk_recurring_expenses_user FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS expense_payments (
  expense_payment_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  expense_id BIGINT UNSIGNED NOT NULL,
  financial_account_id BIGINT UNSIGNED NOT NULL,
  amount DECIMAL(15,2) NOT NULL,
  payment_date DATETIME NOT NULL,
  payment_method VARCHAR(50) NULL,
  journal_id BIGINT UNSIGNED NULL,
  status ENUM('PENDING','COMPLETED','CANCELLED') NOT NULL DEFAULT 'COMPLETED',
  PRIMARY KEY (expense_payment_id),
  CONSTRAINT fk_expense_payments_expense FOREIGN KEY (expense_id) REFERENCES expenses(expense_id) ON DELETE CASCADE,
  CONSTRAINT fk_expense_payments_account FOREIGN KEY (financial_account_id) REFERENCES financial_accounts(account_id),
  CONSTRAINT fk_expense_payments_journal FOREIGN KEY (journal_id) REFERENCES journal_entries(journal_id),
  CONSTRAINT chk_expense_payment_amount CHECK (amount > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS daybook_entries (
  entry_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  branch_id BIGINT UNSIGNED NULL,
  fiscal_year_id BIGINT UNSIGNED NULL,
  entry_number VARCHAR(50) NOT NULL,
  category_id BIGINT UNSIGNED NULL,
  financial_account_id BIGINT UNSIGNED NOT NULL,
  entry_type ENUM('RECEIPT','PAYMENT','TRANSFER','INVESTMENT','DRAWING') NOT NULL,
  amount DECIMAL(15,2) NOT NULL,
  entry_date DATETIME NOT NULL,
  description VARCHAR(255) NULL,
  reference_number VARCHAR(100) NULL,
  journal_id BIGINT UNSIGNED NOT NULL,
  contact_id BIGINT UNSIGNED NULL,
  created_by INT NULL,
  status ENUM('DRAFT','POSTED','CANCELLED') NOT NULL DEFAULT 'POSTED',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (entry_id),
  UNIQUE KEY uq_daybook_entry_number (branch_id, entry_number),
  KEY idx_daybook_date_account (entry_date, financial_account_id),
  CONSTRAINT fk_daybook_entries_branch FOREIGN KEY (branch_id) REFERENCES branches(branch_id),
  CONSTRAINT fk_daybook_entries_year FOREIGN KEY (fiscal_year_id) REFERENCES fiscal_years(fiscal_year_id),
  CONSTRAINT fk_daybook_entries_account FOREIGN KEY (financial_account_id) REFERENCES financial_accounts(account_id),
  CONSTRAINT fk_daybook_entries_journal FOREIGN KEY (journal_id) REFERENCES journal_entries(journal_id),
  CONSTRAINT fk_daybook_entries_contact FOREIGN KEY (contact_id) REFERENCES contacts(contact_id),
  CONSTRAINT fk_daybook_entries_user FOREIGN KEY (created_by) REFERENCES users(id),
  CONSTRAINT chk_daybook_amount CHECK (amount > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS account_transfers (
  transfer_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  branch_id BIGINT UNSIGNED NULL,
  from_account_id BIGINT UNSIGNED NOT NULL,
  to_account_id BIGINT UNSIGNED NOT NULL,
  amount DECIMAL(15,2) NOT NULL,
  transfer_date DATETIME NOT NULL,
  reference_number VARCHAR(100) NULL,
  description VARCHAR(255) NULL,
  status ENUM('DRAFT','POSTED','CANCELLED') NOT NULL DEFAULT 'POSTED',
  journal_id BIGINT UNSIGNED NULL,
  created_by INT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (transfer_id),
  CONSTRAINT fk_account_transfers_branch FOREIGN KEY (branch_id) REFERENCES branches(branch_id),
  CONSTRAINT fk_account_transfers_from FOREIGN KEY (from_account_id) REFERENCES financial_accounts(account_id),
  CONSTRAINT fk_account_transfers_to FOREIGN KEY (to_account_id) REFERENCES financial_accounts(account_id),
  CONSTRAINT fk_account_transfers_journal FOREIGN KEY (journal_id) REFERENCES journal_entries(journal_id),
  CONSTRAINT fk_account_transfers_user FOREIGN KEY (created_by) REFERENCES users(id),
  CONSTRAINT chk_account_transfer_accounts CHECK (from_account_id <> to_account_id),
  CONSTRAINT chk_account_transfer_amount CHECK (amount > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS cash_register_sessions (
  register_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  branch_id BIGINT UNSIGNED NULL,
  user_id INT NOT NULL,
  financial_account_id BIGINT UNSIGNED NOT NULL,
  opening_balance DECIMAL(15,2) NOT NULL DEFAULT 0,
  closing_balance DECIMAL(15,2) NULL,
  opened_at DATETIME NOT NULL,
  closed_at DATETIME NULL,
  status ENUM('OPEN','CLOSED','FORCE_CLOSED') NOT NULL DEFAULT 'OPEN',
  PRIMARY KEY (register_id),
  CONSTRAINT fk_cash_register_branch FOREIGN KEY (branch_id) REFERENCES branches(branch_id),
  CONSTRAINT fk_cash_register_user FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT fk_cash_register_account FOREIGN KEY (financial_account_id) REFERENCES financial_accounts(account_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

/* =========================================================
   Credit notes, backup and reporting views
   ========================================================= */
CREATE TABLE IF NOT EXISTS sales_credit_notes (
  credit_note_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  branch_id BIGINT UNSIGNED NULL,
  customer_id BIGINT UNSIGNED NOT NULL,
  sales_return_id BIGINT UNSIGNED NULL,
  credit_note_number VARCHAR(50) NOT NULL,
  credit_amount DECIMAL(15,2) NOT NULL,
  credit_date DATE NOT NULL,
  status ENUM('ISSUED','APPLIED','CANCELLED') NOT NULL DEFAULT 'ISSUED',
  journal_id BIGINT UNSIGNED NULL,
  created_by INT NULL,
  PRIMARY KEY (credit_note_id),
  UNIQUE KEY uq_sales_credit_note_number (branch_id, credit_note_number),
  CONSTRAINT fk_sales_credit_notes_branch FOREIGN KEY (branch_id) REFERENCES branches(branch_id),
  CONSTRAINT fk_sales_credit_notes_customer FOREIGN KEY (customer_id) REFERENCES customer_profiles(customer_id),
  CONSTRAINT fk_sales_credit_notes_return FOREIGN KEY (sales_return_id) REFERENCES sales_returns(return_id),
  CONSTRAINT fk_sales_credit_notes_journal FOREIGN KEY (journal_id) REFERENCES journal_entries(journal_id),
  CONSTRAINT fk_sales_credit_notes_user FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS database_backups (
  backup_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  backup_name VARCHAR(255) NOT NULL,
  backup_path VARCHAR(500) NULL,
  backup_size BIGINT UNSIGNED NULL,
  backup_status ENUM('SCHEDULED','RUNNING','COMPLETED','FAILED') NOT NULL,
  created_by INT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (backup_id),
  KEY idx_database_backups_created (created_at),
  CONSTRAINT fk_database_backups_user FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE OR REPLACE VIEW contact_ledger AS
SELECT jl.contact_id,
       je.journal_date AS transaction_date,
       je.journal_number AS reference_number,
       SUM(jl.debit) AS debit_amount,
       SUM(jl.credit) AS credit_amount
FROM journal_lines jl
JOIN journal_entries je ON je.journal_id = jl.journal_id
WHERE je.posting_status = 'POSTED'
  AND jl.contact_id IS NOT NULL
GROUP BY jl.contact_id, je.journal_date, je.journal_number;
--> statement-breakpoint

CREATE OR REPLACE VIEW daybook_report AS
SELECT je.journal_id,
       je.branch_id,
       je.journal_date AS transaction_date,
       je.journal_number AS reference_number,
       je.source_type,
       je.source_id,
       je.description,
       fa.account_id AS financial_account_id,
       fa.account_name,
       jl.debit,
       jl.credit
FROM journal_entries je
JOIN journal_lines jl ON jl.journal_id = je.journal_id
JOIN chart_of_accounts coa ON coa.account_id = jl.account_id
JOIN financial_accounts fa ON fa.gl_account_id = coa.account_id
WHERE je.posting_status = 'POSTED';
--> statement-breakpoint

SET FOREIGN_KEY_CHECKS = 1;
