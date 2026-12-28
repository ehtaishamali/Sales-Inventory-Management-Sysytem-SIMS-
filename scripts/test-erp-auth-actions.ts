import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import mysql from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { migrate } from "drizzle-orm/mysql2/migrator";
import { COOKIE_NAME } from "../shared/const";
import { closeDb } from "../server/db";
import { createAuthActionToken, hashAuthActionToken } from "../server/_core/authActionTokens";
import { sendAuthActionEmail } from "../server/_core/authEmail";
import { hashPassword, verifyPassword } from "../server/_core/passwords";
import { sdk } from "../server/_core/sdk";

const databaseUrl = process.env.SIMS_TEST_DATABASE_URL;
assert.ok(databaseUrl, "SIMS_TEST_DATABASE_URL must point to a dedicated MySQL test database.");
const databaseName = decodeURIComponent(new URL(databaseUrl).pathname.slice(1));
assert.match(databaseName, /^sims_test_[a-z0-9_]+$/, "Refusing to use a database not prefixed with sims_test_.");
const migrationUrl = new URL(databaseUrl);
migrationUrl.pathname = "/sims_test_auth_migration";
process.env.DATABASE_URL = databaseUrl;
process.env.SIMS_SESSION_SECRET = "integration-only-auth-actions-session-secret";
process.env.SIMS_SMTP_HOST = "";
const pool = mysql.createPool(databaseUrl);
const migrationPool = mysql.createPool(migrationUrl.toString());

