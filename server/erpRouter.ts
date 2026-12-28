import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import {
  authActionTokens,
  branches,
  accountingPeriods,
  auditLogs,
  chartOfAccounts,
  contacts,
  customerProfiles,
  daybookReport,
  expenseCategories,
  expenses,
  financialAccounts,
  fiscalYears,
  goodsReceiptItems,
  goodsReceipts,
  inventoryCategories,
  journalEntries,
  journalLines,
  openingStock,
  paymentMethods,
  products,
  productVariants,
  purchaseInvoices,
  purchaseItems,
  purchasePayments,
  roles,
  sales,
  saleItems,
  salePayments,
  stockBalances,
  stockAdjustmentItems,
  stockAdjustments,
  stockMovements,
  stockTransferItems,
  stockTransfers,
  supplierProfiles,
  units,
  userRoles,
  users,
  warehouses,
} from "../drizzle/schema";
import { getDb } from "./db";
import { adminProcedure, router } from "./_core/trpc";
import { erpProcedure } from "./_core/erpAuthorization";
import { hashPassword } from "./_core/passwords";
import { authActionTokenTtlMs, createAuthActionToken } from "./_core/authActionTokens";
import { sendAuthActionEmail } from "./_core/authEmail";

const productInput = z.object({
  sku: z.string().trim().min(1).max(100),
  productName: z.string().trim().min(1).max(200),
  categoryId: z.number().int().positive(),
  unitId: z.number().int().positive(),
  brandId: z.number().int().positive().optional(),
  barcode: z.string().trim().max(100).optional(),
  description: z.string().trim().max(2000).optional(),
  purchasePrice: z.number().finite().min(0).max(999999999),
  sellingPrice: z.number().finite().min(0).max(999999999),
  minimumStock: z.number().finite().min(0).max(999999999).default(0),
});

const contactInput = z.object({
  contactType: z.enum(["CUSTOMER", "SUPPLIER", "BOTH"]),
  contactName: z.string().trim().min(1).max(200),
  companyName: z.string().trim().max(200).optional(),
  phone: z.string().trim().max(30).optional(),
  email: z.string().trim().email().max(150).optional().or(z.literal("")),
  taxNumber: z.string().trim().max(100).optional(),
  creditLimit: z.number().finite().min(0).max(999999999).default(0),
});

const documentLines = z.array(z.object({
  productId: z.number().int().positive(),
  quantity: z.number().finite().positive().max(999999)
    .refine(value => Math.abs(value * 1000 - Math.round(value * 1000)) < 0.000001, "Quantity may have at most 3 decimal places."),
})).min(1).max(100);

const expenseInput = z.object({
  categoryId: z.number().int().positive(),
  expenseDate: z.string().date(),
  description: z.string().trim().min(1).max(255),
  totalAmount: z.number().finite().positive().max(999999999),
  payeeContactId: z.number().int().positive().optional(),
});

const stockAdjustmentInput = z.object({
  warehouseId: z.number().int().positive(),
  reason: z.string().trim().min(1).max(255),
  lines: z.array(z.object({
    productId: z.number().int().positive(),
    variantId: z.number().int().positive().optional(),
    actualQuantity: z.string().regex(/^\d{1,12}(?:\.\d{1,3})?$/, "Enter a non-negative quantity with up to 3 decimal places."),
  })).min(1).max(100),
}).superRefine((input, ctx) => {
  const keys = new Set<string>();
  input.lines.forEach((line, index) => {
    const key = `${line.productId}:${line.variantId ?? "base"}`;
    if (keys.has(key)) {
      ctx.addIssue({
        code: "custom",
        path: ["lines", index],
        message: "Each product or variant can appear only once in an adjustment.",
      });
    }
    keys.add(key);
  });
});

const JOURNAL_MONEY_PATTERN = /^(?:0|[1-9]\d{0,12})(?:\.\d{1,2})?$/;
const journalMoney = z.string().regex(JOURNAL_MONEY_PATTERN, "Enter a non-negative amount with up to 2 decimal places.");
const journalLineInput = z.object({
  accountId: z.number().int().positive(),
  contactId: z.number().int().positive().optional(),
  debit: journalMoney,
  credit: journalMoney,
  description: z.string().trim().max(255).optional(),
});
const journalPostingInput = z.object({
  journalDate: z.string().date(),
  description: z.string().trim().min(1).max(255),
  lines: z.array(journalLineInput).min(2).max(100),
}).superRefine((input, ctx) => {
  let debitTotal = 0n;
  let creditTotal = 0n;
  input.lines.forEach((line, index) => {
    const debit = moneyToCents(line.debit);
    const credit = moneyToCents(line.credit);
    if ((debit === 0n) === (credit === 0n)) {
      ctx.addIssue({
        code: "custom",
        path: ["lines", index],
        message: "Each journal line must contain a positive debit or credit, but not both.",
      });
    }
    debitTotal += debit;
    creditTotal += credit;
  });
  if (debitTotal === 0n || debitTotal !== creditTotal) {
    ctx.addIssue({
      code: "custom",
      path: ["lines"],
      message: "Journal debit and credit totals must be equal and greater than zero.",
    });
  }
});
const journalReversalInput = z.object({
  journalId: z.number().int().positive(),
  journalDate: z.string().date(),
  description: z.string().trim().min(1).max(255),
});
const customerReceiptInput = z.object({
  saleId: z.number().int().positive(),
  amount: journalMoney,
  paymentDate: z.string().date(),
  financialAccountId: z.number().int().positive(),
  paymentMethodId: z.number().int().positive(),
  referenceNumber: z.string().trim().max(100).optional(),
}).refine(input => moneyToCents(input.amount) > 0n, {
  path: ["amount"],
  message: "Payment amount must be greater than zero.",
});
const supplierPaymentInput = z.object({
  purchaseId: z.number().int().positive(),
  amount: journalMoney,
  paymentDate: z.string().date(),
  financialAccountId: z.number().int().positive(),
  paymentMethodId: z.number().int().positive(),
  referenceNumber: z.string().trim().max(100).optional(),
}).refine(input => moneyToCents(input.amount) > 0n, {
  path: ["amount"],
  message: "Payment amount must be greater than zero.",
});
const fiscalYearInput = z.object({
  startDate: z.string().date(),
  endDate: z.string().date(),
}).refine(input => input.endDate >= input.startDate, {
  path: ["endDate"],
  message: "Fiscal year end date must be on or after its start date.",
});
const managedUserInput = z.object({
  name: z.string().trim().min(1).max(200),
  email: z.string().trim().email().max(320),
  password: z.string().min(12).max(256),
  roleId: z.number().int().positive(),
  branchId: z.number().int().positive(),
});

function isDuplicateUserEmailError(error: unknown) {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current && typeof current === "object"; depth++) {
    const candidate = current as { code?: unknown; message?: unknown; sqlMessage?: unknown; cause?: unknown };
    const message = typeof candidate.sqlMessage === "string"
      ? candidate.sqlMessage
      : typeof candidate.message === "string" ? candidate.message : "";
    if (candidate.code === "ER_DUP_ENTRY" && message.includes("uq_users_email")) return true;
    current = candidate.cause;
  }
  return false;
}

function buildMonthlyPeriods(startDate: string, endDate: string) {
  const monthNames = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
  ];
  const [startYear, startMonth] = startDate.split("-").map(Number);
  const [endYear, endMonth] = endDate.split("-").map(Number);
  const periods: { periodName: string; startDate: string; endDate: string }[] = [];

  for (let year = startYear, month = startMonth; year < endYear || (year === endYear && month <= endMonth);) {
    const monthStart = `${year}-${String(month).padStart(2, "0")}-01`;
    const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
    const monthEnd = `${year}-${String(month).padStart(2, "0")}-${daysInMonth}`;
    periods.push({
      periodName: `${monthNames[month - 1]} ${year}`,
      startDate: startDate > monthStart ? startDate : monthStart,
      endDate: endDate < monthEnd ? endDate : monthEnd,
    });
    if (month === 12) {
      year += 1;
      month = 1;
    } else {
      month += 1;
    }
  }

  return periods;
}

function moneyToCents(value: string) {
  if (!JOURNAL_MONEY_PATTERN.test(value)) return 0n;
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
}

function centsToMoney(value: bigint) {
  const whole = value / 100n;
  const fraction = String(value % 100n).padStart(2, "0");
  return `${whole}.${fraction}`;
}

function normalizeJournalMoney(value: string) {
  return centsToMoney(moneyToCents(value));
}

const positiveStockQuantity = z.string().regex(/^(?=.*[1-9])\d{1,12}(?:\.\d{1,3})?$/, "Enter a positive quantity with up to 3 decimal places.");

const stockOpeningInput = z.object({
  fiscalYearId: z.number().int().positive(),
  warehouseId: z.number().int().positive(),
  openingDate: z.string().date(),
  lines: z.array(z.object({
    productId: z.number().int().positive(),
    variantId: z.number().int().positive().optional(),
    quantity: positiveStockQuantity,
    unitCost: z.string().regex(/^\d{1,12}(?:\.\d{1,2})?$/, "Enter a non-negative unit cost with up to 2 decimal places."),
  })).min(1).max(100),
}).superRefine((input, ctx) => {
  const keys = new Set<string>();
  input.lines.forEach((line, index) => {
    const key = `${line.productId}:${line.variantId ?? "base"}`;
    if (keys.has(key)) {
      ctx.addIssue({ code: "custom", path: ["lines", index], message: "Each product or variant can appear only once." });
    }
    keys.add(key);
  });
});

const stockTransferInput = z.object({
  sourceWarehouseId: z.number().int().positive(),
  destinationWarehouseId: z.number().int().positive(),
  notes: z.string().trim().max(1000).optional(),
  lines: z.array(z.object({
    productId: z.number().int().positive(),
    variantId: z.number().int().positive().optional(),
    quantity: positiveStockQuantity,
  })).min(1).max(100),
}).superRefine((input, ctx) => {
  if (input.sourceWarehouseId === input.destinationWarehouseId) {
    ctx.addIssue({ code: "custom", path: ["destinationWarehouseId"], message: "Choose two different warehouses." });
  }
  const keys = new Set<string>();
  input.lines.forEach((line, index) => {
    const key = `${line.productId}:${line.variantId ?? "base"}`;
    if (keys.has(key)) {
      ctx.addIssue({ code: "custom", path: ["lines", index], message: "Each product or variant can appear only once." });
    }
    keys.add(key);
  });
});

const purchaseReceiptInput = z.object({
  purchaseId: z.number().int().positive(),
  lines: z.array(z.object({
    purchaseItemId: z.number().int().positive(),
    quantity: positiveStockQuantity,
  })).min(1).max(100),
}).superRefine((input, ctx) => {
  const seen = new Set<number>();
  input.lines.forEach((line, index) => {
    if (seen.has(line.purchaseItemId)) {
      ctx.addIssue({ code: "custom", path: ["lines", index], message: "Each purchase line can appear only once per receipt." });
    }
    seen.add(line.purchaseItemId);
  });
});

function quantityToMilli(value: string) {
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole) * 1000n + BigInt(fraction.padEnd(3, "0"));
}

function milliToQuantity(value: bigint) {
  const negative = value < 0n;
  const absolute = negative ? -value : value;
  const whole = absolute / 1000n;
  const fraction = String(absolute % 1000n).padStart(3, "0");
  return `${negative ? "-" : ""}${whole}.${fraction}`;
}

function mergeDocumentLines(lines: { productId: number; quantity: number }[]) {
  const grouped = new Map<number, bigint>();
  for (const line of lines) {
    const quantity = quantityToMilli(line.quantity.toFixed(3));
    grouped.set(line.productId, (grouped.get(line.productId) ?? 0n) + quantity);
  }
  return [...grouped].map(([productId, quantity]) => ({ productId, quantity: milliToQuantity(quantity), quantityMilli: quantity }));
}

function multiplyCentsByMilli(cents: bigint, quantityMilli: bigint) {
  return (cents * quantityMilli + 500n) / 1000n;
}

async function requiredDb() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Business database is unavailable." });
  return db;
}

async function getDefaultBranch(db: Awaited<ReturnType<typeof requiredDb>>) {
  const [branch] = await db.select().from(branches)
    .where(and(eq(branches.status, 1), eq(branches.isDefault, 1), isNull(branches.deletedAt))).limit(1);
  if (!branch) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Set up an active default branch before using ERP modules." });
  }
  return branch;
}

async function getOpenAccountingPeriods(db: Awaited<ReturnType<typeof requiredDb>>, branchId: number) {
  return db.select({
    yearName: fiscalYears.yearName,
    periodName: accountingPeriods.periodName,
    startDate: accountingPeriods.startDate,
    endDate: accountingPeriods.endDate,
  }).from(accountingPeriods)
    .innerJoin(fiscalYears, eq(accountingPeriods.fiscalYearId, fiscalYears.fiscalYearId))
    .where(and(
      eq(fiscalYears.branchId, branchId),
      eq(fiscalYears.status, "OPEN"),
      eq(accountingPeriods.periodStatus, "OPEN"),
    ))
    .orderBy(asc(accountingPeriods.startDate));
}

async function getDefaultWarehouse(db: Awaited<ReturnType<typeof requiredDb>>, branchId: number) {
  const [warehouse] = await db.select().from(warehouses)
    .where(and(eq(warehouses.branchId, branchId), eq(warehouses.status, 1), isNull(warehouses.deletedAt)))
    .orderBy(asc(warehouses.warehouseId)).limit(1);
  if (!warehouse) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Create an active warehouse for the default branch first." });
  }
  return warehouse;
}

function reference(prefix: string) {
  return `${prefix}-${randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase()}`;
}

function decimal(value: number) {
  return value.toFixed(2);
}

