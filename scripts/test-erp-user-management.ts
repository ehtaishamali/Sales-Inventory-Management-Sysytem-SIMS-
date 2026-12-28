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
process.env.SIMS_SESSION_SECRET = "integration-only-user-management-session-secret";

const pool = mysql.createPool(databaseUrl);

try {
  const [tables] = await pool.query("SHOW TABLES");
  assert.equal(tables.length, 0, `${databaseName} must be empty before the user-management test.`);
  await migrate(drizzle(pool), { migrationsFolder: resolve("drizzle") });

  const [[branch]] = await pool.query("SELECT branch_id FROM branches WHERE branch_code = 'HQ'");
  const [[role]] = await pool.query("SELECT role_id FROM roles WHERE role_name = 'Salesperson'");
  const [[otherRole]] = await pool.query("SELECT role_id FROM roles WHERE role_name = 'Accountant'");
  const [adminResult] = await pool.execute(
    "INSERT INTO users (openId, name, email, loginMethod, role) VALUES ('management-admin', 'Management Admin', 'management-admin@example.com', 'local', 'admin')",
  );
  const adminId = Number((adminResult as { insertId: number }).insertId);
  const [userResult] = await pool.execute(
    "INSERT INTO users (openId, name, email, email_verified_at, role) VALUES ('management-operator', 'Management Operator', 'operator@example.com', NOW(), 'user')",
  );
  const operatorId = Number((userResult as { insertId: number }).insertId);

  const { appRouter } = await import("../server/routers");
  const adminContext = {
    req: { protocol: "https", headers: {} } as never,
    res: {
      cookie: () => undefined,
      clearCookie: () => undefined,
    } as never,
    user: { id: adminId, role: "admin" } as never,
  };
  const operatorContext = {
    ...adminContext,
    user: { id: operatorId, role: "user" } as never,
  };
  const adminCaller = appRouter.createCaller(adminContext);
  const operatorCaller = appRouter.createCaller(operatorContext);
  const registration = {
    name: "  Sales Operator  ",
    email: "New.Operator@Example.com",
    password: "A-Long-Initial-Password-42!",
    roleId: Number(role.role_id),
    branchId: Number(branch.branch_id),
  };
  type UserManagementCaller = {
    users: () => Promise<Array<{
      id: number;
      email: string | null;
      role: "user" | "admin";
      isActive: number;
      assignments: Array<{ roleId: number; roleName: string; branchId: number | null }>;
      authPasswordHash?: string;
    }>>;
    createUser: (input: typeof registration) => Promise<{ id: number; email: string; emailSent: boolean }>;
    resendUserVerification: (input: { userId: number }) => Promise<{ sent: boolean }>;
    updateUserAccess: (input: { userId: number; roleId: number; branchId: number }) => Promise<{ success: true }>;
    setUserActive: (input: { userId: number; isActive: boolean }) => Promise<{ success: true }>;
  };
  const adminUsers = adminCaller.erp.administration as unknown as UserManagementCaller;
  const operatorUsers = operatorCaller.erp.administration as unknown as UserManagementCaller;

  await assert.rejects(
    operatorUsers.users(),
    error => (error as { code?: string }).code === "FORBIDDEN",
    "Non-administrators must not list users.",
  );
  await assert.rejects(
    operatorUsers.createUser(registration),
    error => (error as { code?: string }).code === "FORBIDDEN",
    "Non-administrators must not register users.",
  );
  await assert.rejects(
    operatorUsers.resendUserVerification({ userId: operatorId }),
    error => (error as { code?: string }).code === "FORBIDDEN",
    "Non-administrators must not resend account verification emails.",
  );
  await assert.rejects(
    operatorUsers.updateUserAccess({ userId: operatorId, roleId: Number(role.role_id), branchId: Number(branch.branch_id) }),
    error => (error as { code?: string }).code === "FORBIDDEN",
    "Non-administrators must not change user access.",
  );
  await assert.rejects(
    operatorUsers.setUserActive({ userId: operatorId, isActive: false }),
    error => (error as { code?: string }).code === "FORBIDDEN",
    "Non-administrators must not activate or deactivate accounts.",
  );
  await assert.rejects(
    adminUsers.createUser({ ...registration, password: "too-short" }),
    error => (error as { code?: string }).code === "BAD_REQUEST",
    "New users must receive a strong initial password.",
  );

  const created = await adminUsers.createUser(registration);
  assert.equal(created.email, "new.operator@example.com");
  assert.equal(created.emailSent, false, "Missing SMTP configuration must be reported to the administrator.");
  const [[newUser]] = await pool.execute(
    "SELECT id, openId, name, email, email_verified_at, loginMethod, role, is_active, auth_password_hash FROM users WHERE id = ?",
    [created.id],
  );
  assert.deepEqual(
    [Number(newUser.id), newUser.name, newUser.email, newUser.loginMethod, newUser.role, Number(newUser.is_active)],
    [created.id, "Sales Operator", "new.operator@example.com", "local", "user", 1],
  );
  assert.match(newUser.auth_password_hash, /^scrypt\$/);
  assert.notEqual(newUser.auth_password_hash, registration.password);
  assert.equal(newUser.email_verified_at, null, "New administrator-managed accounts must await email verification.");
  const [verificationTokens] = await pool.execute(
    "SELECT token_hash, used_at FROM auth_action_tokens WHERE user_id = ? AND purpose = 'EMAIL_VERIFICATION'",
    [created.id],
  );
  assert.equal(verificationTokens.length, 1);
  assert.match(verificationTokens[0].token_hash, /^[a-f0-9]{64}$/);
  assert.equal((await adminUsers.resendUserVerification({ userId: created.id })).sent, false);
  const [activeVerificationTokens] = await pool.execute(
    "SELECT token_hash FROM auth_action_tokens WHERE user_id = ? AND purpose = 'EMAIL_VERIFICATION' AND used_at IS NULL",
    [created.id],
  );
  assert.equal(activeVerificationTokens.length, 1, "Resending a verification email invalidates the previous link.");

  await assert.rejects(
    adminUsers.createUser({ ...registration, email: "NEW.OPERATOR@example.com" }),
    error => (error as { code?: string }).code === "CONFLICT",
    "Email uniqueness must be case insensitive.",
  );
  const simultaneousRegistrations = await Promise.allSettled([
    adminUsers.createUser({ ...registration, email: "race@example.com" }),
    adminUsers.createUser({ ...registration, email: "RACE@example.com" }),
  ]);
  assert.equal(simultaneousRegistrations.filter(result => result.status === "fulfilled").length, 1);
  const rejectedRegistration = simultaneousRegistrations.find(result => result.status === "rejected");
  assert.equal(rejectedRegistration?.status, "rejected");
  assert.equal((rejectedRegistration.reason as { code?: string }).code, "CONFLICT");

  const listedUsers = await adminUsers.users();
  const listedUser = listedUsers.find(user => user.id === created.id);
  assert.ok(listedUser);
  assert.equal("authPasswordHash" in listedUser, false);
  assert.equal(listedUser.assignments.length, 1);
  assert.deepEqual(
    [listedUser.assignments[0].roleId, listedUser.assignments[0].roleName, listedUser.assignments[0].branchId],
    [Number(role.role_id), "Salesperson", Number(branch.branch_id)],
  );

  await adminUsers.updateUserAccess({
    userId: created.id,
    roleId: Number(otherRole.role_id),
    branchId: Number(branch.branch_id),
  });
  const updatedUsers = await adminUsers.users();
  const updatedUser = updatedUsers.find(user => user.id === created.id);
  assert.deepEqual(
    updatedUser?.assignments.map(assignment => [assignment.roleName, assignment.branchId]),
    [["Accountant", Number(branch.branch_id)]],
  );

  const { sdk } = await import("../server/_core/sdk");
  const sessionToken = await sdk.createSessionToken(newUser.openId, { name: newUser.name });
  await adminUsers.setUserActive({ userId: created.id, isActive: false });
  const [{ failed_login_attempts }, deactivatedList] = await Promise.all([
    pool.query("SELECT failed_login_attempts FROM users WHERE id = ?", [created.id]).then(([rows]) => rows[0]),
    adminUsers.users(),
  ]);
  assert.equal(deactivatedList.find(user => user.id === created.id)?.isActive, 0);

  const signedInAsInactive = await adminCaller.auth.login({
    email: registration.email,
    password: registration.password,
  }).then(() => null, error => error);
  assert.equal((signedInAsInactive as { code?: string })?.code, "UNAUTHORIZED");
  assert.equal((signedInAsInactive as { message?: string })?.message, "Invalid email or password.");
  await assert.rejects(
    sdk.authenticateRequest({
      path: "/api/trpc/auth.me",
      headers: { cookie: `${COOKIE_NAME}=${sessionToken}`, "x-forwarded-proto": "https" },
    } as never),
    "An already-issued session must stop working after the account is deactivated.",
  );

  await assert.rejects(
    adminUsers.setUserActive({ userId: adminId, isActive: false }),
    error => (error as { code?: string }).code === "FORBIDDEN",
    "Full administrator accounts must not be deactivated through user management.",
  );
  await assert.rejects(
    adminUsers.updateUserAccess({ userId: adminId, roleId: Number(role.role_id), branchId: Number(branch.branch_id) }),
    error => (error as { code?: string }).code === "FORBIDDEN",
    "User management must not change full administrator accounts.",
  );

  await adminUsers.setUserActive({ userId: created.id, isActive: true });
  const loginContext = {
    ...adminContext,
    res: {
      cookie: (name: string, value: string) => {
        assert.equal(name, COOKIE_NAME);
        assert.ok(value);
      },
      clearCookie: () => undefined,
    } as never,
  };
  await assert.rejects(
    appRouter.createCaller(loginContext).auth.login({
      email: registration.email,
      password: registration.password,
    }),
    error => (error as { code?: string }).code === "UNAUTHORIZED",
    "New accounts must not sign in until their email address has been verified.",
  );
  await pool.execute("UPDATE users SET email_verified_at = NOW() WHERE id = ?", [created.id]);
  const loginResult = await appRouter.createCaller(loginContext).auth.login({
    email: registration.email,
    password: registration.password,
  });
  assert.equal(loginResult.success, true);

  const [auditRows] = await pool.execute(
    "SELECT action, record_type, JSON_EXTRACT(new_values, '$.password') AS password FROM audit_logs WHERE record_type = 'user' AND record_id = ? ORDER BY audit_id",
    [String(created.id)],
  );
  assert.deepEqual(auditRows.map(row => row.action), ["CREATED", "UPDATED", "DEACTIVATED", "ACTIVATED"]);
  assert.ok(auditRows.every(row => row.password === null));
  assert.equal(failed_login_attempts, 0);

  console.log("MySQL user management passed: admin-only registration, role/branch assignment, unique email, protected admin accounts, deactivation, session revocation, and audit.");
} finally {
  await closeDb();
  await pool.end();
}
