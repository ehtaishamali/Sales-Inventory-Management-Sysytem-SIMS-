import assert from "node:assert/strict";
import { resolve } from "node:path";
import mysql from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { migrate } from "drizzle-orm/mysql2/migrator";

const databaseUrl = process.env.SIMS_TEST_DATABASE_URL;
assert.ok(databaseUrl, "SIMS_TEST_DATABASE_URL must point to a dedicated MySQL test database.");
const databaseName = decodeURIComponent(new URL(databaseUrl).pathname.slice(1));
assert.match(databaseName, /^sims_test_[a-z0-9_]+$/, "Refusing to use a database not prefixed with sims_test_.");
process.env.DATABASE_URL = databaseUrl;

const pool = mysql.createPool(databaseUrl);
const { closeDb } = await import("../server/db");

try {
  const [tables] = await pool.query("SHOW TABLES");
  assert.equal(tables.length, 0, `${databaseName} must be empty before the P1.7 reports test.`);
  await migrate(drizzle(pool), { migrationsFolder: resolve("drizzle") });

  const [branchRows] = await pool.query("SELECT branch_id FROM branches WHERE branch_code = 'HQ'");
  const branchId = Number(branchRows[0].branch_id);
  const [yearResult] = await pool.execute(
    "INSERT INTO fiscal_years (branch_id, year_name, start_date, end_date) VALUES (?, 'P1.7 Test Year', '2026-01-01', '2026-12-31')",
    [branchId],
  );
  const fiscalYearId = Number((yearResult as { insertId: number }).insertId);
  await pool.execute(
    "INSERT INTO accounting_periods (fiscal_year_id, period_name, start_date, end_date) VALUES (?, 'August', '2026-08-01', '2026-08-31'), (?, 'October', '2026-10-01', '2026-10-31'), (?, 'November', '2026-11-01', '2026-11-30'), (?, 'December', '2026-12-01', '2026-12-31')",
    [fiscalYearId, fiscalYearId, fiscalYearId, fiscalYearId],
  );

  const [categoryRows] = await pool.query("SELECT category_id FROM inventory_categories ORDER BY category_id LIMIT 1");
  const categoryId = Number(categoryRows[0].category_id);
  const [unitRows] = await pool.query("SELECT unit_id FROM units WHERE unit_symbol = 'pcs' LIMIT 1");
  const unitId = Number(unitRows[0].unit_id);
  const [cashRows] = await pool.query(
    "SELECT fa.account_id FROM financial_accounts fa JOIN chart_of_accounts coa ON coa.account_id = fa.gl_account_id WHERE fa.branch_id = ? AND coa.account_code = '1000'",
    [branchId],
  );
  const cashAccountId = Number(cashRows[0].account_id);
  const [methodRows] = await pool.query("SELECT payment_method_id FROM payment_methods WHERE affects_cash = 1 LIMIT 1");
  const paymentMethodId = Number(methodRows[0].payment_method_id);
  const [coaRows] = await pool.query(
    "SELECT account_id, account_code FROM chart_of_accounts WHERE branch_id = ? AND account_code IN ('1000', '1200', '3000')",
    [branchId],
  );
  const coaByCode = new Map(coaRows.map((row: { account_id: number; account_code: string }) => [row.account_code, Number(row.account_id)]));
  const cashGlId = coaByCode.get("1000")!;
  const arGlId = coaByCode.get("1200")!;

  const [custRes] = await pool.execute(
    "INSERT INTO contacts (branch_id, contact_code, contact_type, contact_name) VALUES (?, 'RPT-CUST', 'CUSTOMER', 'Aging Customer')",
    [branchId],
  );
  const customerContactId = Number((custRes as { insertId: number }).insertId);
  const [custProfRes] = await pool.execute(
    "INSERT INTO customer_profiles (contact_id, credit_limit) VALUES (?, '10000.00')",
    [customerContactId],
  );
  const customerId = Number((custProfRes as { insertId: number }).insertId);

  const [supRes] = await pool.execute(
    "INSERT INTO contacts (branch_id, contact_code, contact_type, contact_name) VALUES (?, 'RPT-SUP', 'SUPPLIER', 'Aging Supplier')",
    [branchId],
  );
  const supplierContactId = Number((supRes as { insertId: number }).insertId);
  const [supProfRes] = await pool.execute(
    "INSERT INTO supplier_profiles (contact_id) VALUES (?)",
    [supplierContactId],
  );
  const supplierId = Number((supProfRes as { insertId: number }).insertId);

  const [adminRes] = await pool.execute("INSERT INTO users (openId, name) VALUES ('p17-admin', 'P1.7 Admin')");
  const adminId = Number((adminRes as { insertId: number }).insertId);
  const [salesRes] = await pool.execute("INSERT INTO users (openId, name) VALUES ('p17-sales', 'P1.7 Sales')");
  const salesId = Number((salesRes as { insertId: number }).insertId);
  const [salesRoleRows] = await pool.query("SELECT role_id FROM roles WHERE role_name = 'Salesperson'");
  await pool.execute("INSERT INTO user_roles (user_id, role_id, branch_id) VALUES (?, ?, ?)", [
    salesId, Number(salesRoleRows[0].role_id), branchId,
  ]);
  const [acctRes] = await pool.execute("INSERT INTO users (openId, name) VALUES ('p17-acct', 'P1.7 Accountant')");
  const acctId = Number((acctRes as { insertId: number }).insertId);
  const [acctRoleRows] = await pool.query("SELECT role_id FROM roles WHERE role_name = 'Accountant'");
  await pool.execute("INSERT INTO user_roles (user_id, role_id, branch_id) VALUES (?, ?, ?)", [
    acctId, Number(acctRoleRows[0].role_id), branchId,
  ]);

  const { appRouter } = await import("../server/routers");
  const caller = (user: object) => appRouter.createCaller({
    req: {} as never,
    res: {} as never,
    user: user as never,
  });
  const admin = caller({ id: adminId, role: "admin" });
  const salesperson = caller({ id: salesId, role: "user" });
  const accountant = caller({ id: acctId, role: "user" });

  // 1. Permission guard: salesperson cannot read accounting reports
  await assert.rejects(
    salesperson.erp.accounting.aging({ partyType: "CUSTOMER" }),
    error => (error as { code?: string }).code === "FORBIDDEN",
  );
  await assert.rejects(
    salesperson.erp.accounting.financialStatements(),
    error => (error as { code?: string }).code === "FORBIDDEN",
  );

  // 2. Seed capital, product, and purchases/sales across aging buckets (reference asOfDate = 2026-12-20)
  await accountant.erp.dayBook.postCapitalEntry({
    entryType: "INVESTMENT",
    financialAccountId: cashAccountId,
    amount: "1000.00",
    entryDate: "2026-08-01",
    description: "Opening capital",
  });

  const prod = await admin.erp.inventory.create({
    sku: "RPT-ITEM",
    productName: "Report Widget",
    categoryId,
    unitId,
    purchasePrice: 20,
    sellingPrice: 50,
    minimumStock: 0,
  });

  // Purchase 1 on 2026-08-15 (age 127 days -> >90d), 10 units * $20 = $200, unpaid
  const purOld = await admin.erp.purchases.createDraft({
    supplierId,
    lines: [{ productId: prod.productId, quantity: 10 }],
  });
  await admin.erp.purchases.finalize({ purchaseId: purOld.purchaseId, purchaseDate: "2026-08-15" });

  // Purchase 2 on 2026-11-10 (age 40 days -> 31-60d), 5 units * $20 = $100, unpaid
  const purMid = await admin.erp.purchases.createDraft({
    supplierId,
    lines: [{ productId: prod.productId, quantity: 5 }],
  });
  await admin.erp.purchases.finalize({ purchaseId: purMid.purchaseId, purchaseDate: "2026-11-10" });

  // Sale 1 on 2026-08-20 (age 122 days -> >90d), 2 units * $50 = $100; pay $40 on 2026-10-05 -> $60 due
  const saleOld = await admin.erp.sales.createDraft({
    customerId,
    lines: [{ productId: prod.productId, quantity: 2 }],
  });
  await admin.erp.sales.finalize({ saleId: saleOld.saleId, saleDate: "2026-08-20" });
  await admin.erp.sales.receivePayment({
    saleId: saleOld.saleId,
    amount: "40.00",
    paymentDate: "2026-10-05",
    financialAccountId: cashAccountId,
    paymentMethodId,
  });

  // Sale 2 on 2026-10-15 (age 66 days -> 61-90d), 3 units * $50 = $150, unpaid
  const saleMid = await admin.erp.sales.createDraft({
    customerId,
    lines: [{ productId: prod.productId, quantity: 3 }],
  });
  await admin.erp.sales.finalize({ saleId: saleMid.saleId, saleDate: "2026-10-15" });

  // Sale 3 on 2026-12-10 (age 10 days -> 0-30d), 1 unit * $50 = $50, unpaid
  const saleRecent = await admin.erp.sales.createDraft({
    customerId,
    lines: [{ productId: prod.productId, quantity: 1 }],
  });
  await admin.erp.sales.finalize({ saleId: saleRecent.saleId, saleDate: "2026-12-10" });

  // Approved expense on 2026-12-15 = $30
  const exp = await admin.erp.expenses.createPending({
    categoryId: 1,
    expenseDate: "2026-12-15",
    description: "Office supplies",
    totalAmount: 30,
    payeeContactId: supplierContactId,
  });
  await accountant.erp.expenses.approve({ expenseId: exp.expenseId, postingDate: "2026-12-15" });

  // 3. Test Account Ledger (Cash 1000 and AR 1200 with opening balance before 2026-10-01)
  const cashLedger = await accountant.erp.accounting.accountLedger({
    accountId: cashGlId,
    fromDate: "2026-10-01",
    toDate: "2026-12-31",
  });
  assert.equal(cashLedger.openingBalance, "1000.00");
  assert.equal(cashLedger.totalDebit, "40.00");
  assert.equal(cashLedger.closingBalance, "1040.00");

  const arLedger = await accountant.erp.accounting.accountLedger({
    accountId: arGlId,
    fromDate: "2026-10-01",
    toDate: "2026-12-31",
  });
  assert.equal(arLedger.openingBalance, "100.00"); // $100 sale in Aug
  assert.equal(arLedger.closingBalance, "260.00"); // 100 - 40 + 150 + 50

  // 4. Test Contact Ledger (Customer and Supplier)
  const custLedger = await accountant.erp.accounting.contactLedger({
    contactId: customerContactId,
    fromDate: "2026-10-01",
    toDate: "2026-12-31",
  });
  assert.equal(custLedger.openingBalance, "100.00");
  assert.equal(custLedger.closingBalance, "260.00");

  const supLedger = await accountant.erp.accounting.contactLedger({
    contactId: supplierContactId,
  });
  // Purchases ($200 + $100) + approved expense ($30) = $330.00 payable (credit balance = -330.00)
  assert.equal(supLedger.entries.length, 3);
  assert.equal(supLedger.closingBalance, "-330.00");

  // 5. Test Customer & Supplier Aging as of 2026-12-20
  const custAging = await accountant.erp.accounting.aging({
    partyType: "CUSTOMER",
    asOfDate: "2026-12-20",
  });
  assert.equal(custAging.rows.length, 1);
  assert.equal(custAging.rows[0].current, "50.00");
  assert.equal(custAging.rows[0].days31to60, "0.00");
  assert.equal(custAging.rows[0].days61to90, "150.00");
  assert.equal(custAging.rows[0].over90, "60.00");
  assert.equal(custAging.totals.totalDue, "260.00");

  const supAging = await accountant.erp.accounting.aging({
    partyType: "SUPPLIER",
    asOfDate: "2026-12-20",
  });
  assert.equal(supAging.rows.length, 1);
  assert.equal(supAging.rows[0].current, "0.00");
  assert.equal(supAging.rows[0].days31to60, "100.00");
  assert.equal(supAging.rows[0].days61to90, "0.00");
  assert.equal(supAging.rows[0].over90, "200.00");
  assert.equal(supAging.totals.totalDue, "300.00");

  // 6. Test Profit & Loss and Balance Sheet
  const statements = await accountant.erp.accounting.financialStatements({
    fromDate: "2026-08-01",
    toDate: "2026-12-31",
  });
  // Revenue: 6 units * $50 = $300.00
  // COGS: 6 units * $20 = $120.00, Operating Expenses: $30.00 -> Total Expenses = $150.00 -> Net Profit = $150.00
  assert.equal(statements.profitAndLoss.totalRevenue, "300.00");
  assert.equal(statements.profitAndLoss.totalExpenses, "150.00");
  assert.equal(statements.profitAndLoss.netProfit, "150.00");
  // Balance Sheet: Cash $1040 + AR $260 + Inventory ($300 - $120 = $180) = $1480.00
  // Liabilities: AP ($300 purchases + $30 expense = $330) + Equity $1000 + Current Earnings $150 = $1480.00
  assert.equal(statements.balanceSheet.totalAssets, "1480.00");
  assert.equal(statements.balanceSheet.totalLiabilities, "330.00");
  assert.equal(statements.balanceSheet.currentEarnings, "150.00");
  assert.equal(statements.balanceSheet.totalLiabilitiesAndEquity, "1480.00");
  assert.equal(statements.balanceSheet.totalAssets, statements.balanceSheet.totalLiabilitiesAndEquity);

  // 7. Test Stock Valuation (15 purchased - 6 sold = 9 units * $20 = $180.00)
  const valuation = await accountant.erp.accounting.stockValuation();
  assert.equal(valuation.totalQuantity, "9.000");
  assert.equal(valuation.totalValue, "180.00");

  console.log("MySQL P1.7 ledgers, aging, financial statements, and stock valuation test passed.");
} finally {
  await closeDb();
  await pool.end();
}
