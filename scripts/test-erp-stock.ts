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
  assert.equal(tables.length, 0, `${databaseName} must be empty before the stock test.`);
  await migrate(drizzle(pool), { migrationsFolder: resolve("drizzle") });

  const [branchRows] = await pool.query("SELECT branch_id FROM branches WHERE branch_code = 'HQ'");
  const branchId = Number(branchRows[0].branch_id);
  const [warehouseRows] = await pool.query("SELECT warehouse_id FROM warehouses WHERE branch_id = ?", [branchId]);
  const warehouseId = Number(warehouseRows[0].warehouse_id);
  const [destinationResult] = await pool.execute(
    "INSERT INTO warehouses (branch_id, warehouse_code, warehouse_name) VALUES (?, 'TEST-DEST', 'Test Destination')",
    [branchId],
  );
  const destinationWarehouseId = Number((destinationResult as { insertId: number }).insertId);
  const [fiscalYearResult] = await pool.execute(
    "INSERT INTO fiscal_years (branch_id, year_name, start_date, end_date) VALUES (?, 'T004 Test Year', '2026-01-01', '2026-12-31')",
    [branchId],
  );
  const fiscalYearId = Number((fiscalYearResult as { insertId: number }).insertId);
  const [categoryRows] = await pool.query("SELECT category_id FROM inventory_categories ORDER BY category_id LIMIT 1");
  const categoryId = Number(categoryRows[0].category_id);
  const [unitRows] = await pool.query("SELECT unit_id FROM units ORDER BY unit_id LIMIT 1");
  const unitId = Number(unitRows[0].unit_id);

  const [userResult] = await pool.execute("INSERT INTO users (openId, name) VALUES ('t004-stock-user', 'Stock Test User')");
  const userId = Number((userResult as { insertId: number }).insertId);
  const [firstProductResult] = await pool.execute(
    "INSERT INTO products (category_id, unit_id, sku, product_name, purchase_price, selling_price) VALUES (?, ?, 'STOCK-OUT', 'Stock Decrease Test', '300.00', '500.00')",
    [categoryId, unitId],
  );
  const firstProductId = Number((firstProductResult as { insertId: number }).insertId);
  const [secondProductResult] = await pool.execute(
    "INSERT INTO products (category_id, unit_id, sku, product_name, purchase_price, selling_price) VALUES (?, ?, 'STOCK-IN', 'Stock Increase Test', '125.50', '220.00')",
    [categoryId, unitId],
  );
  const secondProductId = Number((secondProductResult as { insertId: number }).insertId);
  const [thirdProductResult] = await pool.execute(
    "INSERT INTO products (category_id, unit_id, sku, product_name, purchase_price, selling_price) VALUES (?, ?, 'STOCK-OPEN', 'Opening Stock Test', '80.00', '120.00')",
    [categoryId, unitId],
  );
  const thirdProductId = Number((thirdProductResult as { insertId: number }).insertId);
  await pool.execute(
    "INSERT INTO stock_balances (branch_id, warehouse_id, product_id, quantity_on_hand) VALUES (?, ?, ?, '10.000'), (?, ?, ?, '0.000')",
    [branchId, warehouseId, firstProductId, branchId, warehouseId, secondProductId],
  );

  const { appRouter } = await import("../server/routers");
  const caller = appRouter.createCaller({
    req: {} as never,
    res: {} as never,
    user: { id: userId, role: "admin" } as never,
  });

  const result = await caller.erp.inventory.postAdjustment({
    warehouseId,
    reason: "Physical count correction",
    lines: [
      { productId: firstProductId, actualQuantity: "7.250" },
      { productId: secondProductId, actualQuantity: "4.500" },
    ],
  });
  assert.equal(result.status, "POSTED");

  const [balances] = await pool.query(
    "SELECT product_id, quantity_on_hand FROM stock_balances WHERE warehouse_id = ? ORDER BY product_id",
    [warehouseId],
  );
  assert.deepEqual(balances.map((row: any) => [Number(row.product_id), row.quantity_on_hand]), [
    [firstProductId, "7.250"],
    [secondProductId, "4.500"],
  ]);

  const [movementRows] = await pool.query(
    "SELECT movement_type, quantity, unit_cost FROM stock_movements WHERE reference_type = 'STOCK_ADJUSTMENT' AND reference_id = ? ORDER BY movement_id",
    [result.adjustmentId],
  );
  assert.deepEqual(movementRows.map((row: any) => [row.movement_type, row.quantity, row.unit_cost]), [
    ["OUT", "2.750", "300.00"],
    ["IN", "4.500", "125.50"],
  ]);

  const [auditRows] = await pool.query(
    "SELECT user_id, branch_id, action, module_name, record_type, record_id FROM audit_logs WHERE record_type = 'stock_adjustment' AND record_id = ?",
    [String(result.adjustmentId)],
  );
  assert.equal(auditRows.length, 1);
  assert.deepEqual(
    [Number(auditRows[0].user_id), Number(auditRows[0].branch_id), auditRows[0].action, auditRows[0].module_name],
    [userId, branchId, "POSTED", "inventory"],
  );

  await pool.query(`
    CREATE TRIGGER reject_stock_audit
    BEFORE INSERT ON audit_logs
    FOR EACH ROW
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'simulated audit failure'
  `);
  await assert.rejects(
    caller.erp.inventory.postAdjustment({
      warehouseId,
      reason: "Must roll back if audit fails",
      lines: [{ productId: firstProductId, actualQuantity: "6.000" }],
    }),
    error => (error as { code?: string }).code === "INTERNAL_SERVER_ERROR",
  );
  await pool.query("DROP TRIGGER reject_stock_audit");

  const [afterRollback] = await pool.query(
    "SELECT quantity_on_hand FROM stock_balances WHERE warehouse_id = ? AND product_id = ?",
    [warehouseId, firstProductId],
  );
  const [adjustmentCounts] = await pool.query("SELECT COUNT(*) AS count FROM stock_adjustments");
  const [movementCounts] = await pool.query("SELECT COUNT(*) AS count FROM stock_movements");
  const [auditCounts] = await pool.query("SELECT COUNT(*) AS count FROM audit_logs WHERE record_type = 'stock_adjustment'");
  assert.equal(afterRollback[0].quantity_on_hand, "7.250");
  assert.equal(Number(adjustmentCounts[0].count), 1);
  assert.equal(Number(movementCounts[0].count), 2);
  assert.equal(Number(auditCounts[0].count), 1);

  const opening = await caller.erp.inventory.postOpeningStock({
    fiscalYearId,
    warehouseId,
    openingDate: "2026-01-01",
    lines: [{ productId: thirdProductId, quantity: "12.375", unitCost: "80.00" }],
  });
  assert.equal(opening.status, "POSTED");
  const [openingBalance] = await pool.query(
    "SELECT quantity_on_hand FROM stock_balances WHERE warehouse_id = ? AND product_id = ?",
    [warehouseId, thirdProductId],
  );
  assert.equal(openingBalance[0].quantity_on_hand, "12.375");
  const [openingMovement] = await pool.query(
    "SELECT movement_type, quantity, unit_cost FROM stock_movements WHERE reference_type = 'OPENING_STOCK' AND reference_id = ?",
    [opening.openingStockId],
  );
  assert.deepEqual(openingMovement.map((row: any) => [row.movement_type, row.quantity, row.unit_cost]), [
    ["IN", "12.375", "80.00"],
  ]);
  const [openingAudit] = await pool.query(
    "SELECT COUNT(*) AS count FROM audit_logs WHERE record_type = 'opening_stock' AND record_id = ?",
    [String(opening.openingStockId)],
  );
  assert.equal(Number(openingAudit[0].count), 1);
  await assert.rejects(
    caller.erp.inventory.postOpeningStock({
      fiscalYearId,
      warehouseId,
      openingDate: "2026-01-01",
      lines: [{ productId: thirdProductId, quantity: "12.375", unitCost: "80.00" }],
    }),
    error => (error as { code?: string }).code === "CONFLICT",
  );

  const transfer = await caller.erp.inventory.completeTransfer({
    sourceWarehouseId: warehouseId,
    destinationWarehouseId,
    notes: "Move stock to secondary warehouse",
    lines: [{ productId: firstProductId, quantity: "2.125" }],
  });
  assert.equal(transfer.status, "COMPLETED");
  const [transferBalances] = await pool.query(
    "SELECT warehouse_id, quantity_on_hand FROM stock_balances WHERE product_id = ? ORDER BY warehouse_id",
    [firstProductId],
  );
  assert.deepEqual(transferBalances.map((row: any) => [Number(row.warehouse_id), row.quantity_on_hand]), [
    [warehouseId, "5.125"],
    [destinationWarehouseId, "2.125"],
  ]);
  const [transferMovements] = await pool.query(
    "SELECT warehouse_id, movement_type, quantity FROM stock_movements WHERE reference_type = 'STOCK_TRANSFER' AND reference_id = ? ORDER BY warehouse_id",
    [transfer.transferId],
  );
  assert.deepEqual(transferMovements.map((row: any) => [Number(row.warehouse_id), row.movement_type, row.quantity]), [
    [warehouseId, "OUT", "2.125"],
    [destinationWarehouseId, "IN", "2.125"],
  ]);
  const [transferAudit] = await pool.query(
    "SELECT COUNT(*) AS count FROM audit_logs WHERE record_type = 'stock_transfer' AND record_id = ?",
    [String(transfer.transferId)],
  );
  assert.equal(Number(transferAudit[0].count), 1);
  await assert.rejects(
    caller.erp.inventory.completeTransfer({
      sourceWarehouseId: warehouseId,
      destinationWarehouseId,
      notes: "Must not oversell",
      lines: [{ productId: firstProductId, quantity: "99.000" }],
    }),
    error => (error as { code?: string }).code === "BAD_REQUEST",
  );
  const [afterRejectedTransfer] = await pool.query(
    "SELECT quantity_on_hand FROM stock_balances WHERE warehouse_id = ? AND product_id = ?",
    [warehouseId, firstProductId],
  );
  const [transferCountAfterReject] = await pool.query("SELECT COUNT(*) AS count FROM stock_transfers");
  assert.equal(afterRejectedTransfer[0].quantity_on_hand, "5.125");
  assert.equal(Number(transferCountAfterReject[0].count), 1);

  await pool.query(`
    CREATE TRIGGER reject_transfer_audit
    BEFORE INSERT ON audit_logs
    FOR EACH ROW
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'simulated transfer audit failure'
  `);
  await assert.rejects(
    caller.erp.inventory.completeTransfer({
      sourceWarehouseId: warehouseId,
      destinationWarehouseId,
      notes: "Must roll back if audit fails",
      lines: [{ productId: secondProductId, quantity: "0.500" }],
    }),
    error => (error as { code?: string }).code === "INTERNAL_SERVER_ERROR",
  );
  await pool.query("DROP TRIGGER reject_transfer_audit");
  const [afterTransferRollback] = await pool.query(
    "SELECT quantity_on_hand FROM stock_balances WHERE warehouse_id = ? AND product_id = ?",
    [warehouseId, secondProductId],
  );
  assert.equal(afterTransferRollback[0].quantity_on_hand, "4.500");
  const [transferCountAfterRollback] = await pool.query("SELECT COUNT(*) AS count FROM stock_transfers");
  assert.equal(Number(transferCountAfterRollback[0].count), 1);

  const [contactResult] = await pool.execute(
    "INSERT INTO contacts (branch_id, contact_code, contact_type, contact_name) VALUES (?, 'STOCK-SUPPLIER', 'SUPPLIER', 'Stock Receipt Supplier')",
    [branchId],
  );
  const contactId = Number((contactResult as { insertId: number }).insertId);
  const [supplierResult] = await pool.execute(
    "INSERT INTO supplier_profiles (contact_id) VALUES (?)",
    [contactId],
  );
  const supplierId = Number((supplierResult as { insertId: number }).insertId);
  const [purchaseResult] = await pool.execute(
    "INSERT INTO purchase_invoices (branch_id, supplier_id, warehouse_id, purchase_invoice_number, purchase_date, purchase_status) VALUES (?, ?, ?, 'T004-RECEIPT', '2026-01-02 12:00:00', 'DRAFT')",
    [branchId, supplierId, warehouseId],
  );
  const purchaseId = Number((purchaseResult as { insertId: number }).insertId);
  const [purchaseItemResult] = await pool.execute(
    "INSERT INTO purchase_items (purchase_id, product_id, quantity, unit_cost, line_total) VALUES (?, ?, '5.000', '125.50', '627.50')",
    [purchaseId, secondProductId],
  );
  const purchaseItemId = Number((purchaseItemResult as { insertId: number }).insertId);

  const firstReceipt = await caller.erp.inventory.receivePurchase({
    purchaseId,
    lines: [{ purchaseItemId, quantity: "3.000" }],
  });
  const secondReceipt = await caller.erp.inventory.receivePurchase({
    purchaseId,
    lines: [{ purchaseItemId, quantity: "2.000" }],
  });
  assert.equal(firstReceipt.status, "RECEIVED");
  assert.equal(secondReceipt.status, "RECEIVED");
  const [receiptBalance] = await pool.query(
    "SELECT quantity_on_hand FROM stock_balances WHERE warehouse_id = ? AND product_id = ?",
    [warehouseId, secondProductId],
  );
  assert.equal(receiptBalance[0].quantity_on_hand, "9.500");
  const [receiptRows] = await pool.query(
    "SELECT COUNT(*) AS count, SUM(gri.quantity_received) AS quantity_received FROM goods_receipt_items gri JOIN goods_receipts gr ON gr.receipt_id = gri.receipt_id WHERE gr.purchase_id = ? AND gr.status = 'RECEIVED'",
    [purchaseId],
  );
  assert.equal(Number(receiptRows[0].count), 2);
  assert.equal(receiptRows[0].quantity_received, "5.000");
  const [receiptMovements] = await pool.query(
    "SELECT COUNT(*) AS count, SUM(quantity) AS quantity FROM stock_movements WHERE reference_type = 'GOODS_RECEIPT' AND reference_id IN (SELECT receipt_id FROM goods_receipts WHERE purchase_id = ?)",
    [purchaseId],
  );
  assert.equal(Number(receiptMovements[0].count), 2);
  assert.equal(receiptMovements[0].quantity, "5.000");
  const [receiptAudits] = await pool.query(
    "SELECT COUNT(*) AS count FROM audit_logs WHERE record_type = 'goods_receipt' AND record_id IN (?, ?)",
    [String(firstReceipt.receiptId), String(secondReceipt.receiptId)],
  );
  assert.equal(Number(receiptAudits[0].count), 2);
  await assert.rejects(
    caller.erp.inventory.receivePurchase({
      purchaseId,
      lines: [{ purchaseItemId, quantity: "0.001" }],
    }),
    error => (error as { code?: string }).code === "BAD_REQUEST",
  );
  const [receiptCountAfterOverreceive] = await pool.query(
    "SELECT COUNT(*) AS count FROM goods_receipts WHERE purchase_id = ?",
    [purchaseId],
  );
  assert.equal(Number(receiptCountAfterOverreceive[0].count), 2);

  await assert.rejects(
    caller.erp.inventory.postAdjustment({
      warehouseId,
      reason: "Invalid negative count",
      lines: [{ productId: firstProductId, actualQuantity: "-1.000" }],
    }),
    error => (error as { code?: string }).code === "BAD_REQUEST",
  );

  console.log("MySQL stock engine passed: adjustments, opening stock, transfers, partial receipts, over-receipt protection, audit, and rollback.");
} finally {
  await closeDb();
  await pool.end();
}
