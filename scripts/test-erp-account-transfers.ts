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
  assert.equal(tables.length, 0, `${databaseName} must be empty before the P1.3 account transfers test.`);
  await migrate(drizzle(pool), { migrationsFolder: resolve("drizzle") });

  const [branchRows] = await pool.query("SELECT branch_id FROM branches WHERE branch_code = 'HQ'");
  const branchId = Number(branchRows[0].branch_id);
  const [yearResult] = await pool.execute(
    "INSERT INTO fiscal_years (branch_id, year_name, start_date, end_date) VALUES (?, 'P1.3 Test Year', '2026-01-01', '2026-12-31')",
    [branchId],
  );
  const fiscalYearId = Number((yearResult as { insertId: number }).insertId);
  await pool.execute(
    "INSERT INTO accounting_periods (fiscal_year_id, period_name, start_date, end_date) VALUES (?, 'December', '2026-12-01', '2026-12-31')",
    [fiscalYearId],
  );

  // Use seeded Cash Register (GL 1000) and create a Bank financial account linked to seeded Bank Accounts (GL 1010)
  const [cashRows] = await pool.query(
    "SELECT fa.account_id FROM financial_accounts fa JOIN chart_of_accounts coa ON coa.account_id = fa.gl_account_id WHERE fa.branch_id = ? AND coa.account_code = '1000'",
    [branchId],
  );
  const cashAccountId = Number(cashRows[0].account_id);
  await pool.execute("UPDATE financial_accounts SET current_balance = '500.00' WHERE account_id = ?", [cashAccountId]);

  const [bankGlRows] = await pool.query(
    "SELECT account_id FROM chart_of_accounts WHERE branch_id = ? AND account_code = '1010'",
    [branchId],
  );
  const [bankResult] = await pool.execute(
    "INSERT INTO financial_accounts (branch_id, gl_account_id, account_name, account_type, opening_balance, current_balance) VALUES (?, ?, 'Main Bank', 'BANK', '200.00', '200.00')",
    [branchId, Number(bankGlRows[0].account_id)],
  );
  const bankAccountId = Number((bankResult as { insertId: number }).insertId);

  const [salesResult] = await pool.execute("INSERT INTO users (openId, name) VALUES ('p13-sales', 'P1.3 Sales')");
  const salesId = Number((salesResult as { insertId: number }).insertId);
  const [salesRoleRows] = await pool.query("SELECT role_id FROM roles WHERE role_name = 'Salesperson'");
  await pool.execute("INSERT INTO user_roles (user_id, role_id, branch_id) VALUES (?, ?, ?)", [
    salesId, Number(salesRoleRows[0].role_id), branchId,
  ]);
  const [acctResult] = await pool.execute("INSERT INTO users (openId, name) VALUES ('p13-acct', 'P1.3 Accountant')");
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
    salesperson.erp.dayBook.transferAccounts({
      fromAccountId: cashAccountId,
      toAccountId: bankAccountId,
      amount: "50.00",
      transferDate: "2026-12-10",
    }),
    error => (error as { code?: string }).code === "FORBIDDEN",
    "Salesperson must not transfer funds between accounts.",
  );

  // 2. Same-account & insufficient-balance guards
  await assert.rejects(
    accountant.erp.dayBook.transferAccounts({
      fromAccountId: cashAccountId,
      toAccountId: cashAccountId,
      amount: "50.00",
      transferDate: "2026-12-10",
    }),
    "Cannot transfer to the same account.",
  );
  await assert.rejects(
    accountant.erp.dayBook.transferAccounts({
      fromAccountId: cashAccountId,
      toAccountId: bankAccountId,
      amount: "600.00",
      transferDate: "2026-12-10",
    }),
    error => (error as { code?: string }).code === "BAD_REQUEST",
    "Cannot transfer more than source account balance.",
  );

  // 3. Post transfer from Cash (500) -> Bank (200) for 150
  const trf = await accountant.erp.dayBook.transferAccounts({
    fromAccountId: cashAccountId,
    toAccountId: bankAccountId,
    amount: "150.00",
    transferDate: "2026-12-10",
    referenceNumber: "DEP-001",
    description: "Daily cash deposit",
  });
  assert.equal(trf.status, "POSTED");
  assert.ok(trf.journalNumber);

  const [balancesAfter] = await pool.query(
    "SELECT account_id, current_balance FROM financial_accounts WHERE account_id IN (?, ?) ORDER BY account_id",
    [cashAccountId, bankAccountId],
  );
  const byId = new Map(balancesAfter.map((row: { account_id: number; current_balance: string }) => [Number(row.account_id), row.current_balance]));
  assert.equal(byId.get(cashAccountId), "350.00");
  assert.equal(byId.get(bankAccountId), "350.00");

  const list = await accountant.erp.dayBook.transfers();
  assert.equal(list.length, 1);
  assert.equal(list[0].referenceNumber, "DEP-001");
  assert.equal(list[0].toAccountName, "Main Bank");

  const dayBookRows = await accountant.erp.dayBook.list();
  assert.equal(dayBookRows.filter(row => row.sourceType === "ACCOUNT_TRANSFER").length, 2);

  // 4. Reject cancel if destination lacks balance
  await pool.execute("UPDATE financial_accounts SET current_balance = '100.00' WHERE account_id = ?", [bankAccountId]);
  await assert.rejects(
    accountant.erp.dayBook.cancelTransfer({
      transferId: trf.transferId,
      cancelDate: "2026-12-11",
      reason: "Attempt reverse without funds",
    }),
    error => (error as { code?: string }).code === "BAD_REQUEST",
  );
  await pool.execute("UPDATE financial_accounts SET current_balance = '350.00' WHERE account_id = ?", [bankAccountId]);

  // 5. Cancel transfer -> reverses journal, restores balances, double-cancel rejected
  const cancelled = await accountant.erp.dayBook.cancelTransfer({
    transferId: trf.transferId,
    cancelDate: "2026-12-11",
    reason: "Wrong deposit amount",
  });
  assert.equal(cancelled.status, "CANCELLED");
  assert.ok(cancelled.reversalJournalNumber);

  await assert.rejects(
    accountant.erp.dayBook.cancelTransfer({
      transferId: trf.transferId,
      cancelDate: "2026-12-11",
      reason: "Duplicate cancel",
    }),
    error => (error as { code?: string }).code === "CONFLICT",
  );

  const [balancesRestored] = await pool.query(
    "SELECT account_id, current_balance FROM financial_accounts WHERE account_id IN (?, ?) ORDER BY account_id",
    [cashAccountId, bankAccountId],
  );
  const restoredById = new Map(balancesRestored.map((row: { account_id: number; current_balance: string }) => [Number(row.account_id), row.current_balance]));
  assert.equal(restoredById.get(cashAccountId), "500.00");
  assert.equal(restoredById.get(bankAccountId), "200.00");

  // 6. Trial balance and audit check
  const [tbRows] = await pool.query(`
    SELECT COALESCE(SUM(jl.debit), 0) AS total_debit, COALESCE(SUM(jl.credit), 0) AS total_credit
    FROM journal_entries je
    JOIN journal_lines jl ON jl.journal_id = je.journal_id
    WHERE je.posting_status IN ('POSTED', 'REVERSED')
  `);
  assert.equal(tbRows[0].total_debit, tbRows[0].total_credit, "Trial balance must stay strictly balanced.");

  const [auditRows] = await pool.query(
    "SELECT action FROM audit_logs WHERE module_name = 'daybook' AND record_type = 'account_transfer' ORDER BY action",
  );
  assert.deepEqual(auditRows.map((row: { action: string }) => row.action), ["CANCELLED", "TRANSFERRED"]);

  console.log("MySQL P1.3 account transfers test passed.");
} finally {
  await closeDb();
  await pool.end();
}
