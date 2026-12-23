import { relations } from "drizzle-orm/relations";
import { accountGroups, branches, accountTransfers, financialAccounts, journalEntries, users, fiscalYears, accountingPeriods, auditLogs, journalLines, bankReconciliationItems, bankReconciliations, cashRegisterSessions, chartOfAccounts, companySettings, contacts, contactAddresses, customerProfiles, databaseBackups, daybookEntries, expenses, expenseAttachments, expenseCategories, expensePayments, purchaseOrders, goodsReceiptItems, goodsReceipts, purchaseInvoices, warehouses, inventoryCategories, notifications, products, openingStock, productVariants, sales, posSessionTransactions, posSessions, brands, units, purchaseDebitNotes, purchaseReturns, supplierProfiles, purchaseItems, purchaseOrderItems, purchasePayments, paymentMethods, purchaseRefunds, purchaseReturnItems, recurringExpenses, permissions, rolePermissions, roles, discounts, saleDiscounts, saleItems, salePayments, salesCreditNotes, salesReturns, salesRefunds, salesReturnItems, stockAdjustments, stockAdjustmentItems, stockBalances, stockMovements, stockTransferItems, stockTransfers, userPermissions, userRoles } from "./schema";

export const accountGroupsRelations = relations(accountGroups, ({one, many}) => ({
	accountGroup: one(accountGroups, {
		fields: [accountGroups.parentId],
		references: [accountGroups.accountGroupId],
		relationName: "accountGroups_parentId_accountGroups_accountGroupId"
	}),
	accountGroups: many(accountGroups, {
		relationName: "accountGroups_parentId_accountGroups_accountGroupId"
	}),
	chartOfAccounts: many(chartOfAccounts),
}));

export const accountTransfersRelations = relations(accountTransfers, ({one}) => ({
	branch: one(branches, {
		fields: [accountTransfers.branchId],
		references: [branches.branchId]
	}),
	financialAccount_fromAccountId: one(financialAccounts, {
		fields: [accountTransfers.fromAccountId],
		references: [financialAccounts.accountId],
		relationName: "accountTransfers_fromAccountId_financialAccounts_accountId"
	}),
	journalEntry: one(journalEntries, {
		fields: [accountTransfers.journalId],
		references: [journalEntries.journalId]
	}),
	financialAccount_toAccountId: one(financialAccounts, {
		fields: [accountTransfers.toAccountId],
		references: [financialAccounts.accountId],
		relationName: "accountTransfers_toAccountId_financialAccounts_accountId"
	}),
	user: one(users, {
		fields: [accountTransfers.createdBy],
		references: [users.id]
	}),
}));

export const branchesRelations = relations(branches, ({many}) => ({
	accountTransfers: many(accountTransfers),
	auditLogs: many(auditLogs),
	cashRegisterSessions: many(cashRegisterSessions),
	chartOfAccounts: many(chartOfAccounts),
	companySettings: many(companySettings),
	contacts: many(contacts),
	daybookEntries: many(daybookEntries),
	expenses: many(expenses),
	financialAccounts: many(financialAccounts),
	fiscalYears: many(fiscalYears),
	journalEntries: many(journalEntries),
	posSessions: many(posSessions),
	purchaseInvoices: many(purchaseInvoices),
	purchaseOrders: many(purchaseOrders),
	purchaseReturns: many(purchaseReturns),
	recurringExpenses: many(recurringExpenses),
	sales: many(sales),
	salesCreditNotes: many(salesCreditNotes),
	salesReturns: many(salesReturns),
	stockAdjustments: many(stockAdjustments),
	stockBalances: many(stockBalances),
	stockMovements: many(stockMovements),
	stockTransfers: many(stockTransfers),
	userPermissions: many(userPermissions),
	userRoles: many(userRoles),
	warehouses: many(warehouses),
}));

export const financialAccountsRelations = relations(financialAccounts, ({one, many}) => ({
	accountTransfers_fromAccountId: many(accountTransfers, {
		relationName: "accountTransfers_fromAccountId_financialAccounts_accountId"
	}),
	accountTransfers_toAccountId: many(accountTransfers, {
		relationName: "accountTransfers_toAccountId_financialAccounts_accountId"
	}),
	bankReconciliations: many(bankReconciliations),
	cashRegisterSessions: many(cashRegisterSessions),
	daybookEntries: many(daybookEntries),
	expensePayments: many(expensePayments),
	expenses: many(expenses),
	branch: one(branches, {
		fields: [financialAccounts.branchId],
		references: [branches.branchId]
	}),
	chartOfAccount: one(chartOfAccounts, {
		fields: [financialAccounts.glAccountId],
		references: [chartOfAccounts.accountId]
	}),
	purchasePayments: many(purchasePayments),
	purchaseRefunds: many(purchaseRefunds),
	recurringExpenses: many(recurringExpenses),
	salePayments: many(salePayments),
	salesRefunds: many(salesRefunds),
}));

