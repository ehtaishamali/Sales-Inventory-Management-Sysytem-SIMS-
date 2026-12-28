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
  assert.equal(tables.length, 0, `${databaseName} must be empty before the finalization test.`);
  await migrate(drizzle(pool), { migrationsFolder: resolve("drizzle") });

  const [branchRows] = await pool.query("SELECT branch_id FROM branches WHERE branch_code = 'HQ'");
  const branchId = Number(branchRows[0].branch_id);
  const [yearResult] = await pool.execute(
    "INSERT INTO fiscal_years (branch_id, year_name, start_date, end_date) VALUES (?, 'T006 T007 Test Year', '2026-01-01', '2026-12-31')",
    [branchId],
  );
  const fiscalYearId = Number((yearResult as { insertId: number }).insertId);
  await pool.execute(
    "INSERT INTO accounting_periods (fiscal_year_id, period_name, start_date, end_date) VALUES (?, 'December', '2026-12-01', '2026-12-31')",
    [fiscalYearId],
  );
  const [warehouseRows] = await pool.query("SELECT warehouse_id FROM warehouses WHERE branch_id = ? AND warehouse_code = 'MAIN'", [branchId]);
  const warehouseId = Number(warehouseRows[0].warehouse_id);
  const [productRows] = await pool.query(
    "SELECT p.product_id, p.category_id, p.unit_id FROM products p LIMIT 1",
  );
  let productId: number;
  if (productRows.length) {
    productId = Number(productRows[0].product_id);
  } else {
    const [categoryRows] = await pool.query("SELECT category_id FROM inventory_categories LIMIT 1");
    const [unitRows] = await pool.query("SELECT unit_id FROM units LIMIT 1");
    const [productResult] = await pool.execute(
      "INSERT INTO products (category_id, unit_id, sku, product_name, purchase_price, selling_price, wholesale_price, minimum_stock) VALUES (?, ?, 'T006-SKU', 'Finalize Test Product', '5.00', '10.00', '8.00', '0.000')",
      [Number(categoryRows[0].category_id), Number(unitRows[0].unit_id)],
    );
    productId = Number((productResult as { insertId: number }).insertId);
  }
  await pool.execute(
    "INSERT INTO stock_balances (branch_id, warehouse_id, product_id, quantity_on_hand) VALUES (?, ?, ?, '10.000')",
    [branchId, warehouseId, productId],
  );
  const [customerResult] = await pool.execute(
    "INSERT INTO contacts (branch_id, contact_code, contact_type, contact_name) VALUES (?, 'T006-CUST', 'CUSTOMER', 'Finalize Test Customer')",
    [branchId],
  );
  const customerContactId = Number((customerResult as { insertId: number }).insertId);
  const [customerProfileResult] = await pool.execute(
    "INSERT INTO customer_profiles (contact_id, credit_limit) VALUES (?, '100.00')",
    [customerContactId],
  );
  const customerId = Number((customerProfileResult as { insertId: number }).insertId);
  const [supplierContactResult] = await pool.execute(
    "INSERT INTO contacts (branch_id, contact_code, contact_type, contact_name) VALUES (?, 'T007-SUP', 'SUPPLIER', 'Finalize Test Supplier')",
    [branchId],
  );
  const [supplierProfileResult] = await pool.execute(
    "INSERT INTO supplier_profiles (contact_id) VALUES (?)",
    [Number((supplierContactResult as { insertId: number }).insertId)],
  );
  const supplierId = Number((supplierProfileResult as { insertId: number }).insertId);
  const [lowCreditContactResult] = await pool.execute(
    "INSERT INTO contacts (branch_id, contact_code, contact_type, contact_name) VALUES (?, 'T006-LOW', 'CUSTOMER', 'Low Credit Customer')",
    [branchId],
  );
  const [lowCreditProfileResult] = await pool.execute(
    "INSERT INTO customer_profiles (contact_id, credit_limit) VALUES (?, '10.00')",
    [Number((lowCreditContactResult as { insertId: number }).insertId)],
  );
  const lowCreditCustomerId = Number((lowCreditProfileResult as { insertId: number }).insertId);
  const [userResult] = await pool.execute("INSERT INTO users (openId, name) VALUES ('t006-finalize-admin', 'Finalize Test Admin')");
  const userId = Number((userResult as { insertId: number }).insertId);
  const [salespersonResult] = await pool.execute("INSERT INTO users (openId, name) VALUES ('t006-finalize-salesperson', 'Finalize Test Salesperson')");
  const salespersonId = Number((salespersonResult as { insertId: number }).insertId);
  const [salespersonRoleRows] = await pool.query("SELECT role_id FROM roles WHERE role_name = 'Salesperson'");
  const [accountantResult] = await pool.execute("INSERT INTO users (openId, name) VALUES ('t006-finalize-accountant', 'Finalize Test Accountant')");
  const accountantId = Number((accountantResult as { insertId: number }).insertId);
  const [accountantRoleRows] = await pool.query("SELECT role_id FROM roles WHERE role_name = 'Accountant'");
  await pool.execute("INSERT INTO user_roles (user_id, role_id, branch_id) VALUES (?, ?, ?)", [
    salespersonId,
    Number(salespersonRoleRows[0].role_id),
    branchId,
  ]);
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
  const adminCaller = caller({ id: userId, role: "admin" });
  const salespersonCaller = caller({ id: salespersonId, role: "user" });
  const accountantCaller = caller({ id: accountantId, role: "user" });
  const salesRouter = adminCaller.erp.sales as unknown as {
    createDraft(input: { customerId?: number; lines: { productId: number; quantity: number }[] }): Promise<{ saleId: number; grandTotal: string }>;
    finalize(input: { saleId: number; saleDate: string }): Promise<{ saleId: number; journalNumber: string; status: string }>;
  };
  const purchasesRouter = adminCaller.erp.purchases as unknown as {
    createDraft(input: { supplierId: number; lines: { productId: number; quantity: number }[] }): Promise<{ purchaseId: number; grandTotal: string }>;
    finalize(input: { purchaseId: number; purchaseDate: string }): Promise<{ purchaseId: number; journalNumber: string; status: string }>;
  };
  const saleDraft = await salesRouter.createDraft({
    customerId,
    lines: [{ productId, quantity: 1 }, { productId, quantity: 2 }],
  });
  await assert.rejects(
    salespersonCaller.erp.sales.finalize({ saleId: saleDraft.saleId, saleDate: "2026-12-15" }),
    error => (error as { code?: string }).code === "FORBIDDEN",
    "Salesperson must not finalize sales invoices.",
  );
  await assert.rejects(
    salespersonCaller.erp.purchases.finalize({ purchaseId: 1, purchaseDate: "2026-12-15" }),
    error => (error as { code?: string }).code === "FORBIDDEN",
    "Salesperson must not finalize purchase invoices.",
  );
  assert.equal((await accountantCaller.erp.sales.finalizationOptions()).periods.length, 1);
  assert.equal((await accountantCaller.erp.purchases.finalizationOptions()).periods.length, 1);
  const [saleItemsBefore] = await pool.execute(
    "SELECT quantity, line_total FROM sale_items WHERE sale_id = ?",
    [saleDraft.saleId],
  );
  assert.deepEqual(saleItemsBefore.map((item: { quantity: string; line_total: string }) => [item.quantity, item.line_total]), [["3.000", "30.00"]]);
  const finalizedSale = await salesRouter.finalize({ saleId: saleDraft.saleId, saleDate: "2026-12-15" });
  assert.equal(finalizedSale.status, "FINALIZED");
  await assert.rejects(
    salesRouter.finalize({ saleId: saleDraft.saleId, saleDate: "2026-12-15" }),
    error => (error as { code?: string }).code === "CONFLICT",
    "A finalized sale cannot be posted a second time.",
  );
  const [saleState] = await pool.execute(
    "SELECT sale_status, grand_total, paid_amount, due_amount, journal_id FROM sales WHERE sale_id = ?",
    [saleDraft.saleId],
  );
  assert.deepEqual(
    [saleState[0].sale_status, saleState[0].grand_total, saleState[0].paid_amount, saleState[0].due_amount],
    ["FINALIZED", "30.00", "0.00", "30.00"],
  );
  assert.ok(Number(saleState[0].journal_id) > 0);
  const [stockAfterSale] = await pool.execute(
    "SELECT quantity_on_hand FROM stock_balances WHERE branch_id = ? AND warehouse_id = ? AND product_id = ?",
    [branchId, warehouseId, productId],
  );
  assert.equal(stockAfterSale[0].quantity_on_hand, "7.000");
  const [salePosting] = await pool.execute(
    "SELECT je.posting_status, SUM(jl.debit) AS debit_total, SUM(jl.credit) AS credit_total FROM journal_entries je JOIN journal_lines jl ON jl.journal_id = je.journal_id WHERE je.journal_id = ? GROUP BY je.journal_id",
    [Number(saleState[0].journal_id)],
  );
  assert.deepEqual([salePosting[0].posting_status, salePosting[0].debit_total, salePosting[0].credit_total], ["POSTED", "45.00", "45.00"]);

  const oversellDraft = await salesRouter.createDraft({ lines: [{ productId, quantity: 8 }] });
  await assert.rejects(
    salesRouter.finalize({ saleId: oversellDraft.saleId, saleDate: "2026-12-15" }),
    error => (error as { code?: string }).code === "PRECONDITION_FAILED",
    "Sales finalization must reject quantities above locked available stock.",
  );
  const [oversellState] = await pool.execute("SELECT sale_status, journal_id FROM sales WHERE sale_id = ?", [oversellDraft.saleId]);
  assert.deepEqual([oversellState[0].sale_status, oversellState[0].journal_id], ["DRAFT", null]);

  const lowCreditDraft = await salesRouter.createDraft({
    customerId: lowCreditCustomerId,
    lines: [{ productId, quantity: 1 }, { productId, quantity: 1 }],
  });
  await assert.rejects(
    salesRouter.finalize({ saleId: lowCreditDraft.saleId, saleDate: "2026-12-15" }),
    error => (error as { code?: string }).code === "PRECONDITION_FAILED",
    "Sales finalization must enforce the customer's configured credit limit.",
  );
  const [lowCreditState] = await pool.execute("SELECT sale_status, journal_id FROM sales WHERE sale_id = ?", [lowCreditDraft.saleId]);
  assert.deepEqual([lowCreditState[0].sale_status, lowCreditState[0].journal_id], ["DRAFT", null]);

  const purchaseDraft = await purchasesRouter.createDraft({
    supplierId,
    lines: [{ productId, quantity: 1 }, { productId, quantity: 2 }],
  });
  const [purchaseItemsBefore] = await pool.execute(
    "SELECT quantity, line_total FROM purchase_items WHERE purchase_id = ?",
    [purchaseDraft.purchaseId],
  );
  assert.deepEqual(purchaseItemsBefore.map((item: { quantity: string; line_total: string }) => [item.quantity, item.line_total]), [["3.000", "15.00"]]);
  const [purchaseItemRows] = await pool.execute("SELECT purchase_item_id FROM purchase_items WHERE purchase_id = ?", [purchaseDraft.purchaseId]);
  const inventoryRouter = adminCaller.erp.inventory as unknown as {
    receivePurchase(input: { purchaseId: number; lines: { purchaseItemId: number; quantity: string }[] }): Promise<{ status: string }>;
  };
  await inventoryRouter.receivePurchase({
    purchaseId: purchaseDraft.purchaseId,
    lines: [{ purchaseItemId: Number(purchaseItemRows[0].purchase_item_id), quantity: "1.000" }],
  });
  const [stockAfterPartialReceipt] = await pool.execute(
    "SELECT quantity_on_hand FROM stock_balances WHERE branch_id = ? AND warehouse_id = ? AND product_id = ?",
    [branchId, warehouseId, productId],
  );
  assert.equal(stockAfterPartialReceipt[0].quantity_on_hand, "8.000");
  const finalizedPurchase = await purchasesRouter.finalize({ purchaseId: purchaseDraft.purchaseId, purchaseDate: "2026-12-16" });
  assert.equal(finalizedPurchase.status, "FINALIZED");
  await assert.rejects(
    purchasesRouter.finalize({ purchaseId: purchaseDraft.purchaseId, purchaseDate: "2026-12-16" }),
    error => (error as { code?: string }).code === "CONFLICT",
    "A finalized purchase cannot be posted a second time.",
  );
  const [purchaseState] = await pool.execute(
    "SELECT purchase_status, grand_total, paid_amount, due_amount, journal_id FROM purchase_invoices WHERE purchase_id = ?",
    [purchaseDraft.purchaseId],
  );
  assert.deepEqual(
    [purchaseState[0].purchase_status, purchaseState[0].grand_total, purchaseState[0].paid_amount, purchaseState[0].due_amount],
    ["FINALIZED", "15.00", "0.00", "15.00"],
  );
  assert.ok(Number(purchaseState[0].journal_id) > 0);
  const [stockAfterPurchase] = await pool.execute(
    "SELECT quantity_on_hand FROM stock_balances WHERE branch_id = ? AND warehouse_id = ? AND product_id = ?",
    [branchId, warehouseId, productId],
  );
  assert.equal(stockAfterPurchase[0].quantity_on_hand, "10.000", "Finalization adds only unreceived purchase quantity.");
  const [purchasePosting] = await pool.execute(
    "SELECT je.posting_status, SUM(jl.debit) AS debit_total, SUM(jl.credit) AS credit_total FROM journal_entries je JOIN journal_lines jl ON jl.journal_id = je.journal_id WHERE je.journal_id = ? GROUP BY je.journal_id",
    [Number(purchaseState[0].journal_id)],
  );
  assert.deepEqual([purchasePosting[0].posting_status, purchasePosting[0].debit_total, purchasePosting[0].credit_total], ["POSTED", "15.00", "15.00"]);
  const [salesMovements] = await pool.execute(
    "SELECT movement_type, quantity FROM stock_movements WHERE reference_type = 'SALE' AND reference_id = ?",
    [saleDraft.saleId],
  );
  assert.deepEqual(salesMovements.map((movement: { movement_type: string; quantity: string }) => [movement.movement_type, movement.quantity]), [["OUT", "3.000"]]);
  const [purchaseMovements] = await pool.execute(
    "SELECT movement_type, quantity FROM stock_movements WHERE reference_type = 'PURCHASE' AND reference_id = ?",
    [purchaseDraft.purchaseId],
  );
  assert.deepEqual(purchaseMovements.map((movement: { movement_type: string; quantity: string }) => [movement.movement_type, movement.quantity]), [["IN", "2.000"]]);
  const [auditRows] = await pool.execute(
    "SELECT module_name, COUNT(*) AS count FROM audit_logs WHERE module_name IN ('sales', 'purchases') AND action = 'FINALIZED' GROUP BY module_name",
  );
  assert.equal(auditRows.length, 2);
  console.log("MySQL sales and purchase finalization passed: role permissions, merged lines, credit limit, overselling guard, received-stock reconciliation, balanced journals, audit, and idempotency.");
} finally {
  await closeDb();
  await pool.end();
}
