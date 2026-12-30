-- P1.9 Users & Settings: seed default company settings safely without duplicating NULL-scoped keys.

INSERT INTO company_settings (branch_id, setting_key, setting_value, setting_group)
SELECT NULL, seed.setting_key, seed.setting_value, seed.setting_group
FROM (
  SELECT 'company.name' AS setting_key, 'SIMS Enterprise' AS setting_value, 'company' AS setting_group
  UNION ALL SELECT 'company.currency', 'USD', 'localization'
  UNION ALL SELECT 'company.address', '', 'company'
  UNION ALL SELECT 'company.phone', '', 'company'
  UNION ALL SELECT 'company.tax_number', '', 'company'
  UNION ALL SELECT 'pos.receipt_footer', 'Thank you for your business.', 'pos'
  UNION ALL SELECT 'inventory.default_min_stock', '0', 'inventory'
  UNION ALL SELECT 'expenses.require_approval', 'true', 'workflow'
) AS seed
WHERE NOT EXISTS (
  SELECT 1
  FROM company_settings existing
  WHERE existing.branch_id IS NULL
    AND existing.setting_key = seed.setting_key
);
