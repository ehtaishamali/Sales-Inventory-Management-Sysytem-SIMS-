import { mysqlTable, mysqlSchema, AnyMySqlColumn, foreignKey, primaryKey, unique, bigint, varchar, mysqlEnum, check, decimal, datetime, int, timestamp, date, index, json, text, double, mysqlView, tinyint } from "drizzle-orm/mysql-core"
import { sql } from "drizzle-orm"

export const accountGroups = mysqlTable("account_groups", {
	accountGroupId: bigint("account_group_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	parentId: bigint("parent_id", { mode: "number", unsigned: true }),
	groupName: varchar("group_name", { length: 150 }).notNull(),
	accountType: mysqlEnum("account_type", ['ASSET','LIABILITY','EQUITY','REVENUE','EXPENSE']).notNull(),
	normalBalance: mysqlEnum("normal_balance", ['DEBIT','CREDIT']).notNull(),
},
(table) => [
	foreignKey({
			columns: [table.parentId],
			foreignColumns: [table.accountGroupId],
			name: "fk_account_groups_parent"
		}),
	primaryKey({ columns: [table.accountGroupId], name: "account_groups_account_group_id"}),
	unique("uq_account_groups_name").on(table.groupName),
]);

export const accountTransfers = mysqlTable("account_transfers", {
	transferId: bigint("transfer_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	branchId: bigint("branch_id", { mode: "number", unsigned: true }),
	fromAccountId: bigint("from_account_id", { mode: "number", unsigned: true }).notNull(),
	toAccountId: bigint("to_account_id", { mode: "number", unsigned: true }).notNull(),
	amount: decimal({ precision: 15, scale: 2 }).notNull(),
	transferDate: datetime("transfer_date", { mode: 'string'}).notNull(),
	referenceNumber: varchar("reference_number", { length: 100 }),
	description: varchar({ length: 255 }),
	status: mysqlEnum(['DRAFT','POSTED','CANCELLED']).default('POSTED').notNull(),
	journalId: bigint("journal_id", { mode: "number", unsigned: true }),
	createdBy: int("created_by"),
	createdAt: timestamp("created_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
},
(table) => [
	primaryKey({ columns: [table.transferId], name: "account_transfers_transfer_id"}),
	check("chk_account_transfer_accounts", sql`(\`from_account_id\` <> \`to_account_id\`)`),
	check("chk_account_transfer_amount", sql`(\`amount\` > 0)`),

	foreignKey({ columns: [table.branchId], foreignColumns: [branches.branchId], name: "fk_account_transfers_branch" }),
	foreignKey({ columns: [table.fromAccountId], foreignColumns: [financialAccounts.accountId], name: "fk_account_transfers_from" }),
	foreignKey({ columns: [table.journalId], foreignColumns: [journalEntries.journalId], name: "fk_account_transfers_journal" }),
	foreignKey({ columns: [table.toAccountId], foreignColumns: [financialAccounts.accountId], name: "fk_account_transfers_to" }),
	foreignKey({ columns: [table.createdBy], foreignColumns: [users.id], name: "fk_account_transfers_user" }),]);

export const accountingPeriods = mysqlTable("accounting_periods", {
	periodId: bigint("period_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	fiscalYearId: bigint("fiscal_year_id", { mode: "number", unsigned: true }).notNull(),
	periodName: varchar("period_name", { length: 50 }).notNull(),
	// you can use { mode: 'date' }, if you want to have Date as type for this column
	startDate: date("start_date", { mode: 'string' }).notNull(),
	// you can use { mode: 'date' }, if you want to have Date as type for this column
	endDate: date("end_date", { mode: 'string' }).notNull(),
	periodStatus: mysqlEnum("period_status", ['OPEN','CLOSED','LOCKED']).default('OPEN').notNull(),
},
(table) => [
	primaryKey({ columns: [table.periodId], name: "accounting_periods_period_id"}),
	unique("uq_accounting_period").on(table.fiscalYearId, table.periodName),
	check("chk_accounting_period_dates", sql`(\`end_date\` >= \`start_date\`)`),

	foreignKey({ columns: [table.fiscalYearId], foreignColumns: [fiscalYears.fiscalYearId], name: "fk_accounting_periods_year" }),]);

export const auditLogs = mysqlTable("audit_logs", {
	auditId: bigint("audit_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	userId: int("user_id"),
	branchId: bigint("branch_id", { mode: "number", unsigned: true }),
	action: varchar({ length: 100 }).notNull(),
	moduleName: varchar("module_name", { length: 100 }).notNull(),
	recordType: varchar("record_type", { length: 100 }),
	recordId: varchar("record_id", { length: 100 }),
	oldValues: json("old_values"),
	newValues: json("new_values"),
	ipAddress: varchar("ip_address", { length: 45 }),
	userAgent: varchar("user_agent", { length: 500 }),
	createdAt: timestamp("created_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
},
(table) => [
	index("idx_audit_record").on(table.recordType, table.recordId),
	index("idx_audit_user_date").on(table.userId, table.createdAt),
	primaryKey({ columns: [table.auditId], name: "audit_logs_audit_id"}),

	foreignKey({ columns: [table.branchId], foreignColumns: [branches.branchId], name: "fk_audit_branch" }),
	foreignKey({ columns: [table.userId], foreignColumns: [users.id], name: "fk_audit_user" }),]);

export const bankReconciliationItems = mysqlTable("bank_reconciliation_items", {
	itemId: bigint("item_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	reconciliationId: bigint("reconciliation_id", { mode: "number", unsigned: true }).notNull(),
	journalLineId: bigint("journal_line_id", { mode: "number", unsigned: true }).notNull(),
	cleared: tinyint().default(0).notNull(),
	// you can use { mode: 'date' }, if you want to have Date as type for this column
	clearedDate: date("cleared_date", { mode: 'string' }),
},
(table) => [
	primaryKey({ columns: [table.itemId], name: "bank_reconciliation_items_item_id"}),
	unique("uq_reconciliation_journal_line").on(table.reconciliationId, table.journalLineId),

	foreignKey({ columns: [table.journalLineId], foreignColumns: [journalLines.journalLineId], name: "fk_bank_reconciliation_items_line" }),
	foreignKey({ columns: [table.reconciliationId], foreignColumns: [bankReconciliations.reconciliationId], name: "fk_bank_reconciliation_items_reconciliation" }).onDelete("cascade"),]);

export const bankReconciliations = mysqlTable("bank_reconciliations", {
	reconciliationId: bigint("reconciliation_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	financialAccountId: bigint("financial_account_id", { mode: "number", unsigned: true }).notNull(),
	// you can use { mode: 'date' }, if you want to have Date as type for this column
	statementDate: date("statement_date", { mode: 'string' }).notNull(),
	statementBalance: decimal("statement_balance", { precision: 15, scale: 2 }).notNull(),
	bookBalance: decimal("book_balance", { precision: 15, scale: 2 }).notNull(),
	difference: decimal({ precision: 15, scale: 2 }).notNull(),
	reconciliationStatus: mysqlEnum("reconciliation_status", ['OPEN','MATCHED','ADJUSTED','CLOSED']).default('OPEN').notNull(),
	createdBy: int("created_by"),
	createdAt: timestamp("created_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
},
(table) => [
	primaryKey({ columns: [table.reconciliationId], name: "bank_reconciliations_reconciliation_id"}),

	foreignKey({ columns: [table.financialAccountId], foreignColumns: [financialAccounts.accountId], name: "fk_bank_reconciliations_account" }),
	foreignKey({ columns: [table.createdBy], foreignColumns: [users.id], name: "fk_bank_reconciliations_user" }),]);

export const branches = mysqlTable("branches", {
	branchId: bigint("branch_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	branchCode: varchar("branch_code", { length: 50 }).notNull(),
	branchName: varchar("branch_name", { length: 200 }).notNull(),
	address: text(),
	phone: varchar({ length: 30 }),
	isDefault: tinyint("is_default").default(0).notNull(),
	status: tinyint().default(1).notNull(),
	createdAt: timestamp("created_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
	updatedAt: timestamp("updated_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).onUpdateNow().notNull(),
	deletedAt: timestamp("deleted_at", { mode: 'date' }),
},
(table) => [
	primaryKey({ columns: [table.branchId], name: "branches_branch_id"}),
	unique("uq_branches_code").on(table.branchCode),
]);

export const brands = mysqlTable("brands", {
	brandId: bigint("brand_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	brandName: varchar("brand_name", { length: 150 }).notNull(),
	description: text(),
	status: tinyint().default(1).notNull(),
	createdAt: timestamp("created_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
	updatedAt: timestamp("updated_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).onUpdateNow().notNull(),
	deletedAt: timestamp("deleted_at", { mode: 'date' }),
},
(table) => [
	primaryKey({ columns: [table.brandId], name: "brands_brand_id"}),
	unique("uq_brands_name").on(table.brandName),
]);

export const businessRecords = mysqlTable("business_records", {
	id: int().autoincrement().notNull(),
	userId: int().notNull(),
	module: varchar({ length: 32 }).notNull(),
	title: varchar({ length: 180 }).notNull(),
	reference: varchar({ length: 80 }).notNull(),
	amount: double().default(0).notNull(),
	status: varchar({ length: 32 }).default('Open').notNull(),
	details: text(),
	createdAt: timestamp({ mode: 'date' }).default(sql`(now())`).notNull(),
	updatedAt: timestamp({ mode: 'date' }).default(sql`(now())`).onUpdateNow().notNull(),
},
(table) => [
	index("business_records_user_module_idx").on(table.userId, table.module),
	index("business_records_user_reference_idx").on(table.userId, table.reference),
	primaryKey({ columns: [table.id], name: "business_records_id"}),
]);

export const cashRegisterSessions = mysqlTable("cash_register_sessions", {
	registerId: bigint("register_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	branchId: bigint("branch_id", { mode: "number", unsigned: true }),
	userId: int("user_id").notNull(),
	financialAccountId: bigint("financial_account_id", { mode: "number", unsigned: true }).notNull(),
	openingBalance: decimal("opening_balance", { precision: 15, scale: 2 }).default('0.00').notNull(),
	closingBalance: decimal("closing_balance", { precision: 15, scale: 2 }),
	openedAt: datetime("opened_at", { mode: 'string'}).notNull(),
	closedAt: datetime("closed_at", { mode: 'string'}),
	status: mysqlEnum(['OPEN','CLOSED','FORCE_CLOSED']).default('OPEN').notNull(),
},
(table) => [
	primaryKey({ columns: [table.registerId], name: "cash_register_sessions_register_id"}),

	foreignKey({ columns: [table.financialAccountId], foreignColumns: [financialAccounts.accountId], name: "fk_cash_register_account" }),
	foreignKey({ columns: [table.branchId], foreignColumns: [branches.branchId], name: "fk_cash_register_branch" }),
	foreignKey({ columns: [table.userId], foreignColumns: [users.id], name: "fk_cash_register_user" }),]);

export const chartOfAccounts = mysqlTable("chart_of_accounts", {
	accountId: bigint("account_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	branchId: bigint("branch_id", { mode: "number", unsigned: true }),
	accountGroupId: bigint("account_group_id", { mode: "number", unsigned: true }).notNull(),
	parentAccountId: bigint("parent_account_id", { mode: "number", unsigned: true }),
	accountCode: varchar("account_code", { length: 50 }).notNull(),
	accountName: varchar("account_name", { length: 200 }).notNull(),
	accountType: mysqlEnum("account_type", ['ASSET','LIABILITY','EQUITY','REVENUE','EXPENSE']).notNull(),
	normalBalance: mysqlEnum("normal_balance", ['DEBIT','CREDIT']).notNull(),
	isSystemAccount: tinyint("is_system_account").default(0).notNull(),
	status: tinyint().default(1).notNull(),
	createdAt: timestamp("created_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
	updatedAt: timestamp("updated_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).onUpdateNow().notNull(),
	deletedAt: timestamp("deleted_at", { mode: 'date' }),
},
(table) => [
	index("idx_chart_accounts_group").on(table.accountGroupId),
	foreignKey({
			columns: [table.parentAccountId],
			foreignColumns: [table.accountId],
			name: "fk_chart_accounts_parent"
		}),
	primaryKey({ columns: [table.accountId], name: "chart_of_accounts_account_id"}),
	unique("uq_chart_accounts_code").on(table.branchId, table.accountCode),

	foreignKey({ columns: [table.branchId], foreignColumns: [branches.branchId], name: "fk_chart_accounts_branch" }),
	foreignKey({ columns: [table.accountGroupId], foreignColumns: [accountGroups.accountGroupId], name: "fk_chart_accounts_group" }),]);

export const companySettings = mysqlTable("company_settings", {
	settingId: bigint("setting_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	branchId: bigint("branch_id", { mode: "number", unsigned: true }),
	settingKey: varchar("setting_key", { length: 150 }).notNull(),
	settingValue: text("setting_value"),
	settingGroup: varchar("setting_group", { length: 100 }).notNull(),
	updatedBy: int("updated_by"),
	updatedAt: timestamp("updated_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).onUpdateNow().notNull(),
},
(table) => [
	primaryKey({ columns: [table.settingId], name: "company_settings_setting_id"}),
	unique("uq_company_settings_scope").on(table.branchId, table.settingKey),

	foreignKey({ columns: [table.branchId], foreignColumns: [branches.branchId], name: "fk_company_settings_branch" }),
	foreignKey({ columns: [table.updatedBy], foreignColumns: [users.id], name: "fk_company_settings_user" }),]);

export const contactAddresses = mysqlTable("contact_addresses", {
	addressId: bigint("address_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	contactId: bigint("contact_id", { mode: "number", unsigned: true }).notNull(),
	addressType: mysqlEnum("address_type", ['BILLING','SHIPPING','OFFICE','OTHER']).notNull(),
	addressLine: text("address_line").notNull(),
	city: varchar({ length: 100 }),
	postalCode: varchar("postal_code", { length: 20 }),
	isDefault: tinyint("is_default").default(0).notNull(),
},
(table) => [
	index("idx_contact_addresses_contact").on(table.contactId),
	primaryKey({ columns: [table.addressId], name: "contact_addresses_address_id"}),

	foreignKey({ columns: [table.contactId], foreignColumns: [contacts.contactId], name: "fk_contact_addresses_contact" }),]);

export const contacts = mysqlTable("contacts", {
	contactId: bigint("contact_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	branchId: bigint("branch_id", { mode: "number", unsigned: true }),
	contactCode: varchar("contact_code", { length: 50 }).notNull(),
	contactType: mysqlEnum("contact_type", ['CUSTOMER','SUPPLIER','BOTH']).notNull(),
	contactName: varchar("contact_name", { length: 200 }).notNull(),
	companyName: varchar("company_name", { length: 200 }),
	phone: varchar({ length: 30 }),
	email: varchar({ length: 150 }),
	taxNumber: varchar("tax_number", { length: 100 }),
	openingBalance: decimal("opening_balance", { precision: 15, scale: 2 }).default('0.00').notNull(),
	openingBalanceType: mysqlEnum("opening_balance_type", ['DEBIT','CREDIT']),
	status: tinyint().default(1).notNull(),
	createdAt: timestamp("created_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
	updatedAt: timestamp("updated_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).onUpdateNow().notNull(),
	deletedAt: timestamp("deleted_at", { mode: 'date' }),
},
(table) => [
	index("idx_contacts_name").on(table.contactName),
	primaryKey({ columns: [table.contactId], name: "contacts_contact_id"}),
	unique("uq_contacts_code").on(table.branchId, table.contactCode),

	foreignKey({ columns: [table.branchId], foreignColumns: [branches.branchId], name: "fk_contacts_branch" }),]);

export const customerProfiles = mysqlTable("customer_profiles", {
	customerId: bigint("customer_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	contactId: bigint("contact_id", { mode: "number", unsigned: true }).notNull(),
	creditLimit: decimal("credit_limit", { precision: 15, scale: 2 }).default('0.00').notNull(),
	customerGroup: varchar("customer_group", { length: 100 }),
	priceGroup: varchar("price_group", { length: 100 }),
	notes: text(),
},
(table) => [
	primaryKey({ columns: [table.customerId], name: "customer_profiles_customer_id"}),
	unique("uq_customer_profiles_contact").on(table.contactId),

	foreignKey({ columns: [table.contactId], foreignColumns: [contacts.contactId], name: "fk_customer_profiles_contact" }),]);

export const databaseBackups = mysqlTable("database_backups", {
	backupId: bigint("backup_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	backupName: varchar("backup_name", { length: 255 }).notNull(),
	backupPath: varchar("backup_path", { length: 500 }),
	backupSize: bigint("backup_size", { mode: "number", unsigned: true }),
	backupStatus: mysqlEnum("backup_status", ['SCHEDULED','RUNNING','COMPLETED','FAILED']).notNull(),
	createdBy: int("created_by"),
	createdAt: timestamp("created_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
},
(table) => [
	index("idx_database_backups_created").on(table.createdAt),
	primaryKey({ columns: [table.backupId], name: "database_backups_backup_id"}),

	foreignKey({ columns: [table.createdBy], foreignColumns: [users.id], name: "fk_database_backups_user" }),]);

export const daybookEntries = mysqlTable("daybook_entries", {
	entryId: bigint("entry_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	branchId: bigint("branch_id", { mode: "number", unsigned: true }),
	fiscalYearId: bigint("fiscal_year_id", { mode: "number", unsigned: true }),
	entryNumber: varchar("entry_number", { length: 50 }).notNull(),
	categoryId: bigint("category_id", { mode: "number", unsigned: true }),
	financialAccountId: bigint("financial_account_id", { mode: "number", unsigned: true }).notNull(),
	entryType: mysqlEnum("entry_type", ['RECEIPT','PAYMENT','TRANSFER','INVESTMENT','DRAWING']).notNull(),
	amount: decimal({ precision: 15, scale: 2 }).notNull(),
	entryDate: datetime("entry_date", { mode: 'string'}).notNull(),
	description: varchar({ length: 255 }),
	referenceNumber: varchar("reference_number", { length: 100 }),
	journalId: bigint("journal_id", { mode: "number", unsigned: true }).notNull(),
	contactId: bigint("contact_id", { mode: "number", unsigned: true }),
	createdBy: int("created_by"),
	status: mysqlEnum(['DRAFT','POSTED','CANCELLED']).default('POSTED').notNull(),
	createdAt: timestamp("created_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
},
(table) => [
	index("idx_daybook_date_account").on(table.entryDate, table.financialAccountId),
	primaryKey({ columns: [table.entryId], name: "daybook_entries_entry_id"}),
	unique("uq_daybook_entry_number").on(table.branchId, table.entryNumber),
	check("chk_daybook_amount", sql`(\`amount\` > 0)`),

	foreignKey({ columns: [table.financialAccountId], foreignColumns: [financialAccounts.accountId], name: "fk_daybook_entries_account" }),
	foreignKey({ columns: [table.branchId], foreignColumns: [branches.branchId], name: "fk_daybook_entries_branch" }),
	foreignKey({ columns: [table.contactId], foreignColumns: [contacts.contactId], name: "fk_daybook_entries_contact" }),
	foreignKey({ columns: [table.journalId], foreignColumns: [journalEntries.journalId], name: "fk_daybook_entries_journal" }),
	foreignKey({ columns: [table.createdBy], foreignColumns: [users.id], name: "fk_daybook_entries_user" }),
	foreignKey({ columns: [table.fiscalYearId], foreignColumns: [fiscalYears.fiscalYearId], name: "fk_daybook_entries_year" }),]);

export const discounts = mysqlTable("discounts", {
	discountId: bigint("discount_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	discountName: varchar("discount_name", { length: 150 }).notNull(),
	discountType: mysqlEnum("discount_type", ['PERCENT','FIXED']).notNull(),
	discountValue: decimal("discount_value", { precision: 15, scale: 2 }).notNull(),
	status: tinyint().default(1).notNull(),
	createdAt: timestamp("created_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
},
(table) => [
	primaryKey({ columns: [table.discountId], name: "discounts_discount_id"}),
	check("chk_discount_value", sql`(\`discount_value\` >= 0)`),
]);

export const expenseAttachments = mysqlTable("expense_attachments", {
	attachmentId: bigint("attachment_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	expenseId: bigint("expense_id", { mode: "number", unsigned: true }).notNull(),
	fileName: varchar("file_name", { length: 255 }).notNull(),
	filePath: varchar("file_path", { length: 500 }).notNull(),
	uploadedBy: int("uploaded_by"),
	uploadedAt: timestamp("uploaded_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
},
(table) => [
	primaryKey({ columns: [table.attachmentId], name: "expense_attachments_attachment_id"}),

	foreignKey({ columns: [table.expenseId], foreignColumns: [expenses.expenseId], name: "fk_expense_attachments_expense" }).onDelete("cascade"),
	foreignKey({ columns: [table.uploadedBy], foreignColumns: [users.id], name: "fk_expense_attachments_user" }),]);

export const expenseCategories = mysqlTable("expense_categories", {
	categoryId: bigint("category_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	parentId: bigint("parent_id", { mode: "number", unsigned: true }),
	categoryName: varchar("category_name", { length: 150 }).notNull(),
	description: text(),
	status: tinyint().default(1).notNull(),
	createdAt: timestamp("created_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
	updatedAt: timestamp("updated_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).onUpdateNow().notNull(),
	deletedAt: timestamp("deleted_at", { mode: 'date' }),
},
(table) => [
	index("idx_expense_categories_parent").on(table.parentId),
	foreignKey({
			columns: [table.parentId],
			foreignColumns: [table.categoryId],
			name: "fk_expense_categories_parent"
		}),
	primaryKey({ columns: [table.categoryId], name: "expense_categories_category_id"}),
]);

export const expensePayments = mysqlTable("expense_payments", {
	expensePaymentId: bigint("expense_payment_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	expenseId: bigint("expense_id", { mode: "number", unsigned: true }).notNull(),
	financialAccountId: bigint("financial_account_id", { mode: "number", unsigned: true }).notNull(),
	amount: decimal({ precision: 15, scale: 2 }).notNull(),
	paymentDate: datetime("payment_date", { mode: 'string'}).notNull(),
	paymentMethod: varchar("payment_method", { length: 50 }),
	journalId: bigint("journal_id", { mode: "number", unsigned: true }),
	status: mysqlEnum(['PENDING','COMPLETED','CANCELLED']).default('COMPLETED').notNull(),
},
(table) => [
	primaryKey({ columns: [table.expensePaymentId], name: "expense_payments_expense_payment_id"}),
	check("chk_expense_payment_amount", sql`(\`amount\` > 0)`),

	foreignKey({ columns: [table.financialAccountId], foreignColumns: [financialAccounts.accountId], name: "fk_expense_payments_account" }),
	foreignKey({ columns: [table.expenseId], foreignColumns: [expenses.expenseId], name: "fk_expense_payments_expense" }).onDelete("cascade"),
	foreignKey({ columns: [table.journalId], foreignColumns: [journalEntries.journalId], name: "fk_expense_payments_journal" }),]);

export const expenses = mysqlTable("expenses", {
	expenseId: bigint("expense_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	branchId: bigint("branch_id", { mode: "number", unsigned: true }),
	categoryId: bigint("category_id", { mode: "number", unsigned: true }).notNull(),
	financialAccountId: bigint("financial_account_id", { mode: "number", unsigned: true }),
	payeeContactId: bigint("payee_contact_id", { mode: "number", unsigned: true }),
	expenseNumber: varchar("expense_number", { length: 50 }).notNull(),
	// you can use { mode: 'date' }, if you want to have Date as type for this column
	expenseDate: date("expense_date", { mode: 'string' }).notNull(),
	description: varchar({ length: 255 }),
	subtotal: decimal({ precision: 15, scale: 2 }).default('0.00').notNull(),
	taxAmount: decimal("tax_amount", { precision: 15, scale: 2 }).default('0.00').notNull(),
	totalAmount: decimal("total_amount", { precision: 15, scale: 2 }).notNull(),
	paymentMethod: varchar("payment_method", { length: 50 }),
	referenceNumber: varchar("reference_number", { length: 100 }),
	approvalStatus: mysqlEnum("approval_status", ['DRAFT','PENDING','APPROVED','REJECTED','CANCELLED']).default('PENDING').notNull(),
	expenseStatus: mysqlEnum("expense_status", ['UNPAID','PARTIAL','PAID']).default('UNPAID').notNull(),
	journalId: bigint("journal_id", { mode: "number", unsigned: true }),
	createdBy: int("created_by"),
	approvedBy: int("approved_by"),
	approvedAt: datetime("approved_at", { mode: 'string'}),
	createdAt: timestamp("created_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
	updatedAt: timestamp("updated_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).onUpdateNow().notNull(),
	deletedAt: timestamp("deleted_at", { mode: 'date' }),
},
(table) => [
	index("idx_expenses_category_date").on(table.categoryId, table.expenseDate),
	primaryKey({ columns: [table.expenseId], name: "expenses_expense_id"}),
	unique("uq_expenses_number").on(table.branchId, table.expenseNumber),

	foreignKey({ columns: [table.financialAccountId], foreignColumns: [financialAccounts.accountId], name: "fk_expenses_account" }),
	foreignKey({ columns: [table.approvedBy], foreignColumns: [users.id], name: "fk_expenses_approved_by" }),
	foreignKey({ columns: [table.branchId], foreignColumns: [branches.branchId], name: "fk_expenses_branch" }),
	foreignKey({ columns: [table.categoryId], foreignColumns: [expenseCategories.categoryId], name: "fk_expenses_category" }),
	foreignKey({ columns: [table.createdBy], foreignColumns: [users.id], name: "fk_expenses_created_by" }),
	foreignKey({ columns: [table.journalId], foreignColumns: [journalEntries.journalId], name: "fk_expenses_journal" }),
	foreignKey({ columns: [table.payeeContactId], foreignColumns: [contacts.contactId], name: "fk_expenses_payee" }),]);

export const financialAccounts = mysqlTable("financial_accounts", {
	accountId: bigint("account_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	branchId: bigint("branch_id", { mode: "number", unsigned: true }),
	glAccountId: bigint("gl_account_id", { mode: "number", unsigned: true }).notNull(),
	accountName: varchar("account_name", { length: 200 }).notNull(),
	accountType: mysqlEnum("account_type", ['CASH','BANK','MOBILE_WALLET','CARD','OTHER']).notNull(),
	accountNumber: varchar("account_number", { length: 100 }),
	bankName: varchar("bank_name", { length: 150 }),
	openingBalance: decimal("opening_balance", { precision: 15, scale: 2 }).default('0.00').notNull(),
	currentBalance: decimal("current_balance", { precision: 15, scale: 2 }).default('0.00').notNull(),
	status: tinyint().default(1).notNull(),
	createdAt: timestamp("created_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
	updatedAt: timestamp("updated_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).onUpdateNow().notNull(),
},
(table) => [
	primaryKey({ columns: [table.accountId], name: "financial_accounts_account_id"}),
	unique("uq_financial_accounts_gl").on(table.glAccountId),
	unique("uq_financial_accounts_name").on(table.branchId, table.accountName),

	foreignKey({ columns: [table.branchId], foreignColumns: [branches.branchId], name: "fk_financial_accounts_branch" }),
	foreignKey({ columns: [table.glAccountId], foreignColumns: [chartOfAccounts.accountId], name: "fk_financial_accounts_gl" }),]);

export const fiscalYears = mysqlTable("fiscal_years", {
	fiscalYearId: bigint("fiscal_year_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	branchId: bigint("branch_id", { mode: "number", unsigned: true }),
	yearName: varchar("year_name", { length: 50 }).notNull(),
	// you can use { mode: 'date' }, if you want to have Date as type for this column
	startDate: date("start_date", { mode: 'string' }).notNull(),
	// you can use { mode: 'date' }, if you want to have Date as type for this column
	endDate: date("end_date", { mode: 'string' }).notNull(),
	status: mysqlEnum(['OPEN','CLOSED','LOCKED']).default('OPEN').notNull(),
	createdAt: timestamp("created_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
	updatedAt: timestamp("updated_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).onUpdateNow().notNull(),
},
(table) => [
	primaryKey({ columns: [table.fiscalYearId], name: "fiscal_years_fiscal_year_id"}),
	unique("uq_fiscal_years").on(table.branchId, table.yearName),
	check("chk_fiscal_year_dates", sql`(\`end_date\` >= \`start_date\`)`),

	foreignKey({ columns: [table.branchId], foreignColumns: [branches.branchId], name: "fk_fiscal_years_branch" }),]);

export const goodsReceipts = mysqlTable("goods_receipts", {
	receiptId: bigint("receipt_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	purchaseId: bigint("purchase_id", { mode: "number", unsigned: true }).notNull(),
	purchaseOrderId: bigint("purchase_order_id", { mode: "number", unsigned: true }),
	warehouseId: bigint("warehouse_id", { mode: "number", unsigned: true }).notNull(),
	receiptNumber: varchar("receipt_number", { length: 50 }).notNull(),
	receiptDate: datetime("receipt_date", { mode: 'string'}).notNull(),
	receivedBy: int("received_by"),
	status: mysqlEnum(['DRAFT','RECEIVED','CANCELLED']).default('DRAFT').notNull(),
	createdAt: timestamp("created_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
},
(table) => [
	primaryKey({ columns: [table.receiptId], name: "goods_receipts_receipt_id"}),
	unique("uq_goods_receipt_number").on(table.receiptNumber),

	foreignKey({ columns: [table.purchaseOrderId], foreignColumns: [purchaseOrders.purchaseOrderId], name: "fk_goods_receipts_po" }),
	foreignKey({ columns: [table.purchaseId], foreignColumns: [purchaseInvoices.purchaseId], name: "fk_goods_receipts_purchase" }),
	foreignKey({ columns: [table.receivedBy], foreignColumns: [users.id], name: "fk_goods_receipts_user" }),
	foreignKey({ columns: [table.warehouseId], foreignColumns: [warehouses.warehouseId], name: "fk_goods_receipts_warehouse" }),]);

export const inventoryCategories = mysqlTable("inventory_categories", {
	categoryId: bigint("category_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	parentId: bigint("parent_id", { mode: "number", unsigned: true }),
	categoryName: varchar("category_name", { length: 150 }).notNull(),
	description: text(),
	status: tinyint().default(1).notNull(),
	createdAt: timestamp("created_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
	updatedAt: timestamp("updated_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).onUpdateNow().notNull(),
	deletedAt: timestamp("deleted_at", { mode: 'date' }),
},
(table) => [
	index("idx_inventory_categories_parent").on(table.parentId),
	foreignKey({
			columns: [table.parentId],
			foreignColumns: [table.categoryId],
			name: "fk_inventory_categories_parent"
		}),
	primaryKey({ columns: [table.categoryId], name: "inventory_categories_category_id"}),
]);

export const journalEntries = mysqlTable("journal_entries", {
	journalId: bigint("journal_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	branchId: bigint("branch_id", { mode: "number", unsigned: true }),
	fiscalYearId: bigint("fiscal_year_id", { mode: "number", unsigned: true }),
	accountingPeriodId: bigint("accounting_period_id", { mode: "number", unsigned: true }),
	journalNumber: varchar("journal_number", { length: 50 }).notNull(),
	// you can use { mode: 'date' }, if you want to have Date as type for this column
	journalDate: date("journal_date", { mode: 'string' }).notNull(),
	sourceType: varchar("source_type", { length: 100 }),
	sourceId: bigint("source_id", { mode: "number", unsigned: true }),
	description: varchar({ length: 255 }),
	postingStatus: mysqlEnum("posting_status", ['DRAFT','POSTED','REVERSED']).default('DRAFT').notNull(),
	reversalOfJournalId: bigint("reversal_of_journal_id", { mode: "number", unsigned: true }),
	createdBy: int("created_by"),
	postedAt: datetime("posted_at", { mode: 'string'}),
	createdAt: timestamp("created_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
	updatedAt: timestamp("updated_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).onUpdateNow().notNull(),
},
(table) => [
	index("idx_journal_date_status").on(table.journalDate, table.postingStatus),
	foreignKey({
			columns: [table.reversalOfJournalId],
			foreignColumns: [table.journalId],
			name: "fk_journal_entries_reversal"
		}),
	primaryKey({ columns: [table.journalId], name: "journal_entries_journal_id"}),
	unique("uq_journal_number").on(table.branchId, table.journalNumber),
	unique("uq_journal_reversal").on(table.reversalOfJournalId),
	unique("uq_journal_source").on(table.sourceType, table.sourceId),

	foreignKey({ columns: [table.branchId], foreignColumns: [branches.branchId], name: "fk_journal_entries_branch" }),
	foreignKey({ columns: [table.accountingPeriodId], foreignColumns: [accountingPeriods.periodId], name: "fk_journal_entries_period" }),
	foreignKey({ columns: [table.createdBy], foreignColumns: [users.id], name: "fk_journal_entries_user" }),
	foreignKey({ columns: [table.fiscalYearId], foreignColumns: [fiscalYears.fiscalYearId], name: "fk_journal_entries_year" }),]);

export const journalLines = mysqlTable("journal_lines", {
	journalLineId: bigint("journal_line_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	journalId: bigint("journal_id", { mode: "number", unsigned: true }).notNull(),
	accountId: bigint("account_id", { mode: "number", unsigned: true }).notNull(),
	contactId: bigint("contact_id", { mode: "number", unsigned: true }),
	debit: decimal({ precision: 15, scale: 2 }).default('0.00').notNull(),
	credit: decimal({ precision: 15, scale: 2 }).default('0.00').notNull(),
	description: varchar({ length: 255 }),
},
(table) => [
	index("idx_journal_lines_account").on(table.accountId),
	index("idx_journal_lines_contact").on(table.contactId),
	primaryKey({ columns: [table.journalLineId], name: "journal_lines_journal_line_id"}),
	check("chk_journal_line_values", sql`((\`debit\` >= 0) and (\`credit\` >= 0) and ((\`debit\` <= 0) or (\`credit\` <= 0)))`),

	foreignKey({ columns: [table.accountId], foreignColumns: [chartOfAccounts.accountId], name: "fk_journal_lines_account" }),
	foreignKey({ columns: [table.contactId], foreignColumns: [contacts.contactId], name: "fk_journal_lines_contact" }),
	foreignKey({ columns: [table.journalId], foreignColumns: [journalEntries.journalId], name: "fk_journal_lines_journal" }).onDelete("cascade"),]);

export const notifications = mysqlTable("notifications", {
	notificationId: bigint("notification_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	userId: int("user_id").notNull(),
	title: varchar({ length: 200 }).notNull(),
	message: text().notNull(),
	notificationType: varchar("notification_type", { length: 50 }).notNull(),
	isRead: tinyint("is_read").default(0).notNull(),
	createdAt: timestamp("created_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
},
(table) => [
	index("idx_notifications_user_read").on(table.userId, table.isRead, table.createdAt),
	primaryKey({ columns: [table.notificationId], name: "notifications_notification_id"}),

	foreignKey({ columns: [table.userId], foreignColumns: [users.id], name: "fk_notifications_user" }),]);

export const openingStock = mysqlTable("opening_stock", {
	openingStockId: bigint("opening_stock_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	fiscalYearId: bigint("fiscal_year_id", { mode: "number", unsigned: true }).notNull(),
	warehouseId: bigint("warehouse_id", { mode: "number", unsigned: true }).notNull(),
	productId: bigint("product_id", { mode: "number", unsigned: true }).notNull(),
	variantId: bigint("variant_id", { mode: "number", unsigned: true }),
	quantity: decimal({ precision: 15, scale: 3 }).notNull(),
	unitCost: decimal("unit_cost", { precision: 15, scale: 2 }).notNull(),
	// you can use { mode: 'date' }, if you want to have Date as type for this column
	openingDate: date("opening_date", { mode: 'string' }).notNull(),
	createdBy: int("created_by"),
	createdAt: timestamp("created_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
},
(table) => [
	primaryKey({ columns: [table.openingStockId], name: "opening_stock_opening_stock_id"}),
	unique("uq_opening_stock").on(table.fiscalYearId, table.warehouseId, table.productId, table.variantId),

	foreignKey({ columns: [table.productId], foreignColumns: [products.productId], name: "fk_opening_stock_product" }),
	foreignKey({ columns: [table.createdBy], foreignColumns: [users.id], name: "fk_opening_stock_user" }),
	foreignKey({ columns: [table.variantId], foreignColumns: [productVariants.variantId], name: "fk_opening_stock_variant" }),
	foreignKey({ columns: [table.warehouseId], foreignColumns: [warehouses.warehouseId], name: "fk_opening_stock_warehouse" }),
	foreignKey({ columns: [table.fiscalYearId], foreignColumns: [fiscalYears.fiscalYearId], name: "fk_opening_stock_year" }),]);

export const paymentMethods = mysqlTable("payment_methods", {
	paymentMethodId: bigint("payment_method_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	methodCode: varchar("method_code", { length: 50 }).notNull(),
	methodName: varchar("method_name", { length: 100 }).notNull(),
	affectsCash: tinyint("affects_cash").default(0).notNull(),
	status: tinyint().default(1).notNull(),
},
(table) => [
	primaryKey({ columns: [table.paymentMethodId], name: "payment_methods_payment_method_id"}),
	unique("uq_payment_methods_code").on(table.methodCode),
]);

export const permissions = mysqlTable("permissions", {
	permissionId: bigint("permission_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	permissionName: varchar("permission_name", { length: 150 }).notNull(),
	moduleName: varchar("module_name", { length: 100 }).notNull(),
	actionName: varchar("action_name", { length: 50 }).notNull(),
	description: varchar({ length: 255 }),
},
(table) => [
	primaryKey({ columns: [table.permissionId], name: "permissions_permission_id"}),
	unique("uq_permissions_module_action").on(table.moduleName, table.actionName),
	unique("uq_permissions_name").on(table.permissionName),
]);

export const posSessionTransactions = mysqlTable("pos_session_transactions", {
	transactionId: bigint("transaction_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	sessionId: bigint("session_id", { mode: "number", unsigned: true }).notNull(),
	saleId: bigint("sale_id", { mode: "number", unsigned: true }),
	transactionType: mysqlEnum("transaction_type", ['SALE','REFUND','CASH_IN','CASH_OUT']).notNull(),
	amount: decimal({ precision: 15, scale: 2 }).notNull(),
	transactionDate: datetime("transaction_date", { mode: 'string'}).notNull(),
	notes: text(),
},
(table) => [
	index("idx_pos_transactions_session").on(table.sessionId, table.transactionDate),
	primaryKey({ columns: [table.transactionId], name: "pos_session_transactions_transaction_id"}),

	foreignKey({ columns: [table.saleId], foreignColumns: [sales.saleId], name: "fk_pos_transactions_sale" }),
	foreignKey({ columns: [table.sessionId], foreignColumns: [posSessions.sessionId], name: "fk_pos_transactions_session" }).onDelete("cascade"),]);

export const posSessions = mysqlTable("pos_sessions", {
	sessionId: bigint("session_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	branchId: bigint("branch_id", { mode: "number", unsigned: true }),
	warehouseId: bigint("warehouse_id", { mode: "number", unsigned: true }),
	userId: int("user_id").notNull(),
	openingCash: decimal("opening_cash", { precision: 15, scale: 2 }).default('0.00').notNull(),
	closingCash: decimal("closing_cash", { precision: 15, scale: 2 }),
	expectedCash: decimal("expected_cash", { precision: 15, scale: 2 }),
	actualCash: decimal("actual_cash", { precision: 15, scale: 2 }),
	cashDifference: decimal("cash_difference", { precision: 15, scale: 2 }),
	openedAt: datetime("opened_at", { mode: 'string'}).notNull(),
	closedAt: datetime("closed_at", { mode: 'string'}),
	sessionStatus: mysqlEnum("session_status", ['OPEN','CLOSED','FORCE_CLOSED']).default('OPEN').notNull(),
},
(table) => [
	index("idx_pos_sessions_user_status").on(table.userId, table.sessionStatus),
	primaryKey({ columns: [table.sessionId], name: "pos_sessions_session_id"}),

	foreignKey({ columns: [table.branchId], foreignColumns: [branches.branchId], name: "fk_pos_sessions_branch" }),
	foreignKey({ columns: [table.userId], foreignColumns: [users.id], name: "fk_pos_sessions_user" }),
	foreignKey({ columns: [table.warehouseId], foreignColumns: [warehouses.warehouseId], name: "fk_pos_sessions_warehouse" }),]);

export const productVariants = mysqlTable("product_variants", {
	variantId: bigint("variant_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	productId: bigint("product_id", { mode: "number", unsigned: true }).notNull(),
	variantName: varchar("variant_name", { length: 150 }).notNull(),
	sizeLabel: varchar("size_label", { length: 64 }),
	colorLabel: varchar("color_label", { length: 64 }),
	variantSku: varchar("variant_sku", { length: 100 }).notNull(),
	barcode: varchar({ length: 100 }),
	purchasePrice: decimal("purchase_price", { precision: 15, scale: 2 }).default('0.00').notNull(),
	sellingPrice: decimal("selling_price", { precision: 15, scale: 2 }).default('0.00').notNull(),
	status: tinyint().default(1).notNull(),
	createdAt: timestamp("created_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
	updatedAt: timestamp("updated_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).onUpdateNow().notNull(),
	deletedAt: timestamp("deleted_at", { mode: 'date' }),
},
(table) => [
	primaryKey({ columns: [table.variantId], name: "product_variants_variant_id"}),
	unique("uq_product_variants_barcode").on(table.barcode),
	unique("uq_product_variants_sku").on(table.variantSku),

	foreignKey({ columns: [table.productId], foreignColumns: [products.productId], name: "fk_product_variants_product" }),]);

export const products = mysqlTable("products", {
	productId: bigint("product_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	categoryId: bigint("category_id", { mode: "number", unsigned: true }).notNull(),
	brandId: bigint("brand_id", { mode: "number", unsigned: true }),
	unitId: bigint("unit_id", { mode: "number", unsigned: true }).notNull(),
	sku: varchar({ length: 100 }).notNull(),
	barcode: varchar({ length: 100 }),
	productName: varchar("product_name", { length: 200 }).notNull(),
	description: text(),
	purchasePrice: decimal("purchase_price", { precision: 15, scale: 2 }).default('0.00').notNull(),
	sellingPrice: decimal("selling_price", { precision: 15, scale: 2 }).default('0.00').notNull(),
	wholesalePrice: decimal("wholesale_price", { precision: 15, scale: 2 }).default('0.00').notNull(),
	minimumStock: decimal("minimum_stock", { precision: 15, scale: 3 }).default('0.000').notNull(),
	productImage: varchar("product_image", { length: 255 }),
	isTaxable: tinyint("is_taxable").default(1).notNull(),
	status: tinyint().default(1).notNull(),
	createdAt: timestamp("created_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
	updatedAt: timestamp("updated_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).onUpdateNow().notNull(),
	deletedAt: timestamp("deleted_at", { mode: 'date' }),
},
(table) => [
	index("idx_products_category").on(table.categoryId),
	index("idx_products_name").on(table.productName),
	primaryKey({ columns: [table.productId], name: "products_product_id"}),
	unique("uq_products_barcode").on(table.barcode),
	unique("uq_products_sku").on(table.sku),

	foreignKey({ columns: [table.brandId], foreignColumns: [brands.brandId], name: "fk_products_brand" }),
	foreignKey({ columns: [table.categoryId], foreignColumns: [inventoryCategories.categoryId], name: "fk_products_category" }),
	foreignKey({ columns: [table.unitId], foreignColumns: [units.unitId], name: "fk_products_unit" }),]);

export const purchaseDebitNotes = mysqlTable("purchase_debit_notes", {
	debitNoteId: bigint("debit_note_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	purchaseReturnId: bigint("purchase_return_id", { mode: "number", unsigned: true }).notNull(),
	debitNoteNumber: varchar("debit_note_number", { length: 50 }).notNull(),
	supplierId: bigint("supplier_id", { mode: "number", unsigned: true }).notNull(),
	debitAmount: decimal("debit_amount", { precision: 15, scale: 2 }).notNull(),
	// you can use { mode: 'date' }, if you want to have Date as type for this column
	debitDate: date("debit_date", { mode: 'string' }).notNull(),
	status: mysqlEnum(['ISSUED','APPLIED','CANCELLED']).default('ISSUED').notNull(),
	journalId: bigint("journal_id", { mode: "number", unsigned: true }),
},
(table) => [
	primaryKey({ columns: [table.debitNoteId], name: "purchase_debit_notes_debit_note_id"}),
	unique("uq_purchase_debit_note_number").on(table.debitNoteNumber),

	foreignKey({ columns: [table.journalId], foreignColumns: [journalEntries.journalId], name: "fk_purchase_debit_notes_journal" }),
	foreignKey({ columns: [table.purchaseReturnId], foreignColumns: [purchaseReturns.purchaseReturnId], name: "fk_purchase_debit_notes_return" }),
	foreignKey({ columns: [table.supplierId], foreignColumns: [supplierProfiles.supplierId], name: "fk_purchase_debit_notes_supplier" }),]);

export const purchaseInvoices = mysqlTable("purchase_invoices", {
	purchaseId: bigint("purchase_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	branchId: bigint("branch_id", { mode: "number", unsigned: true }),
	supplierId: bigint("supplier_id", { mode: "number", unsigned: true }).notNull(),
	purchaseOrderId: bigint("purchase_order_id", { mode: "number", unsigned: true }),
	warehouseId: bigint("warehouse_id", { mode: "number", unsigned: true }).notNull(),
	purchaseInvoiceNumber: varchar("purchase_invoice_number", { length: 50 }).notNull(),
	purchaseDate: datetime("purchase_date", { mode: 'string'}).notNull(),
	subtotal: decimal({ precision: 15, scale: 2 }).default('0.00').notNull(),
	discountAmount: decimal("discount_amount", { precision: 15, scale: 2 }).default('0.00').notNull(),
	taxAmount: decimal("tax_amount", { precision: 15, scale: 2 }).default('0.00').notNull(),
	grandTotal: decimal("grand_total", { precision: 15, scale: 2 }).default('0.00').notNull(),
	paidAmount: decimal("paid_amount", { precision: 15, scale: 2 }).default('0.00').notNull(),
	dueAmount: decimal("due_amount", { precision: 15, scale: 2 }).default('0.00').notNull(),
	paymentStatus: mysqlEnum("payment_status", ['UNPAID','PARTIAL','PAID','REFUNDED']).default('UNPAID').notNull(),
	purchaseStatus: mysqlEnum("purchase_status", ['DRAFT','FINALIZED','CANCELLED','RETURNED']).default('DRAFT').notNull(),
	journalId: bigint("journal_id", { mode: "number", unsigned: true }),
	createdBy: int("created_by"),
	createdAt: timestamp("created_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
	updatedAt: timestamp("updated_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).onUpdateNow().notNull(),
	deletedAt: timestamp("deleted_at", { mode: 'date' }),
},
(table) => [
	primaryKey({ columns: [table.purchaseId], name: "purchase_invoices_purchase_id"}),
	unique("uq_purchase_invoices_number").on(table.branchId, table.supplierId, table.purchaseInvoiceNumber),

	foreignKey({ columns: [table.branchId], foreignColumns: [branches.branchId], name: "fk_purchase_invoices_branch" }),
	foreignKey({ columns: [table.journalId], foreignColumns: [journalEntries.journalId], name: "fk_purchase_invoices_journal" }),
	foreignKey({ columns: [table.purchaseOrderId], foreignColumns: [purchaseOrders.purchaseOrderId], name: "fk_purchase_invoices_po" }),
	foreignKey({ columns: [table.supplierId], foreignColumns: [supplierProfiles.supplierId], name: "fk_purchase_invoices_supplier" }),
	foreignKey({ columns: [table.createdBy], foreignColumns: [users.id], name: "fk_purchase_invoices_user" }),
	foreignKey({ columns: [table.warehouseId], foreignColumns: [warehouses.warehouseId], name: "fk_purchase_invoices_warehouse" }),]);

export const purchaseItems = mysqlTable("purchase_items", {
	purchaseItemId: bigint("purchase_item_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	purchaseId: bigint("purchase_id", { mode: "number", unsigned: true }).notNull(),
	productId: bigint("product_id", { mode: "number", unsigned: true }).notNull(),
	variantId: bigint("variant_id", { mode: "number", unsigned: true }),
	unitId: bigint("unit_id", { mode: "number", unsigned: true }),
	unitQuantity: decimal("unit_quantity", { precision: 15, scale: 3 }),
	conversionFactor: decimal("conversion_factor", { precision: 15, scale: 3 }).default('1.000').notNull(),
	quantity: decimal({ precision: 15, scale: 3 }).notNull(),
	unitCost: decimal("unit_cost", { precision: 15, scale: 2 }).notNull(),
	discount: decimal({ precision: 15, scale: 2 }).default('0.00').notNull(),
	taxAmount: decimal("tax_amount", { precision: 15, scale: 2 }).default('0.00').notNull(),
	lineTotal: decimal("line_total", { precision: 15, scale: 2 }).notNull(),
},
(table) => [
	index("idx_purchase_items_purchase").on(table.purchaseId),
	primaryKey({ columns: [table.purchaseItemId], name: "purchase_items_purchase_item_id"}),
	check("chk_purchase_item_quantity", sql`(\`quantity\` > 0)`),

	foreignKey({ columns: [table.productId], foreignColumns: [products.productId], name: "fk_purchase_items_product" }),
	foreignKey({ columns: [table.purchaseId], foreignColumns: [purchaseInvoices.purchaseId], name: "fk_purchase_items_purchase" }).onDelete("cascade"),
	foreignKey({ columns: [table.unitId], foreignColumns: [units.unitId], name: "fk_purchase_items_unit" }),
	foreignKey({ columns: [table.variantId], foreignColumns: [productVariants.variantId], name: "fk_purchase_items_variant" }),]);

export const goodsReceiptItems = mysqlTable("goods_receipt_items", {
	receiptItemId: bigint("receipt_item_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	receiptId: bigint("receipt_id", { mode: "number", unsigned: true }).notNull(),
	purchaseItemId: bigint("purchase_item_id", { mode: "number", unsigned: true }).notNull(),
	productId: bigint("product_id", { mode: "number", unsigned: true }).notNull(),
	variantId: bigint("variant_id", { mode: "number", unsigned: true }),
	quantityReceived: decimal("quantity_received", { precision: 15, scale: 3 }).notNull(),
	unitCost: decimal("unit_cost", { precision: 15, scale: 2 }).notNull(),
},
(table) => [
	index("idx_goods_receipt_items_purchase_item").on(table.purchaseItemId),
	primaryKey({ columns: [table.receiptItemId], name: "goods_receipt_items_receipt_item_id"}),
	unique("uq_goods_receipt_item").on(table.receiptId, table.purchaseItemId),
	check("chk_goods_receipt_item_quantity", sql`(\`quantity_received\` > 0)`),

	foreignKey({ columns: [table.productId], foreignColumns: [products.productId], name: "fk_goods_receipt_items_product" }),
	foreignKey({ columns: [table.purchaseItemId], foreignColumns: [purchaseItems.purchaseItemId], name: "fk_goods_receipt_items_purchase_item" }),
	foreignKey({ columns: [table.receiptId], foreignColumns: [goodsReceipts.receiptId], name: "fk_goods_receipt_items_receipt" }).onDelete("cascade"),
	foreignKey({ columns: [table.variantId], foreignColumns: [productVariants.variantId], name: "fk_goods_receipt_items_variant" }),]);

export const purchaseOrderItems = mysqlTable("purchase_order_items", {
	poItemId: bigint("po_item_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	purchaseOrderId: bigint("purchase_order_id", { mode: "number", unsigned: true }).notNull(),
	productId: bigint("product_id", { mode: "number", unsigned: true }).notNull(),
	variantId: bigint("variant_id", { mode: "number", unsigned: true }),
	quantity: decimal({ precision: 15, scale: 3 }).notNull(),
	unitCost: decimal("unit_cost", { precision: 15, scale: 2 }).notNull(),
	discount: decimal({ precision: 15, scale: 2 }).default('0.00').notNull(),
	taxAmount: decimal("tax_amount", { precision: 15, scale: 2 }).default('0.00').notNull(),
	lineTotal: decimal("line_total", { precision: 15, scale: 2 }).notNull(),
},
(table) => [
	primaryKey({ columns: [table.poItemId], name: "purchase_order_items_po_item_id"}),
	check("chk_po_item_quantity", sql`(\`quantity\` > 0)`),

	foreignKey({ columns: [table.purchaseOrderId], foreignColumns: [purchaseOrders.purchaseOrderId], name: "fk_purchase_order_items_po" }).onDelete("cascade"),
	foreignKey({ columns: [table.productId], foreignColumns: [products.productId], name: "fk_purchase_order_items_product" }),
	foreignKey({ columns: [table.variantId], foreignColumns: [productVariants.variantId], name: "fk_purchase_order_items_variant" }),]);

export const purchaseOrders = mysqlTable("purchase_orders", {
	purchaseOrderId: bigint("purchase_order_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	branchId: bigint("branch_id", { mode: "number", unsigned: true }),
	supplierId: bigint("supplier_id", { mode: "number", unsigned: true }).notNull(),
	warehouseId: bigint("warehouse_id", { mode: "number", unsigned: true }).notNull(),
	poNumber: varchar("po_number", { length: 50 }).notNull(),
	// you can use { mode: 'date' }, if you want to have Date as type for this column
	orderDate: date("order_date", { mode: 'string' }).notNull(),
	// you can use { mode: 'date' }, if you want to have Date as type for this column
	expectedDate: date("expected_date", { mode: 'string' }),
	subtotal: decimal({ precision: 15, scale: 2 }).default('0.00').notNull(),
	discountAmount: decimal("discount_amount", { precision: 15, scale: 2 }).default('0.00').notNull(),
	taxAmount: decimal("tax_amount", { precision: 15, scale: 2 }).default('0.00').notNull(),
	totalAmount: decimal("total_amount", { precision: 15, scale: 2 }).default('0.00').notNull(),
	orderStatus: mysqlEnum("order_status", ['DRAFT','APPROVED','PARTIAL','RECEIVED','CANCELLED','CLOSED']).default('DRAFT').notNull(),
	createdBy: int("created_by"),
	createdAt: timestamp("created_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
	updatedAt: timestamp("updated_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).onUpdateNow().notNull(),
},
(table) => [
	primaryKey({ columns: [table.purchaseOrderId], name: "purchase_orders_purchase_order_id"}),
	unique("uq_purchase_orders_number").on(table.branchId, table.poNumber),

	foreignKey({ columns: [table.branchId], foreignColumns: [branches.branchId], name: "fk_purchase_orders_branch" }),
	foreignKey({ columns: [table.supplierId], foreignColumns: [supplierProfiles.supplierId], name: "fk_purchase_orders_supplier" }),
	foreignKey({ columns: [table.createdBy], foreignColumns: [users.id], name: "fk_purchase_orders_user" }),
	foreignKey({ columns: [table.warehouseId], foreignColumns: [warehouses.warehouseId], name: "fk_purchase_orders_warehouse" }),]);

export const purchasePayments = mysqlTable("purchase_payments", {
	paymentId: bigint("payment_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	purchaseId: bigint("purchase_id", { mode: "number", unsigned: true }).notNull(),
	financialAccountId: bigint("financial_account_id", { mode: "number", unsigned: true }),
	paymentMethodId: bigint("payment_method_id", { mode: "number", unsigned: true }),
	amount: decimal({ precision: 15, scale: 2 }).notNull(),
	paymentMethod: varchar("payment_method", { length: 50 }),
	paymentDate: datetime("payment_date", { mode: 'string'}).notNull(),
	referenceNumber: varchar("reference_number", { length: 100 }),
	status: mysqlEnum(['PENDING','COMPLETED','CANCELLED','REFUNDED']).default('COMPLETED').notNull(),
	paidBy: int("paid_by"),
	journalId: bigint("journal_id", { mode: "number", unsigned: true }),
	createdAt: timestamp("created_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
},
(table) => [
	index("idx_purchase_payments_purchase_date").on(table.purchaseId, table.paymentDate),
	primaryKey({ columns: [table.paymentId], name: "purchase_payments_payment_id"}),
	check("chk_purchase_payment_amount", sql`(\`amount\` > 0)`),

	foreignKey({ columns: [table.financialAccountId], foreignColumns: [financialAccounts.accountId], name: "fk_purchase_payments_account" }),
	foreignKey({ columns: [table.journalId], foreignColumns: [journalEntries.journalId], name: "fk_purchase_payments_journal" }),
	foreignKey({ columns: [table.paymentMethodId], foreignColumns: [paymentMethods.paymentMethodId], name: "fk_purchase_payments_method" }),
	foreignKey({ columns: [table.purchaseId], foreignColumns: [purchaseInvoices.purchaseId], name: "fk_purchase_payments_purchase" }).onDelete("cascade"),
	foreignKey({ columns: [table.paidBy], foreignColumns: [users.id], name: "fk_purchase_payments_user" }),]);

export const purchaseRefunds = mysqlTable("purchase_refunds", {
	refundId: bigint("refund_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	purchaseReturnId: bigint("purchase_return_id", { mode: "number", unsigned: true }).notNull(),
	financialAccountId: bigint("financial_account_id", { mode: "number", unsigned: true }),
	amount: decimal({ precision: 15, scale: 2 }).notNull(),
	refundMethod: varchar("refund_method", { length: 50 }).notNull(),
	refundDate: datetime("refund_date", { mode: 'string'}).notNull(),
	referenceNumber: varchar("reference_number", { length: 100 }),
	status: mysqlEnum(['PENDING','COMPLETED','CANCELLED']).default('COMPLETED').notNull(),
	journalId: bigint("journal_id", { mode: "number", unsigned: true }),
},
(table) => [
	primaryKey({ columns: [table.refundId], name: "purchase_refunds_refund_id"}),

	foreignKey({ columns: [table.financialAccountId], foreignColumns: [financialAccounts.accountId], name: "fk_purchase_refunds_account" }),
	foreignKey({ columns: [table.journalId], foreignColumns: [journalEntries.journalId], name: "fk_purchase_refunds_journal" }),
	foreignKey({ columns: [table.purchaseReturnId], foreignColumns: [purchaseReturns.purchaseReturnId], name: "fk_purchase_refunds_return" }),]);

export const purchaseReturnItems = mysqlTable("purchase_return_items", {
	returnItemId: bigint("return_item_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	purchaseReturnId: bigint("purchase_return_id", { mode: "number", unsigned: true }).notNull(),
	purchaseItemId: bigint("purchase_item_id", { mode: "number", unsigned: true }).notNull(),
	productId: bigint("product_id", { mode: "number", unsigned: true }).notNull(),
	variantId: bigint("variant_id", { mode: "number", unsigned: true }),
	quantity: decimal({ precision: 15, scale: 3 }).notNull(),
	unitCost: decimal("unit_cost", { precision: 15, scale: 2 }).notNull(),
	lineTotal: decimal("line_total", { precision: 15, scale: 2 }).notNull(),
},
(table) => [
	primaryKey({ columns: [table.returnItemId], name: "purchase_return_items_return_item_id"}),
	check("chk_purchase_return_quantity", sql`(\`quantity\` > 0)`),

	foreignKey({ columns: [table.productId], foreignColumns: [products.productId], name: "fk_purchase_return_items_product" }),
	foreignKey({ columns: [table.purchaseItemId], foreignColumns: [purchaseItems.purchaseItemId], name: "fk_purchase_return_items_purchase_item" }),
	foreignKey({ columns: [table.purchaseReturnId], foreignColumns: [purchaseReturns.purchaseReturnId], name: "fk_purchase_return_items_return" }).onDelete("cascade"),
	foreignKey({ columns: [table.variantId], foreignColumns: [productVariants.variantId], name: "fk_purchase_return_items_variant" }),]);

export const purchaseReturns = mysqlTable("purchase_returns", {
	purchaseReturnId: bigint("purchase_return_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	branchId: bigint("branch_id", { mode: "number", unsigned: true }),
	purchaseId: bigint("purchase_id", { mode: "number", unsigned: true }).notNull(),
	supplierId: bigint("supplier_id", { mode: "number", unsigned: true }).notNull(),
	returnNumber: varchar("return_number", { length: 50 }).notNull(),
	returnDate: datetime("return_date", { mode: 'string'}).notNull(),
	reason: varchar({ length: 255 }),
	totalAmount: decimal("total_amount", { precision: 15, scale: 2 }).default('0.00').notNull(),
	returnStatus: mysqlEnum("return_status", ['DRAFT','APPROVED','COMPLETED','CANCELLED']).default('DRAFT').notNull(),
	journalId: bigint("journal_id", { mode: "number", unsigned: true }),
	createdBy: int("created_by"),
	createdAt: timestamp("created_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
},
(table) => [
	primaryKey({ columns: [table.purchaseReturnId], name: "purchase_returns_purchase_return_id"}),
	unique("uq_purchase_returns_number").on(table.branchId, table.returnNumber),

	foreignKey({ columns: [table.branchId], foreignColumns: [branches.branchId], name: "fk_purchase_returns_branch" }),
	foreignKey({ columns: [table.journalId], foreignColumns: [journalEntries.journalId], name: "fk_purchase_returns_journal" }),
	foreignKey({ columns: [table.purchaseId], foreignColumns: [purchaseInvoices.purchaseId], name: "fk_purchase_returns_purchase" }),
	foreignKey({ columns: [table.supplierId], foreignColumns: [supplierProfiles.supplierId], name: "fk_purchase_returns_supplier" }),
	foreignKey({ columns: [table.createdBy], foreignColumns: [users.id], name: "fk_purchase_returns_user" }),]);

export const recurringExpenses = mysqlTable("recurring_expenses", {
	recurringId: bigint("recurring_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	branchId: bigint("branch_id", { mode: "number", unsigned: true }),
	categoryId: bigint("category_id", { mode: "number", unsigned: true }).notNull(),
	financialAccountId: bigint("financial_account_id", { mode: "number", unsigned: true }),
	expenseTitle: varchar("expense_title", { length: 200 }).notNull(),
	amount: decimal({ precision: 15, scale: 2 }).notNull(),
	frequency: mysqlEnum(['DAILY','WEEKLY','MONTHLY','QUARTERLY','YEARLY']).notNull(),
	// you can use { mode: 'date' }, if you want to have Date as type for this column
	startDate: date("start_date", { mode: 'string' }).notNull(),
	// you can use { mode: 'date' }, if you want to have Date as type for this column
	endDate: date("end_date", { mode: 'string' }),
	// you can use { mode: 'date' }, if you want to have Date as type for this column
	nextDueDate: date("next_due_date", { mode: 'string' }).notNull(),
	status: mysqlEnum(['ACTIVE','PAUSED','COMPLETED','CANCELLED']).default('ACTIVE').notNull(),
	createdBy: int("created_by"),
},
(table) => [
	primaryKey({ columns: [table.recurringId], name: "recurring_expenses_recurring_id"}),

	foreignKey({ columns: [table.financialAccountId], foreignColumns: [financialAccounts.accountId], name: "fk_recurring_expenses_account" }),
	foreignKey({ columns: [table.branchId], foreignColumns: [branches.branchId], name: "fk_recurring_expenses_branch" }),
	foreignKey({ columns: [table.categoryId], foreignColumns: [expenseCategories.categoryId], name: "fk_recurring_expenses_category" }),
	foreignKey({ columns: [table.createdBy], foreignColumns: [users.id], name: "fk_recurring_expenses_user" }),]);

export const rolePermissions = mysqlTable("role_permissions", {
	rolePermissionId: bigint("role_permission_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	roleId: bigint("role_id", { mode: "number", unsigned: true }).notNull(),
	permissionId: bigint("permission_id", { mode: "number", unsigned: true }).notNull(),
},
(table) => [
	primaryKey({ columns: [table.rolePermissionId], name: "role_permissions_role_permission_id"}),
	unique("uq_role_permissions").on(table.roleId, table.permissionId),

	foreignKey({ columns: [table.permissionId], foreignColumns: [permissions.permissionId], name: "fk_role_permissions_permission" }),
	foreignKey({ columns: [table.roleId], foreignColumns: [roles.roleId], name: "fk_role_permissions_role" }),]);

export const roles = mysqlTable("roles", {
	roleId: bigint("role_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	roleName: varchar("role_name", { length: 100 }).notNull(),
	description: varchar({ length: 255 }),
	status: tinyint().default(1).notNull(),
	createdAt: timestamp("created_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
	updatedAt: timestamp("updated_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).onUpdateNow().notNull(),
	deletedAt: timestamp("deleted_at", { mode: 'date' }),
},
(table) => [
	primaryKey({ columns: [table.roleId], name: "roles_role_id"}),
	unique("uq_roles_name").on(table.roleName),
]);

export const saleDiscounts = mysqlTable("sale_discounts", {
	saleDiscountId: bigint("sale_discount_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	saleId: bigint("sale_id", { mode: "number", unsigned: true }).notNull(),
	saleItemId: bigint("sale_item_id", { mode: "number", unsigned: true }),
	discountId: bigint("discount_id", { mode: "number", unsigned: true }).notNull(),
	discountAmount: decimal("discount_amount", { precision: 15, scale: 2 }).notNull(),
},
(table) => [
	primaryKey({ columns: [table.saleDiscountId], name: "sale_discounts_sale_discount_id"}),

	foreignKey({ columns: [table.discountId], foreignColumns: [discounts.discountId], name: "fk_sale_discounts_discount" }),
	foreignKey({ columns: [table.saleItemId], foreignColumns: [saleItems.saleItemId], name: "fk_sale_discounts_item" }).onDelete("cascade"),
	foreignKey({ columns: [table.saleId], foreignColumns: [sales.saleId], name: "fk_sale_discounts_sale" }).onDelete("cascade"),]);

export const saleItems = mysqlTable("sale_items", {
	saleItemId: bigint("sale_item_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	saleId: bigint("sale_id", { mode: "number", unsigned: true }).notNull(),
	productId: bigint("product_id", { mode: "number", unsigned: true }).notNull(),
	variantId: bigint("variant_id", { mode: "number", unsigned: true }),
	unitId: bigint("unit_id", { mode: "number", unsigned: true }),
	unitQuantity: decimal("unit_quantity", { precision: 15, scale: 3 }),
	conversionFactor: decimal("conversion_factor", { precision: 15, scale: 3 }).default('1.000').notNull(),
	quantity: decimal({ precision: 15, scale: 3 }).notNull(),
	unitPrice: decimal("unit_price", { precision: 15, scale: 2 }).notNull(),
	discount: decimal({ precision: 15, scale: 2 }).default('0.00').notNull(),
	taxAmount: decimal("tax_amount", { precision: 15, scale: 2 }).default('0.00').notNull(),
	lineTotal: decimal("line_total", { precision: 15, scale: 2 }).notNull(),
	costPriceSnapshot: decimal("cost_price_snapshot", { precision: 15, scale: 2 }).default('0.00').notNull(),
},
(table) => [
	index("idx_sale_items_sale").on(table.saleId),
	primaryKey({ columns: [table.saleItemId], name: "sale_items_sale_item_id"}),
	check("chk_sale_item_quantity", sql`(\`quantity\` > 0)`),

	foreignKey({ columns: [table.productId], foreignColumns: [products.productId], name: "fk_sale_items_product" }),
	foreignKey({ columns: [table.saleId], foreignColumns: [sales.saleId], name: "fk_sale_items_sale" }).onDelete("cascade"),
	foreignKey({ columns: [table.unitId], foreignColumns: [units.unitId], name: "fk_sale_items_unit" }),
	foreignKey({ columns: [table.variantId], foreignColumns: [productVariants.variantId], name: "fk_sale_items_variant" }),]);

export const salePayments = mysqlTable("sale_payments", {
	paymentId: bigint("payment_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	saleId: bigint("sale_id", { mode: "number", unsigned: true }).notNull(),
	financialAccountId: bigint("financial_account_id", { mode: "number", unsigned: true }),
	paymentMethodId: bigint("payment_method_id", { mode: "number", unsigned: true }),
	amount: decimal({ precision: 15, scale: 2 }).notNull(),
	paymentDate: datetime("payment_date", { mode: 'string'}).notNull(),
	referenceNumber: varchar("reference_number", { length: 100 }),
	receivedBy: int("received_by"),
	status: mysqlEnum(['PENDING','COMPLETED','CANCELLED','REFUNDED']).default('COMPLETED').notNull(),
	journalId: bigint("journal_id", { mode: "number", unsigned: true }),
	createdAt: timestamp("created_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
},
(table) => [
	index("idx_sale_payments_sale_date").on(table.saleId, table.paymentDate),
	primaryKey({ columns: [table.paymentId], name: "sale_payments_payment_id"}),
	check("chk_sale_payment_amount", sql`(\`amount\` > 0)`),

	foreignKey({ columns: [table.financialAccountId], foreignColumns: [financialAccounts.accountId], name: "fk_sale_payments_account" }),
	foreignKey({ columns: [table.journalId], foreignColumns: [journalEntries.journalId], name: "fk_sale_payments_journal" }),
	foreignKey({ columns: [table.paymentMethodId], foreignColumns: [paymentMethods.paymentMethodId], name: "fk_sale_payments_method" }),
	foreignKey({ columns: [table.saleId], foreignColumns: [sales.saleId], name: "fk_sale_payments_sale" }).onDelete("cascade"),
	foreignKey({ columns: [table.receivedBy], foreignColumns: [users.id], name: "fk_sale_payments_user" }),]);

export const sales = mysqlTable("sales", {
	saleId: bigint("sale_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	branchId: bigint("branch_id", { mode: "number", unsigned: true }),
	warehouseId: bigint("warehouse_id", { mode: "number", unsigned: true }).notNull(),
	customerId: bigint("customer_id", { mode: "number", unsigned: true }),
	invoiceNumber: varchar("invoice_number", { length: 50 }).notNull(),
	saleDate: datetime("sale_date", { mode: 'string'}).notNull(),
	subtotal: decimal({ precision: 15, scale: 2 }).default('0.00').notNull(),
	discountAmount: decimal("discount_amount", { precision: 15, scale: 2 }).default('0.00').notNull(),
	taxAmount: decimal("tax_amount", { precision: 15, scale: 2 }).default('0.00').notNull(),
	grandTotal: decimal("grand_total", { precision: 15, scale: 2 }).default('0.00').notNull(),
	paidAmount: decimal("paid_amount", { precision: 15, scale: 2 }).default('0.00').notNull(),
	dueAmount: decimal("due_amount", { precision: 15, scale: 2 }).default('0.00').notNull(),
	paymentStatus: mysqlEnum("payment_status", ['UNPAID','PARTIAL','PAID','REFUNDED']).default('UNPAID').notNull(),
	saleStatus: mysqlEnum("sale_status", ['DRAFT','FINALIZED','CANCELLED','RETURNED']).default('DRAFT').notNull(),
	journalId: bigint("journal_id", { mode: "number", unsigned: true }),
	createdBy: int("created_by"),
	notes: text(),
	createdAt: timestamp("created_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
	updatedAt: timestamp("updated_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).onUpdateNow().notNull(),
	deletedAt: timestamp("deleted_at", { mode: 'date' }),
},
(table) => [
	index("idx_sales_customer_date").on(table.customerId, table.saleDate),
	index("idx_sales_status").on(table.saleStatus, table.saleDate),
	primaryKey({ columns: [table.saleId], name: "sales_sale_id"}),
	unique("uq_sales_invoice").on(table.branchId, table.invoiceNumber),

	foreignKey({ columns: [table.branchId], foreignColumns: [branches.branchId], name: "fk_sales_branch" }),
	foreignKey({ columns: [table.customerId], foreignColumns: [customerProfiles.customerId], name: "fk_sales_customer" }),
	foreignKey({ columns: [table.journalId], foreignColumns: [journalEntries.journalId], name: "fk_sales_journal" }),
	foreignKey({ columns: [table.createdBy], foreignColumns: [users.id], name: "fk_sales_user" }),
	foreignKey({ columns: [table.warehouseId], foreignColumns: [warehouses.warehouseId], name: "fk_sales_warehouse" }),]);

export const salesCreditNotes = mysqlTable("sales_credit_notes", {
	creditNoteId: bigint("credit_note_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	branchId: bigint("branch_id", { mode: "number", unsigned: true }),
	customerId: bigint("customer_id", { mode: "number", unsigned: true }).notNull(),
	salesReturnId: bigint("sales_return_id", { mode: "number", unsigned: true }),
	creditNoteNumber: varchar("credit_note_number", { length: 50 }).notNull(),
	creditAmount: decimal("credit_amount", { precision: 15, scale: 2 }).notNull(),
	// you can use { mode: 'date' }, if you want to have Date as type for this column
	creditDate: date("credit_date", { mode: 'string' }).notNull(),
	status: mysqlEnum(['ISSUED','APPLIED','CANCELLED']).default('ISSUED').notNull(),
	journalId: bigint("journal_id", { mode: "number", unsigned: true }),
	createdBy: int("created_by"),
},
(table) => [
	primaryKey({ columns: [table.creditNoteId], name: "sales_credit_notes_credit_note_id"}),
	unique("uq_sales_credit_note_number").on(table.branchId, table.creditNoteNumber),

	foreignKey({ columns: [table.branchId], foreignColumns: [branches.branchId], name: "fk_sales_credit_notes_branch" }),
	foreignKey({ columns: [table.customerId], foreignColumns: [customerProfiles.customerId], name: "fk_sales_credit_notes_customer" }),
	foreignKey({ columns: [table.journalId], foreignColumns: [journalEntries.journalId], name: "fk_sales_credit_notes_journal" }),
	foreignKey({ columns: [table.salesReturnId], foreignColumns: [salesReturns.returnId], name: "fk_sales_credit_notes_return" }),
	foreignKey({ columns: [table.createdBy], foreignColumns: [users.id], name: "fk_sales_credit_notes_user" }),]);

export const salesRefunds = mysqlTable("sales_refunds", {
	refundId: bigint("refund_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	returnId: bigint("return_id", { mode: "number", unsigned: true }).notNull(),
	financialAccountId: bigint("financial_account_id", { mode: "number", unsigned: true }),
	refundAmount: decimal("refund_amount", { precision: 15, scale: 2 }).notNull(),
	refundMethod: varchar("refund_method", { length: 50 }).notNull(),
	refundDate: datetime("refund_date", { mode: 'string'}).notNull(),
	referenceNumber: varchar("reference_number", { length: 100 }),
	status: mysqlEnum(['PENDING','COMPLETED','CANCELLED']).default('COMPLETED').notNull(),
	journalId: bigint("journal_id", { mode: "number", unsigned: true }),
},
(table) => [
	primaryKey({ columns: [table.refundId], name: "sales_refunds_refund_id"}),
	check("chk_sales_refund_amount", sql`(\`refund_amount\` > 0)`),

	foreignKey({ columns: [table.financialAccountId], foreignColumns: [financialAccounts.accountId], name: "fk_sales_refunds_account" }),
	foreignKey({ columns: [table.journalId], foreignColumns: [journalEntries.journalId], name: "fk_sales_refunds_journal" }),
	foreignKey({ columns: [table.returnId], foreignColumns: [salesReturns.returnId], name: "fk_sales_refunds_return" }),]);

export const salesReturnItems = mysqlTable("sales_return_items", {
	returnItemId: bigint("return_item_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	returnId: bigint("return_id", { mode: "number", unsigned: true }).notNull(),
	saleItemId: bigint("sale_item_id", { mode: "number", unsigned: true }).notNull(),
	productId: bigint("product_id", { mode: "number", unsigned: true }).notNull(),
	variantId: bigint("variant_id", { mode: "number", unsigned: true }),
	quantity: decimal({ precision: 15, scale: 3 }).notNull(),
	refundPrice: decimal("refund_price", { precision: 15, scale: 2 }).notNull(),
	restockStatus: mysqlEnum("restock_status", ['PENDING','RESTOCKED','REJECTED']).default('PENDING').notNull(),
},
(table) => [
	primaryKey({ columns: [table.returnItemId], name: "sales_return_items_return_item_id"}),
	check("chk_sales_return_quantity", sql`(\`quantity\` > 0)`),

	foreignKey({ columns: [table.productId], foreignColumns: [products.productId], name: "fk_sales_return_items_product" }),
	foreignKey({ columns: [table.returnId], foreignColumns: [salesReturns.returnId], name: "fk_sales_return_items_return" }).onDelete("cascade"),
	foreignKey({ columns: [table.saleItemId], foreignColumns: [saleItems.saleItemId], name: "fk_sales_return_items_sale_item" }),
	foreignKey({ columns: [table.variantId], foreignColumns: [productVariants.variantId], name: "fk_sales_return_items_variant" }),]);

export const salesReturns = mysqlTable("sales_returns", {
	returnId: bigint("return_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	branchId: bigint("branch_id", { mode: "number", unsigned: true }),
	saleId: bigint("sale_id", { mode: "number", unsigned: true }).notNull(),
	customerId: bigint("customer_id", { mode: "number", unsigned: true }),
	returnNumber: varchar("return_number", { length: 50 }).notNull(),
	returnDate: datetime("return_date", { mode: 'string'}).notNull(),
	returnReason: varchar("return_reason", { length: 255 }),
	refundAmount: decimal("refund_amount", { precision: 15, scale: 2 }).default('0.00').notNull(),
	returnStatus: mysqlEnum("return_status", ['DRAFT','APPROVED','COMPLETED','CANCELLED']).default('DRAFT').notNull(),
	journalId: bigint("journal_id", { mode: "number", unsigned: true }),
	createdBy: int("created_by"),
	createdAt: timestamp("created_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
},
(table) => [
	primaryKey({ columns: [table.returnId], name: "sales_returns_return_id"}),
	unique("uq_sales_return_number").on(table.branchId, table.returnNumber),

	foreignKey({ columns: [table.branchId], foreignColumns: [branches.branchId], name: "fk_sales_returns_branch" }),
	foreignKey({ columns: [table.customerId], foreignColumns: [customerProfiles.customerId], name: "fk_sales_returns_customer" }),
	foreignKey({ columns: [table.journalId], foreignColumns: [journalEntries.journalId], name: "fk_sales_returns_journal" }),
	foreignKey({ columns: [table.saleId], foreignColumns: [sales.saleId], name: "fk_sales_returns_sale" }),
	foreignKey({ columns: [table.createdBy], foreignColumns: [users.id], name: "fk_sales_returns_user" }),]);

export const stockAdjustmentItems = mysqlTable("stock_adjustment_items", {
	adjustmentItemId: bigint("adjustment_item_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	adjustmentId: bigint("adjustment_id", { mode: "number", unsigned: true }).notNull(),
	productId: bigint("product_id", { mode: "number", unsigned: true }).notNull(),
	variantId: bigint("variant_id", { mode: "number", unsigned: true }),
	systemQuantity: decimal("system_quantity", { precision: 15, scale: 3 }).notNull(),
	actualQuantity: decimal("actual_quantity", { precision: 15, scale: 3 }).notNull(),
	differenceQuantity: decimal("difference_quantity", { precision: 15, scale: 3 }).notNull(),
	unitCost: decimal("unit_cost", { precision: 15, scale: 2 }).notNull(),
},
(table) => [
	index("idx_stock_adjustment_items_adjustment").on(table.adjustmentId),
	primaryKey({ columns: [table.adjustmentItemId], name: "stock_adjustment_items_adjustment_item_id"}),

	foreignKey({ columns: [table.adjustmentId], foreignColumns: [stockAdjustments.adjustmentId], name: "fk_stock_adjustment_items_adjustment" }).onDelete("cascade"),
	foreignKey({ columns: [table.productId], foreignColumns: [products.productId], name: "fk_stock_adjustment_items_product" }),
	foreignKey({ columns: [table.variantId], foreignColumns: [productVariants.variantId], name: "fk_stock_adjustment_items_variant" }),]);

export const stockAdjustments = mysqlTable("stock_adjustments", {
	adjustmentId: bigint("adjustment_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	branchId: bigint("branch_id", { mode: "number", unsigned: true }),
	adjustmentNumber: varchar("adjustment_number", { length: 50 }).notNull(),
	warehouseId: bigint("warehouse_id", { mode: "number", unsigned: true }).notNull(),
	adjustmentDate: datetime("adjustment_date", { mode: 'string'}).notNull(),
	adjustmentReason: varchar("adjustment_reason", { length: 255 }).notNull(),
	status: mysqlEnum(['DRAFT','POSTED','CANCELLED']).default('DRAFT').notNull(),
	createdBy: int("created_by"),
	createdAt: timestamp("created_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
	updatedAt: timestamp("updated_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).onUpdateNow().notNull(),
},
(table) => [
	primaryKey({ columns: [table.adjustmentId], name: "stock_adjustments_adjustment_id"}),
	unique("uq_stock_adjustment_number").on(table.branchId, table.adjustmentNumber),

	foreignKey({ columns: [table.branchId], foreignColumns: [branches.branchId], name: "fk_stock_adjustments_branch" }),
	foreignKey({ columns: [table.createdBy], foreignColumns: [users.id], name: "fk_stock_adjustments_user" }),
	foreignKey({ columns: [table.warehouseId], foreignColumns: [warehouses.warehouseId], name: "fk_stock_adjustments_warehouse" }),]);

export const stockBalances = mysqlTable("stock_balances", {
	stockId: bigint("stock_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	branchId: bigint("branch_id", { mode: "number", unsigned: true }),
	warehouseId: bigint("warehouse_id", { mode: "number", unsigned: true }).notNull(),
	productId: bigint("product_id", { mode: "number", unsigned: true }).notNull(),
	variantId: bigint("variant_id", { mode: "number", unsigned: true }),
	quantityOnHand: decimal("quantity_on_hand", { precision: 15, scale: 3 }).default('0.000').notNull(),
	updatedAt: timestamp("updated_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).onUpdateNow().notNull(),
},
(table) => [
	index("idx_stock_balances_product").on(table.productId),
	primaryKey({ columns: [table.stockId], name: "stock_balances_stock_id"}),
	unique("uq_stock_product_warehouse_variant").on(table.warehouseId, table.productId, table.variantId),

	foreignKey({ columns: [table.branchId], foreignColumns: [branches.branchId], name: "fk_stock_balances_branch" }),
	foreignKey({ columns: [table.productId], foreignColumns: [products.productId], name: "fk_stock_balances_product" }),
	foreignKey({ columns: [table.variantId], foreignColumns: [productVariants.variantId], name: "fk_stock_balances_variant" }),
	foreignKey({ columns: [table.warehouseId], foreignColumns: [warehouses.warehouseId], name: "fk_stock_balances_warehouse" }),]);

export const stockMovements = mysqlTable("stock_movements", {
	movementId: bigint("movement_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	branchId: bigint("branch_id", { mode: "number", unsigned: true }),
	warehouseId: bigint("warehouse_id", { mode: "number", unsigned: true }).notNull(),
	productId: bigint("product_id", { mode: "number", unsigned: true }).notNull(),
	variantId: bigint("variant_id", { mode: "number", unsigned: true }),
	movementType: mysqlEnum("movement_type", ['IN','OUT','TRANSFER','ADJUSTMENT','RETURN','REVERSAL']).notNull(),
	quantity: decimal({ precision: 15, scale: 3 }).notNull(),
	unitCost: decimal("unit_cost", { precision: 15, scale: 2 }).default('0.00').notNull(),
	referenceType: varchar("reference_type", { length: 100 }).notNull(),
	referenceId: bigint("reference_id", { mode: "number", unsigned: true }).notNull(),
	movementDate: datetime("movement_date", { mode: 'string'}).notNull(),
	createdBy: int("created_by"),
	notes: text(),
	createdAt: timestamp("created_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
},
(table) => [
	index("idx_stock_movements_product_date").on(table.productId, table.movementDate),
	index("idx_stock_movements_reference").on(table.referenceType, table.referenceId),
	index("idx_stock_movements_warehouse_date").on(table.warehouseId, table.movementDate),
	primaryKey({ columns: [table.movementId], name: "stock_movements_movement_id"}),
	check("chk_stock_movement_quantity", sql`(\`quantity\` > 0)`),

	foreignKey({ columns: [table.branchId], foreignColumns: [branches.branchId], name: "fk_stock_movements_branch" }),
	foreignKey({ columns: [table.productId], foreignColumns: [products.productId], name: "fk_stock_movements_product" }),
	foreignKey({ columns: [table.createdBy], foreignColumns: [users.id], name: "fk_stock_movements_user" }),
	foreignKey({ columns: [table.variantId], foreignColumns: [productVariants.variantId], name: "fk_stock_movements_variant" }),
	foreignKey({ columns: [table.warehouseId], foreignColumns: [warehouses.warehouseId], name: "fk_stock_movements_warehouse" }),]);

export const stockTransferItems = mysqlTable("stock_transfer_items", {
	transferItemId: bigint("transfer_item_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	transferId: bigint("transfer_id", { mode: "number", unsigned: true }).notNull(),
	productId: bigint("product_id", { mode: "number", unsigned: true }).notNull(),
	variantId: bigint("variant_id", { mode: "number", unsigned: true }),
	quantity: decimal({ precision: 15, scale: 3 }).notNull(),
},
(table) => [
	index("idx_stock_transfer_items_transfer").on(table.transferId),
	primaryKey({ columns: [table.transferItemId], name: "stock_transfer_items_transfer_item_id"}),
	check("chk_stock_transfer_quantity", sql`(\`quantity\` > 0)`),

	foreignKey({ columns: [table.productId], foreignColumns: [products.productId], name: "fk_stock_transfer_items_product" }),
	foreignKey({ columns: [table.transferId], foreignColumns: [stockTransfers.transferId], name: "fk_stock_transfer_items_transfer" }).onDelete("cascade"),
	foreignKey({ columns: [table.variantId], foreignColumns: [productVariants.variantId], name: "fk_stock_transfer_items_variant" }),]);

export const stockTransfers = mysqlTable("stock_transfers", {
	transferId: bigint("transfer_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	branchId: bigint("branch_id", { mode: "number", unsigned: true }),
	transferNumber: varchar("transfer_number", { length: 50 }).notNull(),
	sourceWarehouseId: bigint("source_warehouse_id", { mode: "number", unsigned: true }).notNull(),
	destinationWarehouseId: bigint("destination_warehouse_id", { mode: "number", unsigned: true }).notNull(),
	transferDate: datetime("transfer_date", { mode: 'string'}).notNull(),
	status: mysqlEnum(['DRAFT','IN_TRANSIT','COMPLETED','CANCELLED']).default('DRAFT').notNull(),
	createdBy: int("created_by"),
	notes: text(),
	createdAt: timestamp("created_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
	updatedAt: timestamp("updated_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).onUpdateNow().notNull(),
},
(table) => [
	primaryKey({ columns: [table.transferId], name: "stock_transfers_transfer_id"}),
	unique("uq_stock_transfer_number").on(table.branchId, table.transferNumber),
	check("chk_stock_transfer_warehouses", sql`(\`source_warehouse_id\` <> \`destination_warehouse_id\`)`),

	foreignKey({ columns: [table.branchId], foreignColumns: [branches.branchId], name: "fk_stock_transfers_branch" }),
	foreignKey({ columns: [table.destinationWarehouseId], foreignColumns: [warehouses.warehouseId], name: "fk_stock_transfers_destination" }),
	foreignKey({ columns: [table.sourceWarehouseId], foreignColumns: [warehouses.warehouseId], name: "fk_stock_transfers_source" }),
	foreignKey({ columns: [table.createdBy], foreignColumns: [users.id], name: "fk_stock_transfers_user" }),]);

export const supplierProfiles = mysqlTable("supplier_profiles", {
	supplierId: bigint("supplier_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	contactId: bigint("contact_id", { mode: "number", unsigned: true }).notNull(),
	paymentTerms: varchar("payment_terms", { length: 100 }),
	supplierCategory: varchar("supplier_category", { length: 100 }),
	notes: text(),
},
(table) => [
	primaryKey({ columns: [table.supplierId], name: "supplier_profiles_supplier_id"}),
	unique("uq_supplier_profiles_contact").on(table.contactId),

	foreignKey({ columns: [table.contactId], foreignColumns: [contacts.contactId], name: "fk_supplier_profiles_contact" }),]);

export const taxRates = mysqlTable("tax_rates", {
	taxId: bigint("tax_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	taxName: varchar("tax_name", { length: 100 }).notNull(),
	taxPercentage: decimal("tax_percentage", { precision: 7, scale: 3 }).notNull(),
	taxType: mysqlEnum("tax_type", ['SALES','PURCHASE','BOTH']).default('BOTH').notNull(),
	status: tinyint().default(1).notNull(),
	createdAt: timestamp("created_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
	updatedAt: timestamp("updated_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).onUpdateNow().notNull(),
},
(table) => [
	primaryKey({ columns: [table.taxId], name: "tax_rates_tax_id"}),
	unique("uq_tax_rates_name").on(table.taxName),
	check("chk_tax_percentage", sql`(\`tax_percentage\` >= 0)`),
]);

export const units = mysqlTable("units", {
	unitId: bigint("unit_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	unitName: varchar("unit_name", { length: 100 }).notNull(),
	unitSymbol: varchar("unit_symbol", { length: 20 }).notNull(),
	status: tinyint().default(1).notNull(),
},
(table) => [
	primaryKey({ columns: [table.unitId], name: "units_unit_id"}),
	unique("uq_units_name").on(table.unitName),
]);

export const unitConversions = mysqlTable("unit_conversions", {
	conversionId: bigint("conversion_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	productId: bigint("product_id", { mode: "number", unsigned: true }),
	fromUnitId: bigint("from_unit_id", { mode: "number", unsigned: true }).notNull(),
	toUnitId: bigint("to_unit_id", { mode: "number", unsigned: true }).notNull(),
	conversionFactor: decimal("conversion_factor", { precision: 15, scale: 3 }).notNull(),
	status: tinyint().default(1).notNull(),
	createdAt: timestamp("created_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
},
(table) => [
	index("idx_unit_conversions_lookup").on(table.productId, table.fromUnitId, table.toUnitId, table.status),
	primaryKey({ columns: [table.conversionId], name: "unit_conversions_conversion_id"}),
	check("chk_unit_conversion_units", sql`(\`from_unit_id\` <> \`to_unit_id\`)`),
	check("chk_unit_conversion_factor", sql`(\`conversion_factor\` > 0)`),

	foreignKey({ columns: [table.productId], foreignColumns: [products.productId], name: "fk_unit_conversions_product" }).onDelete("cascade"),
	foreignKey({ columns: [table.fromUnitId], foreignColumns: [units.unitId], name: "fk_unit_conversions_from" }),
	foreignKey({ columns: [table.toUnitId], foreignColumns: [units.unitId], name: "fk_unit_conversions_to" }),]);

export const userPermissions = mysqlTable("user_permissions", {
	userPermissionId: bigint("user_permission_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	userId: int("user_id").notNull(),
	permissionId: bigint("permission_id", { mode: "number", unsigned: true }).notNull(),
	branchId: bigint("branch_id", { mode: "number", unsigned: true }),
	isAllowed: tinyint("is_allowed").default(1).notNull(),
},
(table) => [
	primaryKey({ columns: [table.userPermissionId], name: "user_permissions_user_permission_id"}),
	unique("uq_user_permissions_scope").on(table.userId, table.permissionId, table.branchId),

	foreignKey({ columns: [table.branchId], foreignColumns: [branches.branchId], name: "fk_user_permissions_branch" }),
	foreignKey({ columns: [table.permissionId], foreignColumns: [permissions.permissionId], name: "fk_user_permissions_permission" }),
	foreignKey({ columns: [table.userId], foreignColumns: [users.id], name: "fk_user_permissions_user" }),]);

export const userRoles = mysqlTable("user_roles", {
	userRoleId: bigint("user_role_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	userId: int("user_id").notNull(),
	roleId: bigint("role_id", { mode: "number", unsigned: true }).notNull(),
	branchId: bigint("branch_id", { mode: "number", unsigned: true }),
},
(table) => [
	primaryKey({ columns: [table.userRoleId], name: "user_roles_user_role_id"}),
	unique("uq_user_roles_scope").on(table.userId, table.roleId, table.branchId),

	foreignKey({ columns: [table.branchId], foreignColumns: [branches.branchId], name: "fk_user_roles_branch" }),
	foreignKey({ columns: [table.roleId], foreignColumns: [roles.roleId], name: "fk_user_roles_role" }),
	foreignKey({ columns: [table.userId], foreignColumns: [users.id], name: "fk_user_roles_user" }),]);

export const users = mysqlTable("users", {
	id: int().autoincrement().notNull(),
	openId: varchar({ length: 64 }).notNull(),
	name: text(),
	email: varchar({ length: 320 }),
	emailVerifiedAt: datetime("email_verified_at", { mode: 'date'}),
	loginMethod: varchar({ length: 64 }),
	teamRole: varchar({ length: 64 }),
	role: mysqlEnum(['user','admin']).default('user').notNull(),
	authPasswordHash: varchar("auth_password_hash", { length: 255 }),
	failedLoginAttempts: int("failed_login_attempts").default(0).notNull(),
	lockedUntil: datetime("locked_until", { mode: 'date'}),
	isActive: tinyint("is_active").default(1).notNull(),
	authSessionVersion: int("auth_session_version", { unsigned: true }).default(0).notNull(),
	createdAt: timestamp({ mode: 'date' }).default(sql`(now())`).notNull(),
	updatedAt: timestamp({ mode: 'date' }).default(sql`(now())`).onUpdateNow().notNull(),
	lastSignedIn: timestamp({ mode: 'date' }).default(sql`(now())`).notNull(),
},
(table) => [
	primaryKey({ columns: [table.id], name: "users_id"}),
	unique("users_openId_unique").on(table.openId),
	unique("uq_users_email").on(table.email),
]);

export const authActionTokens = mysqlTable("auth_action_tokens", {
	authActionTokenId: bigint("auth_action_token_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	userId: int("user_id").notNull(),
	purpose: mysqlEnum(['EMAIL_VERIFICATION','PASSWORD_RESET']).notNull(),
	tokenHash: varchar("token_hash", { length: 64 }).notNull(),
	expiresAt: datetime("expires_at", { mode: 'date'}).notNull(),
	usedAt: datetime("used_at", { mode: 'date'}),
	createdAt: timestamp("created_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
},
(table) => [
	primaryKey({ columns: [table.authActionTokenId], name: "auth_action_tokens_auth_action_token_id"}),
	unique("uq_auth_action_tokens_hash").on(table.tokenHash),
	index("idx_auth_action_tokens_user_purpose_date").on(table.userId, table.purpose, table.createdAt),
	foreignKey({ columns: [table.userId], foreignColumns: [users.id], name: "fk_auth_action_tokens_user" }).onDelete("cascade"),
]);

export const warehouses = mysqlTable("warehouses", {
	warehouseId: bigint("warehouse_id", { mode: "number", unsigned: true }).autoincrement().notNull(),
	branchId: bigint("branch_id", { mode: "number", unsigned: true }),
	warehouseCode: varchar("warehouse_code", { length: 50 }).notNull(),
	warehouseName: varchar("warehouse_name", { length: 200 }).notNull(),
	address: text(),
	contactNumber: varchar("contact_number", { length: 30 }),
	status: tinyint().default(1).notNull(),
	createdAt: timestamp("created_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
	updatedAt: timestamp("updated_at", { mode: 'date' }).default(sql`(CURRENT_TIMESTAMP)`).onUpdateNow().notNull(),
	deletedAt: timestamp("deleted_at", { mode: 'date' }),
},
(table) => [
	primaryKey({ columns: [table.warehouseId], name: "warehouses_warehouse_id"}),
	unique("uq_warehouses_code").on(table.branchId, table.warehouseCode),

	foreignKey({ columns: [table.branchId], foreignColumns: [branches.branchId], name: "fk_warehouses_branch" }),]);
export const contactLedger = mysqlView("contact_ledger", {
	contactId: bigint("contact_id", { mode: "number", unsigned: true }),
	// you can use { mode: 'date' }, if you want to have Date as type for this column
	transactionDate: date("transaction_date", { mode: 'string' }).notNull(),
	referenceNumber: varchar("reference_number", { length: 50 }).notNull(),
	debitAmount: decimal("debit_amount", { precision: 37, scale: 2 }),
	creditAmount: decimal("credit_amount", { precision: 37, scale: 2 }),
}).algorithm("undefined").sqlSecurity("definer").as(sql`select \`jl\`.\`contact_id\` AS \`contact_id\`,\`je\`.\`journal_date\` AS \`transaction_date\`,\`je\`.\`journal_number\` AS \`reference_number\`,sum(\`jl\`.\`debit\`) AS \`debit_amount\`,sum(\`jl\`.\`credit\`) AS \`credit_amount\` from (\`sims\`.\`journal_lines\` \`jl\` join \`sims\`.\`journal_entries\` \`je\` on((\`je\`.\`journal_id\` = \`jl\`.\`journal_id\`))) where ((\`je\`.\`posting_status\` = 'POSTED') and (\`jl\`.\`contact_id\` is not null)) group by \`jl\`.\`contact_id\`,\`je\`.\`journal_date\`,\`je\`.\`journal_number\``);

export const daybookReport = mysqlView("daybook_report", {
	journalId: bigint("journal_id", { mode: "number", unsigned: true }).notNull(),
	branchId: bigint("branch_id", { mode: "number", unsigned: true }),
	// you can use { mode: 'date' }, if you want to have Date as type for this column
	transactionDate: date("transaction_date", { mode: 'string' }).notNull(),
	referenceNumber: varchar("reference_number", { length: 50 }).notNull(),
	sourceType: varchar("source_type", { length: 100 }),
	sourceId: bigint("source_id", { mode: "number", unsigned: true }),
	description: varchar({ length: 255 }),
	financialAccountId: bigint("financial_account_id", { mode: "number", unsigned: true }).notNull(),
	accountName: varchar("account_name", { length: 200 }).notNull(),
	debit: decimal({ precision: 15, scale: 2 }).default('0.00').notNull(),
	credit: decimal({ precision: 15, scale: 2 }).default('0.00').notNull(),
}).algorithm("undefined").sqlSecurity("definer").as(sql`select \`je\`.\`journal_id\` AS \`journal_id\`,\`je\`.\`branch_id\` AS \`branch_id\`,\`je\`.\`journal_date\` AS \`transaction_date\`,\`je\`.\`journal_number\` AS \`reference_number\`,\`je\`.\`source_type\` AS \`source_type\`,\`je\`.\`source_id\` AS \`source_id\`,\`je\`.\`description\` AS \`description\`,\`fa\`.\`account_id\` AS \`financial_account_id\`,\`fa\`.\`account_name\` AS \`account_name\`,\`jl\`.\`debit\` AS \`debit\`,\`jl\`.\`credit\` AS \`credit\` from (((\`sims\`.\`journal_entries\` \`je\` join \`sims\`.\`journal_lines\` \`jl\` on((\`jl\`.\`journal_id\` = \`je\`.\`journal_id\`))) join \`sims\`.\`chart_of_accounts\` \`coa\` on((\`coa\`.\`account_id\` = \`jl\`.\`account_id\`))) join \`sims\`.\`financial_accounts\` \`fa\` on((\`fa\`.\`gl_account_id\` = \`coa\`.\`account_id\`))) where (\`je\`.\`posting_status\` = 'POSTED')`);

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;