export const journalEntriesRelations = relations(journalEntries, ({one, many}) => ({
	accountTransfers: many(accountTransfers),
	daybookEntries: many(daybookEntries),
	expensePayments: many(expensePayments),
	expenses: many(expenses),
	branch: one(branches, {
		fields: [journalEntries.branchId],
		references: [branches.branchId]
	}),
	accountingPeriod: one(accountingPeriods, {
		fields: [journalEntries.accountingPeriodId],
		references: [accountingPeriods.periodId]
	}),
	journalEntry: one(journalEntries, {
		fields: [journalEntries.reversalOfJournalId],
		references: [journalEntries.journalId],
		relationName: "journalEntries_reversalOfJournalId_journalEntries_journalId"
	}),
	journalEntries: many(journalEntries, {
		relationName: "journalEntries_reversalOfJournalId_journalEntries_journalId"
	}),
	user: one(users, {
		fields: [journalEntries.createdBy],
		references: [users.id]
	}),
	fiscalYear: one(fiscalYears, {
		fields: [journalEntries.fiscalYearId],
		references: [fiscalYears.fiscalYearId]
	}),
	journalLines: many(journalLines),
	purchaseDebitNotes: many(purchaseDebitNotes),
	purchaseInvoices: many(purchaseInvoices),
	purchasePayments: many(purchasePayments),
	purchaseRefunds: many(purchaseRefunds),
	purchaseReturns: many(purchaseReturns),
	salePayments: many(salePayments),
	sales: many(sales),
	salesCreditNotes: many(salesCreditNotes),
	salesRefunds: many(salesRefunds),
	salesReturns: many(salesReturns),
}));

export const usersRelations = relations(users, ({many}) => ({
	accountTransfers: many(accountTransfers),
	auditLogs: many(auditLogs),
	bankReconciliations: many(bankReconciliations),
	cashRegisterSessions: many(cashRegisterSessions),
	companySettings: many(companySettings),
	databaseBackups: many(databaseBackups),
	daybookEntries: many(daybookEntries),
	expenseAttachments: many(expenseAttachments),
	expenses_approvedBy: many(expenses, {
		relationName: "expenses_approvedBy_users_id"
	}),
	expenses_createdBy: many(expenses, {
		relationName: "expenses_createdBy_users_id"
	}),
	goodsReceipts: many(goodsReceipts),
	journalEntries: many(journalEntries),
	notifications: many(notifications),
	openingStocks: many(openingStock),
	posSessions: many(posSessions),
	purchaseInvoices: many(purchaseInvoices),
	purchaseOrders: many(purchaseOrders),
	purchasePayments: many(purchasePayments),
	purchaseReturns: many(purchaseReturns),
	recurringExpenses: many(recurringExpenses),
	salePayments: many(salePayments),
	sales: many(sales),
	salesCreditNotes: many(salesCreditNotes),
	salesReturns: many(salesReturns),
	stockAdjustments: many(stockAdjustments),
	stockMovements: many(stockMovements),
	stockTransfers: many(stockTransfers),
	userPermissions: many(userPermissions),
	userRoles: many(userRoles),
}));

export const accountingPeriodsRelations = relations(accountingPeriods, ({one, many}) => ({
	fiscalYear: one(fiscalYears, {
		fields: [accountingPeriods.fiscalYearId],
		references: [fiscalYears.fiscalYearId]
	}),
	journalEntries: many(journalEntries),
}));

export const fiscalYearsRelations = relations(fiscalYears, ({one, many}) => ({
	accountingPeriods: many(accountingPeriods),
	daybookEntries: many(daybookEntries),
	branch: one(branches, {
		fields: [fiscalYears.branchId],
		references: [branches.branchId]
	}),
	journalEntries: many(journalEntries),
	openingStocks: many(openingStock),
}));

export const auditLogsRelations = relations(auditLogs, ({one}) => ({
	branch: one(branches, {
		fields: [auditLogs.branchId],
		references: [branches.branchId]
	}),
	user: one(users, {
		fields: [auditLogs.userId],
		references: [users.id]
	}),
}));

export const bankReconciliationItemsRelations = relations(bankReconciliationItems, ({one}) => ({
	journalLine: one(journalLines, {
		fields: [bankReconciliationItems.journalLineId],
		references: [journalLines.journalLineId]
	}),
	bankReconciliation: one(bankReconciliations, {
		fields: [bankReconciliationItems.reconciliationId],
		references: [bankReconciliations.reconciliationId]
	}),
}));

export const journalLinesRelations = relations(journalLines, ({one, many}) => ({
	bankReconciliationItems: many(bankReconciliationItems),
	chartOfAccount: one(chartOfAccounts, {
		fields: [journalLines.accountId],
		references: [chartOfAccounts.accountId]
	}),
	contact: one(contacts, {
		fields: [journalLines.contactId],
		references: [contacts.contactId]
	}),
	journalEntry: one(journalEntries, {
		fields: [journalLines.journalId],
		references: [journalEntries.journalId]
	}),
}));

export const bankReconciliationsRelations = relations(bankReconciliations, ({one, many}) => ({
	bankReconciliationItems: many(bankReconciliationItems),
	financialAccount: one(financialAccounts, {
		fields: [bankReconciliations.financialAccountId],
		references: [financialAccounts.accountId]
	}),
	user: one(users, {
		fields: [bankReconciliations.createdBy],
		references: [users.id]
	}),
}));