export const erpRouter = router({
  dashboard: router({
    summary: erpProcedure("dashboard", "view").query(async () => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const [salesSummary] = await db.select({
        count: sql<number>`count(*)`,
        total: sql<string>`coalesce(sum(${sales.grandTotal}), 0)`,
      }).from(sales).where(and(eq(sales.branchId, branch.branchId), eq(sales.saleStatus, "FINALIZED")));
      const [purchaseSummary] = await db.select({
        count: sql<number>`count(*)`,
        total: sql<string>`coalesce(sum(${purchaseInvoices.grandTotal}), 0)`,
      }).from(purchaseInvoices).where(and(eq(purchaseInvoices.branchId, branch.branchId), eq(purchaseInvoices.purchaseStatus, "FINALIZED")));
      const [expenseSummary] = await db.select({
        count: sql<number>`count(*)`,
        total: sql<string>`coalesce(sum(${expenses.totalAmount}), 0)`,
      }).from(expenses).where(and(eq(expenses.branchId, branch.branchId), eq(expenses.approvalStatus, "APPROVED")));
      const [productSummary] = await db.select({
        count: sql<number>`count(distinct ${products.productId})`,
      }).from(products)
        .innerJoin(stockBalances, and(
          eq(stockBalances.productId, products.productId),
          eq(stockBalances.branchId, branch.branchId),
        ))
        .where(and(eq(products.status, 1), isNull(products.deletedAt)));
      const [contactSummary] = await db.select({
        count: sql<number>`count(*)`,
      }).from(contacts).where(and(eq(contacts.branchId, branch.branchId), eq(contacts.status, 1), isNull(contacts.deletedAt)));
      return {
        sales: { count: Number(salesSummary?.count ?? 0), total: Number(salesSummary?.total ?? 0) },
        purchases: { count: Number(purchaseSummary?.count ?? 0), total: Number(purchaseSummary?.total ?? 0) },
        expenses: { count: Number(expenseSummary?.count ?? 0), total: Number(expenseSummary?.total ?? 0) },
        products: Number(productSummary?.count ?? 0),
        contacts: Number(contactSummary?.count ?? 0),
      };
    }),
  }),

  inventory: router({
    options: erpProcedure("inventory", "view").query(async () => {
      const db = await requiredDb();
      const [branch] = await db.select().from(branches)
        .where(and(eq(branches.status, 1), eq(branches.isDefault, 1), isNull(branches.deletedAt))).limit(1);
      const [categoryRows, unitRows, warehouseRows] = await Promise.all([
        db.select({ id: inventoryCategories.categoryId, name: inventoryCategories.categoryName })
          .from(inventoryCategories).where(eq(inventoryCategories.status, 1)).orderBy(asc(inventoryCategories.categoryName)),
        db.select({ id: units.unitId, name: units.unitName, symbol: units.unitSymbol })
          .from(units).where(eq(units.status, 1)).orderBy(asc(units.unitName)),
        branch ? db.select({ id: warehouses.warehouseId, name: warehouses.warehouseName })
          .from(warehouses).where(and(eq(warehouses.branchId, branch.branchId), eq(warehouses.status, 1))) : [],
      ]);
      return { categories: categoryRows, units: unitRows, warehouses: warehouseRows };
    }),
    list: erpProcedure("inventory", "view").input(z.object({ search: z.string().trim().max(100).optional() }).optional()).query(async ({ input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const query = db.select({
        productId: products.productId,
        sku: products.sku,
        productName: products.productName,
        barcode: products.barcode,
        sellingPrice: products.sellingPrice,
        purchasePrice: products.purchasePrice,
        minimumStock: products.minimumStock,
        categoryName: inventoryCategories.categoryName,
        unitSymbol: units.unitSymbol,
        quantityOnHand: sql<string>`coalesce(sum(${stockBalances.quantityOnHand}), 0)`,
      }).from(products)
        .innerJoin(inventoryCategories, eq(products.categoryId, inventoryCategories.categoryId))
        .innerJoin(units, eq(products.unitId, units.unitId))
        .innerJoin(stockBalances, and(
          eq(stockBalances.productId, products.productId),
          eq(stockBalances.branchId, branch.branchId),
        ))
        .where(and(
          eq(products.status, 1),
          isNull(products.deletedAt),
          input?.search ? sql`(${products.productName} like ${`%${input.search}%`} or ${products.sku} like ${`%${input.search}%`})` : sql`true`,
        ))
        .groupBy(products.productId, inventoryCategories.categoryName, units.unitSymbol)
        .orderBy(asc(products.productName)).limit(500);
      const rows = await query;
      return rows.map(row => ({ ...row, quantityOnHand: Number(row.quantityOnHand) }));
    }),
    create: erpProcedure("inventory", "create").input(productInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const warehouse = await getDefaultWarehouse(db, branch.branchId);
      return db.transaction(async tx => {
        const [result] = await tx.insert(products).values({
          sku: input.sku,
          productName: input.productName,
          categoryId: input.categoryId,
          unitId: input.unitId,
          brandId: input.brandId ?? null,
          barcode: input.barcode || null,
          description: input.description || null,
          purchasePrice: decimal(input.purchasePrice),
          sellingPrice: decimal(input.sellingPrice),
          wholesalePrice: decimal(input.sellingPrice),
          minimumStock: String(input.minimumStock),
        });
        const productId = Number((result as { insertId?: number }).insertId);
        await tx.insert(stockBalances).values({
          branchId: branch.branchId,
          warehouseId: warehouse.warehouseId,
          productId,
          quantityOnHand: "0",
        });
        const [created] = await tx.select().from(products).where(eq(products.productId, productId)).limit(1);
        return created;
      });
    }),
    postAdjustment: erpProcedure("inventory", "adjust").input(stockAdjustmentInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const [warehouse] = await db.select({
        warehouseId: warehouses.warehouseId,
      }).from(warehouses).where(and(
        eq(warehouses.warehouseId, input.warehouseId),
        eq(warehouses.branchId, branch.branchId),
        eq(warehouses.status, 1),
        isNull(warehouses.deletedAt),
      )).limit(1);
      if (!warehouse) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Selected warehouse is not available in the active branch." });
      }

      const now = new Date();
      const adjustmentDate = now.toISOString().slice(0, 19).replace("T", " ");
      const adjustmentNumber = reference("ADJ");
      return db.transaction(async tx => {
        const productIds = [...new Set(input.lines.map(line => line.productId))].sort((a, b) => a - b);
        const productRows = await tx.select().from(products)
          .where(and(
            inArray(products.productId, productIds),
            eq(products.status, 1),
            isNull(products.deletedAt),
          ))
          .orderBy(asc(products.productId))
          .for("update");
        const productById = new Map(productRows.map(product => [product.productId, product]));
        if (productById.size !== productIds.length) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "One or more selected products are unavailable." });
        }

        const variantIds = [...new Set(input.lines.flatMap(line => line.variantId ? [line.variantId] : []))];
        const variantRows = variantIds.length
          ? await tx.select().from(productVariants)
            .where(and(
              inArray(productVariants.variantId, variantIds),
              eq(productVariants.status, 1),
              isNull(productVariants.deletedAt),
            ))
            .orderBy(asc(productVariants.variantId))
            .for("update")
          : [];
        const variantById = new Map(variantRows.map(variant => [variant.variantId, variant]));
        if (variantById.size !== variantIds.length || input.lines.some(line =>
          line.variantId && variantById.get(line.variantId)?.productId !== line.productId
        )) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "One or more selected product variants are unavailable." });
        }

        const [adjustmentResult] = await tx.insert(stockAdjustments).values({
          branchId: branch.branchId,
          adjustmentNumber,
          warehouseId: warehouse.warehouseId,
          adjustmentDate,
          adjustmentReason: input.reason,
          status: "POSTED",
          createdBy: ctx.user.id,
        });
        const adjustmentId = Number((adjustmentResult as { insertId?: number }).insertId);
        const oldValues: Array<{ productId: number; variantId: number | null; quantity: string }> = [];
        const newValues: Array<{ productId: number; variantId: number | null; quantity: string; difference: string }> = [];

        for (const line of input.lines) {
          const product = productById.get(line.productId)!;
          const variant = line.variantId ? variantById.get(line.variantId)! : undefined;
          const actualQuantity = milliToQuantity(quantityToMilli(line.actualQuantity));
          const variantCondition = line.variantId
            ? eq(stockBalances.variantId, line.variantId)
            : isNull(stockBalances.variantId);
          let [balance] = await tx.select().from(stockBalances)
            .where(and(
              eq(stockBalances.warehouseId, warehouse.warehouseId),
              eq(stockBalances.productId, line.productId),
              variantCondition,
            ))
            .limit(1)
            .for("update");

          if (!balance) {
            const [balanceResult] = await tx.insert(stockBalances).values({
              branchId: branch.branchId,
              warehouseId: warehouse.warehouseId,
              productId: line.productId,
              variantId: line.variantId ?? null,
              quantityOnHand: "0.000",
            });
            const stockId = Number((balanceResult as { insertId?: number }).insertId);
            [balance] = await tx.select().from(stockBalances)
              .where(eq(stockBalances.stockId, stockId))
              .limit(1)
              .for("update");
          }

          const systemQuantity = milliToQuantity(quantityToMilli(String(balance.quantityOnHand)));
          const difference = quantityToMilli(actualQuantity) - quantityToMilli(systemQuantity);
          const formattedDifference = milliToQuantity(difference);
          const unitCost = String(variant?.purchasePrice ?? product.purchasePrice);

          await tx.insert(stockAdjustmentItems).values({
            adjustmentId,
            productId: line.productId,
            variantId: line.variantId ?? null,
            systemQuantity,
            actualQuantity,
            differenceQuantity: formattedDifference,
            unitCost,
          });
          await tx.update(stockBalances)
            .set({ quantityOnHand: actualQuantity })
            .where(eq(stockBalances.stockId, balance.stockId));

          if (difference !== 0n) {
            await tx.insert(stockMovements).values({
              branchId: branch.branchId,
              warehouseId: warehouse.warehouseId,
              productId: line.productId,
              variantId: line.variantId ?? null,
              movementType: difference > 0n ? "IN" : "OUT",
              quantity: milliToQuantity(difference > 0n ? difference : -difference),
              unitCost,
              referenceType: "STOCK_ADJUSTMENT",
              referenceId: adjustmentId,
              movementDate: adjustmentDate,
              createdBy: ctx.user.id,
              notes: input.reason,
            });
          }

          oldValues.push({ productId: line.productId, variantId: line.variantId ?? null, quantity: systemQuantity });
          newValues.push({
            productId: line.productId,
            variantId: line.variantId ?? null,
            quantity: actualQuantity,
            difference: formattedDifference,
          });
        }

        await tx.insert(auditLogs).values({
          userId: ctx.user.id,
          branchId: branch.branchId,
          action: "POSTED",
          moduleName: "inventory",
          recordType: "stock_adjustment",
          recordId: String(adjustmentId),
          oldValues: { lines: oldValues },
          newValues: {
            adjustmentNumber,
            warehouseId: warehouse.warehouseId,
            reason: input.reason,
            lines: newValues,
          },
        });

        return {
          adjustmentId,
          adjustmentNumber,
          status: "POSTED" as const,
        };
      });
    }),
    postOpeningStock: erpProcedure("inventory", "adjust").input(stockOpeningInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const timestamp = `${input.openingDate} 00:00:00`;

      return db.transaction(async tx => {
        const [year] = await tx.select().from(fiscalYears)
          .where(and(
            eq(fiscalYears.fiscalYearId, input.fiscalYearId),
            eq(fiscalYears.branchId, branch.branchId),
            eq(fiscalYears.status, "OPEN"),
          ))
          .limit(1)
          .for("update");
        if (!year || input.openingDate < year.startDate || input.openingDate > year.endDate) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Choose an open fiscal year and a date within that year." });
        }

        const [warehouse] = await tx.select({ warehouseId: warehouses.warehouseId }).from(warehouses)
          .where(and(
            eq(warehouses.warehouseId, input.warehouseId),
            eq(warehouses.branchId, branch.branchId),
            eq(warehouses.status, 1),
            isNull(warehouses.deletedAt),
          ))
          .limit(1)
          .for("update");
        if (!warehouse) throw new TRPCError({ code: "BAD_REQUEST", message: "Selected warehouse is unavailable." });

        const productIds = [...new Set(input.lines.map(line => line.productId))].sort((a, b) => a - b);
        const productRows = await tx.select().from(products)
          .where(and(inArray(products.productId, productIds), eq(products.status, 1), isNull(products.deletedAt)))
          .orderBy(asc(products.productId))
          .for("update");
        const productById = new Map(productRows.map(product => [product.productId, product]));
        if (productById.size !== productIds.length) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "One or more selected products are unavailable." });
        }

        const variantIds = [...new Set(input.lines.flatMap(line => line.variantId ? [line.variantId] : []))].sort((a, b) => a - b);
        const variantRows = variantIds.length
          ? await tx.select().from(productVariants)
            .where(and(inArray(productVariants.variantId, variantIds), eq(productVariants.status, 1), isNull(productVariants.deletedAt)))
            .orderBy(asc(productVariants.variantId))
            .for("update")
          : [];
        const variantById = new Map(variantRows.map(variant => [variant.variantId, variant]));
        if (variantById.size !== variantIds.length || input.lines.some(line =>
          line.variantId && variantById.get(line.variantId)?.productId !== line.productId
        )) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "One or more selected product variants are unavailable." });
        }

        let firstOpeningStockId: number | undefined;
        const auditLines: Array<{ productId: number; variantId: number | null; quantity: string; unitCost: string }> = [];

        for (const line of input.lines) {
          const variantCondition = line.variantId ? eq(openingStock.variantId, line.variantId) : isNull(openingStock.variantId);
          const [existingOpening] = await tx.select({ openingStockId: openingStock.openingStockId })
            .from(openingStock)
            .where(and(
              eq(openingStock.fiscalYearId, year.fiscalYearId),
              eq(openingStock.warehouseId, warehouse.warehouseId),
              eq(openingStock.productId, line.productId),
              variantCondition,
            ))
            .limit(1)
            .for("update");
          if (existingOpening) {
            throw new TRPCError({ code: "CONFLICT", message: "Opening stock has already been recorded for one or more selected items in this fiscal year." });
          }

          const stockVariantCondition = line.variantId
            ? eq(stockBalances.variantId, line.variantId)
            : isNull(stockBalances.variantId);
          let [balance] = await tx.select().from(stockBalances)
            .where(and(
              eq(stockBalances.warehouseId, warehouse.warehouseId),
              eq(stockBalances.productId, line.productId),
              stockVariantCondition,
            ))
            .limit(1)
            .for("update");
          if (balance && quantityToMilli(String(balance.quantityOnHand)) !== 0n) {
            throw new TRPCError({ code: "CONFLICT", message: "Opening stock can only initialize an item with zero on-hand quantity." });
          }

          const unitCost = line.unitCost;
          const quantity = milliToQuantity(quantityToMilli(line.quantity));
          const [openingResult] = await tx.insert(openingStock).values({
            fiscalYearId: year.fiscalYearId,
            warehouseId: warehouse.warehouseId,
            productId: line.productId,
            variantId: line.variantId ?? null,
            quantity,
            unitCost,
            openingDate: input.openingDate,
            createdBy: ctx.user.id,
          });
          const openingStockId = Number((openingResult as { insertId?: number }).insertId);
          firstOpeningStockId ??= openingStockId;
          if (balance) {
            await tx.update(stockBalances).set({ quantityOnHand: quantity }).where(eq(stockBalances.stockId, balance.stockId));
          } else {
            await tx.insert(stockBalances).values({
              branchId: branch.branchId,
              warehouseId: warehouse.warehouseId,
              productId: line.productId,
              variantId: line.variantId ?? null,
              quantityOnHand: quantity,
            });
          }
          await tx.insert(stockMovements).values({
            branchId: branch.branchId,
            warehouseId: warehouse.warehouseId,
            productId: line.productId,
            variantId: line.variantId ?? null,
            movementType: "IN",
            quantity,
            unitCost,
            referenceType: "OPENING_STOCK",
            referenceId: openingStockId,
            movementDate: timestamp,
            createdBy: ctx.user.id,
            notes: "Opening stock",
          });
          auditLines.push({ productId: line.productId, variantId: line.variantId ?? null, quantity, unitCost });
        }

        await tx.insert(auditLogs).values({
          userId: ctx.user.id,
          branchId: branch.branchId,
          action: "POSTED",
          moduleName: "inventory",
          recordType: "opening_stock",
          recordId: String(firstOpeningStockId),
          newValues: { fiscalYearId: year.fiscalYearId, warehouseId: warehouse.warehouseId, lines: auditLines },
        });
        return { openingStockId: firstOpeningStockId!, status: "POSTED" as const };
      });
    }),
    completeTransfer: erpProcedure("inventory", "adjust").input(stockTransferInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const transferNumber = reference("TRF");
      const transferDate = new Date().toISOString().slice(0, 19).replace("T", " ");

      return db.transaction(async tx => {
        const warehouseIds = [input.sourceWarehouseId, input.destinationWarehouseId].sort((a, b) => a - b);
        const warehouseRows = await tx.select().from(warehouses)
          .where(and(
            inArray(warehouses.warehouseId, warehouseIds),
            eq(warehouses.branchId, branch.branchId),
            eq(warehouses.status, 1),
            isNull(warehouses.deletedAt),
          ))
          .orderBy(asc(warehouses.warehouseId))
          .for("update");
        if (warehouseRows.length !== 2) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Both warehouses must be active in the current branch." });
        }

        const productIds = [...new Set(input.lines.map(line => line.productId))].sort((a, b) => a - b);
        const productRows = await tx.select().from(products)
          .where(and(inArray(products.productId, productIds), eq(products.status, 1), isNull(products.deletedAt)))
          .orderBy(asc(products.productId))
          .for("update");
        const productById = new Map(productRows.map(product => [product.productId, product]));
        if (productById.size !== productIds.length) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "One or more selected products are unavailable." });
        }
        const variantIds = [...new Set(input.lines.flatMap(line => line.variantId ? [line.variantId] : []))].sort((a, b) => a - b);
        const variantRows = variantIds.length
          ? await tx.select().from(productVariants)
            .where(and(inArray(productVariants.variantId, variantIds), eq(productVariants.status, 1), isNull(productVariants.deletedAt)))
            .orderBy(asc(productVariants.variantId))
            .for("update")
          : [];
        const variantById = new Map(variantRows.map(variant => [variant.variantId, variant]));
        if (variantById.size !== variantIds.length || input.lines.some(line =>
          line.variantId && variantById.get(line.variantId)?.productId !== line.productId
        )) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "One or more selected product variants are unavailable." });
        }

        const [transferResult] = await tx.insert(stockTransfers).values({
          branchId: branch.branchId,
          transferNumber,
          sourceWarehouseId: input.sourceWarehouseId,
          destinationWarehouseId: input.destinationWarehouseId,
          transferDate,
          status: "COMPLETED",
          createdBy: ctx.user.id,
          notes: input.notes || null,
        });
        const transferId = Number((transferResult as { insertId?: number }).insertId);
        const auditLines: Array<{ productId: number; variantId: number | null; quantity: string }> = [];

        for (const line of input.lines) {
          const sourceVariantCondition = line.variantId
            ? eq(stockBalances.variantId, line.variantId)
            : isNull(stockBalances.variantId);
          let [sourceBalance] = await tx.select().from(stockBalances)
            .where(and(
              eq(stockBalances.warehouseId, input.sourceWarehouseId),
              eq(stockBalances.productId, line.productId),
              sourceVariantCondition,
            ))
            .limit(1)
            .for("update");
          if (!sourceBalance || quantityToMilli(String(sourceBalance.quantityOnHand)) < quantityToMilli(line.quantity)) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "Transfer quantity exceeds available stock." });
          }

          const destinationVariantCondition = line.variantId
            ? eq(stockBalances.variantId, line.variantId)
            : isNull(stockBalances.variantId);
          let [destinationBalance] = await tx.select().from(stockBalances)
            .where(and(
              eq(stockBalances.warehouseId, input.destinationWarehouseId),
              eq(stockBalances.productId, line.productId),
              destinationVariantCondition,
            ))
            .limit(1)
            .for("update");
          if (!destinationBalance) {
            const [destinationResult] = await tx.insert(stockBalances).values({
              branchId: branch.branchId,
              warehouseId: input.destinationWarehouseId,
              productId: line.productId,
              variantId: line.variantId ?? null,
              quantityOnHand: "0.000",
            });
            const stockId = Number((destinationResult as { insertId?: number }).insertId);
            [destinationBalance] = await tx.select().from(stockBalances)
              .where(eq(stockBalances.stockId, stockId))
              .limit(1)
              .for("update");
          }

          const quantity = milliToQuantity(quantityToMilli(line.quantity));
          const sourceQuantity = quantityToMilli(String(sourceBalance.quantityOnHand)) - quantityToMilli(quantity);
          const destinationQuantity = quantityToMilli(String(destinationBalance.quantityOnHand)) + quantityToMilli(quantity);
          const product = productById.get(line.productId)!;
          const variant = line.variantId ? variantById.get(line.variantId)! : undefined;
          const unitCost = String(variant?.purchasePrice ?? product.purchasePrice);
          await tx.insert(stockTransferItems).values({
            transferId,
            productId: line.productId,
            variantId: line.variantId ?? null,
            quantity,
          });
          await tx.update(stockBalances).set({ quantityOnHand: milliToQuantity(sourceQuantity) })
            .where(eq(stockBalances.stockId, sourceBalance.stockId));
          await tx.update(stockBalances).set({ quantityOnHand: milliToQuantity(destinationQuantity) })
            .where(eq(stockBalances.stockId, destinationBalance.stockId));
          for (const movement of [
            { warehouseId: input.sourceWarehouseId, movementType: "OUT" as const },
            { warehouseId: input.destinationWarehouseId, movementType: "IN" as const },
          ]) {
            await tx.insert(stockMovements).values({
              branchId: branch.branchId,
              warehouseId: movement.warehouseId,
              productId: line.productId,
              variantId: line.variantId ?? null,
              movementType: movement.movementType,
              quantity,
              unitCost,
              referenceType: "STOCK_TRANSFER",
              referenceId: transferId,
              movementDate: transferDate,
              createdBy: ctx.user.id,
              notes: input.notes || null,
            });
          }
          auditLines.push({ productId: line.productId, variantId: line.variantId ?? null, quantity });
        }

        await tx.insert(auditLogs).values({
          userId: ctx.user.id,
          branchId: branch.branchId,
          action: "COMPLETED",
          moduleName: "inventory",
          recordType: "stock_transfer",
          recordId: String(transferId),
          newValues: {
            transferNumber,
            sourceWarehouseId: input.sourceWarehouseId,
            destinationWarehouseId: input.destinationWarehouseId,
            lines: auditLines,
          },
        });
        return { transferId, transferNumber, status: "COMPLETED" as const };
      });
    }),
    receivePurchase: erpProcedure("inventory", "adjust").input(purchaseReceiptInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const receiptNumber = reference("GR");
      const receiptDate = new Date().toISOString().slice(0, 19).replace("T", " ");

      return db.transaction(async tx => {
        const [purchase] = await tx.select().from(purchaseInvoices)
          .where(and(
            eq(purchaseInvoices.purchaseId, input.purchaseId),
            eq(purchaseInvoices.branchId, branch.branchId),
            eq(purchaseInvoices.purchaseStatus, "DRAFT"),
            isNull(purchaseInvoices.deletedAt),
          ))
          .limit(1)
          .for("update");
        if (!purchase) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Only an active draft purchase in this branch can receive stock." });
        }
        const [warehouse] = await tx.select({ warehouseId: warehouses.warehouseId }).from(warehouses)
          .where(and(
            eq(warehouses.warehouseId, purchase.warehouseId),
            eq(warehouses.branchId, branch.branchId),
            eq(warehouses.status, 1),
            isNull(warehouses.deletedAt),
          ))
          .limit(1)
          .for("update");
        if (!warehouse) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "The purchase warehouse is not available in the active branch." });
        }

        const purchaseItemIds = [...new Set(input.lines.map(line => line.purchaseItemId))].sort((a, b) => a - b);
        const purchaseLineRows = await tx.select().from(purchaseItems)
          .where(and(
            eq(purchaseItems.purchaseId, purchase.purchaseId),
            inArray(purchaseItems.purchaseItemId, purchaseItemIds),
          ))
          .orderBy(asc(purchaseItems.purchaseItemId))
          .for("update");
        const purchaseLineById = new Map(purchaseLineRows.map(item => [item.purchaseItemId, item]));
        if (purchaseLineById.size !== purchaseItemIds.length) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "One or more selected purchase lines are unavailable." });
        }

        const productIds = [...new Set(purchaseLineRows.map(item => item.productId))].sort((a, b) => a - b);
        const productRows = await tx.select().from(products)
          .where(and(inArray(products.productId, productIds), eq(products.status, 1), isNull(products.deletedAt)))
          .orderBy(asc(products.productId))
          .for("update");
        const productById = new Map(productRows.map(product => [product.productId, product]));
        if (productById.size !== productIds.length) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "One or more products on the purchase are unavailable." });
        }
        const variantIds = [...new Set(purchaseLineRows.flatMap(item => item.variantId ? [item.variantId] : []))].sort((a, b) => a - b);
        const variantRows = variantIds.length
          ? await tx.select().from(productVariants)
            .where(and(inArray(productVariants.variantId, variantIds), eq(productVariants.status, 1), isNull(productVariants.deletedAt)))
            .orderBy(asc(productVariants.variantId))
            .for("update")
          : [];
        const variantById = new Map(variantRows.map(variant => [variant.variantId, variant]));
        if (variantById.size !== variantIds.length || purchaseLineRows.some(item =>
          item.variantId && variantById.get(item.variantId)?.productId !== item.productId
        )) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "One or more variants on the purchase are unavailable." });
        }

        const receivedRows = await tx.select({
          purchaseItemId: goodsReceiptItems.purchaseItemId,
          quantityReceived: goodsReceiptItems.quantityReceived,
        }).from(goodsReceiptItems)
          .innerJoin(goodsReceipts, eq(goodsReceipts.receiptId, goodsReceiptItems.receiptId))
          .where(and(
            inArray(goodsReceiptItems.purchaseItemId, purchaseItemIds),
            eq(goodsReceipts.status, "RECEIVED"),
          ));
        const receivedByItem = new Map<number, bigint>();
        for (const row of receivedRows) {
          receivedByItem.set(
            row.purchaseItemId,
            (receivedByItem.get(row.purchaseItemId) ?? 0n) + quantityToMilli(String(row.quantityReceived)),
          );
        }
        for (const line of input.lines) {
          const purchaseLine = purchaseLineById.get(line.purchaseItemId)!;
          const alreadyReceived = receivedByItem.get(line.purchaseItemId) ?? 0n;
          if (alreadyReceived + quantityToMilli(line.quantity) > quantityToMilli(String(purchaseLine.quantity))) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "Receipt quantity exceeds the unreceived quantity on the purchase." });
          }
        }

        const [receiptResult] = await tx.insert(goodsReceipts).values({
          purchaseId: purchase.purchaseId,
          purchaseOrderId: purchase.purchaseOrderId,
          warehouseId: purchase.warehouseId,
          receiptNumber,
          receiptDate,
          receivedBy: ctx.user.id,
          status: "RECEIVED",
        });
        const receiptId = Number((receiptResult as { insertId?: number }).insertId);
        const auditLines: Array<{ purchaseItemId: number; productId: number; variantId: number | null; quantity: string }> = [];

        for (const line of input.lines) {
          const purchaseLine = purchaseLineById.get(line.purchaseItemId)!;
          const product = productById.get(purchaseLine.productId)!;
          const variant = purchaseLine.variantId ? variantById.get(purchaseLine.variantId)! : undefined;
          const quantity = milliToQuantity(quantityToMilli(line.quantity));
          const variantCondition = purchaseLine.variantId
            ? eq(stockBalances.variantId, purchaseLine.variantId)
            : isNull(stockBalances.variantId);
          let [balance] = await tx.select().from(stockBalances)
            .where(and(
              eq(stockBalances.warehouseId, purchase.warehouseId),
              eq(stockBalances.productId, purchaseLine.productId),
              variantCondition,
            ))
            .limit(1)
            .for("update");
          if (!balance) {
            const [balanceResult] = await tx.insert(stockBalances).values({
              branchId: branch.branchId,
              warehouseId: purchase.warehouseId,
              productId: purchaseLine.productId,
              variantId: purchaseLine.variantId,
              quantityOnHand: "0.000",
            });
            const stockId = Number((balanceResult as { insertId?: number }).insertId);
            [balance] = await tx.select().from(stockBalances)
              .where(eq(stockBalances.stockId, stockId))
              .limit(1)
              .for("update");
          }
          const balanceQuantity = quantityToMilli(String(balance.quantityOnHand)) + quantityToMilli(quantity);
          const unitCost = String(purchaseLine.unitCost);
          await tx.insert(goodsReceiptItems).values({
            receiptId,
            purchaseItemId: purchaseLine.purchaseItemId,
            productId: purchaseLine.productId,
            variantId: purchaseLine.variantId,
            quantityReceived: quantity,
            unitCost,
          });
          await tx.update(stockBalances).set({ quantityOnHand: milliToQuantity(balanceQuantity) })
            .where(eq(stockBalances.stockId, balance.stockId));
          await tx.insert(stockMovements).values({
            branchId: branch.branchId,
            warehouseId: purchase.warehouseId,
            productId: purchaseLine.productId,
            variantId: purchaseLine.variantId,
            movementType: "IN",
            quantity,
            unitCost,
            referenceType: "GOODS_RECEIPT",
            referenceId: receiptId,
            movementDate: receiptDate,
            createdBy: ctx.user.id,
            notes: `Purchase ${purchase.purchaseInvoiceNumber}`,
          });
          auditLines.push({
            purchaseItemId: purchaseLine.purchaseItemId,
            productId: purchaseLine.productId,
            variantId: purchaseLine.variantId,
            quantity,
          });
        }

        await tx.insert(auditLogs).values({
          userId: ctx.user.id,
          branchId: branch.branchId,
          action: "RECEIVED",
          moduleName: "inventory",
          recordType: "goods_receipt",
          recordId: String(receiptId),
          newValues: { purchaseId: purchase.purchaseId, receiptNumber, warehouseId: purchase.warehouseId, lines: auditLines },
        });
        return { receiptId, receiptNumber, status: "RECEIVED" as const };
      });
    }),
  }),

  contacts: router({
    list: erpProcedure("contacts", "view").input(z.object({ search: z.string().trim().max(100).optional() }).optional()).query(async ({ input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const rows = await db.select({
        contactId: contacts.contactId,
        contactCode: contacts.contactCode,
        contactType: contacts.contactType,
        contactName: contacts.contactName,
        companyName: contacts.companyName,
        phone: contacts.phone,
        email: contacts.email,
        creditLimit: customerProfiles.creditLimit,
        createdAt: contacts.createdAt,
      }).from(contacts)
        .leftJoin(customerProfiles, eq(customerProfiles.contactId, contacts.contactId))
        .where(and(
          eq(contacts.status, 1),
          eq(contacts.branchId, branch.branchId),
          isNull(contacts.deletedAt),
          input?.search ? sql`(${contacts.contactName} like ${`%${input.search}%`} or ${contacts.contactCode} like ${`%${input.search}%`})` : sql`true`,
        ))
        .orderBy(desc(contacts.createdAt)).limit(500);
      return rows;
    }),
    create: erpProcedure("contacts", "create").input(contactInput).mutation(async ({ input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      return db.transaction(async tx => {
        const [result] = await tx.insert(contacts).values({
          branchId: branch.branchId,
          contactCode: reference("C").slice(0, 50),
          contactType: input.contactType,
          contactName: input.contactName,
          companyName: input.companyName || null,
          phone: input.phone || null,
          email: input.email || null,
          taxNumber: input.taxNumber || null,
        });
        const contactId = Number((result as { insertId?: number }).insertId);
        if (input.contactType === "CUSTOMER" || input.contactType === "BOTH") {
          await tx.insert(customerProfiles).values({ contactId, creditLimit: decimal(input.creditLimit) });
        }
        if (input.contactType === "SUPPLIER" || input.contactType === "BOTH") {
          await tx.insert(supplierProfiles).values({ contactId });
        }
        const [created] = await tx.select().from(contacts).where(eq(contacts.contactId, contactId)).limit(1);
        return created;
      });
    }),
  }),

  sales: router({
    finalizationOptions: erpProcedure("sales", "finalize").query(async () => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      return { periods: await getOpenAccountingPeriods(db, branch.branchId) };
    }),
    paymentOptions: erpProcedure("sales", "receive_payment").query(async () => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const [accounts, methods] = await Promise.all([
        db.select({
          accountId: financialAccounts.accountId,
          accountName: financialAccounts.accountName,
          accountType: financialAccounts.accountType,
        }).from(financialAccounts)
          .innerJoin(chartOfAccounts, eq(financialAccounts.glAccountId, chartOfAccounts.accountId))
          .where(and(
            eq(financialAccounts.branchId, branch.branchId),
            eq(financialAccounts.status, 1),
            eq(chartOfAccounts.status, 1),
            eq(chartOfAccounts.accountType, "ASSET"),
            isNull(chartOfAccounts.deletedAt),
            or(isNull(chartOfAccounts.branchId), eq(chartOfAccounts.branchId, branch.branchId)),
          )).orderBy(asc(financialAccounts.accountName)),
        db.select({
          paymentMethodId: paymentMethods.paymentMethodId,
          methodName: paymentMethods.methodName,
        }).from(paymentMethods)
          .where(and(eq(paymentMethods.status, 1), eq(paymentMethods.affectsCash, 1)))
          .orderBy(asc(paymentMethods.methodName)),
      ]);
      return { accounts, methods };
    }),
    finalize: erpProcedure("sales", "finalize").input(z.object({
      saleId: z.number().int().positive(),
      saleDate: z.string().date(),
    })).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const journalNumber = reference("JRN");

      return db.transaction(async tx => {
        const [sale] = await tx.select().from(sales).where(and(
          eq(sales.saleId, input.saleId),
          eq(sales.branchId, branch.branchId),
          isNull(sales.deletedAt),
        )).for("update").limit(1);
        if (!sale) throw new TRPCError({ code: "NOT_FOUND", message: "Sales invoice was not found in the active branch." });
        if (sale.saleStatus !== "DRAFT" || sale.journalId) {
          throw new TRPCError({ code: "CONFLICT", message: "Only an unposted sales draft can be finalized." });
        }
        const items = await tx.select({
          saleItemId: saleItems.saleItemId,
          productId: saleItems.productId,
          variantId: saleItems.variantId,
          quantity: saleItems.quantity,
          unitPrice: saleItems.unitPrice,
          costPriceSnapshot: saleItems.costPriceSnapshot,
        }).from(saleItems).where(eq(saleItems.saleId, sale.saleId)).orderBy(asc(saleItems.saleItemId)).for("update");
        if (!items.length) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "A sales invoice must contain at least one line before finalization." });

        const fiscalYearRows = await tx.select().from(fiscalYears).where(and(
          eq(fiscalYears.branchId, branch.branchId),
          eq(fiscalYears.status, "OPEN"),
          lte(fiscalYears.startDate, input.saleDate),
          gte(fiscalYears.endDate, input.saleDate),
        )).for("update");
        if (fiscalYearRows.length !== 1) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: "The sale date must fall within exactly one open fiscal year." });
        }
        const periodRows = await tx.select().from(accountingPeriods).where(and(
          eq(accountingPeriods.fiscalYearId, fiscalYearRows[0].fiscalYearId),
          eq(accountingPeriods.periodStatus, "OPEN"),
          lte(accountingPeriods.startDate, input.saleDate),
          gte(accountingPeriods.endDate, input.saleDate),
        )).for("update");
        if (periodRows.length !== 1) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: "The sale date must fall within exactly one open accounting period." });
        }

        let customerContactId: number | null = null;
        if (sale.customerId !== null) {
          const [customer] = await tx.select({
            customerId: customerProfiles.customerId,
            creditLimit: customerProfiles.creditLimit,
            contactId: contacts.contactId,
          }).from(customerProfiles).innerJoin(contacts, eq(customerProfiles.contactId, contacts.contactId))
            .where(and(
              eq(customerProfiles.customerId, sale.customerId),
              eq(contacts.branchId, branch.branchId),
              eq(contacts.status, 1),
              isNull(contacts.deletedAt),
            )).for("update").limit(1);
          if (!customer) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "The selected customer is unavailable in the active branch." });
          customerContactId = customer.contactId;
          const [outstanding] = await tx.select({
            amount: sql<string>`coalesce(sum(${sales.dueAmount}), 0)`,
          }).from(sales).where(and(
            eq(sales.customerId, customer.customerId),
            eq(sales.branchId, branch.branchId),
            eq(sales.saleStatus, "FINALIZED"),
          ));
          const creditLimit = moneyToCents(customer.creditLimit);
          const exposure = moneyToCents(outstanding.amount) + moneyToCents(sale.grandTotal);
          if (creditLimit > 0n && exposure > creditLimit) {
            throw new TRPCError({
              code: "PRECONDITION_FAILED",
              message: `Finalizing this invoice would exceed the customer's credit limit of ${centsToMoney(creditLimit)}.`,
            });
          }
        }

        const grouped = new Map<string, {
          productId: number;
          variantId: number | null;
          quantityMilli: bigint;
          unitCostCents: bigint;
        }>();
        let revenueCents = 0n;
        let costCents = 0n;
        for (const item of items) {
          const quantityMilli = quantityToMilli(item.quantity);
          const unitPriceCents = moneyToCents(item.unitPrice);
          const unitCostCents = moneyToCents(item.costPriceSnapshot);
          revenueCents += multiplyCentsByMilli(unitPriceCents, quantityMilli);
          costCents += multiplyCentsByMilli(unitCostCents, quantityMilli);
          const key = `${item.productId}:${item.variantId ?? "base"}`;
          const current = grouped.get(key);
          if (current) current.quantityMilli += quantityMilli;
          else grouped.set(key, {
            productId: item.productId,
            variantId: item.variantId,
            quantityMilli,
            unitCostCents,
          });
        }
        if (revenueCents <= 0n) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Sales total must be greater than zero." });

        const productIds = [...new Set([...grouped.values()].map(item => item.productId))];
        const activeProducts = await tx.select({ productId: products.productId }).from(products)
          .where(and(
            inArray(products.productId, productIds),
            eq(products.status, 1),
            isNull(products.deletedAt),
          )).for("update");
        if (activeProducts.length !== productIds.length) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: "One or more products on the invoice are no longer active." });
        }
        const stockAudit: { productId: number; variantId: number | null; quantity: string }[] = [];
        for (const item of [...grouped.values()].sort((a, b) => a.productId - b.productId || (a.variantId ?? 0) - (b.variantId ?? 0))) {
          const balanceConditions = [
            eq(stockBalances.branchId, branch.branchId),
            eq(stockBalances.warehouseId, sale.warehouseId),
            eq(stockBalances.productId, item.productId),
            item.variantId === null ? isNull(stockBalances.variantId) : eq(stockBalances.variantId, item.variantId),
          ];
          const [balance] = await tx.select().from(stockBalances)
            .where(and(...balanceConditions)).for("update").limit(1);
          const available = balance ? quantityToMilli(balance.quantityOnHand) : 0n;
          if (!balance || available < item.quantityMilli) {
            throw new TRPCError({
              code: "PRECONDITION_FAILED",
              message: `Insufficient stock for product ${item.productId}. Available: ${milliToQuantity(available)}; requested: ${milliToQuantity(item.quantityMilli)}.`,
            });
          }
          const nextQuantity = available - item.quantityMilli;
          await tx.update(stockBalances).set({ quantityOnHand: milliToQuantity(nextQuantity) })
            .where(eq(stockBalances.stockId, balance.stockId));
          await tx.insert(stockMovements).values({
            branchId: branch.branchId,
            warehouseId: sale.warehouseId,
            productId: item.productId,
            variantId: item.variantId,
            movementType: "OUT",
            quantity: milliToQuantity(item.quantityMilli),
            unitCost: centsToMoney(item.unitCostCents),
            referenceType: "SALE",
            referenceId: sale.saleId,
            movementDate: `${input.saleDate} 00:00:00`,
            createdBy: ctx.user.id,
            notes: `Finalized invoice ${sale.invoiceNumber}`,
          });
          stockAudit.push({
            productId: item.productId,
            variantId: item.variantId,
            quantity: milliToQuantity(item.quantityMilli),
          });
        }

        const accountCodes = costCents > 0n ? ["1200", "4000", "5000", "1300"] : ["1200", "4000"];
        const accountRows = await tx.select({
          accountId: chartOfAccounts.accountId,
          accountCode: chartOfAccounts.accountCode,
        }).from(chartOfAccounts).where(and(
          eq(chartOfAccounts.branchId, branch.branchId),
          inArray(chartOfAccounts.accountCode, accountCodes),
          eq(chartOfAccounts.status, 1),
          isNull(chartOfAccounts.deletedAt),
        )).for("update");
        const accountsByCode = new Map(accountRows.map(account => [account.accountCode, account.accountId]));
        if (accountCodes.some(code => !accountsByCode.has(code))) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Configure active Accounts Receivable (1200), Sales Revenue (4000), Inventory (1300), and Cost of Goods Sold (5000) accounts before finalizing sales." });
        }

        const [journalResult] = await tx.insert(journalEntries).values({
          branchId: branch.branchId,
          fiscalYearId: fiscalYearRows[0].fiscalYearId,
          accountingPeriodId: periodRows[0].periodId,
          journalNumber,
          journalDate: input.saleDate,
          sourceType: "SALE_FINALIZATION",
          sourceId: sale.saleId,
          description: `Sales invoice ${sale.invoiceNumber}`,
          postingStatus: "DRAFT",
          createdBy: ctx.user.id,
        });
        const journalId = Number((journalResult as { insertId?: number }).insertId);
        const total = centsToMoney(revenueCents);
        const lines = [
          { journalId, accountId: accountsByCode.get("1200")!, contactId: customerContactId, debit: total, credit: "0.00", description: `Invoice ${sale.invoiceNumber}` },
          { journalId, accountId: accountsByCode.get("4000")!, contactId: customerContactId, debit: "0.00", credit: total, description: `Invoice ${sale.invoiceNumber}` },
        ];
        if (costCents > 0n) {
          const cost = centsToMoney(costCents);
          lines.push(
            { journalId, accountId: accountsByCode.get("5000")!, contactId: null, debit: cost, credit: "0.00", description: `Cost of ${sale.invoiceNumber}` },
            { journalId, accountId: accountsByCode.get("1300")!, contactId: null, debit: "0.00", credit: cost, description: `Cost of ${sale.invoiceNumber}` },
          );
        }
        await tx.insert(journalLines).values(lines);
        await tx.update(journalEntries).set({
          postingStatus: "POSTED",
          postedAt: new Date().toISOString().slice(0, 19).replace("T", " "),
        }).where(and(eq(journalEntries.journalId, journalId), eq(journalEntries.postingStatus, "DRAFT")));
        await tx.update(sales).set({
          saleDate: `${input.saleDate} 00:00:00`,
          subtotal: total,
          grandTotal: total,
          paidAmount: "0.00",
          dueAmount: total,
          paymentStatus: "UNPAID",
          saleStatus: "FINALIZED",
          journalId,
        }).where(and(eq(sales.saleId, sale.saleId), eq(sales.saleStatus, "DRAFT")));
        await tx.insert(auditLogs).values({
          userId: ctx.user.id,
          branchId: branch.branchId,
          action: "FINALIZED",
          moduleName: "sales",
          recordType: "sale",
          recordId: String(sale.saleId),
          newValues: {
            invoiceNumber: sale.invoiceNumber,
            journalNumber,
            total,
            costOfGoodsSold: centsToMoney(costCents),
            stock: stockAudit,
          },
        });
        return { saleId: sale.saleId, journalNumber, status: "FINALIZED" as const };
      });
    }),
    list: erpProcedure("sales", "view").input(z.object({ search: z.string().trim().max(100).optional() }).optional()).query(async ({ input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      return db.select({
        saleId: sales.saleId,
        invoiceNumber: sales.invoiceNumber,
        saleDate: sales.saleDate,
        grandTotal: sales.grandTotal,
        paidAmount: sales.paidAmount,
        dueAmount: sales.dueAmount,
        paymentStatus: sales.paymentStatus,
        saleStatus: sales.saleStatus,
        customerName: contacts.contactName,
      }).from(sales)
        .leftJoin(customerProfiles, eq(sales.customerId, customerProfiles.customerId))
        .leftJoin(contacts, eq(customerProfiles.contactId, contacts.contactId))
        .where(and(
          eq(sales.branchId, branch.branchId),
          input?.search
            ? sql`(${sales.invoiceNumber} like ${`%${input.search}%`} or ${contacts.contactName} like ${`%${input.search}%`})`
            : sql`true`,
        ))
        .orderBy(desc(sales.saleDate)).limit(500);
    }),
    receivePayment: erpProcedure("sales", "receive_payment").input(customerReceiptInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const paymentAmount = moneyToCents(input.amount);
      const journalNumber = reference("JRN");

      return db.transaction(async tx => {
        const [sale] = await tx.select().from(sales).where(and(
          eq(sales.saleId, input.saleId),
          eq(sales.branchId, branch.branchId),
          isNull(sales.deletedAt),
        )).for("update").limit(1);
        if (!sale) throw new TRPCError({ code: "NOT_FOUND", message: "Sales invoice was not found in the active branch." });
        if (sale.saleStatus !== "FINALIZED" || !sale.customerId) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Only finalized invoices with a customer account can receive payments." });
        }
        const due = moneyToCents(sale.dueAmount);
        if (due <= 0n) throw new TRPCError({ code: "CONFLICT", message: "This sales invoice has no remaining balance." });
        if (paymentAmount > due) throw new TRPCError({ code: "BAD_REQUEST", message: "Receipt exceeds the remaining invoice balance." });
        const [customer] = await tx.select({
          contactId: contacts.contactId,
        }).from(customerProfiles).innerJoin(contacts, eq(customerProfiles.contactId, contacts.contactId))
          .where(and(
            eq(customerProfiles.customerId, sale.customerId),
            eq(contacts.branchId, branch.branchId),
            eq(contacts.status, 1),
            isNull(contacts.deletedAt),
          )).for("update").limit(1);
        if (!customer) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "The invoice customer is unavailable in the active branch." });
        const [account] = await tx.select({
          accountId: financialAccounts.accountId,
          glAccountId: financialAccounts.glAccountId,
          currentBalance: financialAccounts.currentBalance,
        }).from(financialAccounts)
          .innerJoin(chartOfAccounts, eq(financialAccounts.glAccountId, chartOfAccounts.accountId))
          .where(and(
            eq(financialAccounts.accountId, input.financialAccountId),
            eq(financialAccounts.branchId, branch.branchId),
            eq(financialAccounts.status, 1),
            eq(chartOfAccounts.status, 1),
            eq(chartOfAccounts.accountType, "ASSET"),
            isNull(chartOfAccounts.deletedAt),
            or(isNull(chartOfAccounts.branchId), eq(chartOfAccounts.branchId, branch.branchId)),
          )).for("update").limit(1);
        if (!account) throw new TRPCError({ code: "BAD_REQUEST", message: "Select an active cash or bank account for this branch." });
        const [method] = await tx.select({ paymentMethodId: paymentMethods.paymentMethodId }).from(paymentMethods)
          .where(and(
            eq(paymentMethods.paymentMethodId, input.paymentMethodId),
            eq(paymentMethods.status, 1),
            eq(paymentMethods.affectsCash, 1),
          )).limit(1);
        if (!method) throw new TRPCError({ code: "BAD_REQUEST", message: "Select an active payment method that records a cash or bank movement." });
        const fiscalYearRows = await tx.select().from(fiscalYears).where(and(
          eq(fiscalYears.branchId, branch.branchId),
          eq(fiscalYears.status, "OPEN"),
          lte(fiscalYears.startDate, input.paymentDate),
          gte(fiscalYears.endDate, input.paymentDate),
        )).for("update");
        if (fiscalYearRows.length !== 1) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: "The receipt date must fall within exactly one open fiscal year." });
        }
        const periodRows = await tx.select().from(accountingPeriods).where(and(
          eq(accountingPeriods.fiscalYearId, fiscalYearRows[0].fiscalYearId),
          eq(accountingPeriods.periodStatus, "OPEN"),
          lte(accountingPeriods.startDate, input.paymentDate),
          gte(accountingPeriods.endDate, input.paymentDate),
        )).for("update");
        if (periodRows.length !== 1) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: "The receipt date must fall within exactly one open accounting period." });
        }
        const [receivable] = await tx.select({ accountId: chartOfAccounts.accountId }).from(chartOfAccounts)
          .where(and(
            eq(chartOfAccounts.branchId, branch.branchId),
            eq(chartOfAccounts.accountCode, "1200"),
            eq(chartOfAccounts.accountType, "ASSET"),
            eq(chartOfAccounts.status, 1),
            isNull(chartOfAccounts.deletedAt),
          )).for("update").limit(1);
        if (!receivable) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Configure the active Accounts Receivable account (code 1200) before receiving customer payments." });

        const amount = centsToMoney(paymentAmount);
        const [paymentResult] = await tx.insert(salePayments).values({
          saleId: sale.saleId,
          financialAccountId: account.accountId,
          paymentMethodId: method.paymentMethodId,
          amount,
          paymentDate: `${input.paymentDate} 00:00:00`,
          referenceNumber: input.referenceNumber || null,
          receivedBy: ctx.user.id,
          status: "COMPLETED",
        });
        const paymentId = Number((paymentResult as { insertId?: number }).insertId);
        const [journalResult] = await tx.insert(journalEntries).values({
          branchId: branch.branchId,
          fiscalYearId: fiscalYearRows[0].fiscalYearId,
          accountingPeriodId: periodRows[0].periodId,
          journalNumber,
          journalDate: input.paymentDate,
          sourceType: "CUSTOMER_RECEIPT",
          sourceId: paymentId,
          description: `Customer receipt for ${sale.invoiceNumber}`,
          postingStatus: "DRAFT",
          createdBy: ctx.user.id,
        });
        const journalId = Number((journalResult as { insertId?: number }).insertId);
        await tx.insert(journalLines).values([
          { journalId, accountId: account.glAccountId, contactId: customer.contactId, debit: amount, credit: "0.00", description: `Receipt ${input.referenceNumber ?? ""}`.trim() },
          { journalId, accountId: receivable.accountId, contactId: customer.contactId, debit: "0.00", credit: amount, description: `Invoice ${sale.invoiceNumber}` },
        ]);
        await tx.update(journalEntries).set({
          postingStatus: "POSTED",
          postedAt: new Date().toISOString().slice(0, 19).replace("T", " "),
        }).where(and(eq(journalEntries.journalId, journalId), eq(journalEntries.postingStatus, "DRAFT")));
        await tx.update(salePayments).set({ journalId }).where(eq(salePayments.paymentId, paymentId));

        const remainingDue = due - paymentAmount;
        const newPaid = moneyToCents(sale.paidAmount) + paymentAmount;
        await tx.update(sales).set({
          paidAmount: centsToMoney(newPaid),
          dueAmount: centsToMoney(remainingDue),
          paymentStatus: remainingDue === 0n ? "PAID" : "PARTIAL",
        }).where(eq(sales.saleId, sale.saleId));
        await tx.update(financialAccounts).set({
          currentBalance: centsToMoney(moneyToCents(account.currentBalance) + paymentAmount),
        }).where(eq(financialAccounts.accountId, account.accountId));
        await tx.insert(auditLogs).values({
          userId: ctx.user.id,
          branchId: branch.branchId,
          action: "RECEIVED_PAYMENT",
          moduleName: "sales",
          recordType: "sale_payment",
          recordId: String(sale.saleId),
          newValues: {
            invoiceNumber: sale.invoiceNumber,
            paymentAmount: amount,
            remainingDue: centsToMoney(remainingDue),
            journalNumber,
          },
        });
        return {
          paymentId,
          journalNumber,
          dueAmount: centsToMoney(remainingDue),
          paymentStatus: remainingDue === 0n ? "PAID" as const : "PARTIAL" as const,
        };
      });
    }),
    options: erpProcedure("sales", "create").query(async () => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const [customerRows, productRows] = await Promise.all([
        db.select({ id: customerProfiles.customerId, name: contacts.contactName })
          .from(customerProfiles).innerJoin(contacts, eq(customerProfiles.contactId, contacts.contactId))
          .where(and(
            eq(contacts.branchId, branch.branchId),
            eq(contacts.status, 1),
            isNull(contacts.deletedAt),
          )).orderBy(asc(contacts.contactName)),
        db.select({ id: products.productId, name: products.productName, sku: products.sku, price: products.sellingPrice })
          .from(products)
          .innerJoin(stockBalances, and(
            eq(stockBalances.productId, products.productId),
            eq(stockBalances.branchId, branch.branchId),
          ))
          .where(and(eq(products.status, 1), isNull(products.deletedAt)))
          .groupBy(products.productId)
          .orderBy(asc(products.productName)),
      ]);
      return { customers: customerRows, products: productRows };
    }),
    createDraft: erpProcedure("sales", "create").input(z.object({
      customerId: z.number().int().positive().optional(),
      lines: documentLines,
    })).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const warehouse = await getDefaultWarehouse(db, branch.branchId);
      const productIds = [...new Set(input.lines.map(line => line.productId))];
      const selectedProductRows = await db.select({ product: products }).from(products)
        .innerJoin(stockBalances, and(
          eq(stockBalances.productId, products.productId),
          eq(stockBalances.branchId, branch.branchId),
        ))
        .where(and(inArray(products.productId, productIds), eq(products.status, 1), isNull(products.deletedAt)));
      const selectedProducts = selectedProductRows.map(row => row.product);
      if (new Set(selectedProducts.map(product => product.productId)).size !== productIds.length) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "One or more selected products are unavailable." });
      }
      if (input.customerId) {
        const [customer] = await db.select({ customerId: customerProfiles.customerId }).from(customerProfiles)
          .innerJoin(contacts, eq(customerProfiles.contactId, contacts.contactId))
          .where(and(
            eq(customerProfiles.customerId, input.customerId),
            eq(contacts.branchId, branch.branchId),
            eq(contacts.status, 1),
            isNull(contacts.deletedAt),
          )).limit(1);
        if (!customer) throw new TRPCError({ code: "BAD_REQUEST", message: "Selected customer was not found." });
      }
      const productById = new Map(selectedProducts.map(product => [product.productId, product]));
      const items = mergeDocumentLines(input.lines).map(line => {
        const product = productById.get(line.productId)!;
        const unitPriceCents = moneyToCents(product.sellingPrice);
        const unitCostCents = moneyToCents(product.purchasePrice);
        return {
          ...line,
          unitPrice: centsToMoney(unitPriceCents),
          unitCost: centsToMoney(unitCostCents),
          lineTotal: centsToMoney(multiplyCentsByMilli(unitPriceCents, line.quantityMilli)),
        };
      });
      const subtotal = items.reduce((sum, item) => sum + moneyToCents(item.lineTotal), 0n);
      return db.transaction(async tx => {
        const [result] = await tx.insert(sales).values({
          branchId: branch.branchId,
          warehouseId: warehouse.warehouseId,
          customerId: input.customerId ?? null,
          invoiceNumber: reference("INV"),
          saleDate: new Date().toISOString().slice(0, 19).replace("T", " "),
          subtotal: centsToMoney(subtotal),
          grandTotal: centsToMoney(subtotal),
          dueAmount: centsToMoney(subtotal),
          saleStatus: "DRAFT",
          paymentStatus: subtotal > 0n ? "UNPAID" : "PAID",
          createdBy: ctx.user.id,
        });
        const saleId = Number((result as { insertId?: number }).insertId);
        await tx.insert(saleItems).values(items.map(item => ({
          saleId,
          productId: item.productId,
          quantity: milliToQuantity(item.quantityMilli),
          unitPrice: item.unitPrice,
          lineTotal: item.lineTotal,
          costPriceSnapshot: item.unitCost,
        })));
        const [created] = await tx.select().from(sales).where(eq(sales.saleId, saleId)).limit(1);
        return created;
      });
    }),
  }),

  purchases: router({
    finalizationOptions: erpProcedure("purchases", "finalize").query(async () => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      return { periods: await getOpenAccountingPeriods(db, branch.branchId) };
    }),
    paymentOptions: erpProcedure("purchases", "pay_supplier").query(async () => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const [accounts, methods] = await Promise.all([
        db.select({
          accountId: financialAccounts.accountId,
          accountName: financialAccounts.accountName,
          accountType: financialAccounts.accountType,
        }).from(financialAccounts)
          .innerJoin(chartOfAccounts, eq(financialAccounts.glAccountId, chartOfAccounts.accountId))
          .where(and(
            eq(financialAccounts.branchId, branch.branchId),
            eq(financialAccounts.status, 1),
            eq(chartOfAccounts.status, 1),
            eq(chartOfAccounts.accountType, "ASSET"),
            isNull(chartOfAccounts.deletedAt),
            or(isNull(chartOfAccounts.branchId), eq(chartOfAccounts.branchId, branch.branchId)),
          )).orderBy(asc(financialAccounts.accountName)),
        db.select({
          paymentMethodId: paymentMethods.paymentMethodId,
          methodName: paymentMethods.methodName,
        }).from(paymentMethods)
          .where(and(eq(paymentMethods.status, 1), eq(paymentMethods.affectsCash, 1)))
          .orderBy(asc(paymentMethods.methodName)),
      ]);
      return { accounts, methods };
    }),
    finalize: erpProcedure("purchases", "finalize").input(z.object({
      purchaseId: z.number().int().positive(),
      purchaseDate: z.string().date(),
    })).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const journalNumber = reference("JRN");

      return db.transaction(async tx => {
        const [purchase] = await tx.select().from(purchaseInvoices).where(and(
          eq(purchaseInvoices.purchaseId, input.purchaseId),
          eq(purchaseInvoices.branchId, branch.branchId),
          isNull(purchaseInvoices.deletedAt),
        )).for("update").limit(1);
        if (!purchase) throw new TRPCError({ code: "NOT_FOUND", message: "Purchase invoice was not found in the active branch." });
        if (purchase.purchaseStatus !== "DRAFT" || purchase.journalId) {
          throw new TRPCError({ code: "CONFLICT", message: "Only an unposted purchase draft can be finalized." });
        }
        const [supplier] = await tx.select({
          contactId: contacts.contactId,
        }).from(supplierProfiles).innerJoin(contacts, eq(supplierProfiles.contactId, contacts.contactId))
          .where(and(
            eq(supplierProfiles.supplierId, purchase.supplierId),
            eq(contacts.branchId, branch.branchId),
            eq(contacts.status, 1),
            isNull(contacts.deletedAt),
          )).for("update").limit(1);
        if (!supplier) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "The selected supplier is unavailable in the active branch." });

        const items = await tx.select({
          purchaseItemId: purchaseItems.purchaseItemId,
          productId: purchaseItems.productId,
          variantId: purchaseItems.variantId,
          quantity: purchaseItems.quantity,
          unitCost: purchaseItems.unitCost,
          lineTotal: purchaseItems.lineTotal,
        }).from(purchaseItems)
          .where(eq(purchaseItems.purchaseId, purchase.purchaseId))
          .orderBy(asc(purchaseItems.purchaseItemId))
          .for("update");
        if (!items.length) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "A purchase invoice must contain at least one line before finalization." });
        const fiscalYearRows = await tx.select().from(fiscalYears).where(and(
          eq(fiscalYears.branchId, branch.branchId),
          eq(fiscalYears.status, "OPEN"),
          lte(fiscalYears.startDate, input.purchaseDate),
          gte(fiscalYears.endDate, input.purchaseDate),
        )).for("update");
        if (fiscalYearRows.length !== 1) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: "The purchase date must fall within exactly one open fiscal year." });
        }
        const periodRows = await tx.select().from(accountingPeriods).where(and(
          eq(accountingPeriods.fiscalYearId, fiscalYearRows[0].fiscalYearId),
          eq(accountingPeriods.periodStatus, "OPEN"),
          lte(accountingPeriods.startDate, input.purchaseDate),
          gte(accountingPeriods.endDate, input.purchaseDate),
        )).for("update");
        if (periodRows.length !== 1) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: "The purchase date must fall within exactly one open accounting period." });
        }

        const itemIds = items.map(item => item.purchaseItemId);
        const receivedRows = await tx.select({
          purchaseItemId: goodsReceiptItems.purchaseItemId,
          receivedMilli: sql<string>`coalesce(sum(${goodsReceiptItems.quantityReceived}), 0)`,
        }).from(goodsReceiptItems)
          .innerJoin(goodsReceipts, eq(goodsReceipts.receiptId, goodsReceiptItems.receiptId))
          .where(and(
            inArray(goodsReceiptItems.purchaseItemId, itemIds),
            eq(goodsReceipts.status, "RECEIVED"),
          ))
          .groupBy(goodsReceiptItems.purchaseItemId);
        const receivedByItem = new Map(receivedRows.map(row => [row.purchaseItemId, quantityToMilli(row.receivedMilli)]));
        const grouped = new Map<string, {
          productId: number;
          variantId: number | null;
          quantityMilli: bigint;
          receivedMilli: bigint;
          unitCostCents: bigint;
        }>();
        let totalCents = 0n;
        for (const item of items) {
          const quantityMilli = quantityToMilli(item.quantity);
          const unitCostCents = moneyToCents(item.unitCost);
          const receivedMilli = receivedByItem.get(item.purchaseItemId) ?? 0n;
          if (receivedMilli > quantityMilli) {
            throw new TRPCError({ code: "CONFLICT", message: "Received stock exceeds the quantity on a purchase invoice line." });
          }
          const key = `${item.productId}:${item.variantId ?? "base"}`;
          const current = grouped.get(key);
          if (current) {
            current.quantityMilli += quantityMilli;
            current.receivedMilli += receivedMilli;
          } else {
            grouped.set(key, {
              productId: item.productId,
              variantId: item.variantId,
              quantityMilli,
              receivedMilli,
              unitCostCents,
            });
          }
          totalCents += moneyToCents(item.lineTotal);
        }
        if (totalCents <= 0n) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Purchase total must be greater than zero." });
        const productIds = [...new Set([...grouped.values()].map(item => item.productId))];
        const activeProducts = await tx.select({ productId: products.productId }).from(products)
          .where(and(
            inArray(products.productId, productIds),
            eq(products.status, 1),
            isNull(products.deletedAt),
          )).for("update");
        if (activeProducts.length !== productIds.length) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: "One or more products on the invoice are no longer active." });
        }
        const [warehouse] = await tx.select({ warehouseId: warehouses.warehouseId }).from(warehouses)
          .where(and(
            eq(warehouses.warehouseId, purchase.warehouseId),
            eq(warehouses.branchId, branch.branchId),
            eq(warehouses.status, 1),
            isNull(warehouses.deletedAt),
          )).for("update").limit(1);
        if (!warehouse) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "The purchase warehouse is unavailable in the active branch." });

        const stockAudit: { productId: number; variantId: number | null; quantity: string }[] = [];
        for (const item of [...grouped.values()].sort((a, b) => a.productId - b.productId || (a.variantId ?? 0) - (b.variantId ?? 0))) {
          const notYetReceived = item.quantityMilli - item.receivedMilli;
          if (notYetReceived <= 0n) continue;
          const balanceConditions = [
            eq(stockBalances.branchId, branch.branchId),
            eq(stockBalances.warehouseId, purchase.warehouseId),
            eq(stockBalances.productId, item.productId),
            item.variantId === null ? isNull(stockBalances.variantId) : eq(stockBalances.variantId, item.variantId),
          ];
          const [balance] = await tx.select().from(stockBalances)
            .where(and(...balanceConditions)).for("update").limit(1);
          if (balance) {
            const nextQuantity = quantityToMilli(balance.quantityOnHand) + notYetReceived;
            await tx.update(stockBalances).set({ quantityOnHand: milliToQuantity(nextQuantity) })
              .where(eq(stockBalances.stockId, balance.stockId));
          } else {
            await tx.insert(stockBalances).values({
              branchId: branch.branchId,
              warehouseId: purchase.warehouseId,
              productId: item.productId,
              variantId: item.variantId,
              quantityOnHand: milliToQuantity(notYetReceived),
            });
          }
          await tx.insert(stockMovements).values({
            branchId: branch.branchId,
            warehouseId: purchase.warehouseId,
            productId: item.productId,
            variantId: item.variantId,
            movementType: "IN",
            quantity: milliToQuantity(notYetReceived),
            unitCost: centsToMoney(item.unitCostCents),
            referenceType: "PURCHASE",
            referenceId: purchase.purchaseId,
            movementDate: `${input.purchaseDate} 00:00:00`,
            createdBy: ctx.user.id,
            notes: `Finalized invoice ${purchase.purchaseInvoiceNumber}`,
          });
          stockAudit.push({
            productId: item.productId,
            variantId: item.variantId,
            quantity: milliToQuantity(notYetReceived),
          });
        }
        const accountRows = await tx.select({
          accountId: chartOfAccounts.accountId,
          accountCode: chartOfAccounts.accountCode,
        }).from(chartOfAccounts).where(and(
          eq(chartOfAccounts.branchId, branch.branchId),
          inArray(chartOfAccounts.accountCode, ["1300", "2000"]),
          eq(chartOfAccounts.status, 1),
          isNull(chartOfAccounts.deletedAt),
        )).for("update");
        const accountsByCode = new Map(accountRows.map(account => [account.accountCode, account.accountId]));
        if (!accountsByCode.has("1300") || !accountsByCode.has("2000")) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Configure active Inventory (1300) and Accounts Payable (2000) accounts before finalizing purchases." });
        }
        const [journalResult] = await tx.insert(journalEntries).values({
          branchId: branch.branchId,
          fiscalYearId: fiscalYearRows[0].fiscalYearId,
          accountingPeriodId: periodRows[0].periodId,
          journalNumber,
          journalDate: input.purchaseDate,
          sourceType: "PURCHASE_FINALIZATION",
          sourceId: purchase.purchaseId,
          description: `Purchase invoice ${purchase.purchaseInvoiceNumber}`,
          postingStatus: "DRAFT",
          createdBy: ctx.user.id,
        });
        const journalId = Number((journalResult as { insertId?: number }).insertId);
        const total = centsToMoney(totalCents);
        await tx.insert(journalLines).values([
          { journalId, accountId: accountsByCode.get("1300")!, contactId: supplier.contactId, debit: total, credit: "0.00", description: `Invoice ${purchase.purchaseInvoiceNumber}` },
          { journalId, accountId: accountsByCode.get("2000")!, contactId: supplier.contactId, debit: "0.00", credit: total, description: `Invoice ${purchase.purchaseInvoiceNumber}` },
        ]);
        await tx.update(journalEntries).set({
          postingStatus: "POSTED",
          postedAt: new Date().toISOString().slice(0, 19).replace("T", " "),
        }).where(and(eq(journalEntries.journalId, journalId), eq(journalEntries.postingStatus, "DRAFT")));
        await tx.update(purchaseInvoices).set({
          purchaseDate: `${input.purchaseDate} 00:00:00`,
          subtotal: total,
          grandTotal: total,
          paidAmount: "0.00",
          dueAmount: total,
          paymentStatus: "UNPAID",
          purchaseStatus: "FINALIZED",
          journalId,
        }).where(and(eq(purchaseInvoices.purchaseId, purchase.purchaseId), eq(purchaseInvoices.purchaseStatus, "DRAFT")));
        await tx.insert(auditLogs).values({
          userId: ctx.user.id,
          branchId: branch.branchId,
          action: "FINALIZED",
          moduleName: "purchases",
          recordType: "purchase_invoice",
          recordId: String(purchase.purchaseId),
          newValues: {
            invoiceNumber: purchase.purchaseInvoiceNumber,
            journalNumber,
            total,
            stock: stockAudit,
          },
        });
        return { purchaseId: purchase.purchaseId, journalNumber, status: "FINALIZED" as const };
      });
    }),
    list: erpProcedure("purchases", "view").input(z.object({ search: z.string().trim().max(100).optional() }).optional()).query(async ({ input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      return db.select({
        purchaseId: purchaseInvoices.purchaseId,
        invoiceNumber: purchaseInvoices.purchaseInvoiceNumber,
        purchaseDate: purchaseInvoices.purchaseDate,
        grandTotal: purchaseInvoices.grandTotal,
        paidAmount: purchaseInvoices.paidAmount,
        dueAmount: purchaseInvoices.dueAmount,
        paymentStatus: purchaseInvoices.paymentStatus,
        purchaseStatus: purchaseInvoices.purchaseStatus,
        supplierName: contacts.contactName,
      }).from(purchaseInvoices)
        .innerJoin(supplierProfiles, eq(purchaseInvoices.supplierId, supplierProfiles.supplierId))
        .innerJoin(contacts, eq(supplierProfiles.contactId, contacts.contactId))
        .where(and(
          eq(purchaseInvoices.branchId, branch.branchId),
          input?.search
            ? sql`(${purchaseInvoices.purchaseInvoiceNumber} like ${`%${input.search}%`} or ${contacts.contactName} like ${`%${input.search}%`})`
            : sql`true`,
        ))
        .orderBy(desc(purchaseInvoices.purchaseDate)).limit(500);
    }),
    paySupplier: erpProcedure("purchases", "pay_supplier").input(supplierPaymentInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const paymentAmount = moneyToCents(input.amount);
      const journalNumber = reference("JRN");

      return db.transaction(async tx => {
        const [purchase] = await tx.select().from(purchaseInvoices).where(and(
          eq(purchaseInvoices.purchaseId, input.purchaseId),
          eq(purchaseInvoices.branchId, branch.branchId),
          isNull(purchaseInvoices.deletedAt),
        )).for("update").limit(1);
        if (!purchase) throw new TRPCError({ code: "NOT_FOUND", message: "Purchase invoice was not found in the active branch." });
        if (purchase.purchaseStatus !== "FINALIZED") {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Only finalized purchase invoices can be paid." });
        }
        const due = moneyToCents(purchase.dueAmount);
        if (due <= 0n) throw new TRPCError({ code: "CONFLICT", message: "This purchase invoice has no remaining balance." });
        if (paymentAmount > due) throw new TRPCError({ code: "BAD_REQUEST", message: "Payment exceeds the remaining supplier balance." });
        const [supplier] = await tx.select({
          contactId: contacts.contactId,
        }).from(supplierProfiles).innerJoin(contacts, eq(supplierProfiles.contactId, contacts.contactId))
          .where(and(
            eq(supplierProfiles.supplierId, purchase.supplierId),
            eq(contacts.branchId, branch.branchId),
            eq(contacts.status, 1),
            isNull(contacts.deletedAt),
          )).for("update").limit(1);
        if (!supplier) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "The supplier is unavailable in the active branch." });
        const [account] = await tx.select({
          accountId: financialAccounts.accountId,
          glAccountId: financialAccounts.glAccountId,
          currentBalance: financialAccounts.currentBalance,
        }).from(financialAccounts)
          .innerJoin(chartOfAccounts, eq(financialAccounts.glAccountId, chartOfAccounts.accountId))
          .where(and(
            eq(financialAccounts.accountId, input.financialAccountId),
            eq(financialAccounts.branchId, branch.branchId),
            eq(financialAccounts.status, 1),
            eq(chartOfAccounts.status, 1),
            eq(chartOfAccounts.accountType, "ASSET"),
            isNull(chartOfAccounts.deletedAt),
            or(isNull(chartOfAccounts.branchId), eq(chartOfAccounts.branchId, branch.branchId)),
          )).for("update").limit(1);
        if (!account) throw new TRPCError({ code: "BAD_REQUEST", message: "Select an active cash or bank account for this branch." });
        const accountBalance = moneyToCents(account.currentBalance);
        if (paymentAmount > accountBalance) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "The selected financial account does not have enough recorded balance." });
        }
        const [method] = await tx.select({ paymentMethodId: paymentMethods.paymentMethodId }).from(paymentMethods)
          .where(and(
            eq(paymentMethods.paymentMethodId, input.paymentMethodId),
            eq(paymentMethods.status, 1),
            eq(paymentMethods.affectsCash, 1),
          )).limit(1);
        if (!method) throw new TRPCError({ code: "BAD_REQUEST", message: "Select an active payment method that records a cash or bank movement." });
        const fiscalYearRows = await tx.select().from(fiscalYears).where(and(
          eq(fiscalYears.branchId, branch.branchId),
          eq(fiscalYears.status, "OPEN"),
          lte(fiscalYears.startDate, input.paymentDate),
          gte(fiscalYears.endDate, input.paymentDate),
        )).for("update");
        if (fiscalYearRows.length !== 1) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: "The payment date must fall within exactly one open fiscal year." });
        }
        const periodRows = await tx.select().from(accountingPeriods).where(and(
          eq(accountingPeriods.fiscalYearId, fiscalYearRows[0].fiscalYearId),
          eq(accountingPeriods.periodStatus, "OPEN"),
          lte(accountingPeriods.startDate, input.paymentDate),
          gte(accountingPeriods.endDate, input.paymentDate),
        )).for("update");
        if (periodRows.length !== 1) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: "The payment date must fall within exactly one open accounting period." });
        }
        const [payable] = await tx.select({ accountId: chartOfAccounts.accountId }).from(chartOfAccounts)
          .where(and(
            eq(chartOfAccounts.branchId, branch.branchId),
            eq(chartOfAccounts.accountCode, "2000"),
            eq(chartOfAccounts.accountType, "LIABILITY"),
            eq(chartOfAccounts.status, 1),
            isNull(chartOfAccounts.deletedAt),
          )).for("update").limit(1);
        if (!payable) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Configure the active Accounts Payable account (code 2000) before paying suppliers." });

          const amount = centsToMoney(paymentAmount);
          const [paymentResult] = await tx.insert(purchasePayments).values({
            purchaseId: purchase.purchaseId,
            financialAccountId: account.accountId,
            paymentMethodId: method.paymentMethodId,
            amount,
            paymentDate: `${input.paymentDate} 00:00:00`,
            referenceNumber: input.referenceNumber || null,
            status: "COMPLETED",
            paidBy: ctx.user.id,
          });
          const paymentId = Number((paymentResult as { insertId?: number }).insertId);
          const [journalResult] = await tx.insert(journalEntries).values({
          branchId: branch.branchId,
          fiscalYearId: fiscalYearRows[0].fiscalYearId,
          accountingPeriodId: periodRows[0].periodId,
          journalNumber,
          journalDate: input.paymentDate,
          sourceType: "SUPPLIER_PAYMENT",
          sourceId: paymentId,
          description: `Supplier payment for ${purchase.purchaseInvoiceNumber}`,
          postingStatus: "DRAFT",
          createdBy: ctx.user.id,
        });
        const journalId = Number((journalResult as { insertId?: number }).insertId);
        await tx.insert(journalLines).values([
          { journalId, accountId: payable.accountId, contactId: supplier.contactId, debit: amount, credit: "0.00", description: `Invoice ${purchase.purchaseInvoiceNumber}` },
          { journalId, accountId: account.glAccountId, contactId: supplier.contactId, debit: "0.00", credit: amount, description: `Payment ${input.referenceNumber ?? ""}`.trim() },
        ]);
        await tx.update(journalEntries).set({
          postingStatus: "POSTED",
          postedAt: new Date().toISOString().slice(0, 19).replace("T", " "),
        }).where(and(eq(journalEntries.journalId, journalId), eq(journalEntries.postingStatus, "DRAFT")));
        await tx.update(purchasePayments).set({ journalId }).where(eq(purchasePayments.paymentId, paymentId));

        const remainingDue = due - paymentAmount;
        const newPaid = moneyToCents(purchase.paidAmount) + paymentAmount;
        await tx.update(purchaseInvoices).set({
          paidAmount: centsToMoney(newPaid),
          dueAmount: centsToMoney(remainingDue),
          paymentStatus: remainingDue === 0n ? "PAID" : "PARTIAL",
        }).where(eq(purchaseInvoices.purchaseId, purchase.purchaseId));
        await tx.update(financialAccounts).set({
          currentBalance: centsToMoney(accountBalance - paymentAmount),
        }).where(eq(financialAccounts.accountId, account.accountId));
        await tx.insert(auditLogs).values({
          userId: ctx.user.id,
          branchId: branch.branchId,
          action: "PAID_SUPPLIER",
          moduleName: "purchases",
          recordType: "purchase_payment",
          recordId: String(purchase.purchaseId),
          newValues: {
            invoiceNumber: purchase.purchaseInvoiceNumber,
            paymentAmount: amount,
            remainingDue: centsToMoney(remainingDue),
            journalNumber,
          },
        });
        return {
          paymentId,
          journalNumber,
          dueAmount: centsToMoney(remainingDue),
          paymentStatus: remainingDue === 0n ? "PAID" as const : "PARTIAL" as const,
        };
      });
    }),
    options: erpProcedure("purchases", "create").query(async () => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const [supplierRows, productRows] = await Promise.all([
        db.select({ id: supplierProfiles.supplierId, name: contacts.contactName })
          .from(supplierProfiles).innerJoin(contacts, eq(supplierProfiles.contactId, contacts.contactId))
          .where(and(
            eq(contacts.branchId, branch.branchId),
            eq(contacts.status, 1),
            isNull(contacts.deletedAt),
          )).orderBy(asc(contacts.contactName)),
        db.select({ id: products.productId, name: products.productName, sku: products.sku, cost: products.purchasePrice })
          .from(products)
          .innerJoin(stockBalances, and(
            eq(stockBalances.productId, products.productId),
            eq(stockBalances.branchId, branch.branchId),
          ))
          .where(and(eq(products.status, 1), isNull(products.deletedAt)))
          .groupBy(products.productId)
          .orderBy(asc(products.productName)),
      ]);
      return { suppliers: supplierRows, products: productRows };
    }),
    createDraft: erpProcedure("purchases", "create").input(z.object({
      supplierId: z.number().int().positive(),
      lines: documentLines,
    })).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const warehouse = await getDefaultWarehouse(db, branch.branchId);
      const [supplier] = await db.select({ supplierId: supplierProfiles.supplierId }).from(supplierProfiles)
        .innerJoin(contacts, eq(supplierProfiles.contactId, contacts.contactId))
        .where(and(
          eq(supplierProfiles.supplierId, input.supplierId),
          eq(contacts.branchId, branch.branchId),
          eq(contacts.status, 1),
          isNull(contacts.deletedAt),
        )).limit(1);
      if (!supplier) throw new TRPCError({ code: "BAD_REQUEST", message: "Selected supplier was not found." });
      const productIds = [...new Set(input.lines.map(line => line.productId))];
      const selectedProductRows = await db.select({ product: products }).from(products)
        .innerJoin(stockBalances, and(
          eq(stockBalances.productId, products.productId),
          eq(stockBalances.branchId, branch.branchId),
        ))
        .where(and(inArray(products.productId, productIds), eq(products.status, 1), isNull(products.deletedAt)));
      const selectedProducts = selectedProductRows.map(row => row.product);
      if (new Set(selectedProducts.map(product => product.productId)).size !== productIds.length) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "One or more selected products are unavailable." });
      }
      const productById = new Map(selectedProducts.map(product => [product.productId, product]));
      const items = mergeDocumentLines(input.lines).map(line => {
        const product = productById.get(line.productId)!;
        const unitCostCents = moneyToCents(product.purchasePrice);
        return {
          ...line,
          unitCost: centsToMoney(unitCostCents),
          lineTotal: centsToMoney(multiplyCentsByMilli(unitCostCents, line.quantityMilli)),
        };
      });
      const subtotal = items.reduce((sum, item) => sum + moneyToCents(item.lineTotal), 0n);
      return db.transaction(async tx => {
        const [result] = await tx.insert(purchaseInvoices).values({
          branchId: branch.branchId,
          supplierId: input.supplierId,
          warehouseId: warehouse.warehouseId,
          purchaseInvoiceNumber: reference("PINV"),
          purchaseDate: new Date().toISOString().slice(0, 19).replace("T", " "),
          subtotal: centsToMoney(subtotal),
          grandTotal: centsToMoney(subtotal),
          dueAmount: centsToMoney(subtotal),
          purchaseStatus: "DRAFT",
          paymentStatus: subtotal > 0n ? "UNPAID" : "PAID",
          createdBy: ctx.user.id,
        });
        const purchaseId = Number((result as { insertId?: number }).insertId);
        await tx.insert(purchaseItems).values(items.map(item => ({
          purchaseId,
          productId: item.productId,
          quantity: milliToQuantity(item.quantityMilli),
          unitCost: item.unitCost,
          lineTotal: item.lineTotal,
        })));
        const [created] = await tx.select().from(purchaseInvoices).where(eq(purchaseInvoices.purchaseId, purchaseId)).limit(1);
        return created;
      });
    }),
  }),

  expenses: router({
    options: erpProcedure("expenses", "create").query(async () => {
      const db = await requiredDb();
      return db.select({ id: expenseCategories.categoryId, name: expenseCategories.categoryName })
        .from(expenseCategories).where(eq(expenseCategories.status, 1)).orderBy(asc(expenseCategories.categoryName));
    }),
    list: erpProcedure("expenses", "view").input(z.object({ search: z.string().trim().max(100).optional() }).optional()).query(async ({ input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      return db.select({
        expenseId: expenses.expenseId,
        expenseNumber: expenses.expenseNumber,
        expenseDate: expenses.expenseDate,
        description: expenses.description,
        totalAmount: expenses.totalAmount,
        approvalStatus: expenses.approvalStatus,
        expenseStatus: expenses.expenseStatus,
        categoryName: expenseCategories.categoryName,
      }).from(expenses).innerJoin(expenseCategories, eq(expenses.categoryId, expenseCategories.categoryId))
        .where(and(
          eq(expenses.branchId, branch.branchId),
          input?.search
            ? sql`(${expenses.expenseNumber} like ${`%${input.search}%`} or ${expenses.description} like ${`%${input.search}%`})`
            : sql`true`,
        ))
        .orderBy(desc(expenses.expenseDate)).limit(500);
    }),
    createPending: erpProcedure("expenses", "create").input(expenseInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const [category] = await db.select().from(expenseCategories)
        .where(eq(expenseCategories.categoryId, input.categoryId)).limit(1);
      if (!category) throw new TRPCError({ code: "BAD_REQUEST", message: "Expense category was not found." });
      const [result] = await db.insert(expenses).values({
        branchId: branch.branchId,
        categoryId: input.categoryId,
        payeeContactId: input.payeeContactId ?? null,
        expenseNumber: reference("EXP"),
        expenseDate: input.expenseDate,
        description: input.description,
        subtotal: decimal(input.totalAmount),
        totalAmount: decimal(input.totalAmount),
        approvalStatus: "PENDING",
        expenseStatus: "UNPAID",
        createdBy: ctx.user.id,
      });
      const expenseId = Number((result as { insertId?: number }).insertId);
      const [created] = await db.select().from(expenses).where(eq(expenses.expenseId, expenseId)).limit(1);
      return created;
    }),
  }),

  dayBook: router({
    list: erpProcedure("daybook", "view").query(async () => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      return db.select().from(daybookReport).where(eq(daybookReport.branchId, branch.branchId))
        .orderBy(desc(daybookReport.transactionDate)).limit(500);
    }),
    accounts: erpProcedure("daybook", "view").query(async () => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      return db.select({
        id: financialAccounts.accountId,
        name: financialAccounts.accountName,
        type: financialAccounts.accountType,
        balance: financialAccounts.currentBalance,
      }).from(financialAccounts).where(and(eq(financialAccounts.branchId, branch.branchId), eq(financialAccounts.status, 1)))
        .orderBy(asc(financialAccounts.accountName));
    }),
  }),

  accounting: router({
    postingOptions: erpProcedure("accounting", "post").query(async () => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const [accounts, periods] = await Promise.all([
        db.select({
          accountId: chartOfAccounts.accountId,
          accountCode: chartOfAccounts.accountCode,
          accountName: chartOfAccounts.accountName,
        }).from(chartOfAccounts).where(and(
          eq(chartOfAccounts.status, 1),
          isNull(chartOfAccounts.deletedAt),
          or(isNull(chartOfAccounts.branchId), eq(chartOfAccounts.branchId, branch.branchId)),
        )).orderBy(asc(chartOfAccounts.accountCode)),
        db.select({
          periodId: accountingPeriods.periodId,
          periodName: accountingPeriods.periodName,
          startDate: accountingPeriods.startDate,
          endDate: accountingPeriods.endDate,
          fiscalYearId: fiscalYears.fiscalYearId,
          yearName: fiscalYears.yearName,
        }).from(accountingPeriods)
          .innerJoin(fiscalYears, eq(accountingPeriods.fiscalYearId, fiscalYears.fiscalYearId))
          .where(and(
            eq(fiscalYears.branchId, branch.branchId),
            eq(fiscalYears.status, "OPEN"),
            eq(accountingPeriods.periodStatus, "OPEN"),
          )).orderBy(asc(accountingPeriods.startDate)),
      ]);
      return { accounts, periods };
    }),
    postJournal: erpProcedure("accounting", "post").input(journalPostingInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const journalNumber = reference("JRN");

      return db.transaction(async tx => {
        const fiscalYearRows = await tx.select().from(fiscalYears).where(and(
          eq(fiscalYears.branchId, branch.branchId),
          eq(fiscalYears.status, "OPEN"),
          lte(fiscalYears.startDate, input.journalDate),
          gte(fiscalYears.endDate, input.journalDate),
        )).for("update");
        if (fiscalYearRows.length !== 1) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: "The journal date must fall within exactly one open fiscal year." });
        }
        const fiscalYear = fiscalYearRows[0];
        const periodRows = await tx.select().from(accountingPeriods).where(and(
          eq(accountingPeriods.fiscalYearId, fiscalYear.fiscalYearId),
          eq(accountingPeriods.periodStatus, "OPEN"),
          lte(accountingPeriods.startDate, input.journalDate),
          gte(accountingPeriods.endDate, input.journalDate),
        )).for("update");
        if (periodRows.length !== 1) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: "The journal date must fall within exactly one open accounting period." });
        }
        const accountIds = [...new Set(input.lines.map(line => line.accountId))];
        const accountRows = await tx.select({ accountId: chartOfAccounts.accountId }).from(chartOfAccounts)
          .where(and(
            inArray(chartOfAccounts.accountId, accountIds),
            eq(chartOfAccounts.status, 1),
            isNull(chartOfAccounts.deletedAt),
            or(isNull(chartOfAccounts.branchId), eq(chartOfAccounts.branchId, branch.branchId)),
          )).for("update");
        if (accountRows.length !== accountIds.length) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "One or more journal accounts are unavailable in the active branch." });
        }
        const contactIds = [...new Set(input.lines.flatMap(line => line.contactId === undefined ? [] : [line.contactId]))];
        if (contactIds.length) {
          const contactRows = await tx.select({ contactId: contacts.contactId }).from(contacts)
            .where(and(
              inArray(contacts.contactId, contactIds),
              eq(contacts.branchId, branch.branchId),
              eq(contacts.status, 1),
              isNull(contacts.deletedAt),
            )).for("update");
          if (contactRows.length !== contactIds.length) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "One or more journal contacts are unavailable in the active branch." });
          }
        }

        const [journalResult] = await tx.insert(journalEntries).values({
          branchId: branch.branchId,
          fiscalYearId: fiscalYear.fiscalYearId,
          accountingPeriodId: periodRows[0].periodId,
          journalNumber,
          journalDate: input.journalDate,
          sourceType: "MANUAL",
          description: input.description,
          postingStatus: "DRAFT",
          createdBy: ctx.user.id,
        });
        const journalId = Number((journalResult as { insertId?: number }).insertId);
        await tx.insert(journalLines).values(input.lines.map(line => ({
          journalId,
          accountId: line.accountId,
          contactId: line.contactId ?? null,
          debit: normalizeJournalMoney(line.debit),
          credit: normalizeJournalMoney(line.credit),
          description: line.description || null,
        })));
        const postedAt = new Date().toISOString().slice(0, 19).replace("T", " ");
        await tx.update(journalEntries).set({ postingStatus: "POSTED", postedAt })
          .where(and(eq(journalEntries.journalId, journalId), eq(journalEntries.postingStatus, "DRAFT")));
        const total = centsToMoney(input.lines.reduce((sum, line) => sum + moneyToCents(line.debit), 0n));
        await tx.insert(auditLogs).values({
          userId: ctx.user.id,
          branchId: branch.branchId,
          action: "POSTED",
          moduleName: "accounting",
          recordType: "journal_entry",
          recordId: String(journalId),
          newValues: { journalNumber, journalDate: input.journalDate, debitTotal: total, creditTotal: total },
        });
        return { journalId, journalNumber, status: "POSTED" as const };
      });
    }),
    reverseJournal: erpProcedure("accounting", "post").input(journalReversalInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const reversalNumber = reference("JRN");

      return db.transaction(async tx => {
        const [original] = await tx.select().from(journalEntries).where(and(
          eq(journalEntries.journalId, input.journalId),
          eq(journalEntries.branchId, branch.branchId),
        )).for("update").limit(1);
        if (!original) throw new TRPCError({ code: "NOT_FOUND", message: "Journal entry not found in the active branch." });
        if (original.postingStatus !== "POSTED") {
          throw new TRPCError({ code: "CONFLICT", message: "Only a posted journal can be reversed, and it can be reversed only once." });
        }

        const fiscalYearRows = await tx.select().from(fiscalYears).where(and(
          eq(fiscalYears.branchId, branch.branchId),
          eq(fiscalYears.status, "OPEN"),
          lte(fiscalYears.startDate, input.journalDate),
          gte(fiscalYears.endDate, input.journalDate),
        )).for("update");
        if (fiscalYearRows.length !== 1) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: "The reversal date must fall within exactly one open fiscal year." });
        }
        const fiscalYear = fiscalYearRows[0];
        const periodRows = await tx.select().from(accountingPeriods).where(and(
          eq(accountingPeriods.fiscalYearId, fiscalYear.fiscalYearId),
          eq(accountingPeriods.periodStatus, "OPEN"),
          lte(accountingPeriods.startDate, input.journalDate),
          gte(accountingPeriods.endDate, input.journalDate),
        )).for("update");
        if (periodRows.length !== 1) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: "The reversal date must fall within exactly one open accounting period." });
        }

        const originalLines = await tx.select().from(journalLines)
          .where(eq(journalLines.journalId, original.journalId))
          .orderBy(asc(journalLines.journalLineId));
        if (originalLines.length < 2) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: "The posted journal does not contain enough lines to reverse." });
        }
        const debitTotal = originalLines.reduce((sum, line) => sum + moneyToCents(line.debit), 0n);
        const creditTotal = originalLines.reduce((sum, line) => sum + moneyToCents(line.credit), 0n);
        if (debitTotal === 0n || debitTotal !== creditTotal) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: "The posted journal is not balanced and cannot be reversed automatically." });
        }

        const [reversalResult] = await tx.insert(journalEntries).values({
          branchId: branch.branchId,
          fiscalYearId: fiscalYear.fiscalYearId,
          accountingPeriodId: periodRows[0].periodId,
          journalNumber: reversalNumber,
          journalDate: input.journalDate,
          sourceType: "JOURNAL_REVERSAL",
          sourceId: original.journalId,
          description: input.description,
          postingStatus: "DRAFT",
          reversalOfJournalId: original.journalId,
          createdBy: ctx.user.id,
        });
        const reversalJournalId = Number((reversalResult as { insertId?: number }).insertId);
        await tx.insert(journalLines).values(originalLines.map(line => ({
          journalId: reversalJournalId,
          accountId: line.accountId,
          contactId: line.contactId,
          debit: line.credit,
          credit: line.debit,
          description: line.description,
        })));
        const postedAt = new Date().toISOString().slice(0, 19).replace("T", " ");
        await tx.update(journalEntries).set({ postingStatus: "POSTED", postedAt })
          .where(and(eq(journalEntries.journalId, reversalJournalId), eq(journalEntries.postingStatus, "DRAFT")));
        await tx.update(journalEntries).set({ postingStatus: "REVERSED" })
          .where(and(eq(journalEntries.journalId, original.journalId), eq(journalEntries.postingStatus, "POSTED")));
        await tx.insert(auditLogs).values([
          {
            userId: ctx.user.id,
            branchId: branch.branchId,
            action: "REVERSED",
            moduleName: "accounting",
            recordType: "journal_entry",
            recordId: String(original.journalId),
            oldValues: { postingStatus: "POSTED" },
            newValues: { postingStatus: "REVERSED", reversalJournalId, reversalNumber },
          },
          {
            userId: ctx.user.id,
            branchId: branch.branchId,
            action: "POSTED",
            moduleName: "accounting",
            recordType: "journal_entry",
            recordId: String(reversalJournalId),
            newValues: {
              reversalOfJournalId: original.journalId,
              journalNumber: reversalNumber,
              journalDate: input.journalDate,
              debitTotal: centsToMoney(creditTotal),
              creditTotal: centsToMoney(debitTotal),
            },
          },
        ]);
        return { reversalJournalId, journalNumber: reversalNumber, status: "POSTED" as const };
      });
    }),
    journals: erpProcedure("accounting", "view").query(async () => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      return db.select({
        journalId: journalEntries.journalId,
        journalNumber: journalEntries.journalNumber,
        journalDate: journalEntries.journalDate,
        sourceType: journalEntries.sourceType,
        description: journalEntries.description,
        postingStatus: journalEntries.postingStatus,
        debitTotal: sql<string>`coalesce(sum(${journalLines.debit}), 0)`,
        creditTotal: sql<string>`coalesce(sum(${journalLines.credit}), 0)`,
      }).from(journalEntries).leftJoin(journalLines, eq(journalLines.journalId, journalEntries.journalId))
        .where(eq(journalEntries.branchId, branch.branchId))
        .groupBy(journalEntries.journalId).orderBy(desc(journalEntries.journalDate)).limit(500);
    }),
    trialBalance: erpProcedure("accounting", "view").query(async () => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      return db.select({
        accountId: chartOfAccounts.accountId,
        accountCode: chartOfAccounts.accountCode,
        accountName: chartOfAccounts.accountName,
        debit: sql<string>`coalesce(sum(case when ${journalEntries.postingStatus} = 'POSTED' then ${journalLines.debit} else 0 end), 0)`,
        credit: sql<string>`coalesce(sum(case when ${journalEntries.postingStatus} = 'POSTED' then ${journalLines.credit} else 0 end), 0)`,
      }).from(chartOfAccounts)
        .leftJoin(journalLines, eq(journalLines.accountId, chartOfAccounts.accountId))
        .leftJoin(journalEntries, and(eq(journalLines.journalId, journalEntries.journalId), eq(journalEntries.postingStatus, "POSTED")))
        .where(eq(chartOfAccounts.branchId, branch.branchId))
        .groupBy(chartOfAccounts.accountId).orderBy(asc(chartOfAccounts.accountCode)).limit(500);
    }),
  }),

  administration: router({
    overview: adminProcedure.query(async ({ ctx }) => {
      const db = await requiredDb();
      const [branchRows, roleRows, fiscalYearRows] = await Promise.all([
        db.select({ id: branches.branchId, code: branches.branchCode, name: branches.branchName, status: branches.status, isDefault: branches.isDefault })
          .from(branches).orderBy(asc(branches.branchName)),
        db.select().from(roles).orderBy(asc(roles.roleName)),
        db.select({
          fiscalYearId: fiscalYears.fiscalYearId,
          branchId: fiscalYears.branchId,
          yearName: fiscalYears.yearName,
          startDate: fiscalYears.startDate,
          endDate: fiscalYears.endDate,
          status: fiscalYears.status,
        }).from(fiscalYears).orderBy(desc(fiscalYears.startDate)),
      ]);
      return { user: ctx.user, branches: branchRows, roles: roleRows, fiscalYears: fiscalYearRows };
    }),
    users: adminProcedure.query(async () => {
      const db = await requiredDb();
      const [userRows, assignmentRows] = await Promise.all([
        db.select({
          id: users.id,
          name: users.name,
          email: users.email,
          emailVerifiedAt: users.emailVerifiedAt,
          loginMethod: users.loginMethod,
          role: users.role,
          isActive: users.isActive,
          createdAt: users.createdAt,
          lastSignedIn: users.lastSignedIn,
        }).from(users).orderBy(asc(users.name), asc(users.email)),
        db.select({
          userId: userRoles.userId,
          roleId: roles.roleId,
          roleName: roles.roleName,
          branchId: userRoles.branchId,
          branchName: branches.branchName,
        }).from(userRoles)
          .innerJoin(roles, eq(userRoles.roleId, roles.roleId))
          .leftJoin(branches, eq(userRoles.branchId, branches.branchId))
          .orderBy(asc(userRoles.userId), asc(roles.roleName)),
      ]);
      const assignmentsByUser = new Map<number, typeof assignmentRows>();
      for (const assignment of assignmentRows) {
        const assignments = assignmentsByUser.get(assignment.userId) ?? [];
        assignments.push(assignment);
        assignmentsByUser.set(assignment.userId, assignments);
      }
      return userRows.map(user => ({
        ...user,
        assignments: assignmentsByUser.get(user.id) ?? [],
      }));
    }),
    createUser: adminProcedure.input(managedUserInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const email = input.email.toLowerCase();
      const passwordHash = await hashPassword(input.password);

      try {
        const created = await db.transaction(async tx => {
          const [role] = await tx.select({ roleId: roles.roleId, roleName: roles.roleName })
            .from(roles)
            .where(and(eq(roles.roleId, input.roleId), eq(roles.status, 1), isNull(roles.deletedAt)))
            .limit(1);
          if (!role) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "Choose an active SIMS role." });
          }
          const [branch] = await tx.select({ branchId: branches.branchId, branchName: branches.branchName })
            .from(branches)
            .where(and(
              eq(branches.branchId, input.branchId),
              eq(branches.status, 1),
              isNull(branches.deletedAt),
            ))
            .limit(1);
          if (!branch) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "Choose an active branch." });
          }

          const openId = `local_${randomUUID().replaceAll("-", "")}`;
          const [result] = await tx.insert(users).values({
            openId,
            name: input.name,
            email,
            loginMethod: "local",
            role: "user",
            authPasswordHash: passwordHash,
            failedLoginAttempts: 0,
            lockedUntil: null,
            isActive: 1,
          });
          const userId = Number((result as { insertId?: number }).insertId);
          if (!Number.isSafeInteger(userId) || userId <= 0) {
            throw new Error("User registration did not return a valid identifier.");
          }

          const verification = createAuthActionToken();
          await tx.insert(authActionTokens).values({
            userId,
            purpose: "EMAIL_VERIFICATION",
            tokenHash: verification.tokenHash,
            expiresAt: new Date(Date.now() + authActionTokenTtlMs.EMAIL_VERIFICATION),
          });
          await tx.insert(userRoles).values({
            userId,
            roleId: role.roleId,
            branchId: branch.branchId,
          });
          await tx.insert(auditLogs).values({
            userId: ctx.user.id,
            branchId: branch.branchId,
            action: "CREATED",
            moduleName: "administration",
            recordType: "user",
            recordId: String(userId),
            newValues: {
              name: input.name,
              email,
              loginMethod: "local",
              roleName: role.roleName,
              branchName: branch.branchName,
            },
          });

          return { id: userId, email, name: input.name, token: verification.token };
        });
        const emailSent = await sendAuthActionEmail({
          purpose: "EMAIL_VERIFICATION",
          email: created.email,
          name: created.name,
          token: created.token,
        });
        return { id: created.id, email: created.email, emailSent };
      } catch (error) {
        if (isDuplicateUserEmailError(error)) {
          throw new TRPCError({ code: "CONFLICT", message: "An account already uses this email address." });
        }
        throw error;
      }
    }),
    resendUserVerification: adminProcedure.input(z.object({
      userId: z.number().int().positive(),
    })).mutation(async ({ input }) => {
      const db = await requiredDb();
      const action = await db.transaction(async tx => {
        const [user] = await tx.select({
          id: users.id,
          email: users.email,
          name: users.name,
          loginMethod: users.loginMethod,
          isActive: users.isActive,
          emailVerifiedAt: users.emailVerifiedAt,
        })
          .from(users).where(eq(users.id, input.userId)).limit(1).for("update");
        if (!user || !user.email || user.loginMethod !== "local" || !user.isActive || user.emailVerifiedAt) return null;
        const now = new Date();
        await tx.delete(authActionTokens).where(and(
          eq(authActionTokens.userId, user.id),
          lt(authActionTokens.expiresAt, new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)),
        ));
        const recentTokens = await tx.select({ id: authActionTokens.authActionTokenId })
          .from(authActionTokens)
          .where(and(
            eq(authActionTokens.userId, user.id),
            eq(authActionTokens.purpose, "EMAIL_VERIFICATION"),
            gte(authActionTokens.createdAt, new Date(now.getTime() - 15 * 60 * 1000)),
          ))
          .limit(3);
        if (recentTokens.length >= 3) return null;
        await tx.update(authActionTokens).set({ usedAt: now }).where(and(
          eq(authActionTokens.userId, user.id),
          eq(authActionTokens.purpose, "EMAIL_VERIFICATION"),
          isNull(authActionTokens.usedAt),
        ));
        const verification = createAuthActionToken();
        await tx.insert(authActionTokens).values({
          userId: user.id,
          purpose: "EMAIL_VERIFICATION",
          tokenHash: verification.tokenHash,
          expiresAt: new Date(now.getTime() + authActionTokenTtlMs.EMAIL_VERIFICATION),
        });
        return { token: verification.token, email: user.email, name: user.name };
      });
      if (!action) return { sent: false as const };
      return {
        sent: await sendAuthActionEmail({ purpose: "EMAIL_VERIFICATION", ...action }),
      };
    }),
    updateUserAccess: adminProcedure.input(z.object({
      userId: z.number().int().positive(),
      roleId: z.number().int().positive(),
      branchId: z.number().int().positive(),
    })).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      return db.transaction(async tx => {
        const [target] = await tx.select({
          id: users.id,
          role: users.role,
          email: users.email,
        }).from(users).where(eq(users.id, input.userId)).limit(1).for("update");
        if (!target) throw new TRPCError({ code: "NOT_FOUND", message: "User account was not found." });
        if (target.role === "admin") {
          throw new TRPCError({ code: "FORBIDDEN", message: "Full administrator access is managed outside user management." });
        }

        const [role] = await tx.select({ roleId: roles.roleId, roleName: roles.roleName })
          .from(roles)
          .where(and(eq(roles.roleId, input.roleId), eq(roles.status, 1), isNull(roles.deletedAt)))
          .limit(1);
        if (!role) throw new TRPCError({ code: "BAD_REQUEST", message: "Choose an active SIMS role." });
        const [branch] = await tx.select({ branchId: branches.branchId, branchName: branches.branchName })
          .from(branches)
          .where(and(
            eq(branches.branchId, input.branchId),
            eq(branches.status, 1),
            isNull(branches.deletedAt),
          ))
          .limit(1);
        if (!branch) throw new TRPCError({ code: "BAD_REQUEST", message: "Choose an active branch." });

        const oldAssignments = await tx.select({
          roleId: userRoles.roleId,
          roleName: roles.roleName,
          branchId: userRoles.branchId,
        }).from(userRoles)
          .innerJoin(roles, eq(userRoles.roleId, roles.roleId))
          .where(eq(userRoles.userId, target.id));

        await tx.delete(userRoles).where(eq(userRoles.userId, target.id));
        await tx.insert(userRoles).values({
          userId: target.id,
          roleId: role.roleId,
          branchId: branch.branchId,
        });
        await tx.insert(auditLogs).values({
          userId: ctx.user.id,
          branchId: branch.branchId,
          action: "UPDATED",
          moduleName: "administration",
          recordType: "user",
          recordId: String(target.id),
          oldValues: { assignments: oldAssignments },
          newValues: {
            email: target.email,
            assignments: [{ roleId: role.roleId, roleName: role.roleName, branchId: branch.branchId, branchName: branch.branchName }],
          },
        });
        return { success: true as const };
      });
    }),
    setUserActive: adminProcedure.input(z.object({
      userId: z.number().int().positive(),
      isActive: z.boolean(),
    })).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      return db.transaction(async tx => {
        const [target] = await tx.select({
          id: users.id,
          email: users.email,
          role: users.role,
          isActive: users.isActive,
        }).from(users).where(eq(users.id, input.userId)).limit(1).for("update");
        if (!target) throw new TRPCError({ code: "NOT_FOUND", message: "User account was not found." });
        if (target.role === "admin") {
          throw new TRPCError({ code: "FORBIDDEN", message: "Full administrator access is managed outside user management." });
        }
        if (target.id === ctx.user.id && !input.isActive) {
          throw new TRPCError({ code: "CONFLICT", message: "You cannot deactivate your own account." });
        }
        if (Number(target.isActive) === Number(input.isActive)) {
          return { success: true as const, changed: false as const };
        }

        await tx.update(users).set({
          isActive: input.isActive ? 1 : 0,
          failedLoginAttempts: 0,
          lockedUntil: null,
        }).where(eq(users.id, target.id));
        await tx.insert(auditLogs).values({
          userId: ctx.user.id,
          action: input.isActive ? "ACTIVATED" : "DEACTIVATED",
          moduleName: "administration",
          recordType: "user",
          recordId: String(target.id),
          oldValues: { email: target.email, isActive: Number(target.isActive) },
          newValues: { email: target.email, isActive: input.isActive },
        });
        return { success: true as const, changed: true as const };
      });
    }),
    createFiscalYear: adminProcedure.input(fiscalYearInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const periods = buildMonthlyPeriods(input.startDate, input.endDate);
      const yearName = `FY ${input.startDate} to ${input.endDate}`;

      return db.transaction(async tx => {
        const [branch] = await tx.select({ branchId: branches.branchId })
          .from(branches)
          .where(and(
            eq(branches.status, 1),
            eq(branches.isDefault, 1),
            isNull(branches.deletedAt),
          ))
          .limit(1)
          .for("update");
        if (!branch) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Set up an active default branch before opening a fiscal year." });
        }

        const [overlap] = await tx.select({ fiscalYearId: fiscalYears.fiscalYearId })
          .from(fiscalYears)
          .where(and(
            eq(fiscalYears.branchId, branch.branchId),
            lte(fiscalYears.startDate, input.endDate),
            gte(fiscalYears.endDate, input.startDate),
          ))
          .limit(1);
        if (overlap) {
          throw new TRPCError({ code: "CONFLICT", message: "This fiscal year overlaps an existing fiscal year for the default branch." });
        }

        const [yearResult] = await tx.insert(fiscalYears).values({
          branchId: branch.branchId,
          yearName,
          startDate: input.startDate,
          endDate: input.endDate,
          status: "OPEN",
        });
        const fiscalYearId = Number((yearResult as { insertId?: number }).insertId);
        if (!Number.isSafeInteger(fiscalYearId) || fiscalYearId <= 0) {
          throw new Error("Fiscal year creation did not return a valid identifier.");
        }

        await tx.insert(accountingPeriods).values(periods.map(period => ({
          fiscalYearId,
          periodName: period.periodName,
          startDate: period.startDate,
          endDate: period.endDate,
          periodStatus: "OPEN" as const,
        })));
        await tx.insert(auditLogs).values({
          userId: ctx.user.id,
          branchId: branch.branchId,
          action: "CREATED",
          moduleName: "administration",
          recordType: "fiscal_year",
          recordId: String(fiscalYearId),
          newValues: {
            yearName,
            startDate: input.startDate,
            endDate: input.endDate,
            periodCount: periods.length,
          },
        });

        return { fiscalYearId, yearName, periodsCreated: periods.length };
      });
    }),
  }),
});
