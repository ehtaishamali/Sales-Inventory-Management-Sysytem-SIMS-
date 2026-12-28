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
const dateText = (value: string | Date) => value instanceof Date
  ? value.toISOString().slice(0, 10)
  : value;

const pool = mysql.createPool(databaseUrl);
const { closeDb } = await import("../server/db");

try {
  const [tables] = await pool.query("SHOW TABLES");
  assert.equal(tables.length, 0, `${databaseName} must be empty before the fiscal-year test.`);
  await migrate(drizzle(pool), { migrationsFolder: resolve("drizzle") });

  const [branchRows] = await pool.query("SELECT branch_id FROM branches WHERE branch_code = 'HQ'");
  const branchId = Number(branchRows[0].branch_id);
  const [adminResult] = await pool.execute(
    "INSERT INTO users (openId, name) VALUES ('fiscal-year-admin', 'Fiscal Year Test Admin')",
  );
  const adminId = Number((adminResult as { insertId: number }).insertId);
  const [userResult] = await pool.execute(
    "INSERT INTO users (openId, name, role) VALUES ('fiscal-year-user', 'Fiscal Year Test User', 'user')",
  );
  const userId = Number((userResult as { insertId: number }).insertId);

  const { appRouter } = await import("../server/routers");
  const adminRootCaller = appRouter.createCaller({
    req: {} as never,
    res: {} as never,
    user: { id: adminId, role: "admin" } as never,
  });
  const userRootCaller = appRouter.createCaller({
    req: {} as never,
    res: {} as never,
    user: { id: userId, role: "user" } as never,
  });
  const fiscalYearInput = { startDate: "2026-12-28", endDate: "2027-06-28" };
  type FiscalYearCaller = {
    createFiscalYear: (input: typeof fiscalYearInput) => Promise<{
      fiscalYearId: number;
      yearName: string;
      periodsCreated: number;
    }>;
  };
  const adminCaller = adminRootCaller.erp.administration as unknown as FiscalYearCaller;
  const userCaller = userRootCaller.erp.administration as unknown as FiscalYearCaller;

  await assert.rejects(
    userCaller.createFiscalYear(fiscalYearInput),
    error => (error as { code?: string }).code === "FORBIDDEN",
    "Only an administrator may configure fiscal years.",
  );
  await assert.rejects(
    adminCaller.createFiscalYear({ startDate: "2027-06-29", endDate: "2026-12-28" }),
    error => (error as { code?: string }).code === "BAD_REQUEST",
    "Fiscal years must end on or after their start date.",
  );
  await assert.rejects(
    adminCaller.createFiscalYear({ startDate: "2027-02-29", endDate: "2027-06-28" }),
    error => (error as { code?: string }).code === "BAD_REQUEST",
    "Invalid calendar dates must be rejected.",
  );

  const created = await adminCaller.createFiscalYear(fiscalYearInput);
  assert.equal(created.yearName, "FY 2026-12-28 to 2027-06-28");
  assert.equal(created.periodsCreated, 7);

  const [yearRows] = await pool.execute(
    "SELECT branch_id, start_date, end_date, status FROM fiscal_years WHERE fiscal_year_id = ?",
    [created.fiscalYearId],
  );
  assert.deepEqual(
    [Number(yearRows[0].branch_id), dateText(yearRows[0].start_date), dateText(yearRows[0].end_date), yearRows[0].status],
    [branchId, "2026-12-28", "2027-06-28", "OPEN"],
  );

  const [periodRows] = await pool.execute(
    "SELECT period_name, start_date, end_date, period_status FROM accounting_periods WHERE fiscal_year_id = ? ORDER BY start_date",
    [created.fiscalYearId],
  );
  assert.deepEqual(
    periodRows.map((period: { start_date: string | Date; end_date: string | Date; period_status: string }) =>
      [dateText(period.start_date), dateText(period.end_date), period.period_status]),
    [
      ["2026-12-28", "2026-12-31", "OPEN"],
      ["2027-01-01", "2027-01-31", "OPEN"],
      ["2027-02-01", "2027-02-28", "OPEN"],
      ["2027-03-01", "2027-03-31", "OPEN"],
      ["2027-04-01", "2027-04-30", "OPEN"],
      ["2027-05-01", "2027-05-31", "OPEN"],
      ["2027-06-01", "2027-06-28", "OPEN"],
    ],
  );

  await assert.rejects(
    adminCaller.createFiscalYear(fiscalYearInput),
    error => (error as { code?: string }).code === "CONFLICT",
    "A duplicate fiscal year must not be created.",
  );
  await assert.rejects(
    adminCaller.createFiscalYear({ startDate: "2027-06-28", endDate: "2027-12-31" }),
    error => (error as { code?: string }).code === "CONFLICT",
    "Overlapping fiscal years must be rejected.",
  );

  const [auditRows] = await pool.execute(
    "SELECT action, module_name, record_type, record_id, JSON_UNQUOTE(JSON_EXTRACT(new_values, '$.periodCount')) AS period_count FROM audit_logs WHERE record_type = 'fiscal_year' AND record_id = ?",
    [String(created.fiscalYearId)],
  );
  assert.deepEqual(
    [auditRows.length, auditRows[0].action, auditRows[0].module_name, Number(auditRows[0].period_count)],
    [1, "CREATED", "administration", 7],
  );

  console.log("Fiscal year setup integration tests passed.");
} finally {
  await closeDb();
  await pool.end();
}
