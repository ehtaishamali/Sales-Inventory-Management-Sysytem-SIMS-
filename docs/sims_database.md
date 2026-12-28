# SIMS Database Architecture

## Overview

SIMS uses MySQL 8+, InnoDB, `utf8mb4`, additive migrations, BIGINT surrogate keys, DECIMAL money fields, foreign-key constraints, and audit timestamps. The existing `users` and `business_records` tables are preserved. New tables are additive and are defined in `drizzle/0002_complete_sims_schema.sql`; test seed data is in `drizzle/0003_sims_seed_data.sql`.

The central accounting engine owns official financial truth. Operational transactions create a `journal_entries` header and balanced `journal_lines`. The inventory engine owns stock truth through `stock_balances` plus immutable `stock_movements`. Draft transactions do not post stock or accounting entries.

## Application integration

The Drizzle definitions and relations are maintained in `drizzle/schema.ts` and `drizzle/relations.ts`. The registered migration journal is the source of deployment order; `drizzle-kit generate` currently reports no schema drift.

The Compose MySQL service enables `log_bin_trust_function_creators` so the application database user can install the balanced-journal enforcement triggers in migration `0008_balanced_journal_posting.sql` while binary logging is enabled. Keep the migration source controlled and restrict database access to the private Compose network.

Every ERP procedure now requires both authentication and a permission for the active default branch. Permissions are resolved from an explicit user grant or an active role assignment scoped to that branch (a global role assignment also applies); an explicit user denial overrides grants. Users without a matching grant are denied. The trusted platform owner, resolved server-side as an application admin, retains the existing administrative bypass. The `Salesperson` seed role does not receive accounting access.

Unexpected tRPC procedure failures return a generic user-facing message; internal logs include only a whitelisted error code and never the SQL statement, query parameters, or database message. Expected validation and authorization errors keep their specific safe messages.

The authenticated `erp` tRPC router backs the module screens in `Home.tsx`:

- Dashboard summary; inventory options, product list and product creation. The router also exposes stock adjustment, opening stock, warehouse transfer, and partial goods receipt procedures; those stock-operation forms are not yet wired into the frontend.
- Contact list and creation, including customer/supplier profile rows.
- Sales and purchase lists, options, draft creation and finalization; customer receipts and supplier payments for finalized invoices.
- Expense list/options and pending-expense creation.
- Day Book posted activity and financial accounts; accounting journals and trial balance; administration overview, fiscal-year setup, and administrator-managed user accounts.

Administrators can open a fiscal year for the active default branch from Administration. Creation validates the inclusive date range, rejects overlaps, creates one open accounting period per calendar month (with partial first/last months where needed), and writes the fiscal-year record, periods, and audit event atomically. Fiscal-year setup is restricted to application administrators. `scripts/test-erp-fiscal-years.ts` covers authorization, invalid dates, monthly boundaries, overlap prevention, and audit capture on MySQL 8.4.

User enrollment is administrator-managed; no public registration endpoint is exposed. Administrators can create local user accounts with a scrypt-hashed initial password and one active role/branch assignment, update that assignment, and deactivate/reactivate non-administrator accounts. Emails are normalized and unique. User creation, access changes, and status changes are audited without recording passwords. Deactivation blocks new password logins and invalidates already-issued local sessions on the next request. Full application-administrator accounts remain protected from changes in this screen and continue to be provisioned through the trusted setup command. `scripts/test-erp-user-management.ts` covers administrator authorization, password hashing, role/branch assignment, uniqueness, protected admin accounts, session revocation, and audit records on MySQL 8.4.

Local accounts require email verification before password sign-in. Password reset and email verification use purpose-bound random tokens stored only as SHA-256 hashes, with one-time use, expiry, and per-account request throttling. Password reset clears login lockout and increments a session version so existing local sessions are rejected. Unknown and ineligible email requests receive the same response. Existing accounts are marked verified by migration `0012_auth_actions.sql` to preserve current access; newly enrolled accounts remain unverified until their recipient follows the emailed link. SMTP configuration and deployment steps are documented in `docs/authentication.md`. `scripts/test-erp-auth-actions.ts` covers verification, reset, token expiry/reuse, hashed token persistence, session invalidation, and request throttling on MySQL 8.4.

