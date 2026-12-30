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
  assert.equal(tables.length, 0, `${databaseName} must be empty before the P1.5 daybook test.`);
  await migrate(drizzle(pool), { migrationsFolder: resolve("drizzle") });

  const [branchRows] = await pool.query("SELECT branch_id FROM branches WHERE branch_code = 'HQ'");
  const branchId = Number(branchRows[0].branch_id);
  const [yearResult] = await pool.execute(
    "INSERT INTO fiscal_years (branch_id, year_name, start_date, end_date) VALUES (?, 'P1.5 Test Year', '2026-01-01', '2026-12-31')",
    [branchId],
  );
  const fiscalYearId = Number((yearResult as { insertId: number }).insertId);
  await pool.execute(
    "INSERT INTO accounting_periods (fiscal_year_id, period_name, start_date, end_date) VALUES (?, 'December', '2026-12-01', '2026-12-31')",
    [fiscalYearId],
  );

  const [cashRows] = await pool.query(
    "SELECT fa.account_id, fa.gl_account_id FROM financial_accounts fa JOIN chart_of_accounts coa ON coa.account_id = fa.gl_account_id WHERE fa.branch_id = ? AND coa.account_code = '1000'",
    [branchId],
  );
  const cashAccountId = Number(cashRows[0].account_id);
  const cashGlId = Number(cashRows[0].gl_account_id);
  const [coaRows] = await pool.query(
    "SELECT account_id, account_code FROM chart_of_accounts WHERE branch_id = ? AND account_code IN ('4000', '6000')",
    [branchId],
  );
  const coaByCode = new Map(coaRows.map((row: { account_id: number; account_code: string }) => [row.account_code, Number(row.account_id)]));
  const revenueGlId = coaByCode.get("4000")!;
  const expenseGlId = coaByCode.get("6000")!;

  const [contactResult] = await pool.execute(
    "INSERT INTO contacts (branch_id, contact_code, contact_type, contact_name) VALUES (?, 'DB-CONT', 'BOTH', 'Misc Counterparty')",
    [branchId],
  );
  const contactId = Number((contactResult as { insertId: number }).insertId);

  const [salesResult] = await pool.execute("INSERT INTO users (openId, name) VALUES ('p15-sales', 'P1.5 Sales')");
  const salesId = Number((salesResult as { insertId: number }).insertId);
  const [salesRoleRows] = await pool.query("SELECT role_id FROM roles WHERE role_name = 'Salesperson'");
  await pool.execute("INSERT INTO user_roles (user_id, role_id, branch_id) VALUES (?, ?, ?)", [
    salesId, Number(salesRoleRows[0].role_id), branchId,
  ]);
  const [acct1Result] = await pool.execute("INSERT INTO users (openId, name) VALUES ('p15-acct1', 'P1.5 Accountant 1')");
  const acct1Id = Number((acct1Result as { insertId: number }).insertId);
  const [acct2Result] = await pool.execute("INSERT INTO users (openId, name) VALUES ('p15-acct2', 'P1.5 Accountant 2')");
  const acct2Id = Number((acct2Result as { insertId: number }).insertId);
  const [acctRoleRows] = await pool.query("SELECT role_id FROM roles WHERE role_name = 'Accountant'");
  await pool.execute("INSERT INTO user_roles (user_id, role_id, branch_id) VALUES (?, ?, ?), (?, ?, ?)", [
    acct1Id, Number(acctRoleRows[0].role_id), branchId,
    acct2Id, Number(acctRoleRows[0].role_id), branchId,
  ]);

  const { appRouter } = await import("../server/routers");
  const caller = (user: object) => appRouter.createCaller({
    req: {} as never,
    res: {} as never,
    user: user as never,
  });
  const salesperson = caller({ id: salesId, role: "user" });
  const accountant1 = caller({ id: acct1Id, role: "user" });
  const accountant2 = caller({ id: acct2Id, role: "user" });

  // 1. Permission guards
  await assert.rejects(
    salesperson.erp.dayBook.openRegister({ financialAccountId: cashAccountId, openingBalance: "100.00" }),
    error => (error as { code?: string }).code === "FORBIDDEN",
  );
  await assert.rejects(
    salesperson.erp.dayBook.postEntry({
      entryType: "RECEIPT",
      financialAccountId: cashAccountId,
      offsetAccountId: revenueGlId,
      amount: "50.00",
      entryDate: "2026-12-10",
      description: "Unauthorized receipt",
    }),
    error => (error as { code?: string }).code === "FORBIDDEN",
  );

  // 2. Open cash register & prevent duplicate open register on same account
  const opened = await accountant1.erp.dayBook.openRegister({
    financialAccountId: cashAccountId,
    openingBalance: "0.00",
  });
  assert.equal(opened.status, "OPEN");
  await assert.rejects(
    accountant2.erp.dayBook.openRegister({ financialAccountId: cashAccountId, openingBalance: "0.00" }),
    error => (error as { code?: string }).code === "CONFLICT",
    "Only one open register session per account is allowed.",
  );

  // 3. Reject same-GL offset account and over-payment
  await assert.rejects(
    accountant1.erp.dayBook.postEntry({
      entryType: "RECEIPT",
      financialAccountId: cashAccountId,
      offsetAccountId: cashGlId,
      amount: "50.00",
      entryDate: "2026-12-10",
      description: "Same GL rejected",
    }),
    error => (error as { code?: string }).code === "BAD_REQUEST",
  );
  await assert.rejects(
    accountant1.erp.dayBook.postEntry({
      entryType: "PAYMENT",
      financialAccountId: cashAccountId,
      offsetAccountId: expenseGlId,
      amount: "50.00",
      entryDate: "2026-12-10",
      description: "Overdraft rejected",
    }),
    error => (error as { code?: string }).code === "BAD_REQUEST",
  );

  // 4. Record receipt (250.00) & payment (90.00) -> net cash balance 160.00
  const rcp = await accountant1.erp.dayBook.postEntry({
    entryType: "RECEIPT",
    financialAccountId: cashAccountId,
    offsetAccountId: revenueGlId,
    contactId,
    amount: "250.00",
    entryDate: "2026-12-10",
    referenceNumber: "RCP-101",
    description: "Scrap material sale receipt",
  });
  assert.equal(rcp.entryType, "RECEIPT");
  assert.equal(rcp.status, "POSTED");

  const pay = await accountant1.erp.dayBook.postEntry({
    entryType: "PAYMENT",
    financialAccountId: cashAccountId,
    offsetAccountId: expenseGlId,
    contactId,
    amount: "90.00",
    entryDate: "2026-12-10",
    referenceNumber: "PAY-102",
    description: "Petty cash courier fee",
  });
  assert.equal(pay.entryType, "PAYMENT");
  assert.equal(pay.status, "POSTED");

  const [balAfterOps] = await pool.execute("SELECT current_balance FROM financial_accounts WHERE account_id = ?", [cashAccountId]);
  assert.equal(balAfterOps[0].current_balance, "160.00");

  // 5. Cancel payment -> balance returns to 250.00
  const cancelledPay = await accountant1.erp.dayBook.cancelEntry({
    entryId: pay.entryId,
    cancelDate: "2026-12-11",
    reason: "Courier fee waived",
  });
  assert.equal(cancelledPay.status, "CANCELLED");
  assert.ok(cancelledPay.reversalJournalNumber);
  const [balAfterCancel] = await pool.execute("SELECT current_balance FROM financial_accounts WHERE account_id = ?", [cashAccountId]);
  assert.equal(balAfterCancel[0].current_balance, "250.00");

  // 6. Close register: non-opener non-admin cannot close without forceClose; owner can close with variance tracking
  await assert.rejects(
    accountant2.erp.dayBook.closeRegister({
      registerId: opened.registerId,
      closingBalance: "250.00",
      forceClose: false,
    }),
    error => (error as { code?: string }).code === "FORBIDDEN",
  );
  const closed = await accountant1.erp.dayBook.closeRegister({
    registerId: opened.registerId,
    closingBalance: "245.00",
    notes: "5.00 drawer shortage",
  });
  assert.equal(closed.status, "CLOSED");
  assert.equal(closed.expectedBalance, "250.00");
  assert.equal(closed.variance, "-5.00");

  // Cannot close already closed register
  await assert.rejects(
    accountant1.erp.dayBook.closeRegister({
      registerId: opened.registerId,
      closingBalance: "245.00",
    }),
    error => (error as { code?: string }).code === "CONFLICT",
  );

  // 7. Reopen register by accountant1 and force-close by accountant2
  const opened2 = await accountant1.erp.dayBook.openRegister({
    financialAccountId: cashAccountId,
    openingBalance: "250.00",
  });
  const forced = await accountant2.erp.dayBook.closeRegister({
    registerId: opened2.registerId,
    closingBalance: "250.00",
    forceClose: true,
    notes: "End of shift handover",
  });
  assert.equal(forced.status, "FORCE_CLOSED");
  assert.equal(forced.variance, "0.00");

  // 8. Verify daybook entries list, register sessions, balanced ledger, and audit logs
  const entries = await accountant1.erp.dayBook.entries();
  assert.equal(entries.length, 2);
  const sessions = await accountant1.erp.dayBook.registerSessions();
  assert.equal(sessions.length, 2);

  const [tbRows] = await pool.query(`
    SELECT COALESCE(SUM(jl.debit), 0) AS total_debit, COALESCE(SUM(jl.credit), 0) AS total_credit
    FROM journal_entries je
    JOIN journal_lines jl ON jl.journal_id = je.journal_id
    WHERE je.posting_status IN ('POSTED', 'REVERSED')
  `);
  assert.equal(tbRows[0].total_debit, tbRows[0].total_credit, "Trial balance must stay strictly balanced.");

  const [auditRows] = await pool.query(
    "SELECT action FROM audit_logs WHERE module_name = 'daybook' ORDER BY audit_id",
  );
  assert.deepEqual(
    auditRows.map((row: { action: string }) => row.action),
    ["OPENED_REGISTER", "RECORDED_RECEIPT", "RECORDED_PAYMENT", "CANCELLED", "CLOSED_REGISTER", "OPENED_REGISTER", "FORCE_CLOSED_REGISTER"],
  );

  console.log("MySQL P1.5 day book cash receipts/payments and register opening/closing test passed.");
} finally {
  await closeDb();
  await pool.end();
}
