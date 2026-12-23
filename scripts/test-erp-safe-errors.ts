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
  assert.equal(tables.length, 0, `${databaseName} must be empty before the error-safety test.`);
  await migrate(drizzle(pool), { migrationsFolder: resolve("drizzle") });

  const [categoryRows] = await pool.query("SELECT category_id FROM inventory_categories ORDER BY category_id LIMIT 1");
  const [unitRows] = await pool.query("SELECT unit_id FROM units ORDER BY unit_id LIMIT 1");
  const categoryId = Number(categoryRows[0].category_id);
  const unitId = Number(unitRows[0].unit_id);
  await pool.execute(
    "INSERT INTO products (category_id, unit_id, sku, product_name, purchase_price, selling_price) VALUES (?, ?, 'DUP-SKU', 'Existing Product', 1, 2)",
    [categoryId, unitId],
  );

  const { appRouter } = await import("../server/routers");
  const caller = appRouter.createCaller({
    req: {} as never,
    res: {} as never,
    user: { id: 1, role: "admin" } as never,
  });

  let caught: unknown;
  const loggedErrors: string[] = [];
  const originalConsoleError = console.error;
  console.error = (...values: unknown[]) => loggedErrors.push(values.map(String).join(" "));
  try {
    await caller.erp.inventory.create({
      sku: "DUP-SKU",
      productName: "Duplicate Product",
      categoryId,
      unitId,
      purchasePrice: 1,
      sellingPrice: 2,
      minimumStock: 0,
    });
  } catch (error) {
    caught = error;
  } finally {
    console.error = originalConsoleError;
  }

  const safeError = caught as { code?: string; message?: string } | undefined;
  assert.equal(safeError?.code, "INTERNAL_SERVER_ERROR", "Database constraint failures should remain internal API errors.");
  assert.equal(
    safeError?.message,
    "Something went wrong while processing your request. Please try again or contact support.",
    "The API must return a friendly generic message rather than the database error.",
  );
  assert.doesNotMatch(safeError?.message ?? "", /failed query|insert into|duplicate entry|DUP-SKU/i);
  assert.match(loggedErrors.join("\n"), /\[API\] Internal procedure error/);
  assert.match(loggedErrors.join("\n"), /ER_DUP_ENTRY|ERRNO_1062/);
  assert.doesNotMatch(loggedErrors.join("\n"), /failed query|insert into|DUP-SKU|Duplicate Product/i);

  console.log("MySQL ERP safe-error test passed: duplicate SKU returns a friendly, non-SQL error.");
} finally {
  await closeDb();
  await pool.end();
}