export const cashRegisterSessionsRelations = relations(cashRegisterSessions, ({one}) => ({
	financialAccount: one(financialAccounts, {
		fields: [cashRegisterSessions.financialAccountId],
		references: [financialAccounts.accountId]
	}),
	branch: one(branches, {
		fields: [cashRegisterSessions.branchId],
		references: [branches.branchId]
	}),
	user: one(users, {
		fields: [cashRegisterSessions.userId],
		references: [users.id]
	}),
}));

export const chartOfAccountsRelations = relations(chartOfAccounts, ({one, many}) => ({
	branch: one(branches, {
		fields: [chartOfAccounts.branchId],
		references: [branches.branchId]
	}),
	accountGroup: one(accountGroups, {
		fields: [chartOfAccounts.accountGroupId],
		references: [accountGroups.accountGroupId]
	}),
	chartOfAccount: one(chartOfAccounts, {
		fields: [chartOfAccounts.parentAccountId],
		references: [chartOfAccounts.accountId],
		relationName: "chartOfAccounts_parentAccountId_chartOfAccounts_accountId"
	}),
	chartOfAccounts: many(chartOfAccounts, {
		relationName: "chartOfAccounts_parentAccountId_chartOfAccounts_accountId"
	}),
	financialAccounts: many(financialAccounts),
	journalLines: many(journalLines),
}));

export const companySettingsRelations = relations(companySettings, ({one}) => ({
	branch: one(branches, {
		fields: [companySettings.branchId],
		references: [branches.branchId]
	}),
	user: one(users, {
		fields: [companySettings.updatedBy],
		references: [users.id]
	}),
}));

export const contactAddressesRelations = relations(contactAddresses, ({one}) => ({
	contact: one(contacts, {
		fields: [contactAddresses.contactId],
		references: [contacts.contactId]
	}),
}));

export const contactsRelations = relations(contacts, ({one, many}) => ({
	contactAddresses: many(contactAddresses),
	branch: one(branches, {
		fields: [contacts.branchId],
		references: [branches.branchId]
	}),
	customerProfiles: many(customerProfiles),
	daybookEntries: many(daybookEntries),
	expenses: many(expenses),
	journalLines: many(journalLines),
	supplierProfiles: many(supplierProfiles),
}));

export const customerProfilesRelations = relations(customerProfiles, ({one, many}) => ({
	contact: one(contacts, {
		fields: [customerProfiles.contactId],
		references: [contacts.contactId]
	}),
	sales: many(sales),
	salesCreditNotes: many(salesCreditNotes),
	salesReturns: many(salesReturns),
}));

export const databaseBackupsRelations = relations(databaseBackups, ({one}) => ({
	user: one(users, {
		fields: [databaseBackups.createdBy],
		references: [users.id]
	}),
}));

export const daybookEntriesRelations = relations(daybookEntries, ({one}) => ({
	financialAccount: one(financialAccounts, {
		fields: [daybookEntries.financialAccountId],
		references: [financialAccounts.accountId]
	}),
	branch: one(branches, {
		fields: [daybookEntries.branchId],
		references: [branches.branchId]
	}),
	contact: one(contacts, {
		fields: [daybookEntries.contactId],
		references: [contacts.contactId]
	}),
	journalEntry: one(journalEntries, {
		fields: [daybookEntries.journalId],
		references: [journalEntries.journalId]
	}),
	user: one(users, {
		fields: [daybookEntries.createdBy],
		references: [users.id]
	}),
	fiscalYear: one(fiscalYears, {
		fields: [daybookEntries.fiscalYearId],
		references: [fiscalYears.fiscalYearId]
	}),
}));

export const expenseAttachmentsRelations = relations(expenseAttachments, ({one}) => ({
	expense: one(expenses, {
		fields: [expenseAttachments.expenseId],
		references: [expenses.expenseId]
	}),
	user: one(users, {
		fields: [expenseAttachments.uploadedBy],
		references: [users.id]
	}),
}));

export const expensesRelations = relations(expenses, ({one, many}) => ({
	expenseAttachments: many(expenseAttachments),
	expensePayments: many(expensePayments),
	financialAccount: one(financialAccounts, {
		fields: [expenses.financialAccountId],
		references: [financialAccounts.accountId]
	}),
	user_approvedBy: one(users, {
		fields: [expenses.approvedBy],
		references: [users.id],
		relationName: "expenses_approvedBy_users_id"
	}),
	branch: one(branches, {
		fields: [expenses.branchId],
		references: [branches.branchId]
	}),
	expenseCategory: one(expenseCategories, {
		fields: [expenses.categoryId],
		references: [expenseCategories.categoryId]
	}),
	user_createdBy: one(users, {
		fields: [expenses.createdBy],
		references: [users.id],
		relationName: "expenses_createdBy_users_id"
	}),
	journalEntry: one(journalEntries, {
		fields: [expenses.journalId],
		references: [journalEntries.journalId]
	}),
	contact: one(contacts, {
		fields: [expenses.payeeContactId],
		references: [contacts.contactId]
	}),
}));