Sales and purchase drafts do not post stock or accounting. Finalization is an explicit, permission-controlled action from the invoice screens and requires a date in an open fiscal year and accounting period. Sale finalization locks the invoice, customer credit profile, and stock balances; it rejects overselling and credit-limit breaches, decrements stock, posts the accounts-receivable/revenue and cost-of-goods-sold/inventory journal, updates the invoice, and writes its audit record in one transaction. Purchase finalization locks the invoice and its lines, subtracts quantities already received through goods receipts, adds only the remaining stock, posts the inventory/accounts-payable journal, updates the invoice, and writes its audit record atomically. Duplicate product lines are consolidated with exact decimal arithmetic when drafts are created. Finalized documents cannot be finalized again or edited through these workflows. The Accountant, Administrator, and Super Admin roles receive `sales.finalize` and `purchases.finalize` through additive migration `0010_t006_t007_finalization_permissions.sql`; Salesperson and Inventory Manager do not receive these grants by default. `scripts/test-erp-finalization.ts` runs on MySQL 8.4 and covers the role grants, duplicate consolidation, customer credit limit, overselling, partial goods-receipt reconciliation, balanced journals, stock movements, audit rows, and idempotency.

Expenses remain pending approval. Customer and supplier payments are available only for finalized, customer/supplier-linked invoices. Returns, refunds, and reversals of finalized sales or purchases remain unimplemented.

Stock adjustments, opening balances, warehouse transfers, and goods receipts are posted atomically with audit records. Quantities use decimal strings and integer milli-units; stock-affecting operations lock their source documents/products and stock balances, and transfers reject insufficient stock. Opening stock is restricted to zero-on-hand items and can be recorded only once per item/warehouse/fiscal year. Goods receipts support partial quantities and reject totals above the purchase line quantity. The additive `0006_goods_receipt_items.sql` migration tracks receipt quantities per purchase line. The MySQL 8.4 integration suite exercises exact quantities, opening stock, paired transfer movements, partial receipts, over-receipt rejection, authorization-safe error handling, audit capture, and rollback.

Manual accounting journals are posted with exact two-decimal string amounts inside a database transaction. An open fiscal year and accounting period must cover the journal date; all accounts and optional contacts must be active and scoped to the default branch. The database permits journal lines only while the parent is a draft and enforces at least two lines with equal, non-zero debit/credit totals when the journal transitions to posted. Posted entries and lines cannot be edited or deleted. Corrections use an atomic reversal journal with swapped debit/credit lines, and the original is marked reversed. Posting and reversal both require the `accounting.post` permission and write audit records in the same transaction. The Accountant role receives that permission through additive migration `0008_balanced_journal_posting.sql`.

Customer receipts and supplier payments lock the finalized invoice row before checking its exact DECIMAL due amount, so simultaneous payments cannot over-apply an invoice. Amounts must be positive, cannot exceed the remaining due, and supplier disbursements cannot exceed the selected financial account's recorded balance. Each operation writes a payment record, posts a balanced journal (receipt: debit cash/bank, credit receivable; supplier payment: debit payable, credit cash/bank), updates invoice paid/due/payment status and financial-account balance, and records an audit event atomically. Journal lines carry the customer/supplier contact for ledger reporting. The two workflows require `sales.receive_payment` and `purchases.pay_supplier`; the Accountant and administrator roles receive those permissions through `0009_t008_payments.sql`. These permissions are not granted to Salesperson by default. `scripts/test-erp-payments.ts` runs on MySQL 8.4 and covers partial/full settlement, invalid amounts, overpayment, concurrent receipts, period and account-balance guards, ledger lines, role permissions, and audit records.

