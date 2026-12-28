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
  assert.equal(tables.length, 0, `${databaseName} must be empty before the accounting test.`);
  await migrate(drizzle(pool), { migrationsFolder: resolve("drizzle") });

  const [branchRows] = await pool.query("SELECT branch_id FROM branches WHERE branch_code = 'HQ'");
  const branchId = Number(branchRows[0].branch_id);
  const [yearResult] = await pool.execute(
    "INSERT INTO fiscal_years (branch_id, year_name, start_date, end_date) VALUES (?, 'T005 Test Year', '2026-01-01', '2026-12-31')",
    [branchId],
  );
  const fiscalYearId = Number((yearResult as { insertId: number }).insertId);
  const [periodResult] = await pool.execute(
    "INSERT INTO accounting_periods (fiscal_year_id, period_name, start_date, end_date) VALUES (?, 'December', '2026-12-01', '2026-12-31')",
    [fiscalYearId],
  );
  const periodId = Number((periodResult as { insertId: number }).insertId);
  const [accountRows] = await pool.query(
    "SELECT account_id, account_code FROM chart_of_accounts WHERE branch_id = ? AND account_code IN ('1000', '3000')",
    [branchId],
  );
  const accountIds = new Map(accountRows.map((row: { account_id: number; account_code: string }) => [
    row.account_code,
    Number(row.account_id),
  ]));
  assert.ok(accountIds.has("1000") && accountIds.has("3000"), "Bootstrap must seed cash and owner capital accounts.");
  const cashAccountId = accountIds.get("1000")!;
  const capitalAccountId = accountIds.get("3000")!;
  const [userResult] = await pool.execute("INSERT INTO users (openId, name) VALUES ('t005-accounting-admin', 'Accounting Test Admin')");
  const userId = Number((userResult as { insertId: number }).insertId);

  const { appRouter } = await import("../server/routers");
  const caller = appRouter.createCaller({
    req: {} as never,
    res: {} as never,
    user: { id: userId, role: "admin" } as never,
  });
  const balancedEntry = {
    journalDate: "2026-12-15",
    description: "Owner capital contribution",
    lines: [
      { accountId: cashAccountId, debit: "250.50", credit: "0.00" },
      { accountId: capitalAccountId, debit: "0.00", credit: "250.50" },
    ],
  };
  const accountingCaller = caller.erp.accounting as unknown as {
    postingOptions: () => Promise<{ accounts: { accountId: number }[]; periods: { periodId: number }[] }>;
    postJournal: (input: typeof balancedEntry) => Promise<{ journalId: number; journalNumber: string; status: string }>;
    reverseJournal: (input: { journalId: number; journalDate: string; description: string }) => Promise<{ reversalJournalId: number; status: string }>;
  };
  const postingOptions = await accountingCaller.postingOptions();
  assert.ok(postingOptions.accounts.some(account => account.accountId === cashAccountId));
  assert.ok(postingOptions.periods.some(period => period.periodId === periodId));
  assert.equal(typeof accountingCaller.postJournal, "function", "accounting.postJournal must implement a posting workflow.");

  const posted = await accountingCaller.postJournal(balancedEntry);
  assert.equal(posted.status, "POSTED");
  assert.match(posted.journalNumber, /^JRN-/);
  const [postedRows] = await pool.query(
    "SELECT branch_id, fiscal_year_id, accounting_period_id, posting_status, posted_at FROM journal_entries WHERE journal_id = ?",
    [posted.journalId],
  );
  assert.deepEqual(
    [Number(postedRows[0].branch_id), Number(postedRows[0].fiscal_year_id), Number(postedRows[0].accounting_period_id), postedRows[0].posting_status],
    [branchId, fiscalYearId, periodId, "POSTED"],
  );
  assert.ok(postedRows[0].posted_at);
  const [postedTotals] = await pool.query(
    "SELECT COUNT(*) AS line_count, SUM(debit) AS debit_total, SUM(credit) AS credit_total FROM journal_lines WHERE journal_id = ?",
    [posted.journalId],
  );
  assert.deepEqual(
    [Number(postedTotals[0].line_count), postedTotals[0].debit_total, postedTotals[0].credit_total],
    [2, "250.50", "250.50"],
  );
  await assert.rejects(
    pool.execute("UPDATE journal_lines SET debit = '250.51' WHERE journal_id = ?", [posted.journalId]),
    error => (error as { code?: string }).code === "ER_SIGNAL_EXCEPTION",
    "Posted journal lines must be immutable.",
  );
  await assert.rejects(
    pool.execute("UPDATE journal_entries SET description = 'Changed after posting' WHERE journal_id = ?", [posted.journalId]),
    error => (error as { code?: string }).code === "ER_SIGNAL_EXCEPTION",
    "Posted journal headers must be immutable except for reversal status.",
  );
  await assert.rejects(
    pool.execute("DELETE FROM journal_entries WHERE journal_id = ?", [posted.journalId]),
    error => (error as { code?: string }).code === "ER_SIGNAL_EXCEPTION",
    "Posted journal entries must not be deleted.",
  );

  const [accountantRole] = await pool.query("SELECT role_id FROM roles WHERE role_name = 'Accountant'");
  const [accountantResult] = await pool.execute(
    "INSERT INTO users (openId, name) VALUES ('t005-accountant', 'Accounting Test User')",
  );
  const accountantId = Number((accountantResult as { insertId: number }).insertId);
  await pool.execute(
    "INSERT INTO user_roles (user_id, role_id, branch_id) VALUES (?, ?, ?)",
    [accountantId, Number(accountantRole[0].role_id), branchId],
  );
  const accountantCaller = appRouter.createCaller({
    req: {} as never,
    res: {} as never,
    user: { id: accountantId, role: "user" } as never,
  });
  const accountantAccounting = accountantCaller.erp.accounting as unknown as typeof accountingCaller;
  assert.equal((await accountantAccounting.postJournal(balancedEntry)).status, "POSTED");

  const [salespersonRole] = await pool.query("SELECT role_id FROM roles WHERE role_name = 'Salesperson'");
  const [salespersonResult] = await pool.execute(
    "INSERT INTO users (openId, name) VALUES ('t005-salesperson', 'Accounting Test Salesperson')",
  );
  const salespersonId = Number((salespersonResult as { insertId: number }).insertId);
  await pool.execute(
    "INSERT INTO user_roles (user_id, role_id, branch_id) VALUES (?, ?, ?)",
    [salespersonId, Number(salespersonRole[0].role_id), branchId],
  );
  const salespersonCaller = appRouter.createCaller({
    req: {} as never,
    res: {} as never,
    user: { id: salespersonId, role: "user" } as never,
  });
  const salespersonAccounting = salespersonCaller.erp.accounting as unknown as typeof accountingCaller;
  await assert.rejects(
    salespersonAccounting.postJournal(balancedEntry),
    error => (error as { code?: string }).code === "FORBIDDEN",
    "A salesperson must not post journals.",
  );

  await assert.rejects(
    accountingCaller.postJournal({
      ...balancedEntry,
      lines: [
        { accountId: cashAccountId, debit: "250.51", credit: "0.00" },
        { accountId: capitalAccountId, debit: "0.00", credit: "250.50" },
      ],
    }),
    error => (error as { code?: string }).code === "BAD_REQUEST",
    "Unbalanced totals must be rejected before posting.",
  );
  await assert.rejects(
    accountingCaller.postJournal({
      ...balancedEntry,
      lines: [
        { accountId: cashAccountId, debit: "0.00", credit: "0.00" },
        { accountId: capitalAccountId, debit: "0.00", credit: "0.00" },
      ],
    }),
    error => (error as { code?: string }).code === "BAD_REQUEST",
    "Zero-value journal lines must be rejected.",
  );
  await assert.rejects(
    accountingCaller.postJournal({
      ...balancedEntry,
      journalDate: "2025-12-15",
    }),
    error => (error as { code?: string }).code === "PRECONDITION_FAILED",
    "Entries outside an open fiscal year and period must not post.",
  );

  const [entryCountBeforeDirectWrite] = await pool.query("SELECT COUNT(*) AS count FROM journal_entries");
  await assert.rejects(
    pool.execute(
      "INSERT INTO journal_entries (branch_id, fiscal_year_id, accounting_period_id, journal_number, journal_date, posting_status, created_by) VALUES (?, ?, ?, 'T005-DIRECT-POST', '2026-12-15', 'POSTED', ?)",
      [branchId, fiscalYearId, periodId, userId],
    ),
    error => (error as { code?: string }).code === "ER_SIGNAL_EXCEPTION",
    "The database must not allow inserting an already-posted journal header.",
  );
  const [entryCountAfterDirectWrite] = await pool.query("SELECT COUNT(*) AS count FROM journal_entries");
  assert.equal(Number(entryCountAfterDirectWrite[0].count), Number(entryCountBeforeDirectWrite[0].count));
  const [draftResult] = await pool.execute(
    "INSERT INTO journal_entries (branch_id, fiscal_year_id, accounting_period_id, journal_number, journal_date, posting_status, created_by) VALUES (?, ?, ?, 'T005-UNBALANCED-DRAFT', '2026-12-15', 'DRAFT', ?)",
    [branchId, fiscalYearId, periodId, userId],
  );
  const draftJournalId = Number((draftResult as { insertId: number }).insertId);
  await assert.rejects(
    pool.execute("UPDATE journal_entries SET posting_status = 'POSTED' WHERE journal_id = ?", [draftJournalId]),
    error => (error as { code?: string }).code === "ER_SIGNAL_EXCEPTION",
    "The database must reject posting a draft with no balanced lines.",
  );
  await pool.execute("DELETE FROM journal_entries WHERE journal_id = ?", [draftJournalId]);
  const [moveDraftResult] = await pool.execute(
    "INSERT INTO journal_entries (branch_id, fiscal_year_id, accounting_period_id, journal_number, journal_date, posting_status, created_by) VALUES (?, ?, ?, 'T005-MOVE-LINE', '2026-12-15', 'DRAFT', ?)",
    [branchId, fiscalYearId, periodId, userId],
  );
  const moveDraftId = Number((moveDraftResult as { insertId: number }).insertId);
  await pool.execute(
    "INSERT INTO journal_lines (journal_id, account_id, debit, credit) VALUES (?, ?, '1.00', '0.00')",
    [moveDraftId, cashAccountId],
  );
  await assert.rejects(
    pool.execute("UPDATE journal_lines SET journal_id = ? WHERE journal_id = ?", [posted.journalId, moveDraftId]),
    error => (error as { code?: string }).code === "ER_SIGNAL_EXCEPTION",
    "Draft journal lines must not be moved into a posted journal.",
  );
  await pool.execute("DELETE FROM journal_entries WHERE journal_id = ?", [moveDraftId]);

  const reversed = await accountingCaller.reverseJournal({
    journalId: posted.journalId,
    journalDate: "2026-12-20",
    description: "Reverse mistaken capital contribution",
  });
  assert.equal(reversed.status, "POSTED");
  const [originalRows] = await pool.query(
    "SELECT posting_status FROM journal_entries WHERE journal_id = ?",
    [posted.journalId],
  );
  const [reversalRows] = await pool.query(
    "SELECT reversal_of_journal_id, posting_status FROM journal_entries WHERE journal_id = ?",
    [reversed.reversalJournalId],
  );
  assert.equal(originalRows[0].posting_status, "REVERSED");
  assert.deepEqual([Number(reversalRows[0].reversal_of_journal_id), reversalRows[0].posting_status], [posted.journalId, "POSTED"]);
  const [reversalLines] = await pool.query(
    "SELECT account_id, debit, credit FROM journal_lines WHERE journal_id = ? ORDER BY journal_line_id",
    [reversed.reversalJournalId],
  );
  assert.deepEqual(
    reversalLines.map((row: { account_id: number; debit: string; credit: string }) =>
      [Number(row.account_id), row.debit, row.credit]),
    [[cashAccountId, "0.00", "250.50"], [capitalAccountId, "250.50", "0.00"]],
  );
  await assert.rejects(
    accountingCaller.reverseJournal({
      journalId: posted.journalId,
      journalDate: "2026-12-21",
      description: "Attempt duplicate reversal",
    }),
    error => (error as { code?: string }).code === "CONFLICT",
    "A posted journal must not be reversed twice.",
  );

  await pool.query(`
    CREATE TRIGGER reject_accounting_audit
    BEFORE INSERT ON audit_logs
    FOR EACH ROW
    BEGIN
      IF NEW.module_name = 'accounting' THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'simulated audit failure';
      END IF;
    END
  `);
  const [entryCountBeforeRollback] = await pool.query("SELECT COUNT(*) AS count FROM journal_entries");
  await assert.rejects(
    accountantAccounting.postJournal(balancedEntry),
    error => (error as { code?: string }).code === "INTERNAL_SERVER_ERROR",
    "Posting and its audit record must roll back together.",
  );
  await pool.query("DROP TRIGGER reject_accounting_audit");
  const [entryCountAfterRollback] = await pool.query("SELECT COUNT(*) AS count FROM journal_entries");
  const [auditCount] = await pool.query(
    "SELECT COUNT(*) AS count FROM audit_logs WHERE module_name = 'accounting' AND record_type = 'journal_entry'",
  );
  assert.equal(Number(entryCountAfterRollback[0].count), Number(entryCountBeforeRollback[0].count));
  assert.equal(Number(auditCount[0].count), 4);

  console.log("MySQL balanced accounting passed: exact debit/credit totals, period checks, accountant posting, database guards, reversals, audit, and rollback.");
} finally {
  await closeDb();
  await pool.end();
}