export const expenseCategoriesRelations = relations(expenseCategories, ({one, many}) => ({
	expenseCategory: one(expenseCategories, {
		fields: [expenseCategories.parentId],
		references: [expenseCategories.categoryId],
		relationName: "expenseCategories_parentId_expenseCategories_categoryId"
	}),
	expenseCategories: many(expenseCategories, {
		relationName: "expenseCategories_parentId_expenseCategories_categoryId"
	}),
	expenses: many(expenses),
	recurringExpenses: many(recurringExpenses),
}));

export const expensePaymentsRelations = relations(expensePayments, ({one}) => ({
	financialAccount: one(financialAccounts, {
		fields: [expensePayments.financialAccountId],
		references: [financialAccounts.accountId]
	}),
	expense: one(expenses, {
		fields: [expensePayments.expenseId],
		references: [expenses.expenseId]
	}),
	journalEntry: one(journalEntries, {
		fields: [expensePayments.journalId],
		references: [journalEntries.journalId]
	}),
}));

export const goodsReceiptsRelations = relations(goodsReceipts, ({one, many}) => ({
	goodsReceiptItems: many(goodsReceiptItems),
	purchaseOrder: one(purchaseOrders, {
		fields: [goodsReceipts.purchaseOrderId],
		references: [purchaseOrders.purchaseOrderId]
	}),
	purchaseInvoice: one(purchaseInvoices, {
		fields: [goodsReceipts.purchaseId],
		references: [purchaseInvoices.purchaseId]
	}),
	user: one(users, {
		fields: [goodsReceipts.receivedBy],
		references: [users.id]
	}),
	warehouse: one(warehouses, {
		fields: [goodsReceipts.warehouseId],
		references: [warehouses.warehouseId]
	}),
}));

export const purchaseOrdersRelations = relations(purchaseOrders, ({one, many}) => ({
	goodsReceipts: many(goodsReceipts),
	purchaseInvoices: many(purchaseInvoices),
	purchaseOrderItems: many(purchaseOrderItems),
	branch: one(branches, {
		fields: [purchaseOrders.branchId],
		references: [branches.branchId]
	}),
	supplierProfile: one(supplierProfiles, {
		fields: [purchaseOrders.supplierId],
		references: [supplierProfiles.supplierId]
	}),
	user: one(users, {
		fields: [purchaseOrders.createdBy],
		references: [users.id]
	}),
	warehouse: one(warehouses, {
		fields: [purchaseOrders.warehouseId],
		references: [warehouses.warehouseId]
	}),
}));

export const purchaseInvoicesRelations = relations(purchaseInvoices, ({one, many}) => ({
	goodsReceipts: many(goodsReceipts),
	branch: one(branches, {
		fields: [purchaseInvoices.branchId],
		references: [branches.branchId]
	}),
	journalEntry: one(journalEntries, {
		fields: [purchaseInvoices.journalId],
		references: [journalEntries.journalId]
	}),
	purchaseOrder: one(purchaseOrders, {
		fields: [purchaseInvoices.purchaseOrderId],
		references: [purchaseOrders.purchaseOrderId]
	}),
	supplierProfile: one(supplierProfiles, {
		fields: [purchaseInvoices.supplierId],
		references: [supplierProfiles.supplierId]
	}),
	user: one(users, {
		fields: [purchaseInvoices.createdBy],
		references: [users.id]
	}),
	warehouse: one(warehouses, {
		fields: [purchaseInvoices.warehouseId],
		references: [warehouses.warehouseId]
	}),
	purchaseItems: many(purchaseItems),
	purchasePayments: many(purchasePayments),
	purchaseReturns: many(purchaseReturns),
}));

export const warehousesRelations = relations(warehouses, ({one, many}) => ({
	goodsReceipts: many(goodsReceipts),
	openingStocks: many(openingStock),
	posSessions: many(posSessions),
	purchaseInvoices: many(purchaseInvoices),
	purchaseOrders: many(purchaseOrders),
	sales: many(sales),
	stockAdjustments: many(stockAdjustments),
	stockBalances: many(stockBalances),
	stockMovements: many(stockMovements),
	stockTransfers_destinationWarehouseId: many(stockTransfers, {
		relationName: "stockTransfers_destinationWarehouseId_warehouses_warehouseId"
	}),
	stockTransfers_sourceWarehouseId: many(stockTransfers, {
		relationName: "stockTransfers_sourceWarehouseId_warehouses_warehouseId"
	}),
	branch: one(branches, {
		fields: [warehouses.branchId],
		references: [branches.branchId]
	}),
}));

export const inventoryCategoriesRelations = relations(inventoryCategories, ({one, many}) => ({
	inventoryCategory: one(inventoryCategories, {
		fields: [inventoryCategories.parentId],
		references: [inventoryCategories.categoryId],
		relationName: "inventoryCategories_parentId_inventoryCategories_categoryId"
	}),
	inventoryCategories: many(inventoryCategories, {
		relationName: "inventoryCategories_parentId_inventoryCategories_categoryId"
	}),
	products: many(products),
}));