Finalization permissions are separate from draft creation: a role that may create an invoice is not automatically allowed to post it. The API checks `sales.finalize` or `purchases.finalize` against the user's active-branch role/direct grants and denies by default; the screen obtains the open-period options through those same protected permissions and keeps finalization unavailable when no eligible period exists.

## Module map

- **Administration:** branches, roles, permissions, user roles, user permissions, company settings, fiscal years, payment methods, tax rates, audit logs, notifications and backups.
- **Contacts:** unified contacts, customer/supplier profiles and addresses.
- **Inventory:** categories, brands, units, products, variants, warehouses, stock balances, movements, opening stock, transfers and adjustments.
- **Sales/POS:** sales, items, discounts, POS sessions, POS transactions, receipts, returns, refunds and credit notes.
- **Purchases:** purchase orders, purchase invoices, goods receipts, purchase items, supplier payments, returns, refunds and debit notes.
- **Accounting:** account groups, chart of accounts, periods, financial accounts, journals, journal lines and reconciliations.
- **Expenses:** categories, expenses, attachments, recurring expenses and payments.
- **Day Book:** posted account-transaction reports, manual account transfers, register sessions and journal-linked daybook entries.

## Core relationships

- `branches` owns users' branch assignments, warehouses and branch-scoped transactions.
- `users` → `user_roles` → `roles`; `roles` → `role_permissions` → `permissions`; users may also receive direct scoped permissions.
- `contacts` has one optional `customer_profiles` or `supplier_profiles` record.
- `inventory_categories`, `brands`, `units` are independent masters for `products`; `products` optionally has `product_variants`.
- `warehouses` and products/variants own a unique `stock_balances` row per warehouse/item combination.
- `stock_movements` records every posted stock effect and identifies its operational source by `reference_type`/`reference_id`.
- `purchase_orders` have many items and can precede `purchase_invoices` and `goods_receipts`.
- `purchase_invoices` have many items/payments and generate supplier payables and stock increases after finalization.
- `purchase_returns` reverse purchase values and optionally produce refunds or debit notes.
- `sales` have many items/payments and belong to a warehouse and optional customer profile.
- `sale_payments` each link one customer receipt to its invoice, financial account, method, user, and posted journal.
- `purchase_payments` each link one supplier disbursement to its invoice, financial account, method, user, and posted journal.
- Sales decrease stock and create receivables for credit amounts after finalization.
- `sales_returns` and approved restock items reverse sale quantities and create restock movements.
- `sales_refunds` and `sales_credit_notes` are separate from original receipts.
- `expenses` belong to categories and optional payees/accounts and create posted journal entries after approval.
- `journal_entries` have many `journal_lines`; every posted journal must have balanced debit and credit totals.
- `chart_of_accounts` is linked to `financial_accounts` through `financial_accounts.gl_account_id`.
- Operational payment, refund, expense, transfer and return records link to their journal through `journal_id`.
- `bank_reconciliations` contain journal lines to reconcile bank activity.

## Integrity rules

1. Use database transactions for every operational finalization, reversal and posting operation.
2. Validate stock availability before final sales, then insert or update stock balances and stock movements together.
3. Finalized purchases increase inventory; finalized sales decrease inventory; approved restocks reverse returns.
4. Transfers debit the destination inventory and credit the source inventory where applicable, and never create revenue or expense entries.
5. Customer receipts debit cash/bank and credit accounts receivable. Credit sales debit receivable and credit revenue/inventory-adjustment accounts.
6. Supplier payments debit accounts payable and credit cash/bank. Credit purchases debit inventory/expense and credit payable.
7. Expenses debit expense accounts and credit the financial account or payable account.
8. Capital investments debit cash/bank and credit owner capital; owner drawings debit drawings and credit cash/bank.
9. Internal financial transfers debit destination and credit source. They are excluded from revenue and expense totals.
10. Posted journals are immutable. Corrections are reversal journals linked through `reversal_of_journal_id`; direct deletion of posted records is prohibited.
11. Reports must sum posted `journal_lines`; independently maintained balances are only caches or operational controls.

