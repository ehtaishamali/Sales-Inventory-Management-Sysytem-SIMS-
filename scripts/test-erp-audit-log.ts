import assert from "node:assert/strict";
import { resolve } from "node:path";
import mysql from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { migrate } from "drizzle-orm/mysql2/migrator";
import { COOKIE_NAME } from "../shared/const";
import { closeDb } from "../server/db";
import { hashPassword } from "../server/_core/passwords";

const databaseUrl = process.env.SIMS_TEST_DATABASE_URL;
assert.ok(databaseUrl, "SIMS_TEST_DATABASE_URL must point to a dedicated MySQL test database.");

const databaseName = decodeURIComponent(new URL(databaseUrl).pathname.slice(1));
assert.match(databaseName, /^sims_test_[a-z0-9_]+$/, "Refusing to use a database not prefixed with sims_test_.");
process.env.DATABASE_URL = databaseUrl;
process.env.SIMS_SESSION_SECRET = "integration-only-p1-10-audit-log-secret";

const pool = mysql.createPool(databaseUrl);

try {
  const [tables] = await pool.query("SHOW TABLES");
  assert.equal((tables as unknown[]).length, 0, `${databaseName} must be empty before the P1.10 test.`);
  await migrate(drizzle(pool), { migrationsFolder: resolve("drizzle") });

  const pwHash = await hashPassword("Audit-Test-Strong-Pass-123!");
  const [adminResult] = await pool.execute(
    "INSERT INTO users (openId, name, email, loginMethod, role, email_verified_at, auth_password_hash) VALUES ('p110-admin', 'Audit Admin', 'p110-admin@example.com', 'local', 'admin', NOW(), ?)",
    [pwHash],
  );
  const adminId = Number((adminResult as { insertId: number }).insertId);

  const [userResult] = await pool.execute(
    "INSERT INTO users (openId, name, email, loginMethod, role, email_verified_at, auth_password_hash) VALUES ('p110-user', 'Audit Operator', 'p110-user@example.com', 'local', 'user', NOW(), ?)",
    [pwHash],
  );
  const operatorId = Number((userResult as { insertId: number }).insertId);

  const [[branch]] = await pool.query("SELECT branch_id FROM branches WHERE branch_code = 'HQ'");
  const [[unit]] = await pool.query("SELECT unit_id FROM units WHERE unit_symbol = 'pcs'");
  const [[category]] = await pool.query("SELECT category_id FROM inventory_categories WHERE category_name = 'General'");

  const { appRouter } = await import("../server/routers");
  const mockReq = {
    protocol: "https",
    headers: {
      "x-forwarded-for": "203.0.113.42, 10.0.0.1",
      "user-agent": "SIMS-Test-Browser/1.0",
    },
  };
  const adminCaller = appRouter.createCaller({
    req: mockReq as never,
    res: { cookie: () => undefined, clearCookie: () => undefined } as never,
    user: { id: adminId, name: "Audit Admin", email: "p110-admin@example.com", loginMethod: "local", role: "admin" } as never,
  });
  const operatorCaller = appRouter.createCaller({
    req: mockReq as never,
    res: { cookie: () => undefined, clearCookie: () => undefined } as never,
    user: { id: operatorId, name: "Audit Operator", email: "p110-user@example.com", loginMethod: "local", role: "user" } as never,
  });
  const anonCaller = appRouter.createCaller({
    req: mockReq as never,
    res: { cookie: () => undefined, clearCookie: () => undefined } as never,
    user: null,
  });

  // 1. Non-admin users cannot read audit logs or options
  await assert.rejects(
    operatorCaller.erp.administration.auditLogs(),
    err => (err as { code?: string }).code === "FORBIDDEN",
  );
  await assert.rejects(
    operatorCaller.erp.administration.auditLogOptions(),
    err => (err as { code?: string }).code === "FORBIDDEN",
  );

  // 2. Auth session audit events (LOGIN_FAILED, LOGIN_SUCCESS, LOGOUT) without password leakage
  await assert.rejects(
    anonCaller.auth.login({ email: "p110-user@example.com", password: "Wrong-Password-Attempt-1!" }),
    err => (err as { code?: string }).code === "UNAUTHORIZED",
  );
  const loginRes = await anonCaller.auth.login({
    email: "p110-user@example.com",
    password: "Audit-Test-Strong-Pass-123!",
  });
  assert.equal(loginRes.success, true);
  await operatorCaller.auth.logout();

  // 3. Previously uncovered sensitive mutations now emit audit logs with IP & User-Agent
  const product = await adminCaller.erp.inventory.create({
    sku: "AUD-ITEM-1",
    productName: "Audited Widget",
    categoryId: Number(category.category_id),
    unitId: Number(unit.unit_id),
    purchasePrice: 10,
    sellingPrice: 18,
    minimumStock: 2,
  });
  const customer = await adminCaller.erp.contacts.create({
    contactType: "CUSTOMER",
    contactName: "Audited Customer",
    creditLimit: 500,
  });
  const supplier = await adminCaller.erp.contacts.create({
    contactType: "SUPPLIER",
    contactName: "Audited Supplier",
    creditLimit: 0,
  });
  const [[custProf]] = await pool.query("SELECT customer_id FROM customer_profiles WHERE contact_id = ?", [customer.contactId]);
  const [[supProf]] = await pool.query("SELECT supplier_id FROM supplier_profiles WHERE contact_id = ?", [supplier.contactId]);

  await adminCaller.erp.sales.createDraft({
    customerId: Number(custProf.customer_id),
    lines: [{ productId: product.productId, quantity: 2 }],
  });
  await adminCaller.erp.purchases.createDraft({
    supplierId: Number(supProf.supplier_id),
    lines: [{ productId: product.productId, quantity: 5 }],
  });

  const rec = await operatorCaller.records.create({
    module: "inventory",
    title: "Manual check",
    reference: "REC-01",
    amount: 25,
    status: "Open",
  });
  await operatorCaller.records.update({ id: rec.id, status: "Paid" });
  await operatorCaller.records.remove({ id: rec.id });

  await adminCaller.erp.administration.createRole({
    roleName: "Auditor Reviewer",
    description: "Created during P1.10 test",
  });

  // 4. Verify audit_logs immutability triggers reject UPDATE and DELETE
  const [[anyLog]] = await pool.query("SELECT audit_id FROM audit_logs ORDER BY audit_id LIMIT 1");
  assert.ok(anyLog);
  await assert.rejects(
    pool.execute("UPDATE audit_logs SET action = 'TAMPERED' WHERE audit_id = ?", [anyLog.audit_id]),
    err => (err as { errno?: number; sqlState?: string }).sqlState === "45000",
    "Audit log UPDATE must be blocked by immutability trigger.",
  );
  await assert.rejects(
    pool.execute("DELETE FROM audit_logs WHERE audit_id = ?", [anyLog.audit_id]),
    err => (err as { errno?: number; sqlState?: string }).sqlState === "45000",
    "Audit log DELETE must be blocked by immutability trigger.",
  );

  // 5. Verify auditLogOptions and filtered/searched/paginated auditLogs queries
  const options = await adminCaller.erp.administration.auditLogOptions();
  assert.ok(options.modules.includes("auth_session"));
  assert.ok(options.modules.includes("inventory"));
  assert.ok(options.modules.includes("contacts"));
  assert.ok(options.modules.includes("sales"));
  assert.ok(options.modules.includes("purchases"));
  assert.ok(options.modules.includes("records"));
  assert.ok(options.modules.includes("administration"));
  assert.ok(options.actions.includes("LOGIN_FAILED"));
  assert.ok(options.actions.includes("LOGIN_SUCCESS"));
  assert.ok(options.actions.includes("LOGOUT"));
  assert.ok(options.actions.includes("CREATED_DRAFT"));

  const authEvents = await adminCaller.erp.administration.auditLogs({
    moduleName: "auth_session",
    userId: operatorId,
  });
  assert.equal(authEvents.items.length, 3);
  assert.deepEqual(authEvents.items.map(i => i.action).sort(), ["LOGIN_FAILED", "LOGIN_SUCCESS", "LOGOUT"]);
  assert.ok(authEvents.items.every(i => i.ipAddress === "203.0.113.42"));
  assert.ok(authEvents.items.every(i => i.userAgent === "SIMS-Test-Browser/1.0"));
  assert.ok(authEvents.items.every(i => !JSON.stringify(i.newValues ?? {}).includes("Audit-Test-Strong-Pass")));

  const salesDraftEvents = await adminCaller.erp.administration.auditLogs({
    moduleName: "sales",
    action: "CREATED_DRAFT",
    branchId: Number(branch.branch_id),
  });
  assert.equal(salesDraftEvents.total, 1);
  assert.equal(salesDraftEvents.items[0].recordType, "sale");
  assert.equal(salesDraftEvents.items[0].ipAddress, "203.0.113.42");

  const searchPage1 = await adminCaller.erp.administration.auditLogs({
    search: "AUD-ITEM-1",
    limit: 1,
    offset: 0,
  });
  assert.equal(searchPage1.total, 1);
  assert.equal(searchPage1.items[0].moduleName, "inventory");

  const today = new Date().toISOString().slice(0, 10);
  const page1 = await adminCaller.erp.administration.auditLogs({
    fromDate: today,
    toDate: today,
    limit: 3,
    offset: 0,
  });
  const page2 = await adminCaller.erp.administration.auditLogs({
    fromDate: today,
    toDate: today,
    limit: 3,
    offset: 3,
  });
  assert.ok(page1.total >= 10);
  assert.equal(page1.items.length, 3);
  assert.equal(page2.items.length, 3);
  assert.notEqual(page1.items[0].auditId, page2.items[0].auditId);

  console.log("MySQL P1.10 complete audit trail, immutability triggers, request metadata, and history filters test passed.");
} finally {
  await closeDb();
  await pool.end();
}