export const notificationsRelations = relations(notifications, ({one}) => ({
	user: one(users, {
		fields: [notifications.userId],
		references: [users.id]
	}),
}));

export const openingStockRelations = relations(openingStock, ({one}) => ({
	product: one(products, {
		fields: [openingStock.productId],
		references: [products.productId]
	}),
	user: one(users, {
		fields: [openingStock.createdBy],
		references: [users.id]
	}),
	productVariant: one(productVariants, {
		fields: [openingStock.variantId],
		references: [productVariants.variantId]
	}),
	warehouse: one(warehouses, {
		fields: [openingStock.warehouseId],
		references: [warehouses.warehouseId]
	}),
	fiscalYear: one(fiscalYears, {
		fields: [openingStock.fiscalYearId],
		references: [fiscalYears.fiscalYearId]
	}),
}));

export const productsRelations = relations(products, ({one, many}) => ({
	openingStocks: many(openingStock),
	productVariants: many(productVariants),
	brand: one(brands, {
		fields: [products.brandId],
		references: [brands.brandId]
	}),
	inventoryCategory: one(inventoryCategories, {
		fields: [products.categoryId],
		references: [inventoryCategories.categoryId]
	}),
	unit: one(units, {
		fields: [products.unitId],
		references: [units.unitId]
	}),
	purchaseItems: many(purchaseItems),
	purchaseOrderItems: many(purchaseOrderItems),
	purchaseReturnItems: many(purchaseReturnItems),
	saleItems: many(saleItems),
	salesReturnItems: many(salesReturnItems),
	stockAdjustmentItems: many(stockAdjustmentItems),
	stockBalances: many(stockBalances),
	stockMovements: many(stockMovements),
	stockTransferItems: many(stockTransferItems),
}));

export const productVariantsRelations = relations(productVariants, ({one, many}) => ({
	openingStocks: many(openingStock),
	product: one(products, {
		fields: [productVariants.productId],
		references: [products.productId]
	}),
	purchaseItems: many(purchaseItems),
	purchaseOrderItems: many(purchaseOrderItems),
	purchaseReturnItems: many(purchaseReturnItems),
	saleItems: many(saleItems),
	salesReturnItems: many(salesReturnItems),
	stockAdjustmentItems: many(stockAdjustmentItems),
	stockBalances: many(stockBalances),
	stockMovements: many(stockMovements),
	stockTransferItems: many(stockTransferItems),
}));

export const posSessionTransactionsRelations = relations(posSessionTransactions, ({one}) => ({
	sale: one(sales, {
		fields: [posSessionTransactions.saleId],
		references: [sales.saleId]
	}),
	posSession: one(posSessions, {
		fields: [posSessionTransactions.sessionId],
		references: [posSessions.sessionId]
	}),
}));

export const salesRelations = relations(sales, ({one, many}) => ({
	posSessionTransactions: many(posSessionTransactions),
	saleDiscounts: many(saleDiscounts),
	saleItems: many(saleItems),
	salePayments: many(salePayments),
	branch: one(branches, {
		fields: [sales.branchId],
		references: [branches.branchId]
	}),
	customerProfile: one(customerProfiles, {
		fields: [sales.customerId],
		references: [customerProfiles.customerId]
	}),
	journalEntry: one(journalEntries, {
		fields: [sales.journalId],
		references: [journalEntries.journalId]
	}),
	user: one(users, {
		fields: [sales.createdBy],
		references: [users.id]
	}),
	warehouse: one(warehouses, {
		fields: [sales.warehouseId],
		references: [warehouses.warehouseId]
	}),
	salesReturns: many(salesReturns),
}));

export const posSessionsRelations = relations(posSessions, ({one, many}) => ({
	posSessionTransactions: many(posSessionTransactions),
	branch: one(branches, {
		fields: [posSessions.branchId],
		references: [branches.branchId]
	}),
	user: one(users, {
		fields: [posSessions.userId],
		references: [users.id]
	}),
	warehouse: one(warehouses, {
		fields: [posSessions.warehouseId],
		references: [warehouses.warehouseId]
	}),
}));

export const brandsRelations = relations(brands, ({many}) => ({
	products: many(products),
}));

export const unitsRelations = relations(units, ({many}) => ({
	products: many(products),
}));

export const purchaseDebitNotesRelations = relations(purchaseDebitNotes, ({one}) => ({
	journalEntry: one(journalEntries, {
		fields: [purchaseDebitNotes.journalId],
		references: [journalEntries.journalId]
	}),
	purchaseReturn: one(purchaseReturns, {
		fields: [purchaseDebitNotes.purchaseReturnId],
		references: [purchaseReturns.purchaseReturnId]
	}),
	supplierProfile: one(supplierProfiles, {
		fields: [purchaseDebitNotes.supplierId],
		references: [supplierProfiles.supplierId]
	}),
}));

