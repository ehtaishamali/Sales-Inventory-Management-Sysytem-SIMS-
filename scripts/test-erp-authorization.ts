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

async function expectForbidden(action: Promise<unknown>, message: string) {
  let caught: unknown;
  try {
    await action;
  } catch (error) {
    caught = error;
  }
  assert.equal((caught as { code?: string } | undefined)?.code, "FORBIDDEN", message);
}

try {
  const [tables] = await pool.query("SHOW TABLES");
  assert.equal(tables.length, 0, `${databaseName} must be empty before the authorization test.`);
  await migrate(drizzle(pool), { migrationsFolder: resolve("drizzle") });

  const [branchRows] = await pool.query("SELECT branch_id FROM branches WHERE branch_code = 'HQ'");
  const branchId = Number(branchRows[0].branch_id);
  const [otherBranchResult] = await pool.execute(
    "INSERT INTO branches (branch_code, branch_name) VALUES ('OTHER', 'Other Branch')",
  );
  const otherBranchId = Number((otherBranchResult as { insertId: number }).insertId);
  const [otherWarehouseResult] = await pool.execute(
    "INSERT INTO warehouses (branch_id, warehouse_code, warehouse_name) VALUES (?, 'OTHER-MAIN', 'Other Warehouse')",
    [otherBranchId],
  );
  const otherWarehouseId = Number((otherWarehouseResult as { insertId: number }).insertId);

  await pool.execute(
    "INSERT INTO users (openId, name) VALUES ('t002-unassigned', 'Unassigned User'), ('t002-sales', 'Salesperson'), ('t002-other-branch', 'Other Branch User')",
  );
  const [userRows] = await pool.query(
    "SELECT id, openId, name, email, loginMethod, teamRole, role, createdAt, updatedAt, lastSignedIn FROM users WHERE openId LIKE 't002-%'",
  );
  const usersByOpenId = new Map(userRows.map((user: any) => [user.openId, user]));
  const [salesRoleRows] = await pool.query("SELECT role_id FROM roles WHERE role_name = 'Salesperson'");
  const salesRoleId = Number(salesRoleRows[0].role_id);
  const [accountantRoleRows] = await pool.query("SELECT role_id FROM roles WHERE role_name = 'Accountant'");
  const accountantRoleId = Number(accountantRoleRows[0].role_id);

  const salesUser = usersByOpenId.get("t002-sales") as any;
  const otherBranchUser = usersByOpenId.get("t002-other-branch") as any;
  await pool.execute("INSERT INTO user_roles (user_id, role_id, branch_id) VALUES (?, ?, ?), (?, ?, ?)", [
    salesUser.id, salesRoleId, branchId,
    otherBranchUser.id, salesRoleId, otherBranchId,
  ]);
  const [categoryRows] = await pool.query("SELECT category_id FROM inventory_categories ORDER BY category_id LIMIT 1");
  const categoryId = Number(categoryRows[0].category_id);
  const [unitRows] = await pool.query("SELECT unit_id FROM units ORDER BY unit_id LIMIT 1");
  const unitId = Number(unitRows[0].unit_id);
  const [warehouseRows] = await pool.query(
    "SELECT warehouse_id FROM warehouses WHERE branch_id = ? ORDER BY warehouse_id LIMIT 1",
    [branchId],
  );
  const defaultWarehouseId = Number(warehouseRows[0].warehouse_id);
  const [hqProductResult] = await pool.execute(
    "INSERT INTO products (category_id, unit_id, sku, product_name, purchase_price, selling_price) VALUES (?, ?, 'T002-HQ', 'HQ Product', 1, 2)",
    [categoryId, unitId],
  );
  const hqProductId = Number((hqProductResult as { insertId: number }).insertId);
  const [otherProductResult] = await pool.execute(
    "INSERT INTO products (category_id, unit_id, sku, product_name, purchase_price, selling_price) VALUES (?, ?, 'T002-OTHER', 'Other Branch Product', 1, 2)",
    [categoryId, unitId],
  );
  const otherProductId = Number((otherProductResult as { insertId: number }).insertId);
  await pool.execute(
    "INSERT INTO stock_balances (branch_id, warehouse_id, product_id, quantity_on_hand) VALUES (?, ?, ?, 3), (?, ?, ?, 7)",
    [branchId, defaultWarehouseId, hqProductId, otherBranchId, otherWarehouseId, otherProductId],
  );

  const { appRouter } = await import("../server/routers");
  const caller = (user: any) => appRouter.createCaller({
    req: {} as never,
    res: {} as never,
    user,
  });

  await expectForbidden(
    caller(usersByOpenId.get("t002-unassigned")).erp.sales.list(),
    "Authenticated users without a role assignment must be denied by default.",
  );
  await pool.execute("INSERT INTO user_roles (user_id, role_id, branch_id) VALUES (?, ?, ?)", [
    usersByOpenId.get("t002-unassigned").id, accountantRoleId, branchId,
  ]);

  const salesperson = caller(salesUser);
  await salesperson.erp.sales.list();
  const [salesPermissionRows] = await pool.query(
    "SELECT permission_id FROM permissions WHERE module_name = 'sales' AND action_name = 'view'",
  );
  const salesPermissionId = Number(salesPermissionRows[0].permission_id);
  await pool.execute(
    "INSERT INTO user_permissions (user_id, permission_id, branch_id, is_allowed) VALUES (?, ?, ?, 0)",
    [salesUser.id, salesPermissionId, branchId],
  );
  await expectForbidden(
    salesperson.erp.sales.list(),
    "An explicit branch-scoped user denial must override a role grant.",
  );
  await pool.execute("DELETE FROM user_permissions WHERE user_id = ? AND permission_id = ? AND branch_id = ?", [
    salesUser.id, salesPermissionId, branchId,
  ]);

  await expectForbidden(
    salesperson.erp.accounting.trialBalance(),
    "A salesperson must not access accounting data.",
  );
  assert.ok(
    Array.isArray(await caller(usersByOpenId.get("t002-unassigned")).erp.accounting.trialBalance()),
    "An accountant assigned to the active branch must be allowed to read accounting.",
  );

  const branchProducts = await salesperson.erp.inventory.list();
  assert.deepEqual(branchProducts.map(product => product.sku), ["T002-HQ"], "Inventory results must be scoped to the user's authorized branch.");

  const unassignedUser = usersByOpenId.get("t002-unassigned") as any;
  await pool.execute("DELETE FROM user_roles WHERE user_id = ? AND role_id = ?", [unassignedUser.id, accountantRoleId]);
  await pool.execute(
    "INSERT INTO user_permissions (user_id, permission_id, branch_id, is_allowed) VALUES (?, ?, ?, 1)",
    [unassignedUser.id, salesPermissionId, branchId],
  );
  await caller(unassignedUser).erp.sales.list();

  await expectForbidden(
    caller(otherBranchUser).erp.sales.list(),
    "A role assigned only to another branch must not grant access to the default branch.",
  );

  console.log("MySQL ERP authorization passed: deny-by-default, role permissions, and branch-scoped inventory.");
} finally {
  await closeDb();
  await pool.end();
}
