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
  assert.equal(tables.length, 0, `${databaseName} must be empty before the P1.1 returns test.`);
  await migrate(drizzle(pool), { migrationsFolder: resolve("drizzle") });

  const [branchRows] = await pool.query("SELECT branch_id FROM branches WHERE branch_code = 'HQ'");
  const branchId = Number(branchRows[0].branch_id);
  const [yearResult] = await pool.execute(
    "INSERT INTO fiscal_years (branch_id, year_name, start_date, end_date) VALUES (?, 'P1.1 Test Year', '2026-01-01', '2026-12-31')",
    [branchId],
  );
  const fiscalYearId = Number((yearResult as { insertId: number }).insertId);
  await pool.execute(
    "INSERT INTO accounting_periods (fiscal_year_id, period_name, start_date, end_date) VALUES (?, 'December', '2026-12-01', '2026-12-31')",
    [fiscalYearId],
  );
  const [warehouseRows] = await pool.query("SELECT warehouse_id FROM warehouses WHERE branch_id = ? AND warehouse_code = 'MAIN'", [branchId]);
  const warehouseId = Number(warehouseRows[0].warehouse_id);
  const [categoryRows] = await pool.query("SELECT category_id FROM inventory_categories LIMIT 1");
  const [unitRows] = await pool.query("SELECT unit_id FROM units LIMIT 1");
  const [productResult] = await pool.execute(
    "INSERT INTO products (category_id, unit_id, sku, product_name, purchase_price, selling_price, wholesale_price, minimum_stock) VALUES (?, ?, 'P11-SKU', 'Returns Test Product', '5.00', '10.00', '8.00', '0.000')",
    [Number(categoryRows[0].category_id), Number(unitRows[0].unit_id)],
  );
  const productId = Number((productResult as { insertId: number }).insertId);
  await pool.execute(
    "INSERT INTO stock_balances (branch_id, warehouse_id, product_id, quantity_on_hand) VALUES (?, ?, ?, '20.000')",
    [branchId, warehouseId, productId],
  );
  const [accountRows] = await pool.query("SELECT account_id FROM financial_accounts WHERE branch_id = ? LIMIT 1", [branchId]);
  const financialAccountId = Number(accountRows[0].account_id);
  await pool.execute("UPDATE financial_accounts SET current_balance = '1000.00' WHERE account_id = ?", [financialAccountId]);
  const [methodRows] = await pool.query("SELECT payment_method_id FROM payment_methods WHERE affects_cash = 1 LIMIT 1");
  const paymentMethodId = Number(methodRows[0].payment_method_id);

  const [customerContactResult] = await pool.execute(
    "INSERT INTO contacts (branch_id, contact_code, contact_type, contact_name) VALUES (?, 'P11-CUST', 'CUSTOMER', 'Returns Customer')",
    [branchId],
  );
  const [customerProfileResult] = await pool.execute(
    "INSERT INTO customer_profiles (contact_id, credit_limit) VALUES (?, '500.00')",
    [Number((customerContactResult as { insertId: number }).insertId)],
  );
  const customerId = Number((customerProfileResult as { insertId: number }).insertId);

  const [supplierContactResult] = await pool.execute(
    "INSERT INTO contacts (branch_id, contact_code, contact_type, contact_name) VALUES (?, 'P11-SUP', 'SUPPLIER', 'Returns Supplier')",
    [branchId],
  );
  const [supplierProfileResult] = await pool.execute(
    "INSERT INTO supplier_profiles (contact_id) VALUES (?)",
    [Number((supplierContactResult as { insertId: number }).insertId)],
  );
  const supplierId = Number((supplierProfileResult as { insertId: number }).insertId);

  const [adminResult] = await pool.execute("INSERT INTO users (openId, name) VALUES ('p11-admin', 'P1.1 Admin')");
  const adminId = Number((adminResult as { insertId: number }).insertId);
  const [salespersonResult] = await pool.execute("INSERT INTO users (openId, name) VALUES ('p11-sales', 'P1.1 Salesperson')");
  const salespersonId = Number((salespersonResult as { insertId: number }).insertId);
  const [salespersonRoleRows] = await pool.query("SELECT role_id FROM roles WHERE role_name = 'Salesperson'");
  await pool.execute("INSERT INTO user_roles (user_id, role_id, branch_id) VALUES (?, ?, ?)", [
    salespersonId,
    Number(salespersonRoleRows[0].role_id),
    branchId,
  ]);
  const [accountantResult] = await pool.execute("INSERT INTO users (openId, name) VALUES ('p11-acct', 'P1.1 Accountant')");
  const accountantId = Number((accountantResult as { insertId: number }).insertId);
  const [accountantRoleRows] = await pool.query("SELECT role_id FROM roles WHERE role_name = 'Accountant'");
  await pool.execute("INSERT INTO user_roles (user_id, role_id, branch_id) VALUES (?, ?, ?)", [
    accountantId,
    Number(accountantRoleRows[0].role_id),
    branchId,
  ]);

  const { appRouter } = await import("../server/routers");
  const caller = (user: object) => appRouter.createCaller({
    req: {} as never,
    res: {} as never,
    user: user as never,
  });
  const adminCaller = caller({ id: adminId, role: "admin" });
  const salespersonCaller = caller({ id: salespersonId, role: "user" });
  const accountantCaller = caller({ id: accountantId, role: "user" });

  // 1. Draft cancellation + permission guard
  const draftSale = await adminCaller.erp.sales.createDraft({ customerId, lines: [{ productId, quantity: 2 }] });
  await assert.rejects(
    salespersonCaller.erp.sales.cancel({ saleId: draftSale.saleId, cancelDate: "2026-12-15", reason: "Unauthorized" }),
    error => (error as { code?: string }).code === "FORBIDDEN",
    "Salesperson must not cancel sales invoices.",
  );
  const cancelledDraft = await accountantCaller.erp.sales.cancel({
    saleId: draftSale.saleId,
    cancelDate: "2026-12-15",
    reason: "Customer changed mind",
  });
  assert.equal(cancelledDraft.status, "CANCELLED");
  assert.equal(cancelledDraft.reversalJournalNumber, null);

  // 2. Finalized sale cancellation reverses stock & journal
  const finalizedCancelSale = await adminCaller.erp.sales.createDraft({ customerId, lines: [{ productId, quantity: 3 }] });
  await adminCaller.erp.sales.finalize({ saleId: finalizedCancelSale.saleId, saleDate: "2026-12-10" });
  const [stockAfterFinalize] = await pool.execute(
    "SELECT quantity_on_hand FROM stock_balances WHERE warehouse_id = ? AND product_id = ?",
    [warehouseId, productId],
  );
  assert.equal(stockAfterFinalize[0].quantity_on_hand, "17.000");
  const cancelledFinal = await adminCaller.erp.sales.cancel({
    saleId: finalizedCancelSale.saleId,
    cancelDate: "2026-12-11",
    reason: "Entered in error",
  });
  assert.equal(cancelledFinal.status, "CANCELLED");
  assert.ok(cancelledFinal.reversalJournalNumber);
  const [stockAfterCancel] = await pool.execute(
    "SELECT quantity_on_hand FROM stock_balances WHERE warehouse_id = ? AND product_id = ?",
    [warehouseId, productId],
  );
  assert.equal(stockAfterCancel[0].quantity_on_hand, "20.000");

  // 3. Paid sale -> partial return (restocked) -> credit note -> partial refund + apply remaining credit note to another invoice
  const sale1 = await adminCaller.erp.sales.createDraft({ customerId, lines: [{ productId, quantity: 5 }] });
  await adminCaller.erp.sales.finalize({ saleId: sale1.saleId, saleDate: "2026-12-12" });
  await adminCaller.erp.sales.receivePayment({
    saleId: sale1.saleId,
    amount: "50.00",
    paymentDate: "2026-12-12",
    financialAccountId,
    paymentMethodId,
  });
  // Cannot cancel paid sale
  await assert.rejects(
    adminCaller.erp.sales.cancel({ saleId: sale1.saleId, cancelDate: "2026-12-13", reason: "Try cancel paid" }),
    error => (error as { code?: string }).code === "CONFLICT",
  );
  const sale1Items = await adminCaller.erp.sales.returnableItems({ saleId: sale1.saleId });
  assert.equal(sale1Items[0].remainingQuantity, "5.000");

  const ret1 = await adminCaller.erp.sales.createReturn({
    saleId: sale1.saleId,
    returnDate: "2026-12-13",
    reason: "Damaged box - 2 returned",
    lines: [{ saleItemId: sale1Items[0].saleItemId, quantity: "2.000", restock: true }],
  });
  assert.equal(ret1.refundAmount, "20.00");
  assert.equal(ret1.creditAmount, "20.00");
  assert.ok(ret1.creditNoteNumber);
  assert.equal(ret1.saleStatus, "FINALIZED");
  // Prevent over-return
  await assert.rejects(
    adminCaller.erp.sales.createReturn({
      saleId: sale1.saleId,
      returnDate: "2026-12-13",
      reason: "Over-return",
      lines: [{ saleItemId: sale1Items[0].saleItemId, quantity: "4.000", restock: true }],
    }),
    error => (error as { code?: string }).code === "BAD_REQUEST",
  );

  // Non-restocked return for remaining 3 items -> transitions sale to RETURNED
  const ret2 = await adminCaller.erp.sales.createReturn({
    saleId: sale1.saleId,
    returnDate: "2026-12-14",
    reason: "Defective units - scrap",
    lines: [{ saleItemId: sale1Items[0].saleItemId, quantity: "3.000", restock: false }],
  });
  assert.equal(ret2.saleStatus, "RETURNED");
  assert.equal(ret2.creditAmount, "30.00");
  const [stockAfterSalesReturns] = await pool.execute(
    "SELECT quantity_on_hand FROM stock_balances WHERE warehouse_id = ? AND product_id = ?",
    [warehouseId, productId],
  );
  // Started 20, sold 5 -> 15, restocked 2 -> 17 (3 scrapped, not restocked)
  assert.equal(stockAfterSalesReturns[0].quantity_on_hand, "17.000");

  // Issue refund for ret1 ($20)
  const refund1 = await adminCaller.erp.sales.issueRefund({
    returnId: ret1.returnId,
    amount: "20.00",
    refundDate: "2026-12-14",
    financialAccountId,
    paymentMethodId,
    referenceNumber: "REF-1",
  });
  assert.equal(refund1.remainingRefundable, "0.00");

  // Apply credit note from ret2 ($30) to a new finalized sale for the same customer
  const sale2 = await adminCaller.erp.sales.createDraft({ customerId, lines: [{ productId, quantity: 4 }] });
  await adminCaller.erp.sales.finalize({ saleId: sale2.saleId, saleDate: "2026-12-14" });
  const creditNotes = await adminCaller.erp.sales.creditNotes();
  const ret2Cn = creditNotes.find(cn => cn.salesReturnId === ret2.returnId);
  assert.ok(ret2Cn);
  assert.equal(ret2Cn.status, "ISSUED");
  assert.equal(ret2Cn.availableAmount, "30.00");
  const appliedCn = await adminCaller.erp.sales.applyCreditNote({
    creditNoteId: ret2Cn.creditNoteId,
    targetSaleId: sale2.saleId,
  });
  assert.equal(appliedCn.appliedAmount, "30.00");
  assert.equal(appliedCn.dueAmount, "10.00");

  // 4. Purchase cancellation, return, debit note, refund, and debit note application
  const draftPurchase = await adminCaller.erp.purchases.createDraft({ supplierId, lines: [{ productId, quantity: 5 }] });
  const cancelledPurDraft = await adminCaller.erp.purchases.cancel({
    purchaseId: draftPurchase.purchaseId,
    cancelDate: "2026-12-15",
    reason: "Duplicate draft",
  });
  assert.equal(cancelledPurDraft.status, "CANCELLED");

  const pur1 = await adminCaller.erp.purchases.createDraft({ supplierId, lines: [{ productId, quantity: 10 }] });
  await adminCaller.erp.purchases.finalize({ purchaseId: pur1.purchaseId, purchaseDate: "2026-12-15" });
  await adminCaller.erp.purchases.paySupplier({
    purchaseId: pur1.purchaseId,
    amount: "50.00",
    paymentDate: "2026-12-15",
    financialAccountId,
    paymentMethodId,
  });
  const pur1Items = await adminCaller.erp.purchases.returnableItems({ purchaseId: pur1.purchaseId });
  const pret1 = await adminCaller.erp.purchases.createReturn({
    purchaseId: pur1.purchaseId,
    returnDate: "2026-12-16",
    reason: "Wrong specification",
    lines: [{ purchaseItemId: pur1Items[0].purchaseItemId, quantity: "4.000" }],
  });
  assert.equal(pret1.totalAmount, "20.00");
  assert.equal(pret1.debitAmount, "20.00");
  assert.ok(pret1.debitNoteNumber);

  const prefund = await adminCaller.erp.purchases.receiveRefund({
    purchaseReturnId: pret1.purchaseReturnId,
    amount: "10.00",
    refundDate: "2026-12-16",
    financialAccountId,
    paymentMethodId,
  });
  assert.equal(prefund.remainingRefundable, "10.00");

  // Apply remaining $10 of debit note to another finalized purchase from the same supplier
  const pur2 = await adminCaller.erp.purchases.createDraft({ supplierId, lines: [{ productId, quantity: 4 }] });
  await adminCaller.erp.purchases.finalize({ purchaseId: pur2.purchaseId, purchaseDate: "2026-12-16" });
  const debitNotes = await adminCaller.erp.purchases.debitNotes();
  const dn1 = debitNotes.find(dn => dn.purchaseReturnId === pret1.purchaseReturnId);
  assert.ok(dn1);
  assert.equal(dn1.availableAmount, "10.00");
  const appliedDn = await adminCaller.erp.purchases.applyDebitNote({
    debitNoteId: dn1.debitNoteId,
    targetPurchaseId: pur2.purchaseId,
  });
  assert.equal(appliedDn.appliedAmount, "10.00");
  assert.equal(appliedDn.dueAmount, "10.00");

  // Verify trial balance stays strictly balanced across all posted P1.1 journals
  const [tbRows] = await pool.query(`
    SELECT COALESCE(SUM(jl.debit), 0) AS total_debit, COALESCE(SUM(jl.credit), 0) AS total_credit
    FROM journal_entries je
    JOIN journal_lines jl ON jl.journal_id = je.journal_id
    WHERE je.posting_status IN ('POSTED', 'REVERSED')
  `);
  assert.equal(tbRows[0].total_debit, tbRows[0].total_credit, "Double-entry ledger must stay strictly balanced.");

  console.log("MySQL P1.1 returns, cancellations, refunds, credit notes, and debit notes test passed.");
} finally {
  await closeDb();
  await pool.end();
}