export const purchaseReturnsRelations = relations(purchaseReturns, ({one, many}) => ({
	purchaseDebitNotes: many(purchaseDebitNotes),
	purchaseRefunds: many(purchaseRefunds),
	purchaseReturnItems: many(purchaseReturnItems),
	branch: one(branches, {
		fields: [purchaseReturns.branchId],
		references: [branches.branchId]
	}),
	journalEntry: one(journalEntries, {
		fields: [purchaseReturns.journalId],
		references: [journalEntries.journalId]
	}),
	purchaseInvoice: one(purchaseInvoices, {
		fields: [purchaseReturns.purchaseId],
		references: [purchaseInvoices.purchaseId]
	}),
	supplierProfile: one(supplierProfiles, {
		fields: [purchaseReturns.supplierId],
		references: [supplierProfiles.supplierId]
	}),
	user: one(users, {
		fields: [purchaseReturns.createdBy],
		references: [users.id]
	}),
}));

export const supplierProfilesRelations = relations(supplierProfiles, ({one, many}) => ({
	purchaseDebitNotes: many(purchaseDebitNotes),
	purchaseInvoices: many(purchaseInvoices),
	purchaseOrders: many(purchaseOrders),
	purchaseReturns: many(purchaseReturns),
	contact: one(contacts, {
		fields: [supplierProfiles.contactId],
		references: [contacts.contactId]
	}),
}));

export const purchaseItemsRelations = relations(purchaseItems, ({one, many}) => ({
	product: one(products, {
		fields: [purchaseItems.productId],
		references: [products.productId]
	}),
	purchaseInvoice: one(purchaseInvoices, {
		fields: [purchaseItems.purchaseId],
		references: [purchaseInvoices.purchaseId]
	}),
	productVariant: one(productVariants, {
		fields: [purchaseItems.variantId],
		references: [productVariants.variantId]
	}),
	purchaseReturnItems: many(purchaseReturnItems),
	goodsReceiptItems: many(goodsReceiptItems),
}));

export const goodsReceiptItemsRelations = relations(goodsReceiptItems, ({one}) => ({
	goodsReceipt: one(goodsReceipts, {
		fields: [goodsReceiptItems.receiptId],
		references: [goodsReceipts.receiptId]
	}),
	purchaseItem: one(purchaseItems, {
		fields: [goodsReceiptItems.purchaseItemId],
		references: [purchaseItems.purchaseItemId]
	}),
	product: one(products, {
		fields: [goodsReceiptItems.productId],
		references: [products.productId]
	}),
	productVariant: one(productVariants, {
		fields: [goodsReceiptItems.variantId],
		references: [productVariants.variantId]
	}),
}));

export const purchaseOrderItemsRelations = relations(purchaseOrderItems, ({one}) => ({
	purchaseOrder: one(purchaseOrders, {
		fields: [purchaseOrderItems.purchaseOrderId],
		references: [purchaseOrders.purchaseOrderId]
	}),
	product: one(products, {
		fields: [purchaseOrderItems.productId],
		references: [products.productId]
	}),
	productVariant: one(productVariants, {
		fields: [purchaseOrderItems.variantId],
		references: [productVariants.variantId]
	}),
}));

export const purchasePaymentsRelations = relations(purchasePayments, ({one}) => ({
	financialAccount: one(financialAccounts, {
		fields: [purchasePayments.financialAccountId],
		references: [financialAccounts.accountId]
	}),
	journalEntry: one(journalEntries, {
		fields: [purchasePayments.journalId],
		references: [journalEntries.journalId]
	}),
	paymentMethod: one(paymentMethods, {
		fields: [purchasePayments.paymentMethodId],
		references: [paymentMethods.paymentMethodId]
	}),
	purchaseInvoice: one(purchaseInvoices, {
		fields: [purchasePayments.purchaseId],
		references: [purchaseInvoices.purchaseId]
	}),
	user: one(users, {
		fields: [purchasePayments.paidBy],
		references: [users.id]
	}),
}));

export const paymentMethodsRelations = relations(paymentMethods, ({many}) => ({
	purchasePayments: many(purchasePayments),
	salePayments: many(salePayments),
}));

export const purchaseRefundsRelations = relations(purchaseRefunds, ({one}) => ({
	financialAccount: one(financialAccounts, {
		fields: [purchaseRefunds.financialAccountId],
		references: [financialAccounts.accountId]
	}),
	journalEntry: one(journalEntries, {
		fields: [purchaseRefunds.journalId],
		references: [journalEntries.journalId]
	}),
	purchaseReturn: one(purchaseReturns, {
		fields: [purchaseRefunds.purchaseReturnId],
		references: [purchaseReturns.purchaseReturnId]
	}),
}));

export const purchaseReturnItemsRelations = relations(purchaseReturnItems, ({one}) => ({
	product: one(products, {
		fields: [purchaseReturnItems.productId],
		references: [products.productId]
	}),
	purchaseItem: one(purchaseItems, {
		fields: [purchaseReturnItems.purchaseItemId],
		references: [purchaseItems.purchaseItemId]
	}),
	purchaseReturn: one(purchaseReturns, {
		fields: [purchaseReturnItems.purchaseReturnId],
		references: [purchaseReturns.purchaseReturnId]
	}),
	productVariant: one(productVariants, {
		fields: [purchaseReturnItems.variantId],
		references: [productVariants.variantId]
	}),
}));

