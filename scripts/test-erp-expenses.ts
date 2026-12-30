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
  assert.equal(tables.length, 0, `${databaseName} must be empty before the P1.2 expenses test.`);
  await migrate(drizzle(pool), { migrationsFolder: resolve("drizzle") });

  const [branchRows] = await pool.query("SELECT branch_id FROM branches WHERE branch_code = 'HQ'");
  const branchId = Number(branchRows[0].branch_id);
  const [yearResult] = await pool.execute(
    "INSERT INTO fiscal_years (branch_id, year_name, start_date, end_date) VALUES (?, 'P1.2 Test Year', '2026-01-01', '2026-12-31')",
    [branchId],
  );
  const fiscalYearId = Number((yearResult as { insertId: number }).insertId);
  await pool.execute(
    "INSERT INTO accounting_periods (fiscal_year_id, period_name, start_date, end_date) VALUES (?, 'December', '2026-12-01', '2026-12-31')",
    [fiscalYearId],
  );
  const [categoryRows] = await pool.query("SELECT category_id FROM expense_categories WHERE status = 1 LIMIT 1");
  const categoryId = Number(categoryRows[0].category_id);
  const [accountRows] = await pool.query("SELECT account_id FROM financial_accounts WHERE branch_id = ? LIMIT 1", [branchId]);
  const financialAccountId = Number(accountRows[0].account_id);
  await pool.execute("UPDATE financial_accounts SET current_balance = '500.00' WHERE account_id = ?", [financialAccountId]);
  const [methodRows] = await pool.query("SELECT payment_method_id FROM payment_methods WHERE affects_cash = 1 LIMIT 1");
  const paymentMethodId = Number(methodRows[0].payment_method_id);

  const [payeeResult] = await pool.execute(
    "INSERT INTO contacts (branch_id, contact_code, contact_type, contact_name) VALUES (?, 'EXP-PAYEE', 'SUPPLIER', 'Utility Company')",
    [branchId],
  );
  const payeeContactId = Number((payeeResult as { insertId: number }).insertId);

  const [adminResult] = await pool.execute("INSERT INTO users (openId, name) VALUES ('p12-admin', 'P1.2 Admin')");
  const adminId = Number((adminResult as { insertId: number }).insertId);
  const [salesResult] = await pool.execute("INSERT INTO users (openId, name) VALUES ('p12-sales', 'P1.2 Salesperson')");
  const salesId = Number((salesResult as { insertId: number }).insertId);
  const [salesRoleRows] = await pool.query("SELECT role_id FROM roles WHERE role_name = 'Salesperson'");
  await pool.execute("INSERT INTO user_roles (user_id, role_id, branch_id) VALUES (?, ?, ?)", [
    salesId, Number(salesRoleRows[0].role_id), branchId,
  ]);
  const [acctResult] = await pool.execute("INSERT INTO users (openId, name) VALUES ('p12-acct', 'P1.2 Accountant')");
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
  const admin = caller({ id: adminId, role: "admin" });
  const salesperson = caller({ id: salesId, role: "user" });
  const accountant = caller({ id: acctId, role: "user" });

  // 1. Create pending expense and verify permission guards
  const exp1 = await admin.erp.expenses.createPending({
    categoryId,
    expenseDate: "2026-12-10",
    description: "December electricity bill",
    totalAmount: 200,
    payeeContactId,
    referenceNumber: "UTIL-1201",
  });
  assert.equal(exp1.approvalStatus, "PENDING");
  assert.equal(exp1.expenseStatus, "UNPAID");

  await assert.rejects(
    salesperson.erp.expenses.approve({ expenseId: exp1.expenseId, postingDate: "2026-12-10" }),
    error => (error as { code?: string }).code === "FORBIDDEN",
    "Salesperson must not approve expenses.",
  );
  await assert.rejects(
    salesperson.erp.expenses.pay({
      expenseId: exp1.expenseId,
      amount: "50.00",
      paymentDate: "2026-12-10",
      financialAccountId,
      paymentMethodId,
    }),
    error => (error as { code?: string }).code === "FORBIDDEN",
    "Salesperson must not pay expenses.",
  );
  // Cannot pay pending expense before approval
  await assert.rejects(
    accountant.erp.expenses.pay({
      expenseId: exp1.expenseId,
      amount: "50.00",
      paymentDate: "2026-12-10",
      financialAccountId,
      paymentMethodId,
    }),
    error => (error as { code?: string }).code === "PRECONDITION_FAILED",
  );

  // 2. Reject a pending expense (no journal posted)
  const expReject = await admin.erp.expenses.createPending({
    categoryId,
    expenseDate: "2026-12-11",
    description: "Unapproved lunch",
    totalAmount: 50,
  });
  const rejected = await accountant.erp.expenses.reject({ expenseId: expReject.expenseId, reason: "Missing receipt" });
  assert.equal(rejected.approvalStatus, "REJECTED");
  const [rejectedRow] = await pool.execute("SELECT journal_id FROM expenses WHERE expense_id = ?", [expReject.expenseId]);
  assert.equal(rejectedRow[0].journal_id, null);

  // 3. Cancel a pending expense (no journal posted)
  const expCancelPending = await admin.erp.expenses.createPending({
    categoryId,
    expenseDate: "2026-12-11",
    description: "Duplicate submission",
    totalAmount: 75,
  });
  const cancelledPending = await accountant.erp.expenses.cancel({
    expenseId: expCancelPending.expenseId,
    cancelDate: "2026-12-11",
    reason: "Duplicate",
  });
  assert.equal(cancelledPending.approvalStatus, "CANCELLED");
  assert.equal(cancelledPending.reversalJournalNumber, null);

  // 4. Approve expense -> balanced journal, duplicate approval rejected, dashboard updated
  const approved1 = await accountant.erp.expenses.approve({ expenseId: exp1.expenseId, postingDate: "2026-12-12" });
  assert.equal(approved1.approvalStatus, "APPROVED");
  assert.ok(approved1.journalNumber);
  await assert.rejects(
    accountant.erp.expenses.approve({ expenseId: exp1.expenseId, postingDate: "2026-12-12" }),
    error => (error as { code?: string }).code === "CONFLICT",
  );
  const summaryAfterApprove = await admin.erp.dashboard.summary();
  assert.equal(summaryAfterApprove.expenses.count, 1);
  assert.equal(summaryAfterApprove.expenses.total, 200);

  // 5. Approve and cancel an unpaid expense -> reverses approval journal
  const expCancelApproved = await admin.erp.expenses.createPending({
    categoryId,
    expenseDate: "2026-12-12",
    description: "Cancelled repair quote",
    totalAmount: 100,
  });
  await accountant.erp.expenses.approve({ expenseId: expCancelApproved.expenseId, postingDate: "2026-12-12" });
  const cancelledApproved = await accountant.erp.expenses.cancel({
    expenseId: expCancelApproved.expenseId,
    cancelDate: "2026-12-13",
    reason: "Vendor withdrew quote",
  });
  assert.equal(cancelledApproved.approvalStatus, "CANCELLED");
  assert.ok(cancelledApproved.reversalJournalNumber);

  // 6. Partial payment -> overpayment guard -> final payment -> cannot cancel paid expense
  const pay1 = await accountant.erp.expenses.pay({
    expenseId: exp1.expenseId,
    amount: "80.00",
    paymentDate: "2026-12-13",
    financialAccountId,
    paymentMethodId,
    referenceNumber: "PAY-1",
  });
  assert.equal(pay1.expenseStatus, "PARTIAL");
  assert.equal(pay1.dueAmount, "120.00");

  await assert.rejects(
    accountant.erp.expenses.pay({
      expenseId: exp1.expenseId,
      amount: "150.00",
      paymentDate: "2026-12-13",
      financialAccountId,
      paymentMethodId,
    }),
    error => (error as { code?: string }).code === "BAD_REQUEST",
  );
  await assert.rejects(
    accountant.erp.expenses.cancel({
      expenseId: exp1.expenseId,
      cancelDate: "2026-12-13",
      reason: "Try cancel paid expense",
    }),
    error => (error as { code?: string }).code === "CONFLICT",
  );

  // Insufficient funds guard
  const expBig = await admin.erp.expenses.createPending({
    categoryId,
    expenseDate: "2026-12-13",
    description: "Large annual lease",
    totalAmount: 900,
  });
  await accountant.erp.expenses.approve({ expenseId: expBig.expenseId, postingDate: "2026-12-13" });
  await assert.rejects(
    accountant.erp.expenses.pay({
      expenseId: expBig.expenseId,
      amount: "900.00",
      paymentDate: "2026-12-14",
      financialAccountId,
      paymentMethodId,
    }),
    error => (error as { code?: string }).code === "BAD_REQUEST",
    "Cannot pay more than financial account balance.",
  );

  const pay2 = await accountant.erp.expenses.pay({
    expenseId: exp1.expenseId,
    amount: "120.00",
    paymentDate: "2026-12-14",
    financialAccountId,
    paymentMethodId,
    referenceNumber: "PAY-2",
  });
  assert.equal(pay2.expenseStatus, "PAID");
  assert.equal(pay2.dueAmount, "0.00");

  // Check list, payments, account balance, dayBook, and trial balance
  const expenseList = await accountant.erp.expenses.list();
  const row1 = expenseList.find(row => row.expenseId === exp1.expenseId);
  assert.ok(row1);
  assert.equal(row1.paidAmount, "200.00");
  assert.equal(row1.dueAmount, "0.00");
  assert.equal(row1.expenseStatus, "PAID");
  assert.equal(row1.payeeName, "Utility Company");

  const paymentRows = await accountant.erp.expenses.payments();
  assert.equal(paymentRows.length, 2);

  const [faRows] = await pool.execute("SELECT current_balance FROM financial_accounts WHERE account_id = ?", [financialAccountId]);
  assert.equal(faRows[0].current_balance, "300.00");

  const dayBookRows = await admin.erp.dayBook.list();
  assert.ok(dayBookRows.filter(row => row.sourceType === "EXPENSE_PAYMENT").length === 2);

  const [tbRows] = await pool.query(`
    SELECT COALESCE(SUM(jl.debit), 0) AS total_debit, COALESCE(SUM(jl.credit), 0) AS total_credit
    FROM journal_entries je
    JOIN journal_lines jl ON jl.journal_id = je.journal_id
    WHERE je.posting_status IN ('POSTED', 'REVERSED')
  `);
  assert.equal(tbRows[0].total_debit, tbRows[0].total_credit, "Trial balance must stay strictly balanced.");

  const [auditRows] = await pool.query(
    "SELECT action, COUNT(*) AS count FROM audit_logs WHERE module_name = 'expenses' GROUP BY action",
  );
  assert.ok(auditRows.length >= 4, "All expense lifecycle transitions must be audited.");

  console.log("MySQL P1.2 expenses lifecycle test passed.");
} finally {
  await closeDb();
  await pool.end();
}
