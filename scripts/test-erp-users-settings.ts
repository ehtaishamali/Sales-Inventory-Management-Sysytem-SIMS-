import assert from "node:assert/strict";
import { resolve } from "node:path";
import mysql from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { migrate } from "drizzle-orm/mysql2/migrator";
import { COOKIE_NAME } from "../shared/const";
import { closeDb } from "../server/db";

const databaseUrl = process.env.SIMS_TEST_DATABASE_URL;
assert.ok(databaseUrl, "SIMS_TEST_DATABASE_URL must point to a dedicated MySQL test database.");

const databaseName = decodeURIComponent(new URL(databaseUrl).pathname.slice(1));
assert.match(databaseName, /^sims_test_[a-z0-9_]+$/, "Refusing to use a database not prefixed with sims_test_.");
process.env.DATABASE_URL = databaseUrl;
process.env.SIMS_SESSION_SECRET = "integration-only-p1-9-users-settings-secret";

const pool = mysql.createPool(databaseUrl);

try {
  const [tables] = await pool.query("SHOW TABLES");
  assert.equal((tables as unknown[]).length, 0, `${databaseName} must be empty before the P1.9 test.`);
  await migrate(drizzle(pool), { migrationsFolder: resolve("drizzle") });

  const [adminResult] = await pool.execute(
    "INSERT INTO users (openId, name, email, loginMethod, role, email_verified_at) VALUES ('p19-admin', 'P19 Admin', 'p19-admin@example.com', 'local', 'admin', NOW())",
  );
  const adminId = Number((adminResult as { insertId: number }).insertId);

  const [userResult] = await pool.execute(
    "INSERT INTO users (openId, name, email, loginMethod, role, email_verified_at) VALUES ('p19-operator', 'P19 Operator', 'p19-operator@example.com', 'local', 'user', NOW())",
  );
  const operatorId = Number((userResult as { insertId: number }).insertId);

  const { appRouter } = await import("../server/routers");
  const { sdk } = await import("../server/_core/sdk");
  const adminCaller = appRouter.createCaller({
    req: { protocol: "https", headers: {} } as never,
    res: { cookie: () => undefined, clearCookie: () => undefined } as never,
    user: { id: adminId, role: "admin" } as never,
  });
  const operatorCaller = appRouter.createCaller({
    req: { protocol: "https", headers: {} } as never,
    res: { cookie: () => undefined, clearCookie: () => undefined } as never,
    user: { id: operatorId, role: "user" } as never,
  });

  // 1. Non-admin users must be rejected from P1.9 admin mutations.
  await assert.rejects(
    operatorCaller.erp.administration.createRole({ roleName: "Hacker Role" }),
    err => (err as { code?: string }).code === "FORBIDDEN",
  );
  await assert.rejects(
    operatorCaller.erp.administration.createBranch({ branchCode: "HACK", branchName: "Hack Branch" }),
    err => (err as { code?: string }).code === "FORBIDDEN",
  );
  await assert.rejects(
    operatorCaller.erp.administration.saveSettings({
      branchId: null,
      items: [{ settingKey: "company.name", settingValue: "Bad", settingGroup: "company" }],
    }),
    err => (err as { code?: string }).code === "FORBIDDEN",
  );
  await assert.rejects(
    operatorCaller.erp.administration.createTaxRate({ taxName: "Bad Tax", taxPercentage: 5, taxType: "BOTH" }),
    err => (err as { code?: string }).code === "FORBIDDEN",
  );

  // 2. Verify seeded settings from 0020_p1_9_settings_seed.sql.
  const initialOverview = await adminCaller.erp.administration.overview();
  const hqBranch = initialOverview.branches.find(b => b.code === "HQ");
  assert.ok(hqBranch);
  assert.ok(initialOverview.settings.some(s => s.settingKey === "company.name" && s.branchId === null));
  assert.ok(initialOverview.permissions.length >= 10);

  // 3. Create custom role, configure role permissions, test live authorization effect.
  const customRole = await adminCaller.erp.administration.createRole({
    roleName: "Branch Cashier",
    description: "Operates POS and views inventory",
  });
  await assert.rejects(
    adminCaller.erp.administration.createRole({ roleName: "Branch Cashier" }),
    err => (err as { code?: string }).code === "CONFLICT",
  );
  const superAdminRole = initialOverview.roles.find(r => r.roleName === "Super Admin");
  assert.ok(superAdminRole);
  await assert.rejects(
    adminCaller.erp.administration.updateRole({
      roleId: superAdminRole.roleId,
      roleName: "Super Admin",
      status: false,
    }),
    err => (err as { code?: string }).code === "CONFLICT",
  );

  const posPerm = initialOverview.permissions.find(p => p.moduleName === "sales" && p.actionName === "pos");
  const invViewPerm = initialOverview.permissions.find(p => p.moduleName === "inventory" && p.actionName === "view");
  assert.ok(posPerm && invViewPerm);

  await adminCaller.erp.administration.setRolePermissions({
    roleId: customRole.roleId,
    permissionIds: [posPerm.permissionId, invViewPerm.permissionId],
  });

  await adminCaller.erp.administration.addUserRoleAssignment({
    userId: operatorId,
    roleId: customRole.roleId,
    branchId: hqBranch.id,
  });
  // Duplicate assignment blocked
  await assert.rejects(
    adminCaller.erp.administration.addUserRoleAssignment({
      userId: operatorId,
      roleId: customRole.roleId,
      branchId: hqBranch.id,
    }),
    err => (err as { code?: string }).code === "CONFLICT",
  );

  // Operator now allowed to call POS options via custom role permission
  const posOpts = await operatorCaller.erp.pos.options();
  assert.ok(posOpts.warehouses.length >= 1);

  // User-level DENY override blocks access even with role permission
  await adminCaller.erp.administration.setUserPermissionOverride({
    userId: operatorId,
    permissionId: posPerm.permissionId,
    branchId: hqBranch.id,
    mode: "DENY",
  });
  await assert.rejects(
    operatorCaller.erp.pos.options(),
    err => (err as { code?: string }).code === "FORBIDDEN",
  );

  // Clear override to INHERIT -> access restored, then remove permissions from role -> access denied again
  await adminCaller.erp.administration.setUserPermissionOverride({
    userId: operatorId,
    permissionId: posPerm.permissionId,
    branchId: hqBranch.id,
    mode: "INHERIT",
  });
  await adminCaller.erp.pos.options();

  await adminCaller.erp.administration.setRolePermissions({
    roleId: customRole.roleId,
    permissionIds: [invViewPerm.permissionId],
  });
  await assert.rejects(
    operatorCaller.erp.pos.options(),
    err => (err as { code?: string }).code === "FORBIDDEN",
  );

  // Explicit ALLOW override grants permission without role grant
  await adminCaller.erp.administration.setUserPermissionOverride({
    userId: operatorId,
    permissionId: posPerm.permissionId,
    branchId: null,
    mode: "ALLOW",
  });
  await adminCaller.erp.pos.options();

  // 4. User profile edit & password reset revoking active session
  await adminCaller.erp.administration.updateUserProfile({
    userId: operatorId,
    name: "Updated Operator",
    email: "updated-operator@example.com",
  });
  const opTokenBeforeReset = await sdk.createSessionToken("p19-operator", { name: "Updated Operator", authSessionVersion: 0 });
  const authedBefore = await sdk.authenticateRequest({
    path: "/api/trpc/auth.me",
    headers: { cookie: `${COOKIE_NAME}=${opTokenBeforeReset}`, "x-forwarded-proto": "https" },
  } as never);
  assert.equal(authedBefore.email, "updated-operator@example.com");

  await adminCaller.erp.administration.resetUserPassword({
    userId: operatorId,
    newPassword: "Brand-New-Strong-Password-99!",
  });
  await assert.rejects(
    sdk.authenticateRequest({
      path: "/api/trpc/auth.me",
      headers: { cookie: `${COOKIE_NAME}=${opTokenBeforeReset}`, "x-forwarded-proto": "https" },
    } as never),
    "Old JWT session must fail immediately after admin password reset.",
  );

  const usersList = await adminCaller.erp.administration.users();
  const opRow = usersList.find(u => u.id === operatorId);
  assert.ok(opRow);
  assert.equal(opRow.name, "Updated Operator");
  assert.equal(opRow.permissionOverrides.length, 1);

  // 5. Branch creation (with default warehouse, COA, Cash Register) & update/promotion
  const lhr = await adminCaller.erp.administration.createBranch({
    branchCode: "lhr",
    branchName: "Lahore Regional",
    phone: "+92-42-111-222",
    address: "Gulberg III, Lahore",
    isDefault: false,
    initializeDefaults: true,
  });
  await assert.rejects(
    adminCaller.erp.administration.createBranch({ branchCode: "LHR", branchName: "Dup" }),
    err => (err as { code?: string }).code === "CONFLICT",
  );

  const [lhrWarehouses] = await pool.execute("SELECT warehouse_code FROM warehouses WHERE branch_id = ?", [lhr.branchId]);
  assert.equal((lhrWarehouses as Array<{ warehouse_code: string }>).length, 1);
  assert.equal((lhrWarehouses as Array<{ warehouse_code: string }>)[0].warehouse_code, "MAIN");
  const [lhrCoa] = await pool.execute("SELECT account_code FROM chart_of_accounts WHERE branch_id = ?", [lhr.branchId]);
  assert.equal((lhrCoa as unknown[]).length, 9);

  // Cannot deactivate HQ while it is default or unset default without promoting another
  await assert.rejects(
    adminCaller.erp.administration.updateBranch({
      branchId: hqBranch.id,
      branchCode: "HQ",
      branchName: "Head Office",
      status: false,
      isDefault: true,
    }),
    err => (err as { code?: string }).code === "BAD_REQUEST",
  );
  await assert.rejects(
    adminCaller.erp.administration.updateBranch({
      branchId: hqBranch.id,
      branchCode: "HQ",
      branchName: "Head Office",
      status: true,
      isDefault: false,
    }),
    err => (err as { code?: string }).code === "CONFLICT",
  );

  // Promote LHR as default, then verify HQ is no longer default
  await adminCaller.erp.administration.updateBranch({
    branchId: lhr.branchId,
    branchCode: "LHR",
    branchName: "Lahore Regional HQ",
    phone: "+92-42-111-222",
    address: "Gulberg III, Lahore",
    status: true,
    isDefault: true,
  });
  const afterBranchOverview = await adminCaller.erp.administration.overview();
  assert.equal(afterBranchOverview.branches.find(b => b.id === lhr.branchId)?.isDefault, 1);
  assert.equal(afterBranchOverview.branches.find(b => b.id === hqBranch.id)?.isDefault, 0);

  // Switch default back to HQ for clean baseline
  await adminCaller.erp.administration.updateBranch({
    branchId: hqBranch.id,
    branchCode: "HQ",
    branchName: "Head Office",
    status: true,
    isDefault: true,
  });

  // 6. Company settings upsert (NULL scope + branch override) & tax rate management
  await adminCaller.erp.administration.saveSettings({
    branchId: null,
    items: [
      { settingKey: "company.name", settingValue: "SIMS Textile Traders", settingGroup: "company" },
      { settingKey: "company.currency", settingValue: "PKR", settingGroup: "localization" },
    ],
  });
  await adminCaller.erp.administration.saveSettings({
    branchId: lhr.branchId,
    items: [
      { settingKey: "company.phone", settingValue: "+92-42-999-000", settingGroup: "company" },
    ],
  });
  const [nullNameRows] = await pool.execute(
    "SELECT setting_value FROM company_settings WHERE branch_id IS NULL AND setting_key = 'company.name'",
  );
  assert.equal((nullNameRows as Array<{ setting_value: string }>).length, 1, "Updating global NULL-scoped setting must not duplicate rows.");
  assert.equal((nullNameRows as Array<{ setting_value: string }>)[0].setting_value, "SIMS Textile Traders");

  const gst = await adminCaller.erp.administration.createTaxRate({
    taxName: "GST 18%",
    taxPercentage: 18,
    taxType: "BOTH",
  });
  await assert.rejects(
    adminCaller.erp.administration.createTaxRate({ taxName: "GST 18%", taxPercentage: 18, taxType: "BOTH" }),
    err => (err as { code?: string }).code === "CONFLICT",
  );
  await adminCaller.erp.administration.updateTaxRate({
    taxId: gst.taxId,
    taxName: "GST Standard 17%",
    taxPercentage: 17,
    taxType: "SALES",
    status: true,
  });

  // 7. Accounting periods close/reopen/lock lifecycle
  await adminCaller.erp.administration.createFiscalYear({
    startDate: "2026-01-01",
    endDate: "2026-03-31",
  });
  const afterFyOverview = await adminCaller.erp.administration.overview();
  const janPeriod = afterFyOverview.periods.find(p => p.startDate === "2026-01-01");
  assert.ok(janPeriod);
  await adminCaller.erp.administration.setPeriodStatus({ periodId: janPeriod.periodId, periodStatus: "CLOSED" });
  await adminCaller.erp.administration.setPeriodStatus({ periodId: janPeriod.periodId, periodStatus: "OPEN" });
  await adminCaller.erp.administration.setPeriodStatus({ periodId: janPeriod.periodId, periodStatus: "CLOSED" });
  await adminCaller.erp.administration.setPeriodStatus({ periodId: janPeriod.periodId, periodStatus: "LOCKED" });
  await assert.rejects(
    adminCaller.erp.administration.setPeriodStatus({ periodId: janPeriod.periodId, periodStatus: "OPEN" }),
    err => (err as { code?: string }).code === "CONFLICT",
  );

  console.log("MySQL P1.9 users, roles, branches, settings, tax rates, and fiscal periods test passed.");
} finally {
  await closeDb();
  await pool.end();
}
