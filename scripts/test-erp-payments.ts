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
  assert.equal(tables.length, 0, `${databaseName} must be empty before the payments test.`);
  await migrate(drizzle(pool), { migrationsFolder: resolve("drizzle") });

  const [branchRows] = await pool.query("SELECT branch_id FROM branches WHERE branch_code = 'HQ'");
  const branchId = Number(branchRows[0].branch_id);
  const [yearResult] = await pool.execute(
    "INSERT INTO fiscal_years (branch_id, year_name, start_date, end_date) VALUES (?, 'T008 Payment Year', '2026-01-01', '2026-12-31')",
    [branchId],
  );
  const fiscalYearId = Number((yearResult as { insertId: number }).insertId);
  await pool.execute(
    "INSERT INTO accounting_periods (fiscal_year_id, period_name, start_date, end_date) VALUES (?, 'December', '2026-12-01', '2026-12-31')",
    [fiscalYearId],
  );
  const [financialRows] = await pool.query(
    "SELECT fa.account_id, fa.gl_account_id, coa.account_code FROM financial_accounts fa JOIN chart_of_accounts coa ON coa.account_id = fa.gl_account_id WHERE fa.branch_id = ? AND fa.status = 1 AND coa.account_code = '1000'",
    [branchId],
  );
  assert.ok(financialRows.length, "Bootstrap must provide a cash account.");
  const financialAccountId = Number(financialRows[0].account_id);
  const cashGlAccountId = Number(financialRows[0].gl_account_id);
  await pool.execute("UPDATE financial_accounts SET current_balance = '500.00' WHERE account_id = ?", [financialAccountId]);
  const [accountRows] = await pool.query(
    "SELECT account_id, account_code FROM chart_of_accounts WHERE branch_id = ? AND account_code IN ('1200', '2000')",
    [branchId],
  );
  const accountIds = new Map(accountRows.map((row: { account_id: number; account_code: string }) => [
    row.account_code,
    Number(row.account_id),
  ]));
  assert.ok(accountIds.has("1200") && accountIds.has("2000"), "Bootstrap must seed receivable and payable accounts.");
  const [methodRows] = await pool.query("SELECT payment_method_id FROM payment_methods WHERE method_code = 'CASH' AND status = 1");
  const paymentMethodId = Number(methodRows[0].payment_method_id);
  const [warehouseRows] = await pool.query("SELECT warehouse_id FROM warehouses WHERE branch_id = ? AND warehouse_code = 'MAIN'", [branchId]);
  const warehouseId = Number(warehouseRows[0].warehouse_id);
  const [userResult] = await pool.execute("INSERT INTO users (openId, name) VALUES ('t008-payments-admin', 'Payment Test Admin')");
  const userId = Number((userResult as { insertId: number }).insertId);

  const [customerResult] = await pool.execute(
    "INSERT INTO contacts (branch_id, contact_code, contact_type, contact_name) VALUES (?, 'T008-CUST', 'CUSTOMER', 'Payment Test Customer')",
    [branchId],
  );
  const customerContactId = Number((customerResult as { insertId: number }).insertId);
  const [customerProfileResult] = await pool.execute("INSERT INTO customer_profiles (contact_id, credit_limit) VALUES (?, '1000.00')", [customerContactId]);
  const customerId = Number((customerProfileResult as { insertId: number }).insertId);
  const [supplierResult] = await pool.execute(
    "INSERT INTO contacts (branch_id, contact_code, contact_type, contact_name) VALUES (?, 'T008-SUP', 'SUPPLIER', 'Payment Test Supplier')",
    [branchId],
  );
  const supplierContactId = Number((supplierResult as { insertId: number }).insertId);
  const [supplierProfileResult] = await pool.execute("INSERT INTO supplier_profiles (contact_id) VALUES (?)", [supplierContactId]);
  const supplierId = Number((supplierProfileResult as { insertId: number }).insertId);

  const [saleResult] = await pool.execute(
    "INSERT INTO sales (branch_id, warehouse_id, customer_id, invoice_number, sale_date, subtotal, grand_total, due_amount, payment_status, sale_status, created_by) VALUES (?, ?, ?, 'T008-SALE', '2026-12-10 10:00:00', '150.00', '150.00', '150.00', 'UNPAID', 'FINALIZED', 1)",
    [branchId, warehouseId, customerId],
  );
  const saleId = Number((saleResult as { insertId: number }).insertId);
  const [purchaseResult] = await pool.execute(
    "INSERT INTO purchase_invoices (branch_id, supplier_id, warehouse_id, purchase_invoice_number, purchase_date, subtotal, grand_total, due_amount, payment_status, purchase_status, created_by) VALUES (?, ?, ?, 'T008-PURCHASE', '2026-12-10 10:00:00', '200.00', '200.00', '200.00', 'UNPAID', 'FINALIZED', 1)",
    [branchId, supplierId, warehouseId],
  );
  const purchaseId = Number((purchaseResult as { insertId: number }).insertId);

  const { appRouter } = await import("../server/routers");
  const caller = appRouter.createCaller({
    req: {} as never,
    res: {} as never,
    user: { id: userId, role: "admin" } as never,
  });
  const salesPayments = caller.erp.sales as unknown as {
    receivePayment(input: {
      saleId: number;
      amount: string;
      paymentDate: string;
      financialAccountId: number;
      paymentMethodId: number;
      referenceNumber?: string;
    }): Promise<{ paymentId: number; journalNumber: string; dueAmount: string; paymentStatus: string }>;
  };
  const purchasePayments = caller.erp.purchases as unknown as {
    paySupplier(input: {
      purchaseId: number;
      amount: string;
      paymentDate: string;
      financialAccountId: number;
      paymentMethodId: number;
      referenceNumber?: string;
    }): Promise<{ paymentId: number; journalNumber: string; dueAmount: string; paymentStatus: string }>;
  };
  const salesOptions = caller.erp.sales as unknown as {
    paymentOptions(): Promise<{ accounts: { accountId: number }[]; methods: { paymentMethodId: number }[] }>;
  };
  const purchasesOptions = caller.erp.purchases as unknown as typeof salesOptions;
  const options = await salesOptions.paymentOptions();
  const supplierOptions = await purchasesOptions.paymentOptions();
  assert.ok(options.accounts.some(account => account.accountId === financialAccountId));
  assert.ok(options.methods.some(method => method.paymentMethodId === paymentMethodId));
  assert.ok(supplierOptions.accounts.some(account => account.accountId === financialAccountId));

  const receipt = await salesPayments.receivePayment({
    saleId,
    amount: "50.25",
    paymentDate: "2026-12-15",
    financialAccountId,
    paymentMethodId,
    referenceNumber: "CUST-RECEIPT-1",
  });
  assert.equal(receipt.paymentStatus, "PARTIAL");
  assert.equal(receipt.dueAmount, "99.75");
  await assert.rejects(
    salesPayments.receivePayment({ saleId, amount: "1.00", paymentDate: "2027-01-01", financialAccountId, paymentMethodId }),
    error => (error as { code?: string }).code === "PRECONDITION_FAILED",
    "Receipts outside an open fiscal period must be rejected.",
  );
  const [saleState] = await pool.execute("SELECT paid_amount, due_amount, payment_status FROM sales WHERE sale_id = ?", [saleId]);
  assert.deepEqual([saleState[0].paid_amount, saleState[0].due_amount, saleState[0].payment_status], ["50.25", "99.75", "PARTIAL"]);
  const [salePaymentRows] = await pool.execute("SELECT amount, status, journal_id FROM sale_payments WHERE payment_id = ?", [receipt.paymentId]);
  assert.deepEqual([salePaymentRows[0].amount, salePaymentRows[0].status], ["50.25", "COMPLETED"]);
  assert.ok(Number(salePaymentRows[0].journal_id) > 0);

  await assert.rejects(
    salesPayments.receivePayment({ saleId, amount: "100.00", paymentDate: "2026-12-15", financialAccountId, paymentMethodId }),
    error => (error as { code?: string }).code === "BAD_REQUEST",
    "A customer receipt cannot exceed the remaining invoice balance.",
  );
  await assert.rejects(
    salesPayments.receivePayment({ saleId, amount: "0.00", paymentDate: "2026-12-15", financialAccountId, paymentMethodId }),
    error => (error as { code?: string }).code === "BAD_REQUEST",
    "Zero-value receipts must be rejected.",
  );
  await assert.rejects(
    salesPayments.receivePayment({ saleId, amount: "-1.00", paymentDate: "2026-12-15", financialAccountId, paymentMethodId }),
    error => (error as { code?: string }).code === "BAD_REQUEST",
    "Negative receipts must be rejected.",
  );
  const concurrentReceipts = await Promise.allSettled([1, 2].map(() => salesPayments.receivePayment({
    saleId,
    amount: "99.75",
    paymentDate: "2026-12-15",
    financialAccountId,
    paymentMethodId,
  })));
  assert.equal(concurrentReceipts.filter(result => result.status === "fulfilled").length, 1);
  assert.equal(concurrentReceipts.filter(result => result.status === "rejected").length, 1);
  const [fullyPaidSale] = await pool.execute("SELECT paid_amount, due_amount, payment_status FROM sales WHERE sale_id = ?", [saleId]);
  assert.deepEqual([fullyPaidSale[0].paid_amount, fullyPaidSale[0].due_amount, fullyPaidSale[0].payment_status], ["150.00", "0.00", "PAID"]);

  const supplierPayment = await purchasePayments.paySupplier({
    purchaseId,
    amount: "75.30",
    paymentDate: "2026-12-16",
    financialAccountId,
    paymentMethodId,
    referenceNumber: "SUP-PAYMENT-1",
  });
  assert.equal(supplierPayment.paymentStatus, "PARTIAL");
  assert.equal(supplierPayment.dueAmount, "124.70");
  const [purchaseState] = await pool.execute(
    "SELECT paid_amount, due_amount, payment_status FROM purchase_invoices WHERE purchase_id = ?",
    [purchaseId],
  );
  assert.deepEqual([purchaseState[0].paid_amount, purchaseState[0].due_amount, purchaseState[0].payment_status], ["75.30", "124.70", "PARTIAL"]);
  await assert.rejects(
    purchasePayments.paySupplier({ purchaseId, amount: "124.71", paymentDate: "2026-12-16", financialAccountId, paymentMethodId }),
    error => (error as { code?: string }).code === "BAD_REQUEST",
    "Supplier payments cannot exceed the remaining invoice balance.",
  );
  await pool.execute("UPDATE financial_accounts SET current_balance = '10.00' WHERE account_id = ?", [financialAccountId]);
  await assert.rejects(
    purchasePayments.paySupplier({ purchaseId, amount: "11.00", paymentDate: "2026-12-16", financialAccountId, paymentMethodId }),
    error => (error as { code?: string }).code === "BAD_REQUEST",
    "Supplier payments cannot overdraw the selected financial account.",
  );
  await pool.execute("UPDATE financial_accounts SET current_balance = '574.70' WHERE account_id = ?", [financialAccountId]);
  const [purchasePaymentRows] = await pool.execute("SELECT amount, status, journal_id FROM purchase_payments WHERE payment_id = ?", [supplierPayment.paymentId]);
  assert.deepEqual([purchasePaymentRows[0].amount, purchasePaymentRows[0].status], ["75.30", "COMPLETED"]);
  assert.ok(Number(purchasePaymentRows[0].journal_id) > 0);
  await assert.rejects(
    purchasePayments.paySupplier({ purchaseId, amount: "10.00", paymentDate: "2026-12-16", financialAccountId: 999999, paymentMethodId }),
    error => (error as { code?: string }).code === "BAD_REQUEST",
    "An unavailable financial account must not partially post a payment.",
  );
  const [unmodifiedPurchase] = await pool.execute(
    "SELECT paid_amount, due_amount FROM purchase_invoices WHERE purchase_id = ?",
    [purchaseId],
  );
  assert.deepEqual([unmodifiedPurchase[0].paid_amount, unmodifiedPurchase[0].due_amount], ["75.30", "124.70"]);

  const finalSupplierPayment = await purchasePayments.paySupplier({
    purchaseId,
    amount: "124.70",
    paymentDate: "2026-12-16",
    financialAccountId,
    paymentMethodId,
  });
  assert.equal(finalSupplierPayment.paymentStatus, "PAID");
  assert.equal(finalSupplierPayment.dueAmount, "0.00");
  await assert.rejects(
    purchasePayments.paySupplier({ purchaseId, amount: "0.01", paymentDate: "2026-12-16", financialAccountId, paymentMethodId }),
    error => (error as { code?: string }).code === "CONFLICT",
    "A fully paid supplier invoice cannot accept another payment.",
  );
  await assert.rejects(
    purchasePayments.paySupplier({ purchaseId, amount: "0.00", paymentDate: "2026-12-16", financialAccountId, paymentMethodId }),
    error => (error as { code?: string }).code === "BAD_REQUEST",
    "Zero-value supplier payments must be rejected.",
  );
  await assert.rejects(
    purchasePayments.paySupplier({ purchaseId, amount: "-0.01", paymentDate: "2026-12-16", financialAccountId, paymentMethodId }),
    error => (error as { code?: string }).code === "BAD_REQUEST",
    "Negative supplier payments must be rejected.",
  );
  const [journals] = await pool.execute(
    "SELECT je.journal_id, je.posting_status, SUM(jl.debit) AS debit_total, SUM(jl.credit) AS credit_total FROM journal_entries je JOIN journal_lines jl ON jl.journal_id = je.journal_id WHERE je.source_type IN ('CUSTOMER_RECEIPT', 'SUPPLIER_PAYMENT') GROUP BY je.journal_id, je.posting_status ORDER BY je.journal_id",
  );
  assert.equal(journals.length, 4);
  for (const journal of journals) {
    assert.equal(journal.posting_status, "POSTED");
    assert.equal(journal.debit_total, journal.credit_total);
  }
  const [customerLedger] = await pool.execute(
    "SELECT jl.account_id, jl.debit, jl.credit, jl.contact_id FROM journal_lines jl JOIN journal_entries je ON je.journal_id = jl.journal_id WHERE je.source_type = 'CUSTOMER_RECEIPT' AND je.journal_id = ? ORDER BY jl.journal_line_id",
    [Number(salePaymentRows[0].journal_id)],
  );
  assert.deepEqual(
    customerLedger.map((line: { account_id: number; debit: string; credit: string; contact_id: number }) => [
      Number(line.account_id),
      line.debit,
      line.credit,
      Number(line.contact_id),
    ]),
    [[cashGlAccountId, "50.25", "0.00", customerContactId], [accountIds.get("1200"), "0.00", "50.25", customerContactId]],
  );
  const [supplierLedger] = await pool.execute(
    "SELECT jl.account_id, jl.debit, jl.credit, jl.contact_id FROM journal_lines jl JOIN journal_entries je ON je.journal_id = jl.journal_id WHERE je.source_type = 'SUPPLIER_PAYMENT' AND je.journal_id = ? ORDER BY jl.journal_line_id",
    [Number(purchasePaymentRows[0].journal_id)],
  );
  assert.deepEqual(
    supplierLedger.map((line: { account_id: number; debit: string; credit: string; contact_id: number }) => [
      Number(line.account_id),
      line.debit,
      line.credit,
      Number(line.contact_id),
    ]),
    [[accountIds.get("2000"), "75.30", "0.00", supplierContactId], [cashGlAccountId, "0.00", "75.30", supplierContactId]],
  );

  const [auditRows] = await pool.execute(
    "SELECT module_name, action, COUNT(*) AS count FROM audit_logs WHERE module_name IN ('sales', 'purchases') AND action IN ('RECEIVED_PAYMENT', 'PAID_SUPPLIER') GROUP BY module_name, action",
  );
  assert.equal(auditRows.length, 2);
  const [accountBalance] = await pool.execute("SELECT current_balance FROM financial_accounts WHERE account_id = ?", [financialAccountId]);
  assert.equal(accountBalance[0].current_balance, "450.00");

  const [accountantRole] = await pool.query("SELECT role_id FROM roles WHERE role_name = 'Accountant'");
  const [accountantResult] = await pool.execute("INSERT INTO users (openId, name) VALUES ('t008-accountant', 'Payment Test Accountant')");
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
  const accountantSales = accountantCaller.erp.sales as unknown as typeof salesOptions;
  assert.ok((await accountantSales.paymentOptions()).accounts.length > 0, "Accountants should be authorized to view payment options.");

  const [salespersonRole] = await pool.query("SELECT role_id FROM roles WHERE role_name = 'Salesperson'");
  const [salespersonResult] = await pool.execute("INSERT INTO users (openId, name) VALUES ('t008-salesperson', 'Payment Test Salesperson')");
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
  const salespersonSales = salespersonCaller.erp.sales as unknown as typeof salesOptions;
  await assert.rejects(
    salespersonSales.paymentOptions(),
    error => (error as { code?: string }).code === "FORBIDDEN",
    "Payment operations must be denied to roles without the dedicated permission.",
  );
  console.log("MySQL payments passed: receipts, supplier payments, exact balances, overpayment/negative/concurrency guards, balanced contact ledgers, and audit.");
} finally {
  await closeDb();
  await pool.end();
}