try {
  const [tables] = await pool.query("SHOW TABLES");
  assert.equal(tables.length, 0, `${databaseName} must be empty before the auth-action test.`);
  await migrate(drizzle(pool), { migrationsFolder: resolve("drizzle") });

  await migrationPool.query(
    "CREATE TABLE users (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, email VARCHAR(320), createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)",
  );
  await migrationPool.execute(
    "INSERT INTO users (email) VALUES ('legacy@example.test'), (NULL)",
  );
  const migration = await readFile(resolve("drizzle/0012_auth_actions.sql"), "utf8");
  for (const statement of migration.split("--> statement-breakpoint").map(value => value.trim()).filter(Boolean)) {
    await migrationPool.query(statement);
  }
  const [backfilledUsers] = await migrationPool.query(
    "SELECT email, email_verified_at, auth_session_version FROM users ORDER BY id",
  );
  assert.ok(backfilledUsers[0].email_verified_at, "Existing users with an email must remain able to sign in.");
  assert.equal(backfilledUsers[1].email_verified_at, null, "A legacy account without an email must not be marked verified.");
  assert.equal(Number(backfilledUsers[0].auth_session_version), 0);

  const { appRouter } = await import("../server/routers");
  const cookies: Array<{ name: string; value: string; options: Record<string, unknown> }> = [];
  const caller = appRouter.createCaller({
    user: null,
    req: { protocol: "https", headers: {} } as never,
    res: {
      cookie: (name: string, value: string, options: Record<string, unknown>) => {
        cookies.push({ name, value, options });
      },
      clearCookie: () => undefined,
    } as never,
  });

  const addUser = async (input: {
    openId: string;
    email: string;
    password: string;
    verified: boolean;
  }) => {
    const [result] = await pool.execute(
      "INSERT INTO users (openId, name, email, loginMethod, role, auth_password_hash, email_verified_at) VALUES (?, ?, ?, 'local', 'user', ?, ?)",
      [
        input.openId,
        "Auth Action Test User",
        input.email,
        await hashPassword(input.password),
        input.verified ? new Date() : null,
      ],
    );
    return Number((result as { insertId: number }).insertId);
  };
  const addToken = async (userId: number, purpose: "EMAIL_VERIFICATION" | "PASSWORD_RESET", expired = false) => {
    const action = createAuthActionToken();
    await pool.execute(
      "INSERT INTO auth_action_tokens (user_id, purpose, token_hash, expires_at) VALUES (?, ?, ?, ?)",
      [userId, purpose, action.tokenHash, new Date(Date.now() + (expired ? -1000 : 60 * 60 * 1000))],
    );
    return action.token;
  };

  const verificationUserId = await addUser({
    openId: "auth-action-verification",
    email: "verification@example.test",
    password: "Initial-Verification-Password-42!",
    verified: false,
  });
  const genericVerificationMessage = await caller.auth.requestEmailVerification({ email: "verification@example.test" });
  const unknownVerificationMessage = await caller.auth.requestEmailVerification({ email: "unknown@example.test" });
  assert.deepEqual(genericVerificationMessage, unknownVerificationMessage);
  const pendingVerificationToken = await addToken(verificationUserId, "EMAIL_VERIFICATION");
  await assert.rejects(
    caller.auth.login({ email: "verification@example.test", password: "Initial-Verification-Password-42!" }),
    error => (error as { code?: string }).code === "UNAUTHORIZED",
    "Unverified local accounts must not sign in.",
  );
  const [storedVerification] = await pool.execute(
    "SELECT token_hash, used_at FROM auth_action_tokens WHERE user_id = ? AND purpose = 'EMAIL_VERIFICATION' AND used_at IS NULL",
    [verificationUserId],
  );
  assert.equal(storedVerification.length, 2);
  assert.ok(storedVerification.every((row: { token_hash: string }) => row.token_hash !== pendingVerificationToken));
  assert.ok(storedVerification.every((row: { token_hash: string }) => /^[a-f0-9]{64}$/.test(row.token_hash)));
  const verified = await caller.auth.verifyEmail({ token: pendingVerificationToken });
  assert.deepEqual(verified, { success: true });
  const [[verifiedUser]] = await pool.execute(
    "SELECT email_verified_at FROM users WHERE id = ?",
    [verificationUserId],
  );
  assert.ok(verifiedUser.email_verified_at);
  await caller.auth.login({ email: "verification@example.test", password: "Initial-Verification-Password-42!" });
  await assert.rejects(
    caller.auth.verifyEmail({ token: pendingVerificationToken }),
    error => (error as { code?: string }).code === "BAD_REQUEST",
    "Email verification tokens must be one-time use.",
  );
  await assert.rejects(
    caller.auth.login({ email: "unknown@example.test", password: "Initial-Verification-Password-42!" }),
    error => (error as { code?: string }).code === "UNAUTHORIZED",
  );

  const resetUserId = await addUser({
    openId: "auth-action-reset",
    email: "reset@example.test",
    password: "Initial-Reset-Password-42!",
    verified: true,
  });
  await pool.execute(
    "UPDATE users SET failed_login_attempts = 5, locked_until = DATE_ADD(NOW(), INTERVAL 15 MINUTE) WHERE id = ?",
    [resetUserId],
  );
  const resetToken = await addToken(resetUserId, "PASSWORD_RESET");
  const oldSession = await sdk.createSessionToken("auth-action-reset", {
    name: "Auth Action Test User",
    authSessionVersion: 0,
  });
  await assert.rejects(
    caller.auth.resetPassword({ token: resetToken, password: "too-short" }),
    error => (error as { code?: string }).code === "BAD_REQUEST",
  );
  const reset = await caller.auth.resetPassword({
    token: resetToken,
    password: "New-Reset-Password-That-Is-Strong-42!",
  });
  assert.deepEqual(reset, { success: true });
  const [[resetUser]] = await pool.execute(
    "SELECT auth_password_hash, failed_login_attempts, locked_until, auth_session_version FROM users WHERE id = ?",
    [resetUserId],
  );
  assert.equal(await verifyPassword("New-Reset-Password-That-Is-Strong-42!", resetUser.auth_password_hash), true);
  assert.equal(Number(resetUser.failed_login_attempts), 0);
  assert.equal(resetUser.locked_until, null);
  assert.equal(Number(resetUser.auth_session_version), 1);
  await assert.rejects(
    sdk.authenticateRequest({
      path: "/api/trpc/auth.me",
      headers: { cookie: `${COOKIE_NAME}=${oldSession}`, "x-forwarded-proto": "https" },
    } as never),
    "Password reset must invalidate sessions created with the prior session version.",
  );
  await assert.rejects(
    caller.auth.resetPassword({ token: resetToken, password: "Another-Reset-Password-42!" }),
    error => (error as { code?: string }).code === "BAD_REQUEST",
    "Password reset tokens must be one-time use.",
  );
  await caller.auth.login({ email: "reset@example.test", password: "New-Reset-Password-That-Is-Strong-42!" });
  assert.equal(cookies.length, 2);
  assert.equal(cookies.at(-1)?.name, COOKIE_NAME);
  assert.equal((await sdk.verifySession(cookies.at(-1)?.value))?.authSessionVersion, 1);

  const expiredResetToken = await addToken(resetUserId, "PASSWORD_RESET", true);
  await assert.rejects(
    caller.auth.resetPassword({ token: expiredResetToken, password: "Expired-Reset-Password-42!" }),
    error => (error as { code?: string }).code === "BAD_REQUEST",
  );

  const unverifiedUserId = await addUser({
    openId: "auth-action-unverified-reset",
    email: "unverified-reset@example.test",
    password: "Initial-Unverified-Password-42!",
    verified: false,
  });
  const unverifiedResetToken = await addToken(unverifiedUserId, "PASSWORD_RESET");
  await assert.rejects(
    caller.auth.resetPassword({ token: unverifiedResetToken, password: "Unverified-Reset-Password-42!" }),
    error => (error as { code?: string }).code === "BAD_REQUEST",
    "Password reset must not bypass email verification.",
  );

  const rateLimitUserId = await addUser({
    openId: "auth-action-rate-limit",
    email: "rate-limit@example.test",
    password: "Initial-Rate-Limit-Password-42!",
    verified: true,
  });
  const genericResetMessage = await caller.auth.requestPasswordReset({ email: "rate-limit@example.test" });
  const unknownResetMessage = await caller.auth.requestPasswordReset({ email: "missing@example.test" });
  assert.deepEqual(genericResetMessage, unknownResetMessage);
  for (let attempt = 0; attempt < 3; attempt++) {
    assert.deepEqual(await caller.auth.requestPasswordReset({ email: "rate-limit@example.test" }), genericResetMessage);
  }
  const [recentResetRequests] = await pool.execute(
    "SELECT auth_action_token_id FROM auth_action_tokens WHERE user_id = ? AND purpose = 'PASSWORD_RESET' AND created_at >= DATE_SUB(NOW(), INTERVAL 15 MINUTE)",
    [rateLimitUserId],
  );
  assert.equal(recentResetRequests.length, 3, "Password-reset email requests must be rate limited per account.");

  const [auditRows] = await pool.execute(
    "SELECT action FROM audit_logs WHERE module_name = 'authentication' ORDER BY audit_id",
  );
  assert.deepEqual(auditRows.map((row: { action: string }) => row.action), ["EMAIL_VERIFIED", "PASSWORD_RESET"]);
  assert.equal(cookies.length, 2);

  Object.assign(process.env, {
    SIMS_PUBLIC_URL: "https://sims.example.test",
    SIMS_SMTP_HOST: "smtp.example.test",
    SIMS_SMTP_PORT: "587",
    SIMS_SMTP_SECURE: "false",
    SIMS_SMTP_USER: "sims-mailer",
    SIMS_SMTP_PASSWORD: "integration-only-mail-secret",
    SIMS_EMAIL_FROM: "SIMS <noreply@example.test>",
  });
  let deliveredSmtp: { tls?: unknown; requireTLS?: boolean } | undefined;
  let deliveredMessage: { to?: string; text?: string; html?: string } | undefined;
  const sent = await sendAuthActionEmail({
    purpose: "EMAIL_VERIFICATION",
    email: "recipient@example.test",
    name: "<Test User>",
    token: createAuthActionToken().token,
  }, async (smtp, message) => {
    deliveredSmtp = smtp;
    deliveredMessage = message;
  });
  assert.equal(sent, true);
  assert.deepEqual(deliveredSmtp?.tls, { minVersion: "TLSv1.2" });
  assert.equal(deliveredSmtp?.requireTLS, true);
  assert.equal(deliveredMessage?.to, "recipient@example.test");
  assert.match(String(deliveredMessage?.text), /https:\/\/sims\.example\.test\/verify-email#token=/);
  assert.match(String(deliveredMessage?.html), /&lt;Test User&gt;/);
  assert.doesNotMatch(String(deliveredMessage?.text), /integration-only-mail-secret/);

  const tokenHash = hashAuthActionToken("not-a-real-token");
  assert.match(tokenHash, /^[a-f0-9]{64}$/);

  console.log("MySQL auth actions passed: privacy-preserving requests, hashed one-time tokens, expiry, email verification, password reset, session revocation, and rate limits.");
} finally {
  await closeDb();
  await migrationPool.end();
  await pool.end();
}