## ER diagram

```mermaid
erDiagram
  branches ||--o{ warehouses : contains
  branches ||--o{ sales : owns
  branches ||--o{ purchase_invoices : owns

  users ||--o{ user_roles : assigned
  roles ||--o{ user_roles : has
  roles ||--o{ role_permissions : has
  permissions ||--o{ role_permissions : grants

  contacts ||--o| customer_profiles : customer
  contacts ||--o| supplier_profiles : supplier
  contacts ||--o{ contact_addresses : has

  inventory_categories ||--o{ products : contains
  brands ||--o{ products : brands
  units ||--o{ products : measures
  products ||--o{ product_variants : variants
  warehouses ||--o{ stock_balances : stores
  products ||--o{ stock_balances : stocked
  warehouses ||--o{ stock_movements : tracks
  products ||--o{ stock_movements : moves

  purchase_orders ||--o{ purchase_order_items : contains
  purchase_orders o|--o{ purchase_invoices : sourced_from
  purchase_invoices ||--o{ purchase_items : contains
  purchase_invoices ||--o{ purchase_payments : paid_by
  purchase_invoices ||--o{ purchase_returns : returned_by
  supplier_profiles ||--o{ purchase_invoices : receives

  sales ||--o{ sale_items : contains
  sales ||--o{ sale_payments : paid_by
  sales ||--o{ sales_returns : returned_by
  sales_returns ||--o{ sales_return_items : contains
  sales_returns o|--o{ sales_refunds : refunded
  customer_profiles ||--o{ sales : purchases

  account_groups ||--o{ chart_of_accounts : groups
  chart_of_accounts ||--o{ journal_lines : posts
  chart_of_accounts ||--o{ financial_accounts : mapped_as
  journal_entries ||--o{ journal_lines : contains
  financial_accounts ||--o{ daybook_entries : records
  journal_entries o|--|| sales : source
  journal_entries o|--|| purchase_invoices : source

  expense_categories ||--o{ expenses : categorizes
  expenses ||--o{ expense_attachments : has
  expenses ||--o{ expense_payments : paid_by
  financial_accounts ||--o{ expense_payments : paid_from
```

## Validation and indexes

- Unique invoice, PO, purchase, return, debit/credit note, tax code and stock keys prevent duplicate transaction identities.
- Customer, supplier, sales date/status, warehouse/date, product movement/date, journal date/status and contact indexes support operational queries.
- Balance fields use DECIMAL(15,2); stock quantity uses DECIMAL(15,3).
- Every monetary and stock mutation belongs in an atomic transaction with matching journal and movement records.

## Example workflow queries

**Post-sale stock and receivable update:**

```sql
START TRANSACTION;
UPDATE stock_balances sb
JOIN sale_items si ON si.product_id = sb.product_id
SET sb.quantity_on_hand = sb.quantity_on_hand - si.quantity
WHERE si.sale_id = :sale_id AND sb.warehouse_id = :warehouse_id;

INSERT INTO stock_movements
(warehouse_id, product_id, movement_type, quantity, unit_cost, reference_type, reference_id, movement_date)
SELECT :warehouse_id, si.product_id, 'OUT', si.quantity, si.cost_price_snapshot,
       'SALE', si.sale_id, NOW()
FROM sale_items si WHERE si.sale_id = :sale_id;
COMMIT;
```

**Trial balance:**

```sql
SELECT coa.account_code, coa.account_name,
       SUM(jl.debit) AS debit,
       SUM(jl.credit) AS credit,
       SUM(jl.debit - jl.credit) AS net_debit_balance
FROM chart_of_accounts coa
JOIN journal_lines jl ON jl.account_id = coa.account_id
JOIN journal_entries je ON je.journal_id = jl.journal_id
WHERE je.posting_status = 'POSTED'
  AND je.journal_date BETWEEN :start_date AND :end_date
GROUP BY coa.account_id, coa.account_code, coa.account_name
ORDER BY coa.account_code;
```

