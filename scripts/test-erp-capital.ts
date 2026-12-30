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
  assert.equal(tables.length, 0, `${databaseName} must be empty before the P1.4 capital test.`);
  await migrate(drizzle(pool), { migrationsFolder: resolve("drizzle") });

  const [branchRows] = await pool.query("SELECT branch_id FROM branches WHERE branch_code = 'HQ'");
  const branchId = Number(branchRows[0].branch_id);
  const [yearResult] = await pool.execute(
    "INSERT INTO fiscal_years (branch_id, year_name, start_date, end_date) VALUES (?, 'P1.4 Test Year', '2026-01-01', '2026-12-31')",
    [branchId],
  );
  const fiscalYearId = Number((yearResult as { insertId: number }).insertId);
  await pool.execute(
    "INSERT INTO accounting_periods (fiscal_year_id, period_name, start_date, end_date) VALUES (?, 'December', '2026-12-01', '2026-12-31')",
    [fiscalYearId],
  );

  const [cashRows] = await pool.query(
    "SELECT fa.account_id FROM financial_accounts fa JOIN chart_of_accounts coa ON coa.account_id = fa.gl_account_id WHERE fa.branch_id = ? AND coa.account_code = '1000'",
    [branchId],
  );
  const cashAccountId = Number(cashRows[0].account_id);
  const [equityRows] = await pool.query(
    "SELECT account_id FROM chart_of_accounts WHERE branch_id = ? AND account_code = '3000'",
    [branchId],
  );
  const ownerCapitalId = Number(equityRows[0].account_id);

  const [salesResult] = await pool.execute("INSERT INTO users (openId, name) VALUES ('p14-sales', 'P1.4 Sales')");
  const salesId = Number((salesResult as { insertId: number }).insertId);
  const [salesRoleRows] = await pool.query("SELECT role_id FROM roles WHERE role_name = 'Salesperson'");
  await pool.execute("INSERT INTO user_roles (user_id, role_id, branch_id) VALUES (?, ?, ?)", [
    salesId, Number(salesRoleRows[0].role_id), branchId,
  ]);
  const [acctResult] = await pool.execute("INSERT INTO users (openId, name) VALUES ('p14-acct', 'P1.4 Accountant')");
  const acctId = Number((acctResult as { insertId: number }).insertId);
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
  const salesperson = caller({ id: salesId, role: "user" });
  const accountant = caller({ id: acctId, role: "user" });

  // 1. Permission guard
  await assert.rejects(
    salesperson.erp.dayBook.postCapitalEntry({
      entryType: "INVESTMENT",
      financialAccountId: cashAccountId,
      amount: "100.00",
      entryDate: "2026-12-10",
    }),
    error => (error as { code?: string }).code === "FORBIDDEN",
    "Salesperson must not post capital entries.",
  );

  // 2. Owner capital investment (1000.00 into Cash Register)
  const inv = await accountant.erp.dayBook.postCapitalEntry({
    entryType: "INVESTMENT",
    financialAccountId: cashAccountId,
    equityAccountId: ownerCapitalId,
    amount: "1000.00",
    entryDate: "2026-12-10",
    referenceNumber: "CAP-2026-1",
    description: "Initial owner capital injection",
  });
  assert.equal(inv.entryType, "INVESTMENT");
  assert.equal(inv.status, "POSTED");
  assert.ok(inv.journalNumber);

  const [balAfterInv] = await pool.execute("SELECT current_balance FROM financial_accounts WHERE account_id = ?", [cashAccountId]);
  assert.equal(balAfterInv[0].current_balance, "1000.00");

  // 3. Over-withdrawal guard
  await assert.rejects(
    accountant.erp.dayBook.postCapitalEntry({
      entryType: "DRAWING",
      financialAccountId: cashAccountId,
      amount: "1200.00",
      entryDate: "2026-12-11",
    }),
    error => (error as { code?: string }).code === "BAD_REQUEST",
    "Cannot withdraw more than available account balance.",
  );

  // 4. Owner withdrawal (300.00 from Cash Register, defaulting equity account to 3000)
  const drw = await accountant.erp.dayBook.postCapitalEntry({
    entryType: "DRAWING",
    financialAccountId: cashAccountId,
    amount: "300.00",
    entryDate: "2026-12-11",
    referenceNumber: "DRW-2026-1",
    description: "Monthly owner draw",
  });
  assert.equal(drw.entryType, "DRAWING");
  assert.equal(drw.status, "POSTED");

  const [balAfterDrw] = await pool.execute("SELECT current_balance FROM financial_accounts WHERE account_id = ?", [cashAccountId]);
  assert.equal(balAfterDrw[0].current_balance, "700.00");

  const entries = await accountant.erp.dayBook.capitalEntries();
  assert.equal(entries.length, 2);

  const dayBookRows = await accountant.erp.dayBook.list();
  assert.equal(dayBookRows.filter(row => row.sourceType === "CAPITAL_INVESTMENT" || row.sourceType === "CAPITAL_DRAWING").length, 2);

  // 5. Reject cancelling investment if cash balance < investment amount (currently 700 < 1000)
  await assert.rejects(
    accountant.erp.dayBook.cancelCapitalEntry({
      entryId: inv.entryId,
      cancelDate: "2026-12-12",
      reason: "Attempt reverse investment without cash",
    }),
    error => (error as { code?: string }).code === "BAD_REQUEST",
  );

  // 6. Cancel withdrawal -> restores balance to 1000, double cancel rejected
  const cancelledDrw = await accountant.erp.dayBook.cancelCapitalEntry({
    entryId: drw.entryId,
    cancelDate: "2026-12-12",
    reason: "Drawing cancelled",
  });
  assert.equal(cancelledDrw.status, "CANCELLED");
  assert.ok(cancelledDrw.reversalJournalNumber);

  await assert.rejects(
    accountant.erp.dayBook.cancelCapitalEntry({
      entryId: drw.entryId,
      cancelDate: "2026-12-12",
      reason: "Duplicate cancel",
    }),
    error => (error as { code?: string }).code === "CONFLICT",
  );

  const [balRestored] = await pool.execute("SELECT current_balance FROM financial_accounts WHERE account_id = ?", [cashAccountId]);
  assert.equal(balRestored[0].current_balance, "1000.00");

  // 7. Trial balance check (net Equity 3000 credit should be 1000.00, net Cash debit 1000.00)
  const tb = await accountant.erp.accounting.trialBalance();
  const equityLine = tb.find(row => row.accountCode === "3000");
  assert.ok(equityLine);
  assert.equal(Number(equityLine.credit) - Number(equityLine.debit), 1000);

  const [tbRows] = await pool.query(`
    SELECT COALESCE(SUM(jl.debit), 0) AS total_debit, COALESCE(SUM(jl.credit), 0) AS total_credit
    FROM journal_entries je
    JOIN journal_lines jl ON jl.journal_id = je.journal_id
    WHERE je.posting_status IN ('POSTED', 'REVERSED')
  `);
  assert.equal(tbRows[0].total_debit, tbRows[0].total_credit, "Trial balance must stay strictly balanced.");

  const [auditRows] = await pool.query(
    "SELECT action FROM audit_logs WHERE module_name = 'daybook' AND record_type = 'daybook_entry' ORDER BY audit_id",
  );
  assert.deepEqual(auditRows.map((row: { action: string }) => row.action), ["INVESTED_CAPITAL", "WITHDREW_CAPITAL", "CANCELLED"]);

  console.log("MySQL P1.4 capital investments and withdrawals test passed.");
} finally {
  await closeDb();
  await pool.end();
}