export const recurringExpensesRelations = relations(recurringExpenses, ({one}) => ({
	financialAccount: one(financialAccounts, {
		fields: [recurringExpenses.financialAccountId],
		references: [financialAccounts.accountId]
	}),
	branch: one(branches, {
		fields: [recurringExpenses.branchId],
		references: [branches.branchId]
	}),
	expenseCategory: one(expenseCategories, {
		fields: [recurringExpenses.categoryId],
		references: [expenseCategories.categoryId]
	}),
	user: one(users, {
		fields: [recurringExpenses.createdBy],
		references: [users.id]
	}),
}));

export const rolePermissionsRelations = relations(rolePermissions, ({one}) => ({
	permission: one(permissions, {
		fields: [rolePermissions.permissionId],
		references: [permissions.permissionId]
	}),
	role: one(roles, {
		fields: [rolePermissions.roleId],
		references: [roles.roleId]
	}),
}));

export const permissionsRelations = relations(permissions, ({many}) => ({
	rolePermissions: many(rolePermissions),
	userPermissions: many(userPermissions),
}));

export const rolesRelations = relations(roles, ({many}) => ({
	rolePermissions: many(rolePermissions),
	userRoles: many(userRoles),
}));

export const saleDiscountsRelations = relations(saleDiscounts, ({one}) => ({
	discount: one(discounts, {
		fields: [saleDiscounts.discountId],
		references: [discounts.discountId]
	}),
	saleItem: one(saleItems, {
		fields: [saleDiscounts.saleItemId],
		references: [saleItems.saleItemId]
	}),
	sale: one(sales, {
		fields: [saleDiscounts.saleId],
		references: [sales.saleId]
	}),
}));

export const discountsRelations = relations(discounts, ({many}) => ({
	saleDiscounts: many(saleDiscounts),
}));

export const saleItemsRelations = relations(saleItems, ({one, many}) => ({
	saleDiscounts: many(saleDiscounts),
	product: one(products, {
		fields: [saleItems.productId],
		references: [products.productId]
	}),
	sale: one(sales, {
		fields: [saleItems.saleId],
		references: [sales.saleId]
	}),
	productVariant: one(productVariants, {
		fields: [saleItems.variantId],
		references: [productVariants.variantId]
	}),
	salesReturnItems: many(salesReturnItems),
}));

export const salePaymentsRelations = relations(salePayments, ({one}) => ({
	financialAccount: one(financialAccounts, {
		fields: [salePayments.financialAccountId],
		references: [financialAccounts.accountId]
	}),
	journalEntry: one(journalEntries, {
		fields: [salePayments.journalId],
		references: [journalEntries.journalId]
	}),
	paymentMethod: one(paymentMethods, {
		fields: [salePayments.paymentMethodId],
		references: [paymentMethods.paymentMethodId]
	}),
	sale: one(sales, {
		fields: [salePayments.saleId],
		references: [sales.saleId]
	}),
	user: one(users, {
		fields: [salePayments.receivedBy],
		references: [users.id]
	}),
}));

export const salesCreditNotesRelations = relations(salesCreditNotes, ({one}) => ({
	branch: one(branches, {
		fields: [salesCreditNotes.branchId],
		references: [branches.branchId]
	}),
	customerProfile: one(customerProfiles, {
		fields: [salesCreditNotes.customerId],
		references: [customerProfiles.customerId]
	}),
	journalEntry: one(journalEntries, {
		fields: [salesCreditNotes.journalId],
		references: [journalEntries.journalId]
	}),
	salesReturn: one(salesReturns, {
		fields: [salesCreditNotes.salesReturnId],
		references: [salesReturns.returnId]
	}),
	user: one(users, {
		fields: [salesCreditNotes.createdBy],
		references: [users.id]
	}),
}));

export const salesReturnsRelations = relations(salesReturns, ({one, many}) => ({
	salesCreditNotes: many(salesCreditNotes),
	salesRefunds: many(salesRefunds),
	salesReturnItems: many(salesReturnItems),
	branch: one(branches, {
		fields: [salesReturns.branchId],
		references: [branches.branchId]
	}),
	customerProfile: one(customerProfiles, {
		fields: [salesReturns.customerId],
		references: [customerProfiles.customerId]
	}),
	journalEntry: one(journalEntries, {
		fields: [salesReturns.journalId],
		references: [journalEntries.journalId]
	}),
	sale: one(sales, {
		fields: [salesReturns.saleId],
		references: [sales.saleId]
	}),
	user: one(users, {
		fields: [salesReturns.createdBy],
		references: [users.id]
	}),
}));

export const salesRefundsRelations = relations(salesRefunds, ({one}) => ({
	financialAccount: one(financialAccounts, {
		fields: [salesRefunds.financialAccountId],
		references: [financialAccounts.accountId]
	}),
	journalEntry: one(journalEntries, {
		fields: [salesRefunds.journalId],
		references: [journalEntries.journalId]
	}),
	salesReturn: one(salesReturns, {
		fields: [salesRefunds.returnId],
		references: [salesReturns.returnId]
	}),
}));

