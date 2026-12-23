import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import mysql from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { migrate } from "drizzle-orm/mysql2/migrator";

const databaseUrl = process.env.SIMS_TEST_DATABASE_URL;
assert.ok(databaseUrl, "SIMS_TEST_DATABASE_URL must point to a dedicated MySQL test database.");

const databaseName = decodeURIComponent(new URL(databaseUrl).pathname.slice(1));
assert.match(databaseName, /^sims_test_[a-z0-9_]+$/, "Refusing to use a database not prefixed with sims_test_.");

const pool = mysql.createPool(databaseUrl);

async function countRows(query) {
  const [rows] = await pool.query(query);
  return Number(rows[0].count);
}

async function readSeedCounts() {
  return {
    defaultBranches: await countRows("SELECT COUNT(*) AS count FROM branches WHERE branch_code = 'HQ' AND is_default = 1 AND status = 1"),
    roles: await countRows("SELECT COUNT(*) AS count FROM roles"),
    permissions: await countRows("SELECT COUNT(*) AS count FROM permissions"),
    paymentMethods: await countRows("SELECT COUNT(*) AS count FROM payment_methods"),
    units: await countRows("SELECT COUNT(*) AS count FROM units"),
    inventoryCategories: await countRows("SELECT COUNT(*) AS count FROM inventory_categories"),
    expenseCategories: await countRows("SELECT COUNT(*) AS count FROM expense_categories"),
    accountGroups: await countRows("SELECT COUNT(*) AS count FROM account_groups"),
    chartOfAccounts: await countRows("SELECT COUNT(*) AS count FROM chart_of_accounts WHERE branch_id = (SELECT branch_id FROM branches WHERE branch_code = 'HQ')"),
    warehouses: await countRows("SELECT COUNT(*) AS count FROM warehouses WHERE branch_id = (SELECT branch_id FROM branches WHERE branch_code = 'HQ')"),
    financialAccounts: await countRows("SELECT COUNT(*) AS count FROM financial_accounts WHERE branch_id = (SELECT branch_id FROM branches WHERE branch_code = 'HQ')"),
  };
}

const expectedSeedCounts = {
  defaultBranches: 1,
  roles: 5,
  permissions: 18,
  paymentMethods: 5,
  units: 5,
  inventoryCategories: 3,
  expenseCategories: 6,
  accountGroups: 5,
  chartOfAccounts: 9,
  warehouses: 1,
  financialAccounts: 1,
};

try {
  const [tables] = await pool.query("SHOW TABLES");
  assert.equal(tables.length, 0, `${databaseName} must be empty before the fresh-install test.`);

  await migrate(drizzle(pool), { migrationsFolder: resolve("drizzle") });
  const firstInstall = await readSeedCounts();
  assert.deepEqual(firstInstall, expectedSeedCounts, "Fresh migrations must install the required SIMS setup records.");

  const seedSql = await readFile(resolve("drizzle/0004_bootstrap_seed.sql"), "utf8");
  for (const statement of seedSql.split("--> statement-breakpoint").map(value => value.trim()).filter(Boolean)) {
    await pool.query(statement);
  }
  assert.deepEqual(await readSeedCounts(), firstInstall, "Reapplying setup SQL must not create duplicate records.");

  await migrate(drizzle(pool), { migrationsFolder: resolve("drizzle") });
  assert.deepEqual(await readSeedCounts(), firstInstall, "Rerunning migrations must leave setup data unchanged.");

  console.log("MySQL fresh-install bootstrap passed; setup data exists and is repeatable.");
} finally {
  await pool.end();
}
