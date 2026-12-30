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
  assert.equal(tables.length, 0, `${databaseName} must be empty before the P1.6 variants/conversions test.`);
  await migrate(drizzle(pool), { migrationsFolder: resolve("drizzle") });

  const [branchRows] = await pool.query("SELECT branch_id FROM branches WHERE branch_code = 'HQ'");
  const branchId = Number(branchRows[0].branch_id);
  const [warehouseRows] = await pool.query("SELECT warehouse_id FROM warehouses WHERE branch_id = ? AND warehouse_code = 'MAIN'", [branchId]);
  const warehouseId = Number(warehouseRows[0].warehouse_id);
  const [yearResult] = await pool.execute(
    "INSERT INTO fiscal_years (branch_id, year_name, start_date, end_date) VALUES (?, 'P1.6 Test Year', '2026-01-01', '2026-12-31')",
    [branchId],
  );
  const fiscalYearId = Number((yearResult as { insertId: number }).insertId);
  await pool.execute(
    "INSERT INTO accounting_periods (fiscal_year_id, period_name, start_date, end_date) VALUES (?, 'December', '2026-12-01', '2026-12-31')",
    [fiscalYearId],
  );

  const [categoryRows] = await pool.query("SELECT category_id FROM inventory_categories ORDER BY category_id LIMIT 1");
  const categoryId = Number(categoryRows[0].category_id);
  const [unitRows] = await pool.query("SELECT unit_id, unit_name, unit_symbol FROM units WHERE status = 1");
  const unitBySymbol = new Map(unitRows.map((u: { unit_id: number; unit_symbol: string }) => [u.unit_symbol, Number(u.unit_id)]));
  const pcsUnitId = unitBySymbol.get("pcs")!;
  const dzUnitId = unitBySymbol.get("dz")!;
  const ctnUnitId = unitBySymbol.get("ctn")!;
  const kgUnitId = unitBySymbol.get("kg")!;
  assert.ok(pcsUnitId && dzUnitId && ctnUnitId && kgUnitId, "Expected pcs, dz, ctn, and kg units.");

  const [supplierContactResult] = await pool.execute(
    "INSERT INTO contacts (branch_id, contact_code, contact_type, contact_name) VALUES (?, 'P16-SUP', 'SUPPLIER', 'Apparel Mill')",
    [branchId],
  );
  const [supplierProfileResult] = await pool.execute(
    "INSERT INTO supplier_profiles (contact_id) VALUES (?)",
    [Number((supplierContactResult as { insertId: number }).insertId)],
  );
  const supplierId = Number((supplierProfileResult as { insertId: number }).insertId);

  const [customerContactResult] = await pool.execute(
    "INSERT INTO contacts (branch_id, contact_code, contact_type, contact_name) VALUES (?, 'P16-CUST', 'CUSTOMER', 'Retail Outlet')",
    [branchId],
  );
  const [customerProfileResult] = await pool.execute(
    "INSERT INTO customer_profiles (contact_id, credit_limit) VALUES (?, '5000.00')",
    [Number((customerContactResult as { insertId: number }).insertId)],
  );
  const customerId = Number((customerProfileResult as { insertId: number }).insertId);

  const [adminResult] = await pool.execute("INSERT INTO users (openId, name) VALUES ('p16-admin', 'P1.6 Admin')");
  const adminId = Number((adminResult as { insertId: number }).insertId);

  const { appRouter } = await import("../server/routers");
  const admin = appRouter.createCaller({
    req: {} as never,
    res: {} as never,
    user: { id: adminId, role: "admin" } as never,
  });

  // 1. Verify global Dozen -> Piece conversion was seeded by migration 0018
  const initialConversions = await admin.erp.inventory.unitConversions();
  assert.ok(initialConversions.some(c => c.productId === null && c.fromUnitId === dzUnitId && c.toUnitId === pcsUnitId && c.conversionFactor === "12.000"));

  // 2. Create base products (one in pcs, one in kg)
  const shirt = await admin.erp.inventory.create({
    sku: "TSHIRT-01",
    productName: "Cotton T-Shirt",
    categoryId,
    unitId: pcsUnitId,
    purchasePrice: 10,
    sellingPrice: 18,
    minimumStock: 5,
  });
  const fabric = await admin.erp.inventory.create({
    sku: "FAB-01",
    productName: "Cotton Fabric",
    categoryId,
    unitId: kgUnitId,
    purchasePrice: 5,
    sellingPrice: 8,
    minimumStock: 0,
  });

  // 3. Create size/color variants + duplicate SKU guard + update
  const redLarge = await admin.erp.inventory.createVariant({
    productId: shirt.productId,
    sizeLabel: "L",
    colorLabel: "Red",
    variantSku: "TSHIRT-01-L-RED",
    purchasePrice: 12,
    sellingPrice: 20,
  });
  assert.equal(redLarge.variantName, "L / Red");
  await assert.rejects(
    admin.erp.inventory.createVariant({
      productId: shirt.productId,
      sizeLabel: "M",
      colorLabel: "Blue",
      variantSku: "TSHIRT-01-L-RED",
      purchasePrice: 12,
      sellingPrice: 20,
    }),
    error => (error as { code?: string }).code === "CONFLICT",
    "Duplicate variant SKU must be rejected.",
  );

  const blueMedium = await admin.erp.inventory.createVariant({
    productId: shirt.productId,
    sizeLabel: "M",
    colorLabel: "Blue",
    variantSku: "TSHIRT-01-M-BLU",
    purchasePrice: 11,
    sellingPrice: 19,
  });
  const updatedBlue = await admin.erp.inventory.updateVariant({
    variantId: blueMedium.variantId,
    sellingPrice: 21,
    status: false,
  });
  assert.equal(updatedBlue.sellingPrice, "21.00");
  assert.equal(updatedBlue.status, 0);

  // 4. Create product-specific Carton -> Piece (1 ctn = 24 pcs) conversion + guards
  await assert.rejects(
    admin.erp.inventory.createUnitConversion({
      productId: fabric.productId,
      fromUnitId: ctnUnitId,
      toUnitId: pcsUnitId,
      conversionFactor: "24",
    }),
    error => (error as { code?: string }).code === "BAD_REQUEST",
    "Product-specific conversion must match product base unit.",
  );
  const ctnConv = await admin.erp.inventory.createUnitConversion({
    productId: shirt.productId,
    fromUnitId: ctnUnitId,
    toUnitId: pcsUnitId,
    conversionFactor: "24",
  });
  await assert.rejects(
    admin.erp.inventory.createUnitConversion({
      productId: shirt.productId,
      fromUnitId: ctnUnitId,
      toUnitId: pcsUnitId,
      conversionFactor: "20",
    }),
    error => (error as { code?: string }).code === "CONFLICT",
  );

  // 5. Purchase 2 Cartons (= 48 pcs) of L / Red variant -> finalize -> verify variant stock = 48.000
  const pur = await admin.erp.purchases.createDraft({
    supplierId,
    lines: [{ productId: shirt.productId, variantId: redLarge.variantId, unitId: ctnUnitId, quantity: 2 }],
  });
  assert.equal(pur.grandTotal, "576.00"); // 48 pcs * $12.00
  const [purItemRow] = await pool.execute(
    "SELECT variant_id, unit_id, unit_quantity, conversion_factor, quantity, unit_cost, line_total FROM purchase_items WHERE purchase_id = ?",
    [pur.purchaseId],
  );
  assert.deepEqual(
    [
      Number(purItemRow[0].variant_id),
      Number(purItemRow[0].unit_id),
      purItemRow[0].unit_quantity,
      purItemRow[0].conversion_factor,
      purItemRow[0].quantity,
      purItemRow[0].unit_cost,
      purItemRow[0].line_total,
    ],
    [redLarge.variantId, ctnUnitId, "2.000", "24.000", "48.000", "12.00", "576.00"],
  );
  await admin.erp.purchases.finalize({ purchaseId: pur.purchaseId, purchaseDate: "2026-12-10" });

  const [variantStockAfterPurchase] = await pool.execute(
    "SELECT quantity_on_hand FROM stock_balances WHERE warehouse_id = ? AND product_id = ? AND variant_id = ?",
    [warehouseId, shirt.productId, redLarge.variantId],
  );
  assert.equal(variantStockAfterPurchase[0].quantity_on_hand, "48.000");

  // Unconfigured conversion must fail cleanly
  await assert.rejects(
    admin.erp.sales.createDraft({
      customerId,
      lines: [{ productId: fabric.productId, unitId: ctnUnitId, quantity: 1 }],
    }),
    error => (error as { code?: string }).code === "BAD_REQUEST",
  );

  // 6. Sell 1 Dozen (= 12 pcs) of L / Red variant -> finalize -> variant stock = 36.000, base product stock remains 0.000
  const sale = await admin.erp.sales.createDraft({
    customerId,
    lines: [{ productId: shirt.productId, variantId: redLarge.variantId, unitId: dzUnitId, quantity: 1 }],
  });
  assert.equal(sale.grandTotal, "240.00"); // 12 pcs * $20.00
  await admin.erp.sales.finalize({ saleId: sale.saleId, saleDate: "2026-12-11" });

  const [variantStockAfterSale] = await pool.execute(
    "SELECT quantity_on_hand FROM stock_balances WHERE warehouse_id = ? AND product_id = ? AND variant_id = ?",
    [warehouseId, shirt.productId, redLarge.variantId],
  );
  assert.equal(variantStockAfterSale[0].quantity_on_hand, "36.000");
  const [baseStock] = await pool.execute(
    "SELECT quantity_on_hand FROM stock_balances WHERE warehouse_id = ? AND product_id = ? AND variant_id IS NULL",
    [warehouseId, shirt.productId],
  );
  assert.equal(baseStock[0].quantity_on_hand, "0.000");

  // 7. Return 3 pcs of the variant -> variant stock restores to 39.000
  const returnable = await admin.erp.sales.returnableItems({ saleId: sale.saleId });
  assert.equal(returnable[0].variantId, redLarge.variantId);
  assert.equal(returnable[0].variantName, "L / Red");
  await admin.erp.sales.createReturn({
    saleId: sale.saleId,
    returnDate: "2026-12-12",
    reason: "Size exchange",
    lines: [{ saleItemId: returnable[0].saleItemId, quantity: "3.000", restock: true }],
  });
  const [variantStockAfterReturn] = await pool.execute(
    "SELECT quantity_on_hand FROM stock_balances WHERE warehouse_id = ? AND product_id = ? AND variant_id = ?",
    [warehouseId, shirt.productId, redLarge.variantId],
  );
  assert.equal(variantStockAfterReturn[0].quantity_on_hand, "39.000");

  // 8. Deactivate conversion rule and verify trial balance + audit trail
  await admin.erp.inventory.deactivateUnitConversion({ conversionId: ctnConv.conversionId });
  const remainingConversions = await admin.erp.inventory.unitConversions();
  assert.ok(!remainingConversions.some(c => c.conversionId === ctnConv.conversionId));

  const [tbRows] = await pool.query(`
    SELECT COALESCE(SUM(jl.debit), 0) AS total_debit, COALESCE(SUM(jl.credit), 0) AS total_credit
    FROM journal_entries je
    JOIN journal_lines jl ON jl.journal_id = je.journal_id
    WHERE je.posting_status IN ('POSTED', 'REVERSED')
  `);
  assert.equal(tbRows[0].total_debit, tbRows[0].total_credit, "Trial balance must stay strictly balanced.");

  console.log("MySQL P1.6 variants and unit conversions test passed.");
} finally {
  await closeDb();
  await pool.end();
}
