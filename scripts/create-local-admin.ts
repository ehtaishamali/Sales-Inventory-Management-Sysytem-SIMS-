import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { users } from "../drizzle/schema";
import { closeDb, getDb } from "../server/db";
import { hashPassword } from "../server/_core/passwords";

const email = process.env.SIMS_ADMIN_EMAIL?.trim().toLowerCase();
const password = process.env.SIMS_ADMIN_PASSWORD;
const name = process.env.SIMS_ADMIN_NAME?.trim() || "SIMS Administrator";

if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  throw new Error("Set SIMS_ADMIN_EMAIL to a valid email address.");
}
if (!password || password.length < 12 || password.length > 256) {
  throw new Error("Set SIMS_ADMIN_PASSWORD to a password between 12 and 256 characters.");
}
if (name.length > 200) throw new Error("SIMS_ADMIN_NAME must not exceed 200 characters.");

try {
  const db = await getDb();
  if (!db) throw new Error("Business database is unavailable.");
  const existing = await db.select({ id: users.id })
    .from(users)
    .where(sql`lower(${users.email}) = ${email}`)
    .limit(1);
  if (existing.length) {
    throw new Error("An account already uses this email. Refusing to replace or take over that account.");
  }

  await db.insert(users).values({
    openId: `local_${randomUUID().replaceAll("-", "")}`,
    name,
    email,
    emailVerifiedAt: new Date(),
    loginMethod: "local",
    role: "admin",
    authPasswordHash: await hashPassword(password),
    failedLoginAttempts: 0,
    lockedUntil: null,
    lastSignedIn: new Date(),
  });
  console.log(`Created local SIMS administrator account for ${email}.`);
} finally {
  await closeDb();
}
