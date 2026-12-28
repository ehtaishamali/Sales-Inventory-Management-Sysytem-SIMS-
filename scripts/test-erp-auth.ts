import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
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
process.env.SIMS_SESSION_SECRET = "integration-only-session-secret-not-for-production";
const pool = mysql.createPool(databaseUrl);

try {
  const [tables] = await pool.query("SHOW TABLES");
  assert.equal(tables.length, 0, `${databaseName} must be empty before the authentication test.`);
  await migrate(drizzle(pool), { migrationsFolder: resolve("drizzle") });

  const password = "Integration-Only-Password-42!";
  const setupEnv = {
    ...process.env,
    DATABASE_URL: databaseUrl,
    SIMS_SESSION_SECRET: "integration-only-session-secret-not-for-production",
    SIMS_ADMIN_EMAIL: "auth-test@example.com",
    SIMS_ADMIN_PASSWORD: password,
    SIMS_ADMIN_NAME: "Auth Test Administrator",
  };
  const adminSetupScript = "/app/dist/create-local-admin.js";
  const setup = spawnSync(process.execPath, [adminSetupScript], {
    env: setupEnv,
    encoding: "utf8",
  });
  assert.equal(setup.status, 0, setup.stderr);
  assert.match(setup.stdout, /Created local SIMS administrator account/);
  const repeatedSetup = spawnSync(process.execPath, [adminSetupScript], {
    env: setupEnv,
    encoding: "utf8",
  });
  assert.notEqual(repeatedSetup.status, 0);
  assert.match(repeatedSetup.stderr, /Refusing to replace or take over that account/);
  const [adminRows] = await pool.query(
    "SELECT id, auth_password_hash, email_verified_at FROM users WHERE email = 'auth-test@example.com'",
  );
  assert.equal(adminRows.length, 1);
  const userId = Number(adminRows[0].id);
  assert.match(adminRows[0].auth_password_hash, /^scrypt\$/);
  assert.notEqual(adminRows[0].auth_password_hash, password);
  assert.ok(adminRows[0].email_verified_at, "Trusted CLI-provisioned administrators must be able to sign in before SMTP is configured.");
  const cookies: Array<{ name: string; value: string; options: Record<string, unknown> }> = [];
  const clearedCookies: Array<{ name: string; options: Record<string, unknown> }> = [];
  const ctx = {
    user: null,
    req: { protocol: "https", headers: {} } as never,
    res: {
      cookie: (name: string, value: string, options: Record<string, unknown>) => {
        cookies.push({ name, value, options });
      },
      clearCookie: (name: string, options: Record<string, unknown>) => {
        clearedCookies.push({ name, options });
      },
    } as never,
  };
  const { appRouter } = await import("../server/routers");
  const caller = appRouter.createCaller(ctx);
  const invalidMessage = "Invalid email or password.";

  for (let attempt = 0; attempt < 5; attempt++) {
    await assert.rejects(
      caller.auth.login({ email: "AUTH-TEST@example.com", password: "incorrect-password" }),
      error => (error as { code?: string; message?: string }).code === "UNAUTHORIZED"
        && (error as { message?: string }).message === invalidMessage,
    );
  }
  const [lockedRows] = await pool.query(
    "SELECT failed_login_attempts, locked_until FROM users WHERE id = ?",
    [userId],
  );
  assert.equal(Number(lockedRows[0].failed_login_attempts), 5);
  assert.ok(lockedRows[0].locked_until);
  await assert.rejects(
    caller.auth.login({ email: "auth-test@example.com", password }),
    error => (error as { code?: string; message?: string }).code === "UNAUTHORIZED"
      && (error as { message?: string }).message === invalidMessage,
    "A valid password must not bypass an active lockout.",
  );

  const [missingAccountError, wrongPasswordError] = await Promise.all([
    caller.auth.login({ email: "nobody@example.com", password }).then(
      () => new Error("Missing account unexpectedly logged in."),
      error => error,
    ),
    caller.auth.login({ email: "auth-test@example.com", password: "incorrect-password" }).then(
      () => new Error("Wrong password unexpectedly logged in."),
      error => error,
    ),
  ]);
  assert.equal((missingAccountError as { message?: string }).message, invalidMessage);
  assert.equal((wrongPasswordError as { message?: string }).message, invalidMessage);

  await pool.execute(
    "UPDATE users SET failed_login_attempts = 0, locked_until = DATE_SUB(NOW(), INTERVAL 1 SECOND) WHERE id = ?",
    [userId],
  );
  const result = await caller.auth.login({ email: "AUTH-TEST@example.com", password });
  assert.deepEqual(result, {
    success: true,
    user: { id: userId, email: "auth-test@example.com", name: "Auth Test Administrator", role: "admin" },
  });
  assert.equal(cookies.length, 1);
  assert.equal(cookies[0].name, COOKIE_NAME);
  assert.match(cookies[0].value, /^eyJ/);
  assert.deepEqual(
    { httpOnly: cookies[0].options.httpOnly, secure: cookies[0].options.secure, sameSite: cookies[0].options.sameSite, path: cookies[0].options.path },
    { httpOnly: true, secure: true, sameSite: "lax", path: "/" },
  );
  assert.equal(cookies[0].options.maxAge, 12 * 60 * 60 * 1000);

  const { sdk } = await import("../server/_core/sdk");
  const authenticatedUser = await sdk.authenticateRequest({
    path: "/api/trpc/auth.me",
    headers: { cookie: `${COOKIE_NAME}=${cookies[0].value}`, "x-forwarded-proto": "https" },
  } as never);
  assert.equal(authenticatedUser.id, userId);
  assert.equal(authenticatedUser.loginMethod, "local");
  assert.equal("authPasswordHash" in authenticatedUser, false);

  const signedInCaller = appRouter.createCaller({ ...ctx, user: authenticatedUser });
  assert.deepEqual(await signedInCaller.auth.me(), authenticatedUser);
  assert.deepEqual(await signedInCaller.auth.logout(), { success: true });
  assert.equal(clearedCookies[0].name, COOKIE_NAME);
  assert.deepEqual(
    { httpOnly: clearedCookies[0].options.httpOnly, secure: clearedCookies[0].options.secure, sameSite: clearedCookies[0].options.sameSite, path: clearedCookies[0].options.path },
    { httpOnly: true, secure: true, sameSite: "lax", path: "/" },
  );

  const [storedUser] = await pool.query(
    "SELECT auth_password_hash, failed_login_attempts, locked_until FROM users WHERE id = ?",
    [userId],
  );
  assert.match(storedUser[0].auth_password_hash, /^scrypt\$/);
  assert.notEqual(storedUser[0].auth_password_hash, password);
  assert.equal(Number(storedUser[0].failed_login_attempts), 0);
  assert.equal(storedUser[0].locked_until, null);
  console.log("MySQL self-hosted auth passed: password hashing, generic errors, lockout, secure session cookie, auth.me, and logout.");
} finally {
  await closeDb();
  await pool.end();
}