export const salesReturnItemsRelations = relations(salesReturnItems, ({one}) => ({
	product: one(products, {
		fields: [salesReturnItems.productId],
		references: [products.productId]
	}),
	salesReturn: one(salesReturns, {
		fields: [salesReturnItems.returnId],
		references: [salesReturns.returnId]
	}),
	saleItem: one(saleItems, {
		fields: [salesReturnItems.saleItemId],
		references: [saleItems.saleItemId]
	}),
	productVariant: one(productVariants, {
		fields: [salesReturnItems.variantId],
		references: [productVariants.variantId]
	}),
}));

export const stockAdjustmentItemsRelations = relations(stockAdjustmentItems, ({one}) => ({
	stockAdjustment: one(stockAdjustments, {
		fields: [stockAdjustmentItems.adjustmentId],
		references: [stockAdjustments.adjustmentId]
	}),
	product: one(products, {
		fields: [stockAdjustmentItems.productId],
		references: [products.productId]
	}),
	productVariant: one(productVariants, {
		fields: [stockAdjustmentItems.variantId],
		references: [productVariants.variantId]
	}),
}));

export const stockAdjustmentsRelations = relations(stockAdjustments, ({one, many}) => ({
	stockAdjustmentItems: many(stockAdjustmentItems),
	branch: one(branches, {
		fields: [stockAdjustments.branchId],
		references: [branches.branchId]
	}),
	user: one(users, {
		fields: [stockAdjustments.createdBy],
		references: [users.id]
	}),
	warehouse: one(warehouses, {
		fields: [stockAdjustments.warehouseId],
		references: [warehouses.warehouseId]
	}),
}));

export const stockBalancesRelations = relations(stockBalances, ({one}) => ({
	branch: one(branches, {
		fields: [stockBalances.branchId],
		references: [branches.branchId]
	}),
	product: one(products, {
		fields: [stockBalances.productId],
		references: [products.productId]
	}),
	productVariant: one(productVariants, {
		fields: [stockBalances.variantId],
		references: [productVariants.variantId]
	}),
	warehouse: one(warehouses, {
		fields: [stockBalances.warehouseId],
		references: [warehouses.warehouseId]
	}),
}));

export const stockMovementsRelations = relations(stockMovements, ({one}) => ({
	branch: one(branches, {
		fields: [stockMovements.branchId],
		references: [branches.branchId]
	}),
	product: one(products, {
		fields: [stockMovements.productId],
		references: [products.productId]
	}),
	user: one(users, {
		fields: [stockMovements.createdBy],
		references: [users.id]
	}),
	productVariant: one(productVariants, {
		fields: [stockMovements.variantId],
		references: [productVariants.variantId]
	}),
	warehouse: one(warehouses, {
		fields: [stockMovements.warehouseId],
		references: [warehouses.warehouseId]
	}),
}));

export const stockTransferItemsRelations = relations(stockTransferItems, ({one}) => ({
	product: one(products, {
		fields: [stockTransferItems.productId],
		references: [products.productId]
	}),
	stockTransfer: one(stockTransfers, {
		fields: [stockTransferItems.transferId],
		references: [stockTransfers.transferId]
	}),
	productVariant: one(productVariants, {
		fields: [stockTransferItems.variantId],
		references: [productVariants.variantId]
	}),
}));

export const stockTransfersRelations = relations(stockTransfers, ({one, many}) => ({
	stockTransferItems: many(stockTransferItems),
	branch: one(branches, {
		fields: [stockTransfers.branchId],
		references: [branches.branchId]
	}),
	warehouse_destinationWarehouseId: one(warehouses, {
		fields: [stockTransfers.destinationWarehouseId],
		references: [warehouses.warehouseId],
		relationName: "stockTransfers_destinationWarehouseId_warehouses_warehouseId"
	}),
	warehouse_sourceWarehouseId: one(warehouses, {
		fields: [stockTransfers.sourceWarehouseId],
		references: [warehouses.warehouseId],
		relationName: "stockTransfers_sourceWarehouseId_warehouses_warehouseId"
	}),
	user: one(users, {
		fields: [stockTransfers.createdBy],
		references: [users.id]
	}),
}));

export const userPermissionsRelations = relations(userPermissions, ({one}) => ({
	branch: one(branches, {
		fields: [userPermissions.branchId],
		references: [branches.branchId]
	}),
	permission: one(permissions, {
		fields: [userPermissions.permissionId],
		references: [permissions.permissionId]
	}),
	user: one(users, {
		fields: [userPermissions.userId],
		references: [users.id]
	}),
}));

export const userRolesRelations = relations(userRoles, ({one}) => ({
	branch: one(branches, {
		fields: [userRoles.branchId],
		references: [branches.branchId]
	}),
	role: one(roles, {
		fields: [userRoles.roleId],
		references: [roles.roleId]
	}),
	user: one(users, {
		fields: [userRoles.userId],
		references: [users.id]
	}),
}));