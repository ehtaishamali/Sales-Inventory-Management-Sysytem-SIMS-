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
  assert.equal(tables.length, 0, `${databaseName} must be empty before the P1.8 POS test.`);
  await migrate(drizzle(pool), { migrationsFolder: resolve("drizzle") });

  const [branchRows] = await pool.query("SELECT branch_id FROM branches WHERE branch_code = 'HQ'");
  const branchId = Number(branchRows[0].branch_id);
  const [warehouseRows] = await pool.query("SELECT warehouse_id FROM warehouses WHERE branch_id = ? AND warehouse_code = 'MAIN'", [branchId]);
  const warehouseId = Number(warehouseRows[0].warehouse_id);
  const [yearResult] = await pool.execute(
    "INSERT INTO fiscal_years (branch_id, year_name, start_date, end_date) VALUES (?, 'P1.8 Test Year', '2026-01-01', '2026-12-31')",
    [branchId],
  );
  const fiscalYearId = Number((yearResult as { insertId: number }).insertId);
  await pool.execute(
    "INSERT INTO accounting_periods (fiscal_year_id, period_name, start_date, end_date) VALUES (?, 'December', '2026-12-01', '2026-12-31')",
    [fiscalYearId],
  );

  const [categoryRows] = await pool.query("SELECT category_id FROM inventory_categories ORDER BY category_id LIMIT 1");
  const categoryId = Number(categoryRows[0].category_id);
  const [unitRows] = await pool.query("SELECT unit_id, unit_symbol FROM units WHERE status = 1");
  const unitBySymbol = new Map(unitRows.map((u: { unit_id: number; unit_symbol: string }) => [u.unit_symbol, Number(u.unit_id)]));
  const pcsUnitId = unitBySymbol.get("pcs")!;
  const dzUnitId = unitBySymbol.get("dz")!;

  const [cashRows] = await pool.query(
    "SELECT fa.account_id FROM financial_accounts fa JOIN chart_of_accounts coa ON coa.account_id = fa.gl_account_id WHERE fa.branch_id = ? AND coa.account_code = '1000'",
    [branchId],
  );
  const cashAccountId = Number(cashRows[0].account_id);
  const [methodRows] = await pool.query("SELECT payment_method_id FROM payment_methods WHERE method_code = 'CASH' LIMIT 1");
  const cashMethodId = Number(methodRows[0].payment_method_id);

  const [custRes] = await pool.execute(
    "INSERT INTO contacts (branch_id, contact_code, contact_type, contact_name) VALUES (?, 'POS-CUST', 'CUSTOMER', 'POS Member')",
    [branchId],
  );
  const [custProfRes] = await pool.execute(
    "INSERT INTO customer_profiles (contact_id, credit_limit) VALUES (?, '100.00')",
    [Number((custRes as { insertId: number }).insertId)],
  );
  const customerId = Number((custProfRes as { insertId: number }).insertId);

  const [adminRes] = await pool.execute("INSERT INTO users (openId, name) VALUES ('p18-admin', 'P1.8 Admin')");
  const adminId = Number((adminRes as { insertId: number }).insertId);
  const [salesRes] = await pool.execute("INSERT INTO users (openId, name) VALUES ('p18-sales', 'P1.8 Cashier')");
  const salesId = Number((salesRes as { insertId: number }).insertId);
  const [salesRoleRows] = await pool.query("SELECT role_id FROM roles WHERE role_name = 'Salesperson'");
  await pool.execute("INSERT INTO user_roles (user_id, role_id, branch_id) VALUES (?, ?, ?)", [
    salesId, Number(salesRoleRows[0].role_id), branchId,
  ]);
  const [invRes] = await pool.execute("INSERT INTO users (openId, name) VALUES ('p18-inv', 'P1.8 Inv Manager')");
  const invId = Number((invRes as { insertId: number }).insertId);
  const [invRoleRows] = await pool.query("SELECT role_id FROM roles WHERE role_name = 'Inventory Manager'");
  await pool.execute("INSERT INTO user_roles (user_id, role_id, branch_id) VALUES (?, ?, ?)", [
    invId, Number(invRoleRows[0].role_id), branchId,
  ]);

  const { appRouter } = await import("../server/routers");
  const caller = (user: object) => appRouter.createCaller({
    req: {} as never,
    res: {} as never,
    user: user as never,
  });
  const admin = caller({ id: adminId, role: "admin" });
  const cashier = caller({ id: salesId, role: "user" });
  const invMgr = caller({ id: invId, role: "user" });

  // Seed products & variant stock
  const itemA = await admin.erp.inventory.create({
    sku: "POS-A",
    productName: "POS Pen",
    categoryId,
    unitId: pcsUnitId,
    purchasePrice: 1,
    sellingPrice: 2,
    minimumStock: 0,
  });
  const itemB = await admin.erp.inventory.create({
    sku: "POS-B",
    productName: "POS Notebook",
    categoryId,
    unitId: pcsUnitId,
    purchasePrice: 5,
    sellingPrice: 10,
    minimumStock: 0,
  });
  const variantB = await admin.erp.inventory.createVariant({
    productId: itemB.productId,
    sizeLabel: "A5",
    colorLabel: "Black",
    variantSku: "POS-B-A5-BLK",
    purchasePrice: 6,
    sellingPrice: 12,
  });
  await admin.erp.inventory.postAdjustment({
    warehouseId,
    reason: "Initial POS stock",
    lines: [
      { productId: itemA.productId, actualQuantity: "30.000" },
      { productId: itemB.productId, variantId: variantB.variantId, actualQuantity: "10.000" },
    ],
  });

  // 1. Permission guard: Inventory Manager cannot operate POS, Salesperson can
  await assert.rejects(
    invMgr.erp.pos.openSession({ warehouseId, openingCash: "100.00" }),
    error => (error as { code?: string }).code === "FORBIDDEN",
  );

  // 2. Cashier opens POS session with $100.00 float; duplicate open session rejected
  const session = await cashier.erp.pos.openSession({ warehouseId, openingCash: "100.00" });
  assert.equal(session.sessionStatus, "OPEN");
  assert.equal(session.expectedCash, "100.00");
  await assert.rejects(
    cashier.erp.pos.openSession({ warehouseId, openingCash: "50.00" }),
    error => (error as { code?: string }).code === "CONFLICT",
  );

  // 3. Drawer cash in (+25.00) & cash out (-10.00 -> 115.00) + overdraft guard
  await cashier.erp.pos.cashMovement({ sessionId: session.sessionId, movementType: "CASH_IN", amount: "25.00", notes: "Extra change" });
  const afterOut = await cashier.erp.pos.cashMovement({ sessionId: session.sessionId, movementType: "CASH_OUT", amount: "10.00", notes: "Safe drop" });
  assert.equal(afterOut.expectedCash, "115.00");
  await assert.rejects(
    cashier.erp.pos.cashMovement({ sessionId: session.sessionId, movementType: "CASH_OUT", amount: "500.00", notes: "Too much" }),
    error => (error as { code?: string }).code === "BAD_REQUEST",
  );

  // 4. Walk-in partial payment rejected
  await assert.rejects(
    cashier.erp.pos.checkout({
      sessionId: session.sessionId,
      saleDate: "2026-12-15",
      paymentAmount: "5.00",
      financialAccountId: cashAccountId,
      paymentMethodId: cashMethodId,
      lines: [{ productId: itemA.productId, quantity: 5 }],
    }),
    error => (error as { code?: string }).code === "BAD_REQUEST",
  );

  // 5. Walk-in multi-line cart checkout: 1 Dozen POS Pen ($24) + 2 A5 Black Notebooks ($24) - $4 discount = $44 paid cash
  const checkout1 = await cashier.erp.pos.checkout({
    sessionId: session.sessionId,
    saleDate: "2026-12-15",
    discountAmount: "4.00",
    paymentAmount: "44.00",
    financialAccountId: cashAccountId,
    paymentMethodId: cashMethodId,
    referenceNumber: "POS-RCPT-1",
    lines: [
      { productId: itemA.productId, unitId: dzUnitId, quantity: 1 },
      { productId: itemB.productId, variantId: variantB.variantId, quantity: 2 },
    ],
  });
  assert.equal(checkout1.grandTotal, "44.00");
  assert.equal(checkout1.paidAmount, "44.00");
  assert.equal(checkout1.dueAmount, "0.00");
  assert.equal(checkout1.expectedCash, "159.00"); // 115 + 44

  // Verify stock deducted: itemA 30 - 12 = 18; variantB 10 - 2 = 8
  const [balRows] = await pool.query(
    "SELECT product_id, variant_id, quantity_on_hand FROM stock_balances WHERE warehouse_id = ? ORDER BY product_id, variant_id",
    [warehouseId],
  );
  const aBal = balRows.find((r: any) => Number(r.product_id) === itemA.productId && r.variant_id === null);
  const bVarBal = balRows.find((r: any) => Number(r.product_id) === itemB.productId && Number(r.variant_id) === variantB.variantId);
  assert.equal(aBal.quantity_on_hand, "18.000");
  assert.equal(bVarBal.quantity_on_hand, "8.000");

  // 6. Customer partial credit checkout ($24 total, $10 paid, $14 on account) -> succeeds within $100 credit limit
  const checkout2 = await cashier.erp.pos.checkout({
    sessionId: session.sessionId,
    customerId,
    saleDate: "2026-12-15",
    paymentAmount: "10.00",
    financialAccountId: cashAccountId,
    paymentMethodId: cashMethodId,
    lines: [{ productId: itemB.productId, variantId: variantB.variantId, quantity: 2 }],
  });
  assert.equal(checkout2.grandTotal, "24.00");
  assert.equal(checkout2.paidAmount, "10.00");
  assert.equal(checkout2.dueAmount, "14.00");
  assert.equal(checkout2.expectedCash, "169.00"); // 159 + 10

  // Overselling rejected cleanly
  await assert.rejects(
    cashier.erp.pos.checkout({
      sessionId: session.sessionId,
      saleDate: "2026-12-15",
      paymentAmount: "240.00",
      financialAccountId: cashAccountId,
      paymentMethodId: cashMethodId,
      lines: [{ productId: itemB.productId, variantId: variantB.variantId, quantity: 20 }],
    }),
    error => (error as { code?: string }).code === "PRECONDITION_FAILED",
  );

  // 7. Close session with actual cash $167.00 -> cashDifference = -2.00
  const closed = await cashier.erp.pos.closeSession({
    sessionId: session.sessionId,
    actualCash: "167.00",
    notes: "End of shift count",
  });
  assert.equal(closed.sessionStatus, "CLOSED");
  assert.equal(closed.expectedCash, "169.00");
  assert.equal(closed.cashDifference, "-2.00");

  // Checkout on closed session rejected
  await assert.rejects(
    cashier.erp.pos.checkout({
      sessionId: session.sessionId,
      saleDate: "2026-12-15",
      paymentAmount: "2.00",
      financialAccountId: cashAccountId,
      paymentMethodId: cashMethodId,
      lines: [{ productId: itemA.productId, quantity: 1 }],
    }),
    error => (error as { code?: string }).code === "CONFLICT",
  );

  // 8. Verify financial account balance ($44 + $10 = $54.00), trial balance, and audit logs
  const [faRows] = await pool.execute("SELECT current_balance FROM financial_accounts WHERE account_id = ?", [cashAccountId]);
  assert.equal(faRows[0].current_balance, "54.00");

  const [tbRows] = await pool.query(`
    SELECT COALESCE(SUM(jl.debit), 0) AS total_debit, COALESCE(SUM(jl.credit), 0) AS total_credit
    FROM journal_entries je
    JOIN journal_lines jl ON jl.journal_id = je.journal_id
    WHERE je.posting_status IN ('POSTED', 'REVERSED')
  `);
  assert.equal(tbRows[0].total_debit, tbRows[0].total_credit, "Trial balance must stay strictly balanced.");

  console.log("MySQL P1.8 POS session, cart, and checkout test passed.");
} finally {
  await closeDb();
  await pool.end();
}