**Accounts receivable:**

```sql
SELECT c.contact_id, c.contact_name,
       SUM(jl.debit - jl.credit) AS outstanding_balance
FROM contacts c
JOIN journal_lines jl ON jl.contact_id = c.contact_id
JOIN journal_entries je ON je.journal_id = jl.journal_id
WHERE je.posting_status = 'POSTED'
GROUP BY c.contact_id, c.contact_name
HAVING outstanding_balance > 0;
```

**Balanced journal check:**

```sql
SELECT je.journal_id, je.journal_number,
       SUM(jl.debit) AS total_debit,
       SUM(jl.credit) AS total_credit
FROM journal_entries je
JOIN journal_lines jl ON jl.journal_id = je.journal_id
WHERE je.posting_status = 'POSTED'
GROUP BY je.journal_id, je.journal_number
HAVING ABS(SUM(jl.debit) - SUM(jl.credit)) > 0.001;
```

## Migration and backup strategy

1. Back up the database immediately before migrations and retain a pre-migration restore point.
2. Apply the registered migrations in order with `pnpm db:migrate` (also run during backend startup): `0000_initial_users`, `0001_business_records`, `0002_complete_sims_schema`, `0003_schema_orm_parity`, `0004_bootstrap_seed`, `0005_role_permissions`, `0006_goods_receipt_items`, `0007_self_hosted_auth`, `0008_balanced_journal_posting`, and `0009_t008_payments`.
3. `0002_complete_sims_schema.sql` is idempotent for databases where the schema was previously applied manually. `0003_schema_orm_parity.sql` normalizes MySQL's `TINYINT(1)` display width to Drizzle's `TINYINT` representation without changing values or defaults.
4. `0004_bootstrap_seed.sql` installs repeatable baseline roles, permissions, payment methods, units, categories, account groups, default branch, warehouse, chart of accounts, and cash account. It intentionally does not seed tax rates; configure tax rules for the business and applicable period.
5. `0005_role_permissions.sql` adds the required ERP permissions and least-privilege seed role grants. It does not assign users to roles; access is denied until a trusted administrator provisions the assignment.
6. `0006_goods_receipt_items.sql` adds per-purchase-line quantities for partial goods receipts; it does not rewrite existing tables or migrations.
7. `0008_balanced_journal_posting.sql` adds balanced-posting guards and the accountant journal-posting grant.
8. `0009_t008_payments.sql` adds customer-receipt and supplier-payment permissions, granted to accountants and administrator roles.
9. `0003_sims_seed_data.sql` remains a separate, unregistered development/test seed file and is not run automatically.
8. Back up using MySQL logical dumps with routines/events/triggers or a consistent InnoDB snapshot method.
9. Test future migrations on an anonymized copy, verify foreign keys and journal balance invariants, then deploy during a maintenance window.
10. For large deployments, split future migrations by module and generate Drizzle snapshots for schema parity.

The fresh-install/repeatability integration test is `scripts/test-mysql-bootstrap.mjs`. Run it against a disposable, empty MySQL 8.4 database whose name begins with `sims_test_` by setting `SIMS_TEST_DATABASE_URL`; it refuses other database names and checks that the database starts empty.

The ERP authorization integration test is `scripts/test-erp-authorization.ts`. It uses the same isolated MySQL 8.4 database-name guard and exercises role grants, direct user grants and denials, accounting separation, and branch isolation.

The safe-error integration test is `scripts/test-erp-safe-errors.ts`. It triggers a database uniqueness violation through an ERP procedure and verifies that the response and server log contain no SQL or user-supplied values.

Run all isolated integration suites using `scripts/test-mysql-84.sh`. It builds the backend image, creates a temporary private Docker network and MySQL 8.4 container, uses only disposable databases named `sims_test_*`, then removes the test container and network. It does not connect to or alter the application database volume.
