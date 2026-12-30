import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import {
  accountGroups,
  accountTransfers,
  authActionTokens,
  branches,
  accountingPeriods,
  auditLogs,
  cashRegisterSessions,
  chartOfAccounts,
  companySettings,
  contacts,
  customerProfiles,
  daybookEntries,
  daybookReport,
  expenseCategories,
  expensePayments,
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
  permissions,
  posSessions,
  posSessionTransactions,
  products,
  productVariants,
  purchaseDebitNotes,
  purchaseInvoices,
  purchaseItems,
  purchasePayments,
  purchaseRefunds,
  purchaseReturnItems,
  purchaseReturns,
  rolePermissions,
  roles,
  sales,
  salesCreditNotes,
  saleItems,
  salePayments,
  salesRefunds,
  salesReturnItems,
  salesReturns,
  stockBalances,
  stockAdjustmentItems,
  stockAdjustments,
  stockMovements,
  stockTransferItems,
  stockTransfers,
  supplierProfiles,
  taxRates,
  unitConversions,
  units,
  userPermissions,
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
import { extractAuditRequestMeta } from "./_core/audit";
import { buildPaginatedResult, normalizePageParams, pageQueryInput, variantPageQueryInput } from "./_core/pagination";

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
  variantId: z.number().int().positive().optional(),
  unitId: z.number().int().positive().optional(),
  quantity: z.number().finite().positive().max(999999)
    .refine(value => Math.abs(value * 1000 - Math.round(value * 1000)) < 0.000001, "Quantity may have at most 3 decimal places."),
})).min(1).max(100);
const variantCreateInput = z.object({
  productId: z.number().int().positive(),
  variantName: z.string().trim().max(150).optional(),
  sizeLabel: z.string().trim().max(64).optional(),
  colorLabel: z.string().trim().max(64).optional(),
  variantSku: z.string().trim().min(1).max(100),
  barcode: z.string().trim().max(100).optional(),
  purchasePrice: z.number().finite().min(0).max(999999999),
  sellingPrice: z.number().finite().min(0).max(999999999),
}).refine(input => Boolean(input.variantName?.trim() || input.sizeLabel?.trim() || input.colorLabel?.trim()), {
  path: ["variantName"],
  message: "Enter a variant name, size, or color.",
});
const variantUpdateInput = z.object({
  variantId: z.number().int().positive(),
  variantName: z.string().trim().min(1).max(150).optional(),
  sizeLabel: z.string().trim().max(64).optional(),
  colorLabel: z.string().trim().max(64).optional(),
  purchasePrice: z.number().finite().min(0).max(999999999).optional(),
  sellingPrice: z.number().finite().min(0).max(999999999).optional(),
  status: z.boolean().optional(),
});

const expenseInput = z.object({
  categoryId: z.number().int().positive(),
  expenseDate: z.string().date(),
  description: z.string().trim().min(1).max(255),
  totalAmount: z.number().finite().positive().max(999999999),
  payeeContactId: z.number().int().positive().optional(),
  referenceNumber: z.string().trim().max(100).optional(),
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
const positiveStockQuantity = z.string().regex(/^(?=.*[1-9])\d{1,12}(?:\.\d{1,3})?$/, "Enter a positive quantity with up to 3 decimal places.");
const unitConversionInput = z.object({
  productId: z.number().int().positive().optional(),
  fromUnitId: z.number().int().positive(),
  toUnitId: z.number().int().positive(),
  conversionFactor: positiveStockQuantity,
}).refine(input => input.fromUnitId !== input.toUnitId, {
  path: ["toUnitId"],
  message: "Source and target units must be different.",
});
const saleCancelInput = z.object({
  saleId: z.number().int().positive(),
  cancelDate: z.string().date(),
  reason: z.string().trim().min(1).max(255),
});
const saleReturnInput = z.object({
  saleId: z.number().int().positive(),
  returnDate: z.string().date(),
  reason: z.string().trim().min(1).max(255),
  lines: z.array(z.object({
    saleItemId: z.number().int().positive(),
    quantity: positiveStockQuantity,
    restock: z.boolean().default(true),
  })).min(1).max(100),
}).superRefine((input, ctx) => {
  const seen = new Set<number>();
  input.lines.forEach((line, index) => {
    if (seen.has(line.saleItemId)) {
      ctx.addIssue({ code: "custom", path: ["lines", index], message: "Each sale line can appear only once per return." });
    }
    seen.add(line.saleItemId);
  });
});
const saleRefundInput = z.object({
  returnId: z.number().int().positive(),
  amount: journalMoney,
  refundDate: z.string().date(),
  financialAccountId: z.number().int().positive(),
  paymentMethodId: z.number().int().positive(),
  referenceNumber: z.string().trim().max(100).optional(),
}).refine(input => moneyToCents(input.amount) > 0n, {
  path: ["amount"],
  message: "Refund amount must be greater than zero.",
});
const applyCreditNoteInput = z.object({
  creditNoteId: z.number().int().positive(),
  targetSaleId: z.number().int().positive(),
});
const purchaseCancelInput = z.object({
  purchaseId: z.number().int().positive(),
  cancelDate: z.string().date(),
  reason: z.string().trim().min(1).max(255),
});
const purchaseReturnInput = z.object({
  purchaseId: z.number().int().positive(),
  returnDate: z.string().date(),
  reason: z.string().trim().min(1).max(255),
  lines: z.array(z.object({
    purchaseItemId: z.number().int().positive(),
    quantity: positiveStockQuantity,
  })).min(1).max(100),
}).superRefine((input, ctx) => {
  const seen = new Set<number>();
  input.lines.forEach((line, index) => {
    if (seen.has(line.purchaseItemId)) {
      ctx.addIssue({ code: "custom", path: ["lines", index], message: "Each purchase line can appear only once per return." });
    }
    seen.add(line.purchaseItemId);
  });
});
const purchaseRefundInput = z.object({
  purchaseReturnId: z.number().int().positive(),
  amount: journalMoney,
  refundDate: z.string().date(),
  financialAccountId: z.number().int().positive(),
  paymentMethodId: z.number().int().positive(),
  referenceNumber: z.string().trim().max(100).optional(),
}).refine(input => moneyToCents(input.amount) > 0n, {
  path: ["amount"],
  message: "Refund amount must be greater than zero.",
});
const applyDebitNoteInput = z.object({
  debitNoteId: z.number().int().positive(),
  targetPurchaseId: z.number().int().positive(),
});
const expenseApproveInput = z.object({
  expenseId: z.number().int().positive(),
  postingDate: z.string().date(),
});
const expenseRejectInput = z.object({
  expenseId: z.number().int().positive(),
  reason: z.string().trim().min(1).max(255),
});
const expenseCancelInput = z.object({
  expenseId: z.number().int().positive(),
  cancelDate: z.string().date(),
  reason: z.string().trim().min(1).max(255),
});
const expensePayInput = z.object({
  expenseId: z.number().int().positive(),
  amount: journalMoney,
  paymentDate: z.string().date(),
  financialAccountId: z.number().int().positive(),
  paymentMethodId: z.number().int().positive(),
  referenceNumber: z.string().trim().max(100).optional(),
}).refine(input => moneyToCents(input.amount) > 0n, {
  path: ["amount"],
  message: "Payment amount must be greater than zero.",
});
const accountTransferInput = z.object({
  fromAccountId: z.number().int().positive(),
  toAccountId: z.number().int().positive(),
  amount: journalMoney,
  transferDate: z.string().date(),
  referenceNumber: z.string().trim().max(100).optional(),
  description: z.string().trim().max(255).optional(),
}).superRefine((input, ctx) => {
  if (input.fromAccountId === input.toAccountId) {
    ctx.addIssue({
      code: "custom",
      path: ["toAccountId"],
      message: "Choose two different cash or bank accounts.",
    });
  }
  if (moneyToCents(input.amount) <= 0n) {
    ctx.addIssue({
      code: "custom",
      path: ["amount"],
      message: "Transfer amount must be greater than zero.",
    });
  }
});
const accountTransferCancelInput = z.object({
  transferId: z.number().int().positive(),
  cancelDate: z.string().date(),
  reason: z.string().trim().min(1).max(255),
});
const capitalEntryInput = z.object({
  entryType: z.enum(["INVESTMENT", "DRAWING"]),
  financialAccountId: z.number().int().positive(),
  equityAccountId: z.number().int().positive().optional(),
  contactId: z.number().int().positive().optional(),
  amount: journalMoney,
  entryDate: z.string().date(),
  referenceNumber: z.string().trim().max(100).optional(),
  description: z.string().trim().max(255).optional(),
}).refine(input => moneyToCents(input.amount) > 0n, {
  path: ["amount"],
  message: "Amount must be greater than zero.",
});
const capitalEntryCancelInput = z.object({
  entryId: z.number().int().positive(),
  cancelDate: z.string().date(),
  reason: z.string().trim().min(1).max(255),
});
const daybookEntryInput = z.object({
  entryType: z.enum(["RECEIPT", "PAYMENT"]),
  financialAccountId: z.number().int().positive(),
  offsetAccountId: z.number().int().positive(),
  contactId: z.number().int().positive().optional(),
  amount: journalMoney,
  entryDate: z.string().date(),
  referenceNumber: z.string().trim().max(100).optional(),
  description: z.string().trim().min(1).max(255),
}).refine(input => moneyToCents(input.amount) > 0n, {
  path: ["amount"],
  message: "Amount must be greater than zero.",
});
const openRegisterInput = z.object({
  financialAccountId: z.number().int().positive(),
  openingBalance: journalMoney,
});
const closeRegisterInput = z.object({
  registerId: z.number().int().positive(),
  closingBalance: journalMoney,
  forceClose: z.boolean().default(false),
  notes: z.string().trim().max(255).optional(),
});
const posOpenSessionInput = z.object({
  warehouseId: z.number().int().positive(),
  openingCash: journalMoney,
});
const posCashMovementInput = z.object({
  sessionId: z.number().int().positive(),
  movementType: z.enum(["CASH_IN", "CASH_OUT"]),
  amount: journalMoney,
  notes: z.string().trim().min(1).max(255),
}).refine(input => moneyToCents(input.amount) > 0n, {
  path: ["amount"],
  message: "Cash movement amount must be greater than zero.",
});
const posCloseSessionInput = z.object({
  sessionId: z.number().int().positive(),
  actualCash: journalMoney,
  forceClose: z.boolean().default(false),
  notes: z.string().trim().max(255).optional(),
});
const posCheckoutInput = z.object({
  sessionId: z.number().int().positive(),
  customerId: z.number().int().positive().optional(),
  saleDate: z.string().date(),
  discountAmount: journalMoney.default("0.00"),
  paymentAmount: journalMoney.default("0.00"),
  financialAccountId: z.number().int().positive().optional(),
  paymentMethodId: z.number().int().positive().optional(),
  referenceNumber: z.string().trim().max(100).optional(),
  notes: z.string().trim().max(500).optional(),
  lines: documentLines,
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
const adminUserProfileInput = z.object({
  userId: z.number().int().positive(),
  name: z.string().trim().min(1).max(200),
  email: z.string().trim().email().max(320),
});
const adminUserPasswordResetInput = z.object({
  userId: z.number().int().positive(),
  newPassword: z.string().min(12).max(256),
});
const adminUserAddRoleInput = z.object({
  userId: z.number().int().positive(),
  roleId: z.number().int().positive(),
  branchId: z.number().int().positive().nullable().default(null),
});
const adminUserPermissionOverrideInput = z.object({
  userId: z.number().int().positive(),
  permissionId: z.number().int().positive(),
  branchId: z.number().int().positive().nullable().default(null),
  mode: z.enum(["ALLOW", "DENY", "INHERIT"]),
});
const roleCreateInput = z.object({
  roleName: z.string().trim().min(1).max(100),
  description: z.string().trim().max(255).optional(),
});
const roleUpdateInput = z.object({
  roleId: z.number().int().positive(),
  roleName: z.string().trim().min(1).max(100),
  description: z.string().trim().max(255).optional(),
  status: z.boolean(),
});
const rolePermissionsUpdateInput = z.object({
  roleId: z.number().int().positive(),
  permissionIds: z.array(z.number().int().positive()).max(500),
});
const branchCreateInput = z.object({
  branchCode: z.string().trim().min(1).max(50),
  branchName: z.string().trim().min(1).max(200),
  address: z.string().trim().max(500).optional(),
  phone: z.string().trim().max(30).optional(),
  isDefault: z.boolean().default(false),
  initializeDefaults: z.boolean().default(true),
});
const branchUpdateInput = z.object({
  branchId: z.number().int().positive(),
  branchCode: z.string().trim().min(1).max(50),
  branchName: z.string().trim().min(1).max(200),
  address: z.string().trim().max(500).optional(),
  phone: z.string().trim().max(30).optional(),
  status: z.boolean(),
  isDefault: z.boolean(),
});
const accountingPeriodStatusInput = z.object({
  periodId: z.number().int().positive(),
  periodStatus: z.enum(["OPEN", "CLOSED", "LOCKED"]),
});
const companySettingItemInput = z.object({
  settingKey: z.string().trim().min(1).max(150),
  settingValue: z.string().trim().max(2000),
  settingGroup: z.string().trim().min(1).max(100).default("general"),
});
const saveSettingsBatchInput = z.object({
  branchId: z.number().int().positive().nullable().default(null),
  items: z.array(companySettingItemInput).min(1).max(50),
});
const taxRateCreateInput = z.object({
  taxName: z.string().trim().min(1).max(100),
  taxPercentage: z.number().finite().min(0).max(100)
    .refine(value => Math.abs(value * 1000 - Math.round(value * 1000)) < 0.000001, "Tax percentage may have at most 3 decimal places."),
  taxType: z.enum(["SALES", "PURCHASE", "BOTH"]).default("BOTH"),
});
const taxRateUpdateInput = z.object({
  taxId: z.number().int().positive(),
  taxName: z.string().trim().min(1).max(100),
  taxPercentage: z.number().finite().min(0).max(100)
    .refine(value => Math.abs(value * 1000 - Math.round(value * 1000)) < 0.000001, "Tax percentage may have at most 3 decimal places."),
  taxType: z.enum(["SALES", "PURCHASE", "BOTH"]),
  status: z.boolean(),
});
const auditLogQueryInput = z.object({
  moduleName: z.string().trim().max(100).optional(),
  action: z.string().trim().max(100).optional(),
  recordType: z.string().trim().max(100).optional(),
  recordId: z.string().trim().max(100).optional(),
  userId: z.number().int().positive().optional(),
  branchId: z.number().int().positive().optional(),
  fromDate: z.string().date().optional(),
  toDate: z.string().date().optional(),
  search: z.string().trim().max(120).optional(),
  limit: z.number().int().min(1).max(250).default(100),
  offset: z.number().int().min(0).default(0),
}).optional();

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

function isDuplicateEntryError(error: unknown) {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current && typeof current === "object"; depth++) {
    const candidate = current as { code?: unknown; cause?: unknown };
    if (candidate.code === "ER_DUP_ENTRY") return true;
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

function signedCentsToMoney(value: bigint) {
  if (value < 0n) return `-${centsToMoney(-value)}`;
  return centsToMoney(value);
}

function diffDaysUtc(laterDate: string, earlierDate: string) {
  const [y1, m1, d1] = laterDate.slice(0, 10).split("-").map(Number);
  const [y2, m2, d2] = earlierDate.slice(0, 10).split("-").map(Number);
  const ms1 = Date.UTC(y1, m1 - 1, d1);
  const ms2 = Date.UTC(y2, m2 - 1, d2);
  return Math.floor((ms1 - ms2) / 86400000);
}

function normalizeJournalMoney(value: string) {
  return centsToMoney(moneyToCents(value));
}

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

function multiplyCentsByMilli(cents: bigint, quantityMilli: bigint) {
  return (cents * quantityMilli + 500n) / 1000n;
}

async function getCatalogOptionsForBranch(db: Awaited<ReturnType<typeof requiredDb>>, branchId: number) {
  const [productRows, unitRows, conversionRows] = await Promise.all([
    db.select({
      id: products.productId,
      name: products.productName,
      sku: products.sku,
      barcode: products.barcode,
      price: products.sellingPrice,
      cost: products.purchasePrice,
      unitId: products.unitId,
      unitSymbol: units.unitSymbol,
    }).from(products)
      .innerJoin(units, eq(products.unitId, units.unitId))
      .innerJoin(stockBalances, and(
        eq(stockBalances.productId, products.productId),
        eq(stockBalances.branchId, branchId),
      ))
      .where(and(eq(products.status, 1), isNull(products.deletedAt)))
      .groupBy(products.productId, units.unitSymbol)
      .orderBy(asc(products.productName)),
    db.select({
      id: units.unitId,
      name: units.unitName,
      symbol: units.unitSymbol,
    }).from(units).where(eq(units.status, 1)).orderBy(asc(units.unitName)),
    db.select({
      conversionId: unitConversions.conversionId,
      productId: unitConversions.productId,
      fromUnitId: unitConversions.fromUnitId,
      toUnitId: unitConversions.toUnitId,
      conversionFactor: unitConversions.conversionFactor,
    }).from(unitConversions).where(eq(unitConversions.status, 1)),
  ]);
  const productIds = productRows.map(p => p.id);
  const variantRows = productIds.length
    ? await db.select({
      variantId: productVariants.variantId,
      productId: productVariants.productId,
      variantName: productVariants.variantName,
      sizeLabel: productVariants.sizeLabel,
      colorLabel: productVariants.colorLabel,
      variantSku: productVariants.variantSku,
      barcode: productVariants.barcode,
      purchasePrice: productVariants.purchasePrice,
      sellingPrice: productVariants.sellingPrice,
    }).from(productVariants)
      .where(and(
        inArray(productVariants.productId, productIds),
        eq(productVariants.status, 1),
        isNull(productVariants.deletedAt),
      ))
      .orderBy(asc(productVariants.variantName))
    : [];
  return { products: productRows, variants: variantRows, units: unitRows, conversions: conversionRows };
}

async function resolveDocumentLines(
  db: Awaited<ReturnType<typeof requiredDb>>,
  branchId: number,
  rawLines: Array<{ productId: number; variantId?: number; unitId?: number; quantity: number }>,
) {
  const productIds = [...new Set(rawLines.map(line => line.productId))];
  const selectedProductRows = await db.select({ product: products }).from(products)
    .innerJoin(stockBalances, and(
      eq(stockBalances.productId, products.productId),
      eq(stockBalances.branchId, branchId),
    ))
    .where(and(inArray(products.productId, productIds), eq(products.status, 1), isNull(products.deletedAt)));
  const productById = new Map(selectedProductRows.map(row => [row.product.productId, row.product]));
  if (productById.size !== productIds.length) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "One or more selected products are unavailable." });
  }

  const variantIds = [...new Set(rawLines.flatMap(line => line.variantId ? [line.variantId] : []))];
  const variantRows = variantIds.length
    ? await db.select().from(productVariants).where(and(
      inArray(productVariants.variantId, variantIds),
      eq(productVariants.status, 1),
      isNull(productVariants.deletedAt),
    ))
    : [];
  const variantById = new Map(variantRows.map(variant => [variant.variantId, variant]));
  if (variantById.size !== variantIds.length || rawLines.some(line =>
    line.variantId && variantById.get(line.variantId)?.productId !== line.productId
  )) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "One or more selected product variants are unavailable." });
  }

  const conversionRows = await db.select().from(unitConversions).where(and(
    eq(unitConversions.status, 1),
    or(isNull(unitConversions.productId), inArray(unitConversions.productId, productIds)),
  ));

  const grouped = new Map<string, {
    productId: number;
    variantId: number | null;
    unitId: number;
    unitQtyMilli: bigint;
    factorMilli: bigint;
    baseQtyMilli: bigint;
    unitPriceCents: bigint;
    unitCostCents: bigint;
  }>();

  for (const line of rawLines) {
    const product = productById.get(line.productId)!;
    const variant = line.variantId ? variantById.get(line.variantId)! : undefined;
    const unitId = line.unitId ?? product.unitId;
    let factorMilli = 1000n;
    if (unitId !== product.unitId) {
      const match = conversionRows.find(c => c.productId === product.productId && c.fromUnitId === unitId && c.toUnitId === product.unitId)
        ?? conversionRows.find(c => c.productId === null && c.fromUnitId === unitId && c.toUnitId === product.unitId);
      if (!match) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `No active unit conversion is configured from the selected unit to ${product.productName}'s base unit.`,
        });
      }
      factorMilli = quantityToMilli(match.conversionFactor);
    }
    const unitQtyMilli = quantityToMilli(line.quantity.toFixed(3));
    const baseQtyMilli = (unitQtyMilli * factorMilli + 500n) / 1000n;
    if (baseQtyMilli <= 0n) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "Converted stock quantity must be greater than zero." });
    }
    const key = `${line.productId}:${line.variantId ?? "base"}:${unitId}`;
    const existing = grouped.get(key);
    if (existing) {
      existing.unitQtyMilli += unitQtyMilli;
      existing.baseQtyMilli += baseQtyMilli;
    } else {
      grouped.set(key, {
        productId: line.productId,
        variantId: line.variantId ?? null,
        unitId,
        unitQtyMilli,
        factorMilli,
        baseQtyMilli,
        unitPriceCents: moneyToCents(variant?.sellingPrice ?? product.sellingPrice),
        unitCostCents: moneyToCents(variant?.purchasePrice ?? product.purchasePrice),
      });
    }
  }

  return [...grouped.values()].map(item => ({
    ...item,
    unitQuantity: milliToQuantity(item.unitQtyMilli),
    conversionFactor: milliToQuantity(item.factorMilli),
    quantity: milliToQuantity(item.baseQtyMilli),
    unitPrice: centsToMoney(item.unitPriceCents),
    unitCost: centsToMoney(item.unitCostCents),
    saleLineTotal: centsToMoney(multiplyCentsByMilli(item.unitPriceCents, item.baseQtyMilli)),
    purchaseLineTotal: centsToMoney(multiplyCentsByMilli(item.unitCostCents, item.baseQtyMilli)),
  }));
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

type DbTransaction = Parameters<Parameters<Awaited<ReturnType<typeof requiredDb>>["transaction"]>[0]>[0];

async function resolveOpenPeriod(tx: DbTransaction, branchId: number, postingDate: string, label: string) {
  const fiscalYearRows = await tx.select().from(fiscalYears).where(and(
    eq(fiscalYears.branchId, branchId),
    eq(fiscalYears.status, "OPEN"),
    lte(fiscalYears.startDate, postingDate),
    gte(fiscalYears.endDate, postingDate),
  )).for("update");
  if (fiscalYearRows.length !== 1) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: `The ${label} must fall within exactly one open fiscal year.` });
  }
  const periodRows = await tx.select().from(accountingPeriods).where(and(
    eq(accountingPeriods.fiscalYearId, fiscalYearRows[0].fiscalYearId),
    eq(accountingPeriods.periodStatus, "OPEN"),
    lte(accountingPeriods.startDate, postingDate),
    gte(accountingPeriods.endDate, postingDate),
  )).for("update");
  if (periodRows.length !== 1) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: `The ${label} must fall within exactly one open accounting period.` });
  }
  return { fiscalYearId: fiscalYearRows[0].fiscalYearId, periodId: periodRows[0].periodId };
}

async function getActiveCashAccountsAndMethods(db: Awaited<ReturnType<typeof requiredDb>>, branchId: number) {
  const [accounts, methods] = await Promise.all([
    db.select({
      accountId: financialAccounts.accountId,
      accountName: financialAccounts.accountName,
      accountType: financialAccounts.accountType,
    }).from(financialAccounts)
      .innerJoin(chartOfAccounts, eq(financialAccounts.glAccountId, chartOfAccounts.accountId))
      .where(and(
        eq(financialAccounts.branchId, branchId),
        eq(financialAccounts.status, 1),
        eq(chartOfAccounts.status, 1),
        eq(chartOfAccounts.accountType, "ASSET"),
        isNull(chartOfAccounts.deletedAt),
        or(isNull(chartOfAccounts.branchId), eq(chartOfAccounts.branchId, branchId)),
      )).orderBy(asc(financialAccounts.accountName)),
    db.select({
      paymentMethodId: paymentMethods.paymentMethodId,
      methodName: paymentMethods.methodName,
    }).from(paymentMethods)
      .where(and(eq(paymentMethods.status, 1), eq(paymentMethods.affectsCash, 1)))
      .orderBy(asc(paymentMethods.methodName)),
  ]);
  return { accounts, methods };
}

async function getActiveAccountsByCode(tx: DbTransaction, branchId: number, codes: string[], message: string) {
  const rows = await tx.select({
    accountId: chartOfAccounts.accountId,
    accountCode: chartOfAccounts.accountCode,
  }).from(chartOfAccounts).where(and(
    eq(chartOfAccounts.branchId, branchId),
    inArray(chartOfAccounts.accountCode, codes),
    eq(chartOfAccounts.status, 1),
    isNull(chartOfAccounts.deletedAt),
  )).for("update");
  const map = new Map(rows.map(row => [row.accountCode, row.accountId]));
  if (codes.some(code => !map.has(code))) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message });
  }
  return map;
}

async function postBalancedJournal(
  tx: DbTransaction,
  params: {
    branchId: number;
    fiscalYearId: number;
    periodId: number;
    journalDate: string;
    sourceType: string;
    sourceId: number | null;
    description: string;
    reversalOfJournalId?: number;
    createdBy: number;
    afterDraftCreated?: (journalId: number) => Promise<number>;
    lines: Array<{
      accountId: number;
      contactId: number | null;
      debit: string;
      credit: string;
      description: string | null;
    }>;
  },
) {
  const debitTotal = params.lines.reduce((sum, line) => sum + moneyToCents(line.debit), 0n);
  const creditTotal = params.lines.reduce((sum, line) => sum + moneyToCents(line.credit), 0n);
  if (params.lines.length < 2 || debitTotal <= 0n || debitTotal !== creditTotal) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Journal debit and credit totals must be equal and greater than zero." });
  }
  const journalNumber = reference("JRN");
  const [journalResult] = await tx.insert(journalEntries).values({
    branchId: params.branchId,
    fiscalYearId: params.fiscalYearId,
    accountingPeriodId: params.periodId,
    journalNumber,
    journalDate: params.journalDate,
    sourceType: params.sourceType,
    sourceId: params.sourceId,
    description: params.description,
    postingStatus: "DRAFT",
    reversalOfJournalId: params.reversalOfJournalId ?? null,
    createdBy: params.createdBy,
  });
  const journalId = Number((journalResult as { insertId?: number }).insertId);
  if (params.afterDraftCreated) {
    const resolvedSourceId = await params.afterDraftCreated(journalId);
    await tx.update(journalEntries).set({ sourceId: resolvedSourceId })
      .where(and(eq(journalEntries.journalId, journalId), eq(journalEntries.postingStatus, "DRAFT")));
  }
  await tx.insert(journalLines).values(params.lines.map(line => ({ ...line, journalId })));
  await tx.update(journalEntries).set({
    postingStatus: "POSTED",
    postedAt: new Date().toISOString().slice(0, 19).replace("T", " "),
  }).where(and(eq(journalEntries.journalId, journalId), eq(journalEntries.postingStatus, "DRAFT")));
  return { journalId, journalNumber };
}

async function reversePostedJournal(
  tx: DbTransaction,
  params: {
    branchId: number;
    journalId: number;
    journalDate: string;
    description: string;
    createdBy: number;
  },
) {
  const [original] = await tx.select().from(journalEntries).where(and(
    eq(journalEntries.journalId, params.journalId),
    eq(journalEntries.branchId, params.branchId),
  )).for("update").limit(1);
  if (!original) throw new TRPCError({ code: "NOT_FOUND", message: "Journal entry not found in the active branch." });
  if (original.postingStatus !== "POSTED") {
    throw new TRPCError({ code: "CONFLICT", message: "Only a posted journal can be reversed, and it can be reversed only once." });
  }
  const period = await resolveOpenPeriod(tx, params.branchId, params.journalDate, "reversal date");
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
  const reversal = await postBalancedJournal(tx, {
    branchId: params.branchId,
    fiscalYearId: period.fiscalYearId,
    periodId: period.periodId,
    journalDate: params.journalDate,
    sourceType: "JOURNAL_REVERSAL",
    sourceId: original.journalId,
    description: params.description,
    reversalOfJournalId: original.journalId,
    createdBy: params.createdBy,
    lines: originalLines.map(line => ({
      accountId: line.accountId,
      contactId: line.contactId,
      debit: line.credit,
      credit: line.debit,
      description: line.description,
    })),
  });
  await tx.update(journalEntries).set({ postingStatus: "REVERSED" })
    .where(and(eq(journalEntries.journalId, original.journalId), eq(journalEntries.postingStatus, "POSTED")));
  await tx.insert(auditLogs).values([
    {
      userId: params.createdBy,
      branchId: params.branchId,
      action: "REVERSED",
      moduleName: "accounting",
      recordType: "journal_entry",
      recordId: String(original.journalId),
      oldValues: { postingStatus: "POSTED" },
      newValues: { postingStatus: "REVERSED", reversalJournalId: reversal.journalId, reversalNumber: reversal.journalNumber },
    },
    {
      userId: params.createdBy,
      branchId: params.branchId,
      action: "POSTED",
      moduleName: "accounting",
      recordType: "journal_entry",
      recordId: String(reversal.journalId),
      newValues: {
        reversalOfJournalId: original.journalId,
        journalNumber: reversal.journalNumber,
        journalDate: params.journalDate,
        debitTotal: centsToMoney(creditTotal),
        creditTotal: centsToMoney(debitTotal),
      },
    },
  ]);
  return { reversalJournalId: reversal.journalId, journalNumber: reversal.journalNumber };
}

type DaybookLedgerEntryType = "RECEIPT" | "PAYMENT" | "INVESTMENT" | "DRAWING";

async function postDaybookLedgerEntry(
  tx: DbTransaction,
  params: {
    branchId: number;
    userId: number;
    entryType: DaybookLedgerEntryType;
    financialAccountId: number;
    offsetAccount: { accountId: number; accountCode: string; accountName: string };
    contactId: number | null;
    amountStr: string;
    entryDate: string;
    referenceNumber: string | null;
    description: string;
    entryPrefix: string;
    sourceType: string;
    auditAction: string;
  },
) {
  const amountCents = moneyToCents(params.amountStr);
  const isInflow = params.entryType === "RECEIPT" || params.entryType === "INVESTMENT";
  const [account] = await tx.select({
    accountId: financialAccounts.accountId,
    accountName: financialAccounts.accountName,
    glAccountId: financialAccounts.glAccountId,
    currentBalance: financialAccounts.currentBalance,
  }).from(financialAccounts)
    .innerJoin(chartOfAccounts, eq(financialAccounts.glAccountId, chartOfAccounts.accountId))
    .where(and(
      eq(financialAccounts.accountId, params.financialAccountId),
      eq(financialAccounts.branchId, params.branchId),
      eq(financialAccounts.status, 1),
      eq(chartOfAccounts.status, 1),
      eq(chartOfAccounts.accountType, "ASSET"),
      isNull(chartOfAccounts.deletedAt),
      or(isNull(chartOfAccounts.branchId), eq(chartOfAccounts.branchId, params.branchId)),
    )).for("update").limit(1);
  if (!account) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Select an active cash or bank account in this branch." });
  }
  if (params.offsetAccount.accountId === account.glAccountId) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Offset ledger account must differ from the cash or bank account's ledger account." });
  }
  const accountBalance = moneyToCents(account.currentBalance);
  if (!isInflow && amountCents > accountBalance) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `Insufficient balance in ${account.accountName}. Available: ${centsToMoney(accountBalance)}.`,
    });
  }
  if (params.contactId) {
    const [contact] = await tx.select({ contactId: contacts.contactId }).from(contacts).where(and(
      eq(contacts.contactId, params.contactId),
      eq(contacts.branchId, params.branchId),
      eq(contacts.status, 1),
      isNull(contacts.deletedAt),
    )).limit(1);
    if (!contact) throw new TRPCError({ code: "BAD_REQUEST", message: "Selected contact was not found in the active branch." });
  }

  const period = await resolveOpenPeriod(tx, params.branchId, params.entryDate, "entry date");
  const entryNumber = reference(params.entryPrefix);
  const amount = centsToMoney(amountCents);
  let entryId = 0;

  const journal = await postBalancedJournal(tx, {
    branchId: params.branchId,
    fiscalYearId: period.fiscalYearId,
    periodId: period.periodId,
    journalDate: params.entryDate,
    sourceType: params.sourceType,
    sourceId: null,
    description: params.description,
    createdBy: params.userId,
    afterDraftCreated: async journalId => {
      const [entryResult] = await tx.insert(daybookEntries).values({
        branchId: params.branchId,
        fiscalYearId: period.fiscalYearId,
        entryNumber,
        financialAccountId: account.accountId,
        entryType: params.entryType,
        amount,
        entryDate: `${params.entryDate} 00:00:00`,
        description: params.description,
        referenceNumber: params.referenceNumber,
        journalId,
        contactId: params.contactId,
        createdBy: params.userId,
        status: "POSTED",
      });
      entryId = Number((entryResult as { insertId?: number }).insertId);
      return entryId;
    },
    lines: isInflow
      ? [
        { accountId: account.glAccountId, contactId: params.contactId, debit: amount, credit: "0.00", description: `${params.entryPrefix} ${entryNumber}` },
        { accountId: params.offsetAccount.accountId, contactId: params.contactId, debit: "0.00", credit: amount, description: `${params.entryPrefix} ${entryNumber}` },
      ]
      : [
        { accountId: params.offsetAccount.accountId, contactId: params.contactId, debit: amount, credit: "0.00", description: `${params.entryPrefix} ${entryNumber}` },
        { accountId: account.glAccountId, contactId: params.contactId, debit: "0.00", credit: amount, description: `${params.entryPrefix} ${entryNumber}` },
      ],
  });

  const nextBalance = isInflow ? accountBalance + amountCents : accountBalance - amountCents;
  await tx.update(financialAccounts).set({
    currentBalance: centsToMoney(nextBalance),
  }).where(eq(financialAccounts.accountId, account.accountId));

  await tx.insert(auditLogs).values({
    userId: params.userId,
    branchId: params.branchId,
    action: params.auditAction,
    moduleName: "daybook",
    recordType: "daybook_entry",
    recordId: String(entryId),
    newValues: {
      entryNumber,
      entryType: params.entryType,
      accountName: account.accountName,
      offsetAccount: `${params.offsetAccount.accountCode} ${params.offsetAccount.accountName}`,
      amount,
      entryDate: params.entryDate,
      journalNumber: journal.journalNumber,
    },
  });

  return {
    entryId,
    entryNumber,
    entryType: params.entryType,
    journalNumber: journal.journalNumber,
    amount,
    status: "POSTED" as const,
  };
}

async function cancelDaybookLedgerEntry(
  tx: DbTransaction,
  params: {
    branchId: number;
    userId: number;
    entryId: number;
    allowedTypes: DaybookLedgerEntryType[];
    notFoundMessage: string;
    cancelDate: string;
    reason: string;
  },
) {
  const [entry] = await tx.select().from(daybookEntries).where(and(
    eq(daybookEntries.entryId, params.entryId),
    eq(daybookEntries.branchId, params.branchId),
    inArray(daybookEntries.entryType, params.allowedTypes),
  )).for("update").limit(1);
  if (!entry) throw new TRPCError({ code: "NOT_FOUND", message: params.notFoundMessage });
  if (entry.status !== "POSTED") {
    throw new TRPCError({ code: "CONFLICT", message: "Only posted day-book entries can be cancelled." });
  }

  const [account] = await tx.select({
    accountId: financialAccounts.accountId,
    accountName: financialAccounts.accountName,
    currentBalance: financialAccounts.currentBalance,
  }).from(financialAccounts)
    .where(and(eq(financialAccounts.accountId, entry.financialAccountId), eq(financialAccounts.branchId, params.branchId)))
    .for("update")
    .limit(1);
  if (!account) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "The financial account for this entry is unavailable." });

  const amountCents = moneyToCents(entry.amount);
  const currentBalance = moneyToCents(account.currentBalance);
  const wasInflow = entry.entryType === "INVESTMENT" || entry.entryType === "RECEIPT";
  if (wasInflow && amountCents > currentBalance) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `Insufficient balance in ${account.accountName} to reverse this entry. Available: ${centsToMoney(currentBalance)}.`,
    });
  }

  const reversal = await reversePostedJournal(tx, {
    branchId: params.branchId,
    journalId: entry.journalId,
    journalDate: params.cancelDate,
    description: `Cancel ${entry.entryNumber}: ${params.reason}`.slice(0, 255),
    createdBy: params.userId,
  });
  const restoredBalance = wasInflow ? currentBalance - amountCents : currentBalance + amountCents;
  await tx.update(financialAccounts).set({
    currentBalance: centsToMoney(restoredBalance),
  }).where(eq(financialAccounts.accountId, account.accountId));
  await tx.update(daybookEntries).set({ status: "CANCELLED" })
    .where(eq(daybookEntries.entryId, entry.entryId));
  await tx.insert(auditLogs).values({
    userId: params.userId,
    branchId: params.branchId,
    action: "CANCELLED",
    moduleName: "daybook",
    recordType: "daybook_entry",
    recordId: String(entry.entryId),
    oldValues: { status: "POSTED" },
    newValues: {
      entryNumber: entry.entryNumber,
      entryType: entry.entryType,
      status: "CANCELLED",
      reversalJournalNumber: reversal.journalNumber,
      reason: params.reason,
    },
  });
  return {
    entryId: entry.entryId,
    status: "CANCELLED" as const,
    reversalJournalNumber: reversal.journalNumber,
  };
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

type DbInstance = Awaited<ReturnType<typeof requiredDb>>;

async function fetchBranchInventory(
  db: DbInstance,
  branchId: number,
  opts: { search?: string; limit: number; offset: number },
) {
  const whereClause = and(
    eq(products.status, 1),
    isNull(products.deletedAt),
    opts.search ? sql`(${products.productName} like ${`%${opts.search}%`} or ${products.sku} like ${`%${opts.search}%`})` : sql`true`,
  );
  const [rows, countRows] = await Promise.all([
    db.select({
      productId: products.productId,
      sku: products.sku,
      productName: products.productName,
      barcode: products.barcode,
      sellingPrice: products.sellingPrice,
      purchasePrice: products.purchasePrice,
      minimumStock: products.minimumStock,
      categoryName: inventoryCategories.categoryName,
      unitId: products.unitId,
      unitName: units.unitName,
      unitSymbol: units.unitSymbol,
      quantityOnHand: sql<string>`coalesce(sum(${stockBalances.quantityOnHand}), 0)`,
    }).from(products)
      .innerJoin(inventoryCategories, eq(products.categoryId, inventoryCategories.categoryId))
      .innerJoin(units, eq(products.unitId, units.unitId))
      .innerJoin(stockBalances, and(
        eq(stockBalances.productId, products.productId),
        eq(stockBalances.branchId, branchId),
      ))
      .where(whereClause)
      .groupBy(products.productId, inventoryCategories.categoryName, units.unitName, units.unitSymbol)
      .orderBy(asc(products.productName), asc(products.productId))
      .limit(opts.limit)
      .offset(opts.offset),
    db.select({ total: sql<number>`count(distinct ${products.productId})` })
      .from(products)
      .innerJoin(stockBalances, and(
        eq(stockBalances.productId, products.productId),
        eq(stockBalances.branchId, branchId),
      ))
      .where(whereClause),
  ]);
  return {
    items: rows.map(row => ({ ...row, quantityOnHand: Number(row.quantityOnHand) })),
    total: Number(countRows[0]?.total ?? 0),
  };
}

async function fetchBranchVariants(
  db: DbInstance,
  branchId: number,
  opts: { productId?: number; search?: string; limit: number; offset: number },
) {
  const whereClause = and(
    eq(products.status, 1),
    isNull(products.deletedAt),
    isNull(productVariants.deletedAt),
    opts.productId ? eq(productVariants.productId, opts.productId) : sql`true`,
    opts.search
      ? sql`(${products.productName} like ${`%${opts.search}%`} or ${productVariants.variantName} like ${`%${opts.search}%`} or ${productVariants.variantSku} like ${`%${opts.search}%`})`
      : sql`true`,
  );
  const [rows, countRows] = await Promise.all([
    db.select({
      variantId: productVariants.variantId,
      productId: productVariants.productId,
      productName: products.productName,
      productSku: products.sku,
      unitSymbol: units.unitSymbol,
      variantName: productVariants.variantName,
      sizeLabel: productVariants.sizeLabel,
      colorLabel: productVariants.colorLabel,
      variantSku: productVariants.variantSku,
      barcode: productVariants.barcode,
      purchasePrice: productVariants.purchasePrice,
      sellingPrice: productVariants.sellingPrice,
      status: productVariants.status,
      quantityOnHand: sql<string>`coalesce(sum(${stockBalances.quantityOnHand}), 0)`,
    }).from(productVariants)
      .innerJoin(products, eq(productVariants.productId, products.productId))
      .innerJoin(units, eq(products.unitId, units.unitId))
      .leftJoin(stockBalances, and(
        eq(stockBalances.variantId, productVariants.variantId),
        eq(stockBalances.branchId, branchId),
      ))
      .where(whereClause)
      .groupBy(productVariants.variantId, products.productName, products.sku, units.unitSymbol)
      .orderBy(asc(products.productName), asc(productVariants.variantName), asc(productVariants.variantId))
      .limit(opts.limit)
      .offset(opts.offset),
    db.select({ total: sql<number>`count(distinct ${productVariants.variantId})` })
      .from(productVariants)
      .innerJoin(products, eq(productVariants.productId, products.productId))
      .where(whereClause),
  ]);
  return {
    items: rows.map(row => ({ ...row, quantityOnHand: Number(row.quantityOnHand) })),
    total: Number(countRows[0]?.total ?? 0),
  };
}

async function fetchBranchContacts(
  db: DbInstance,
  branchId: number,
  opts: { search?: string; limit: number; offset: number },
) {
  const whereClause = and(
    eq(contacts.status, 1),
    eq(contacts.branchId, branchId),
    isNull(contacts.deletedAt),
    opts.search ? sql`(${contacts.contactName} like ${`%${opts.search}%`} or ${contacts.contactCode} like ${`%${opts.search}%`})` : sql`true`,
  );
  const [items, countRows] = await Promise.all([
    db.select({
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
      .where(whereClause)
      .orderBy(desc(contacts.createdAt), desc(contacts.contactId))
      .limit(opts.limit)
      .offset(opts.offset),
    db.select({ total: sql<number>`count(*)` }).from(contacts).where(whereClause),
  ]);
  return { items, total: Number(countRows[0]?.total ?? 0) };
}

async function fetchBranchSales(
  db: DbInstance,
  branchId: number,
  opts: { search?: string; limit: number; offset: number },
) {
  const whereClause = and(
    eq(sales.branchId, branchId),
    opts.search
      ? sql`(${sales.invoiceNumber} like ${`%${opts.search}%`} or ${contacts.contactName} like ${`%${opts.search}%`})`
      : sql`true`,
  );
  const [items, countRows] = await Promise.all([
    db.select({
      saleId: sales.saleId,
      customerId: sales.customerId,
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
      .where(whereClause)
      .orderBy(desc(sales.saleDate), desc(sales.saleId))
      .limit(opts.limit)
      .offset(opts.offset),
    db.select({ total: sql<number>`count(*)` })
      .from(sales)
      .leftJoin(customerProfiles, eq(sales.customerId, customerProfiles.customerId))
      .leftJoin(contacts, eq(customerProfiles.contactId, contacts.contactId))
      .where(whereClause),
  ]);
  return { items, total: Number(countRows[0]?.total ?? 0) };
}

async function fetchBranchPurchases(
  db: DbInstance,
  branchId: number,
  opts: { search?: string; limit: number; offset: number },
) {
  const whereClause = and(
    eq(purchaseInvoices.branchId, branchId),
    opts.search
      ? sql`(${purchaseInvoices.purchaseInvoiceNumber} like ${`%${opts.search}%`} or ${contacts.contactName} like ${`%${opts.search}%`})`
      : sql`true`,
  );
  const [items, countRows] = await Promise.all([
    db.select({
      purchaseId: purchaseInvoices.purchaseId,
      supplierId: purchaseInvoices.supplierId,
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
      .where(whereClause)
      .orderBy(desc(purchaseInvoices.purchaseDate), desc(purchaseInvoices.purchaseId))
      .limit(opts.limit)
      .offset(opts.offset),
    db.select({ total: sql<number>`count(*)` })
      .from(purchaseInvoices)
      .innerJoin(supplierProfiles, eq(purchaseInvoices.supplierId, supplierProfiles.supplierId))
      .innerJoin(contacts, eq(supplierProfiles.contactId, contacts.contactId))
      .where(whereClause),
  ]);
  return { items, total: Number(countRows[0]?.total ?? 0) };
}

async function fetchBranchExpenses(
  db: DbInstance,
  branchId: number,
  opts: { search?: string; limit: number; offset: number },
) {
  const whereClause = and(
    eq(expenses.branchId, branchId),
    isNull(expenses.deletedAt),
    opts.search
      ? sql`(${expenses.expenseNumber} like ${`%${opts.search}%`} or ${expenses.description} like ${`%${opts.search}%`} or ${contacts.contactName} like ${`%${opts.search}%`})`
      : sql`true`,
  );
  const [rows, countRows] = await Promise.all([
    db.select({
      expenseId: expenses.expenseId,
      expenseNumber: expenses.expenseNumber,
      expenseDate: expenses.expenseDate,
      description: expenses.description,
      referenceNumber: expenses.referenceNumber,
      totalAmount: expenses.totalAmount,
      approvalStatus: expenses.approvalStatus,
      expenseStatus: expenses.expenseStatus,
      paymentMethod: expenses.paymentMethod,
      approvedAt: expenses.approvedAt,
      journalId: expenses.journalId,
      journalNumber: journalEntries.journalNumber,
      categoryName: expenseCategories.categoryName,
      payeeContactId: expenses.payeeContactId,
      payeeName: contacts.contactName,
    }).from(expenses)
      .innerJoin(expenseCategories, eq(expenses.categoryId, expenseCategories.categoryId))
      .leftJoin(contacts, eq(expenses.payeeContactId, contacts.contactId))
      .leftJoin(journalEntries, eq(expenses.journalId, journalEntries.journalId))
      .where(whereClause)
      .orderBy(desc(expenses.expenseDate), desc(expenses.expenseId))
      .limit(opts.limit)
      .offset(opts.offset),
    db.select({ total: sql<number>`count(*)` })
      .from(expenses)
      .leftJoin(contacts, eq(expenses.payeeContactId, contacts.contactId))
      .where(whereClause),
  ]);
  const total = Number(countRows[0]?.total ?? 0);
  if (!rows.length) return { items: [], total };

  const expenseIds = rows.map(row => row.expenseId);
  const paidRows = await db.select({
    expenseId: expensePayments.expenseId,
    paidTotal: sql<string>`coalesce(sum(${expensePayments.amount}), 0)`,
  }).from(expensePayments)
    .where(and(inArray(expensePayments.expenseId, expenseIds), eq(expensePayments.status, "COMPLETED")))
    .groupBy(expensePayments.expenseId);
  const paidByExpense = new Map(paidRows.map(row => [row.expenseId, moneyToCents(row.paidTotal)]));

  return {
    total,
    items: rows.map(row => {
      const totalCents = moneyToCents(row.totalAmount);
      const paidCents = paidByExpense.get(row.expenseId) ?? 0n;
      const dueCents = row.approvalStatus === "APPROVED" && totalCents > paidCents
        ? totalCents - paidCents
        : 0n;
      return {
        ...row,
        paidAmount: centsToMoney(paidCents),
        dueAmount: centsToMoney(dueCents),
      };
    }),
  };
}

async function fetchBranchDaybookReport(
  db: DbInstance,
  branchId: number,
  opts: { search?: string; limit: number; offset: number },
) {
  const whereClause = and(
    eq(daybookReport.branchId, branchId),
    opts.search
      ? sql`(${daybookReport.referenceNumber} like ${`%${opts.search}%`} or ${daybookReport.accountName} like ${`%${opts.search}%`} or coalesce(${daybookReport.description}, '') like ${`%${opts.search}%`})`
      : sql`true`,
  );
  const [items, countRows] = await Promise.all([
    db.select().from(daybookReport).where(whereClause)
      .orderBy(desc(daybookReport.transactionDate), desc(daybookReport.journalId))
      .limit(opts.limit)
      .offset(opts.offset),
    db.select({ total: sql<number>`count(*)` }).from(daybookReport).where(whereClause),
  ]);
  return { items, total: Number(countRows[0]?.total ?? 0) };
}

async function fetchBranchTransfers(
  db: DbInstance,
  branchId: number,
  opts: { search?: string; limit: number; offset: number },
) {
  const whereClause = and(
    eq(accountTransfers.branchId, branchId),
    opts.search
      ? sql`(coalesce(${accountTransfers.referenceNumber}, '') like ${`%${opts.search}%`} or coalesce(${accountTransfers.description}, '') like ${`%${opts.search}%`})`
      : sql`true`,
  );
  const [rows, accountRows, countRows] = await Promise.all([
    db.select({
      transferId: accountTransfers.transferId,
      fromAccountId: accountTransfers.fromAccountId,
      toAccountId: accountTransfers.toAccountId,
      amount: accountTransfers.amount,
      transferDate: accountTransfers.transferDate,
      referenceNumber: accountTransfers.referenceNumber,
      description: accountTransfers.description,
      status: accountTransfers.status,
      journalId: accountTransfers.journalId,
      journalNumber: journalEntries.journalNumber,
    }).from(accountTransfers)
      .leftJoin(journalEntries, eq(accountTransfers.journalId, journalEntries.journalId))
      .where(whereClause)
      .orderBy(desc(accountTransfers.transferDate), desc(accountTransfers.transferId))
      .limit(opts.limit)
      .offset(opts.offset),
    db.select({
      accountId: financialAccounts.accountId,
      accountName: financialAccounts.accountName,
    }).from(financialAccounts)
      .where(eq(financialAccounts.branchId, branchId)),
    db.select({ total: sql<number>`count(*)` }).from(accountTransfers).where(whereClause),
  ]);
  const nameById = new Map(accountRows.map(account => [account.accountId, account.accountName]));
  return {
    total: Number(countRows[0]?.total ?? 0),
    items: rows.map(row => ({
      ...row,
      fromAccountName: nameById.get(row.fromAccountId) ?? `#${row.fromAccountId}`,
      toAccountName: nameById.get(row.toAccountId) ?? `#${row.toAccountId}`,
    })),
  };
}

async function fetchBranchDaybookEntries(
  db: DbInstance,
  branchId: number,
  entryTypes: DaybookLedgerEntryType[],
  opts: { search?: string; limit: number; offset: number },
) {
  const whereClause = and(
    eq(daybookEntries.branchId, branchId),
    inArray(daybookEntries.entryType, entryTypes),
    opts.search
      ? sql`(${daybookEntries.entryNumber} like ${`%${opts.search}%`} or coalesce(${daybookEntries.description}, '') like ${`%${opts.search}%`})`
      : sql`true`,
  );
  const [items, countRows] = await Promise.all([
    db.select({
      entryId: daybookEntries.entryId,
      entryNumber: daybookEntries.entryNumber,
      entryType: daybookEntries.entryType,
      amount: daybookEntries.amount,
      entryDate: daybookEntries.entryDate,
      description: daybookEntries.description,
      referenceNumber: daybookEntries.referenceNumber,
      status: daybookEntries.status,
      financialAccountId: daybookEntries.financialAccountId,
      accountName: financialAccounts.accountName,
      journalId: daybookEntries.journalId,
      journalNumber: journalEntries.journalNumber,
      contactName: contacts.contactName,
    }).from(daybookEntries)
      .innerJoin(financialAccounts, eq(daybookEntries.financialAccountId, financialAccounts.accountId))
      .innerJoin(journalEntries, eq(daybookEntries.journalId, journalEntries.journalId))
      .leftJoin(contacts, eq(daybookEntries.contactId, contacts.contactId))
      .where(whereClause)
      .orderBy(desc(daybookEntries.entryDate), desc(daybookEntries.entryId))
      .limit(opts.limit)
      .offset(opts.offset),
    db.select({ total: sql<number>`count(*)` }).from(daybookEntries).where(whereClause),
  ]);
  return { items, total: Number(countRows[0]?.total ?? 0) };
}

async function fetchBranchRegisterSessions(
  db: DbInstance,
  branchId: number,
  opts: { limit: number; offset: number },
) {
  const whereClause = eq(cashRegisterSessions.branchId, branchId);
  const [items, countRows] = await Promise.all([
    db.select({
      registerId: cashRegisterSessions.registerId,
      financialAccountId: cashRegisterSessions.financialAccountId,
      accountName: financialAccounts.accountName,
      accountType: financialAccounts.accountType,
      accountCurrentBalance: financialAccounts.currentBalance,
      userId: cashRegisterSessions.userId,
      userName: users.name,
      userEmail: users.email,
      openingBalance: cashRegisterSessions.openingBalance,
      closingBalance: cashRegisterSessions.closingBalance,
      openedAt: cashRegisterSessions.openedAt,
      closedAt: cashRegisterSessions.closedAt,
      status: cashRegisterSessions.status,
    }).from(cashRegisterSessions)
      .innerJoin(financialAccounts, eq(cashRegisterSessions.financialAccountId, financialAccounts.accountId))
      .innerJoin(users, eq(cashRegisterSessions.userId, users.id))
      .where(whereClause)
      .orderBy(desc(cashRegisterSessions.openedAt), desc(cashRegisterSessions.registerId))
      .limit(opts.limit)
      .offset(opts.offset),
    db.select({ total: sql<number>`count(*)` }).from(cashRegisterSessions).where(whereClause),
  ]);
  return { items, total: Number(countRows[0]?.total ?? 0) };
}

async function fetchBranchJournals(
  db: DbInstance,
  branchId: number,
  opts: { search?: string; limit: number; offset: number },
) {
  const whereClause = and(
    eq(journalEntries.branchId, branchId),
    opts.search
      ? sql`(${journalEntries.journalNumber} like ${`%${opts.search}%`} or coalesce(${journalEntries.description}, '') like ${`%${opts.search}%`} or coalesce(${journalEntries.sourceType}, '') like ${`%${opts.search}%`})`
      : sql`true`,
  );
  const [items, countRows] = await Promise.all([
    db.select({
      journalId: journalEntries.journalId,
      journalNumber: journalEntries.journalNumber,
      journalDate: journalEntries.journalDate,
      sourceType: journalEntries.sourceType,
      description: journalEntries.description,
      postingStatus: journalEntries.postingStatus,
      debitTotal: sql<string>`coalesce(sum(${journalLines.debit}), 0)`,
      creditTotal: sql<string>`coalesce(sum(${journalLines.credit}), 0)`,
    }).from(journalEntries).leftJoin(journalLines, eq(journalLines.journalId, journalEntries.journalId))
      .where(whereClause)
      .groupBy(journalEntries.journalId)
      .orderBy(desc(journalEntries.journalDate), desc(journalEntries.journalId))
      .limit(opts.limit)
      .offset(opts.offset),
    db.select({ total: sql<number>`count(*)` }).from(journalEntries).where(whereClause),
  ]);
  return { items, total: Number(countRows[0]?.total ?? 0) };
}

async function fetchBranchTrialBalance(
  db: DbInstance,
  branchId: number,
  opts: { search?: string; limit: number; offset: number },
) {
  const whereClause = and(
    eq(chartOfAccounts.branchId, branchId),
    opts.search
      ? sql`(${chartOfAccounts.accountCode} like ${`%${opts.search}%`} or ${chartOfAccounts.accountName} like ${`%${opts.search}%`})`
      : sql`true`,
  );
  const [items, countRows] = await Promise.all([
    db.select({
      accountId: chartOfAccounts.accountId,
      accountCode: chartOfAccounts.accountCode,
      accountName: chartOfAccounts.accountName,
      debit: sql<string>`coalesce(sum(case when ${journalEntries.postingStatus} in ('POSTED', 'REVERSED') then ${journalLines.debit} else 0 end), 0)`,
      credit: sql<string>`coalesce(sum(case when ${journalEntries.postingStatus} in ('POSTED', 'REVERSED') then ${journalLines.credit} else 0 end), 0)`,
    }).from(chartOfAccounts)
      .leftJoin(journalLines, eq(journalLines.accountId, chartOfAccounts.accountId))
      .leftJoin(journalEntries, and(eq(journalLines.journalId, journalEntries.journalId), inArray(journalEntries.postingStatus, ["POSTED", "REVERSED"])))
      .where(whereClause)
      .groupBy(chartOfAccounts.accountId)
      .orderBy(asc(chartOfAccounts.accountCode))
      .limit(opts.limit)
      .offset(opts.offset),
    db.select({ total: sql<number>`count(*)` }).from(chartOfAccounts).where(whereClause),
  ]);
  return { items, total: Number(countRows[0]?.total ?? 0) };
}

async function fetchBranchPosSessions(
  db: DbInstance,
  branchId: number,
  opts: { limit: number; offset: number },
) {
  const whereClause = eq(posSessions.branchId, branchId);
  const [sessionRows, countRows] = await Promise.all([
    db.select({
      sessionId: posSessions.sessionId,
      warehouseId: posSessions.warehouseId,
      warehouseName: warehouses.warehouseName,
      userId: posSessions.userId,
      userName: users.name,
      userEmail: users.email,
      openingCash: posSessions.openingCash,
      closingCash: posSessions.closingCash,
      expectedCash: posSessions.expectedCash,
      actualCash: posSessions.actualCash,
      cashDifference: posSessions.cashDifference,
      openedAt: posSessions.openedAt,
      closedAt: posSessions.closedAt,
      sessionStatus: posSessions.sessionStatus,
    }).from(posSessions)
      .leftJoin(warehouses, eq(posSessions.warehouseId, warehouses.warehouseId))
      .innerJoin(users, eq(posSessions.userId, users.id))
      .where(whereClause)
      .orderBy(desc(posSessions.openedAt), desc(posSessions.sessionId))
      .limit(opts.limit)
      .offset(opts.offset),
    db.select({ total: sql<number>`count(*)` }).from(posSessions).where(whereClause),
  ]);
  const total = Number(countRows[0]?.total ?? 0);
  if (!sessionRows.length) return { items: [], total };

  const sessionIds = sessionRows.map(s => s.sessionId);
  const txCounts = await db.select({
    sessionId: posSessionTransactions.sessionId,
    saleCount: sql<number>`coalesce(sum(case when ${posSessionTransactions.transactionType} = 'SALE' then 1 else 0 end), 0)`,
    salesTotal: sql<string>`coalesce(sum(case when ${posSessionTransactions.transactionType} = 'SALE' then ${posSessionTransactions.amount} else 0 end), 0)`,
  }).from(posSessionTransactions)
    .where(inArray(posSessionTransactions.sessionId, sessionIds))
    .groupBy(posSessionTransactions.sessionId);
  const countMap = new Map(txCounts.map(row => [row.sessionId, row]));

  return {
    total,
    items: sessionRows.map(row => ({
      ...row,
      saleCount: Number(countMap.get(row.sessionId)?.saleCount ?? 0),
      salesTotal: countMap.get(row.sessionId)?.salesTotal ?? "0.00",
    })),
  };
}

async function fetchAdminUsers(
  db: DbInstance,
  opts: { search?: string; limit?: number; offset?: number },
) {
  const whereClause = opts.search
    ? sql`(coalesce(${users.name}, '') like ${`%${opts.search}%`} or coalesce(${users.email}, '') like ${`%${opts.search}%`})`
    : sql`true`;
  const baseQuery = db.select({
    id: users.id,
    name: users.name,
    email: users.email,
    emailVerifiedAt: users.emailVerifiedAt,
    loginMethod: users.loginMethod,
    role: users.role,
    isActive: users.isActive,
    createdAt: users.createdAt,
    lastSignedIn: users.lastSignedIn,
  }).from(users).where(whereClause).orderBy(asc(users.name), asc(users.email), asc(users.id));

  const [userRows, countRows] = await Promise.all([
    opts.limit !== undefined
      ? baseQuery.limit(opts.limit).offset(opts.offset ?? 0)
      : baseQuery,
    db.select({ total: sql<number>`count(*)` }).from(users).where(whereClause),
  ]);
  const total = Number(countRows[0]?.total ?? 0);
  if (!userRows.length) return { items: [], total };

  const userIds = userRows.map(u => u.id);
  const [assignmentRows, overrideRows] = await Promise.all([
    db.select({
      userRoleId: userRoles.userRoleId,
      userId: userRoles.userId,
      roleId: roles.roleId,
      roleName: roles.roleName,
      branchId: userRoles.branchId,
      branchName: branches.branchName,
    }).from(userRoles)
      .innerJoin(roles, eq(userRoles.roleId, roles.roleId))
      .leftJoin(branches, eq(userRoles.branchId, branches.branchId))
      .where(inArray(userRoles.userId, userIds))
      .orderBy(asc(userRoles.userId), asc(roles.roleName)),
    db.select({
      userPermissionId: userPermissions.userPermissionId,
      userId: userPermissions.userId,
      permissionId: permissions.permissionId,
      permissionName: permissions.permissionName,
      moduleName: permissions.moduleName,
      actionName: permissions.actionName,
      branchId: userPermissions.branchId,
      branchName: branches.branchName,
      isAllowed: userPermissions.isAllowed,
    }).from(userPermissions)
      .innerJoin(permissions, eq(userPermissions.permissionId, permissions.permissionId))
      .leftJoin(branches, eq(userPermissions.branchId, branches.branchId))
      .where(inArray(userPermissions.userId, userIds))
      .orderBy(asc(userPermissions.userId), asc(permissions.moduleName), asc(permissions.actionName)),
  ]);
  const assignmentsByUser = new Map<number, typeof assignmentRows>();
  for (const assignment of assignmentRows) {
    const assignments = assignmentsByUser.get(assignment.userId) ?? [];
    assignments.push(assignment);
    assignmentsByUser.set(assignment.userId, assignments);
  }
  const overridesByUser = new Map<number, typeof overrideRows>();
  for (const override of overrideRows) {
    const list = overridesByUser.get(override.userId) ?? [];
    list.push(override);
    overridesByUser.set(override.userId, list);
  }
  return {
    total,
    items: userRows.map(user => ({
      ...user,
      assignments: assignmentsByUser.get(user.id) ?? [],
      permissionOverrides: overridesByUser.get(user.id) ?? [],
    })),
  };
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
      const { items } = await fetchBranchInventory(db, branch.branchId, { search: input?.search, limit: 500, offset: 0 });
      return items;
    }),
    page: erpProcedure("inventory", "view").input(pageQueryInput).query(async ({ input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const { page, pageSize, offset } = normalizePageParams(input);
      const { items, total } = await fetchBranchInventory(db, branch.branchId, { search: input?.search, limit: pageSize, offset });
      return buildPaginatedResult(items, total, page, pageSize);
    }),
    variants: erpProcedure("inventory", "view").input(z.object({ productId: z.number().int().positive().optional() }).optional()).query(async ({ input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const { items } = await fetchBranchVariants(db, branch.branchId, { productId: input?.productId, limit: 500, offset: 0 });
      return items;
    }),
    variantsPage: erpProcedure("inventory", "view").input(variantPageQueryInput).query(async ({ input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const { page, pageSize, offset } = normalizePageParams(input);
      const { items, total } = await fetchBranchVariants(db, branch.branchId, { productId: input?.productId, search: input?.search, limit: pageSize, offset });
      return buildPaginatedResult(items, total, page, pageSize);
    }),
    createVariant: erpProcedure("inventory", "create").input(variantCreateInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const warehouse = await getDefaultWarehouse(db, branch.branchId);
      const computedName = (input.variantName?.trim()
        || [input.sizeLabel?.trim(), input.colorLabel?.trim()].filter(Boolean).join(" / ")).slice(0, 150);

      try {
        return await db.transaction(async tx => {
          const [product] = await tx.select({ productId: products.productId, productName: products.productName })
            .from(products)
            .innerJoin(stockBalances, and(
              eq(stockBalances.productId, products.productId),
              eq(stockBalances.branchId, branch.branchId),
            ))
            .where(and(eq(products.productId, input.productId), eq(products.status, 1), isNull(products.deletedAt)))
            .limit(1);
          if (!product) throw new TRPCError({ code: "BAD_REQUEST", message: "Selected product is unavailable in this branch." });

          const [result] = await tx.insert(productVariants).values({
            productId: product.productId,
            variantName: computedName,
            sizeLabel: input.sizeLabel?.trim() || null,
            colorLabel: input.colorLabel?.trim() || null,
            variantSku: input.variantSku,
            barcode: input.barcode?.trim() || null,
            purchasePrice: decimal(input.purchasePrice),
            sellingPrice: decimal(input.sellingPrice),
            status: 1,
          });
          const variantId = Number((result as { insertId?: number }).insertId);
          await tx.insert(stockBalances).values({
            branchId: branch.branchId,
            warehouseId: warehouse.warehouseId,
            productId: product.productId,
            variantId,
            quantityOnHand: "0.000",
          });
          await tx.insert(auditLogs).values({
            userId: ctx.user.id,
            branchId: branch.branchId,
            action: "CREATED",
            moduleName: "inventory",
            recordType: "product_variant",
            recordId: String(variantId),
            newValues: {
              productId: product.productId,
              productName: product.productName,
              variantName: computedName,
              sizeLabel: input.sizeLabel?.trim() || null,
              colorLabel: input.colorLabel?.trim() || null,
              variantSku: input.variantSku,
              purchasePrice: decimal(input.purchasePrice),
              sellingPrice: decimal(input.sellingPrice),
            },
          });
          const [created] = await tx.select().from(productVariants).where(eq(productVariants.variantId, variantId)).limit(1);
          return created;
        });
      } catch (error) {
        if (isDuplicateEntryError(error)) {
          throw new TRPCError({ code: "CONFLICT", message: "A variant with this SKU or barcode already exists." });
        }
        throw error;
      }
    }),
    updateVariant: erpProcedure("inventory", "create").input(variantUpdateInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      return db.transaction(async tx => {
        const [existing] = await tx.select().from(productVariants)
          .where(and(eq(productVariants.variantId, input.variantId), isNull(productVariants.deletedAt)))
          .for("update")
          .limit(1);
        if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "Product variant was not found." });

        const nextSize = input.sizeLabel !== undefined ? (input.sizeLabel.trim() || null) : existing.sizeLabel;
        const nextColor = input.colorLabel !== undefined ? (input.colorLabel.trim() || null) : existing.colorLabel;
        const nextName = input.variantName?.trim()
          || (input.sizeLabel !== undefined || input.colorLabel !== undefined
            ? ([nextSize, nextColor].filter(Boolean).join(" / ") || existing.variantName)
            : existing.variantName);

        await tx.update(productVariants).set({
          variantName: nextName.slice(0, 150),
          sizeLabel: nextSize,
          colorLabel: nextColor,
          purchasePrice: input.purchasePrice !== undefined ? decimal(input.purchasePrice) : existing.purchasePrice,
          sellingPrice: input.sellingPrice !== undefined ? decimal(input.sellingPrice) : existing.sellingPrice,
          status: input.status !== undefined ? (input.status ? 1 : 0) : existing.status,
        }).where(eq(productVariants.variantId, existing.variantId));

        await tx.insert(auditLogs).values({
          userId: ctx.user.id,
          branchId: branch.branchId,
          action: "UPDATED",
          moduleName: "inventory",
          recordType: "product_variant",
          recordId: String(existing.variantId),
          oldValues: {
            variantName: existing.variantName,
            sizeLabel: existing.sizeLabel,
            colorLabel: existing.colorLabel,
            purchasePrice: existing.purchasePrice,
            sellingPrice: existing.sellingPrice,
            status: existing.status,
          },
          newValues: {
            variantName: nextName,
            sizeLabel: nextSize,
            colorLabel: nextColor,
            purchasePrice: input.purchasePrice !== undefined ? decimal(input.purchasePrice) : existing.purchasePrice,
            sellingPrice: input.sellingPrice !== undefined ? decimal(input.sellingPrice) : existing.sellingPrice,
            status: input.status !== undefined ? (input.status ? 1 : 0) : existing.status,
          },
        });
        const [updated] = await tx.select().from(productVariants).where(eq(productVariants.variantId, existing.variantId)).limit(1);
        return updated;
      });
    }),
    unitConversions: erpProcedure("inventory", "view").query(async () => {
      const db = await requiredDb();
      const rows = await db.select({
        conversionId: unitConversions.conversionId,
        productId: unitConversions.productId,
        productName: products.productName,
        productSku: products.sku,
        fromUnitId: unitConversions.fromUnitId,
        toUnitId: unitConversions.toUnitId,
        conversionFactor: unitConversions.conversionFactor,
        status: unitConversions.status,
      }).from(unitConversions)
        .leftJoin(products, eq(unitConversions.productId, products.productId))
        .where(eq(unitConversions.status, 1))
        .orderBy(asc(unitConversions.productId), asc(unitConversions.conversionId));
      const unitRows = await db.select().from(units);
      const unitById = new Map(unitRows.map(u => [u.unitId, u]));
      return rows.map(row => ({
        ...row,
        fromUnitName: unitById.get(row.fromUnitId)?.unitName ?? "",
        fromUnitSymbol: unitById.get(row.fromUnitId)?.unitSymbol ?? "",
        toUnitName: unitById.get(row.toUnitId)?.unitName ?? "",
        toUnitSymbol: unitById.get(row.toUnitId)?.unitSymbol ?? "",
      }));
    }),
    createUnitConversion: erpProcedure("inventory", "create").input(unitConversionInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      return db.transaction(async tx => {
        const unitRows = await tx.select().from(units).where(and(
          inArray(units.unitId, [input.fromUnitId, input.toUnitId]),
          eq(units.status, 1),
        ));
        if (unitRows.length !== 2) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Both source and target units must be active." });
        }
        if (input.productId !== undefined) {
          const [product] = await tx.select({
            productId: products.productId,
            unitId: products.unitId,
            productName: products.productName,
          }).from(products)
            .where(and(eq(products.productId, input.productId), eq(products.status, 1), isNull(products.deletedAt)))
            .limit(1);
          if (!product) throw new TRPCError({ code: "BAD_REQUEST", message: "Selected product was not found." });
          if (product.unitId !== input.toUnitId) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: `Product-specific conversions must convert into ${product.productName}'s base stock unit.`,
            });
          }
        }
        const productScope = input.productId !== undefined
          ? eq(unitConversions.productId, input.productId)
          : isNull(unitConversions.productId);
        const [duplicate] = await tx.select({ conversionId: unitConversions.conversionId })
          .from(unitConversions)
          .where(and(
            productScope,
            eq(unitConversions.fromUnitId, input.fromUnitId),
            eq(unitConversions.toUnitId, input.toUnitId),
            eq(unitConversions.status, 1),
          ))
          .limit(1);
        if (duplicate) {
          throw new TRPCError({ code: "CONFLICT", message: "An active conversion rule already exists for this scope and unit pair." });
        }

        const factor = milliToQuantity(quantityToMilli(input.conversionFactor));
        const [result] = await tx.insert(unitConversions).values({
          productId: input.productId ?? null,
          fromUnitId: input.fromUnitId,
          toUnitId: input.toUnitId,
          conversionFactor: factor,
          status: 1,
        });
        const conversionId = Number((result as { insertId?: number }).insertId);
        await tx.insert(auditLogs).values({
          userId: ctx.user.id,
          branchId: branch.branchId,
          action: "CREATED",
          moduleName: "inventory",
          recordType: "unit_conversion",
          recordId: String(conversionId),
          newValues: {
            productId: input.productId ?? null,
            fromUnitId: input.fromUnitId,
            toUnitId: input.toUnitId,
            conversionFactor: factor,
          },
        });
        return { conversionId, conversionFactor: factor };
      });
    }),
    deactivateUnitConversion: erpProcedure("inventory", "create").input(z.object({
      conversionId: z.number().int().positive(),
    })).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      return db.transaction(async tx => {
        const [existing] = await tx.select().from(unitConversions)
          .where(and(eq(unitConversions.conversionId, input.conversionId), eq(unitConversions.status, 1)))
          .for("update")
          .limit(1);
        if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "Active unit conversion was not found." });
        await tx.update(unitConversions).set({ status: 0 }).where(eq(unitConversions.conversionId, existing.conversionId));
        await tx.insert(auditLogs).values({
          userId: ctx.user.id,
          branchId: branch.branchId,
          action: "DEACTIVATED",
          moduleName: "inventory",
          recordType: "unit_conversion",
          recordId: String(existing.conversionId),
          oldValues: { status: 1 },
          newValues: { status: 0 },
        });
        return { success: true as const };
      });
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
        await tx.insert(auditLogs).values({
          userId: ctx.user.id,
          branchId: branch.branchId,
          action: "CREATED",
          moduleName: "inventory",
          recordType: "product",
          recordId: String(productId),
          newValues: {
            sku: input.sku,
            productName: input.productName,
            purchasePrice: decimal(input.purchasePrice),
            sellingPrice: decimal(input.sellingPrice),
          },
          ...extractAuditRequestMeta(ctx.req),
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
      const { items } = await fetchBranchContacts(db, branch.branchId, { search: input?.search, limit: 500, offset: 0 });
      return items;
    }),
    page: erpProcedure("contacts", "view").input(pageQueryInput).query(async ({ input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const { page, pageSize, offset } = normalizePageParams(input);
      const { items, total } = await fetchBranchContacts(db, branch.branchId, { search: input?.search, limit: pageSize, offset });
      return buildPaginatedResult(items, total, page, pageSize);
    }),
    create: erpProcedure("contacts", "create").input(contactInput).mutation(async ({ ctx, input }) => {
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
        await tx.insert(auditLogs).values({
          userId: ctx.user.id,
          branchId: branch.branchId,
          action: "CREATED",
          moduleName: "contacts",
          recordType: "contact",
          recordId: String(contactId),
          newValues: {
            contactType: input.contactType,
            contactName: input.contactName,
            creditLimit: decimal(input.creditLimit),
          },
          ...extractAuditRequestMeta(ctx.req),
        });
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
      const { items } = await fetchBranchSales(db, branch.branchId, { search: input?.search, limit: 500, offset: 0 });
      return items;
    }),
    page: erpProcedure("sales", "view").input(pageQueryInput).query(async ({ input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const { page, pageSize, offset } = normalizePageParams(input);
      const { items, total } = await fetchBranchSales(db, branch.branchId, { search: input?.search, limit: pageSize, offset });
      return buildPaginatedResult(items, total, page, pageSize);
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
    cancelOptions: erpProcedure("sales", "cancel").query(async () => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      return { periods: await getOpenAccountingPeriods(db, branch.branchId) };
    }),
    returnOptions: erpProcedure("sales", "return").query(async () => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      return { periods: await getOpenAccountingPeriods(db, branch.branchId) };
    }),
    refundOptions: erpProcedure("sales", "refund").query(async () => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const [{ accounts, methods }, periods] = await Promise.all([
        getActiveCashAccountsAndMethods(db, branch.branchId),
        getOpenAccountingPeriods(db, branch.branchId),
      ]);
      return { accounts, methods, periods };
    }),
    returnableItems: erpProcedure("sales", "return").input(z.object({
      saleId: z.number().int().positive(),
    })).query(async ({ input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const [sale] = await db.select({
        saleId: sales.saleId,
        saleStatus: sales.saleStatus,
      }).from(sales).where(and(
        eq(sales.saleId, input.saleId),
        eq(sales.branchId, branch.branchId),
        isNull(sales.deletedAt),
      )).limit(1);
      if (!sale) throw new TRPCError({ code: "NOT_FOUND", message: "Sales invoice was not found in the active branch." });
      if (sale.saleStatus !== "FINALIZED") return [];

      const items = await db.select({
        saleItemId: saleItems.saleItemId,
        productId: saleItems.productId,
        variantId: saleItems.variantId,
        variantName: productVariants.variantName,
        productName: products.productName,
        sku: products.sku,
        soldQuantity: saleItems.quantity,
        unitPrice: saleItems.unitPrice,
      }).from(saleItems)
        .innerJoin(products, eq(saleItems.productId, products.productId))
        .leftJoin(productVariants, eq(saleItems.variantId, productVariants.variantId))
        .where(eq(saleItems.saleId, sale.saleId))
        .orderBy(asc(saleItems.saleItemId));
      if (!items.length) return [];

      const returnedRows = await db.select({
        saleItemId: salesReturnItems.saleItemId,
        returnedQty: sql<string>`coalesce(sum(${salesReturnItems.quantity}), 0)`,
      }).from(salesReturnItems)
        .innerJoin(salesReturns, eq(salesReturnItems.returnId, salesReturns.returnId))
        .where(and(
          eq(salesReturns.saleId, sale.saleId),
          ne(salesReturns.returnStatus, "CANCELLED"),
        ))
        .groupBy(salesReturnItems.saleItemId);
      const returnedByItem = new Map(returnedRows.map(row => [row.saleItemId, quantityToMilli(row.returnedQty)]));

      return items.map(item => {
        const soldMilli = quantityToMilli(item.soldQuantity);
        const returnedMilli = returnedByItem.get(item.saleItemId) ?? 0n;
        const remainingMilli = soldMilli > returnedMilli ? soldMilli - returnedMilli : 0n;
        return {
          ...item,
          soldQuantity: milliToQuantity(soldMilli),
          returnedQuantity: milliToQuantity(returnedMilli),
          remainingQuantity: milliToQuantity(remainingMilli),
        };
      });
    }),
    returns: erpProcedure("sales", "view").query(async () => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const returnRows = await db.select({
        returnId: salesReturns.returnId,
        returnNumber: salesReturns.returnNumber,
        returnDate: salesReturns.returnDate,
        returnReason: salesReturns.returnReason,
        refundAmount: salesReturns.refundAmount,
        returnStatus: salesReturns.returnStatus,
        saleId: sales.saleId,
        invoiceNumber: sales.invoiceNumber,
        saleGrandTotal: sales.grandTotal,
        salePaidAmount: sales.paidAmount,
        customerId: salesReturns.customerId,
        customerName: contacts.contactName,
        creditNoteId: salesCreditNotes.creditNoteId,
        creditNoteNumber: salesCreditNotes.creditNoteNumber,
        creditNoteAmount: salesCreditNotes.creditAmount,
        creditNoteStatus: salesCreditNotes.status,
      }).from(salesReturns)
        .innerJoin(sales, eq(salesReturns.saleId, sales.saleId))
        .leftJoin(customerProfiles, eq(salesReturns.customerId, customerProfiles.customerId))
        .leftJoin(contacts, eq(customerProfiles.contactId, contacts.contactId))
        .leftJoin(salesCreditNotes, eq(salesCreditNotes.salesReturnId, salesReturns.returnId))
        .where(eq(salesReturns.branchId, branch.branchId))
        .orderBy(desc(salesReturns.returnDate), desc(salesReturns.returnId))
        .limit(500);
      if (!returnRows.length) return [];

      const returnIds = returnRows.map(row => row.returnId);
      const saleIds = [...new Set(returnRows.map(row => row.saleId))];
      const [refundByReturnRows, saleReturnTotalRows, saleRefundTotalRows] = await Promise.all([
        db.select({
          returnId: salesRefunds.returnId,
          total: sql<string>`coalesce(sum(${salesRefunds.refundAmount}), 0)`,
        }).from(salesRefunds)
          .where(and(inArray(salesRefunds.returnId, returnIds), eq(salesRefunds.status, "COMPLETED")))
          .groupBy(salesRefunds.returnId),
        db.select({
          saleId: salesReturns.saleId,
          total: sql<string>`coalesce(sum(${salesReturns.refundAmount}), 0)`,
        }).from(salesReturns)
          .where(and(inArray(salesReturns.saleId, saleIds), eq(salesReturns.returnStatus, "COMPLETED")))
          .groupBy(salesReturns.saleId),
        db.select({
          saleId: salesReturns.saleId,
          total: sql<string>`coalesce(sum(${salesRefunds.refundAmount}), 0)`,
        }).from(salesRefunds)
          .innerJoin(salesReturns, eq(salesRefunds.returnId, salesReturns.returnId))
          .where(and(inArray(salesReturns.saleId, saleIds), eq(salesRefunds.status, "COMPLETED")))
          .groupBy(salesReturns.saleId),
      ]);
      const refundedByReturn = new Map(refundByReturnRows.map(row => [row.returnId, moneyToCents(row.total)]));
      const totalReturnedBySale = new Map(saleReturnTotalRows.map(row => [row.saleId, moneyToCents(row.total)]));
      const totalRefundedBySale = new Map(saleRefundTotalRows.map(row => [row.saleId, moneyToCents(row.total)]));

      return returnRows.map(row => {
        const refundedCents = refundedByReturn.get(row.returnId) ?? 0n;
        let availableCents = 0n;
        if (row.returnStatus === "COMPLETED") {
          if (row.customerId !== null) {
            if (row.creditNoteId !== null && row.creditNoteStatus === "ISSUED" && row.creditNoteAmount !== null) {
              const cnRem = moneyToCents(row.creditNoteAmount) - refundedCents;
              availableCents = cnRem > 0n ? cnRem : 0n;
            }
          } else {
            const grandTotal = moneyToCents(row.saleGrandTotal);
            const paidAmount = moneyToCents(row.salePaidAmount);
            const unpaidPortion = grandTotal > paidAmount ? grandTotal - paidAmount : 0n;
            const totalReturned = totalReturnedBySale.get(row.saleId) ?? 0n;
            const totalRefunded = totalRefundedBySale.get(row.saleId) ?? 0n;
            const saleOverpaid = totalReturned > unpaidPortion ? totalReturned - unpaidPortion : 0n;
            const saleRemaining = saleOverpaid > totalRefunded ? saleOverpaid - totalRefunded : 0n;
            const returnRemaining = moneyToCents(row.refundAmount) - refundedCents;
            const candidate = saleRemaining < returnRemaining ? saleRemaining : returnRemaining;
            availableCents = candidate > 0n ? candidate : 0n;
          }
        }
        return {
          returnId: row.returnId,
          returnNumber: row.returnNumber,
          returnDate: row.returnDate,
          returnReason: row.returnReason,
          refundAmount: row.refundAmount,
          returnStatus: row.returnStatus,
          saleId: row.saleId,
          invoiceNumber: row.invoiceNumber,
          customerId: row.customerId,
          customerName: row.customerName,
          creditNoteId: row.creditNoteId,
          creditNoteNumber: row.creditNoteNumber,
          creditNoteStatus: row.creditNoteStatus,
          refundedAmount: centsToMoney(refundedCents),
          availableRefund: centsToMoney(availableCents),
        };
      });
    }),
    creditNotes: erpProcedure("sales", "view").query(async () => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const rows = await db.select({
        creditNoteId: salesCreditNotes.creditNoteId,
        creditNoteNumber: salesCreditNotes.creditNoteNumber,
        creditDate: salesCreditNotes.creditDate,
        creditAmount: salesCreditNotes.creditAmount,
        status: salesCreditNotes.status,
        customerId: salesCreditNotes.customerId,
        customerName: contacts.contactName,
        salesReturnId: salesCreditNotes.salesReturnId,
        returnNumber: salesReturns.returnNumber,
        sourceSaleId: salesReturns.saleId,
      }).from(salesCreditNotes)
        .innerJoin(customerProfiles, eq(salesCreditNotes.customerId, customerProfiles.customerId))
        .innerJoin(contacts, eq(customerProfiles.contactId, contacts.contactId))
        .leftJoin(salesReturns, eq(salesCreditNotes.salesReturnId, salesReturns.returnId))
        .where(eq(salesCreditNotes.branchId, branch.branchId))
        .orderBy(desc(salesCreditNotes.creditDate), desc(salesCreditNotes.creditNoteId))
        .limit(500);
      if (!rows.length) return [];

      const returnIds = [...new Set(rows.flatMap(row => row.salesReturnId ? [row.salesReturnId] : []))];
      const refundRows = returnIds.length
        ? await db.select({
          returnId: salesRefunds.returnId,
          total: sql<string>`coalesce(sum(${salesRefunds.refundAmount}), 0)`,
        }).from(salesRefunds)
          .where(and(inArray(salesRefunds.returnId, returnIds), eq(salesRefunds.status, "COMPLETED")))
          .groupBy(salesRefunds.returnId)
        : [];
      const refundedByReturn = new Map(refundRows.map(row => [row.returnId, moneyToCents(row.total)]));

      return rows.map(row => {
        const refundedCents = row.salesReturnId ? (refundedByReturn.get(row.salesReturnId) ?? 0n) : 0n;
        const remainingCents = row.status === "ISSUED"
          ? moneyToCents(row.creditAmount) - refundedCents
          : 0n;
        return {
          ...row,
          refundedAmount: centsToMoney(refundedCents),
          availableAmount: centsToMoney(remainingCents > 0n ? remainingCents : 0n),
        };
      });
    }),
    cancel: erpProcedure("sales", "cancel").input(saleCancelInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      return db.transaction(async tx => {
        const [sale] = await tx.select().from(sales).where(and(
          eq(sales.saleId, input.saleId),
          eq(sales.branchId, branch.branchId),
          isNull(sales.deletedAt),
        )).for("update").limit(1);
        if (!sale) throw new TRPCError({ code: "NOT_FOUND", message: "Sales invoice was not found in the active branch." });
        if (sale.saleStatus === "CANCELLED") {
          throw new TRPCError({ code: "CONFLICT", message: "This sales invoice is already cancelled." });
        }
        if (sale.saleStatus === "RETURNED") {
          throw new TRPCError({ code: "CONFLICT", message: "Returned sales invoices cannot be cancelled." });
        }

        const [existingReturn] = await tx.select({ returnId: salesReturns.returnId })
          .from(salesReturns)
          .where(and(eq(salesReturns.saleId, sale.saleId), ne(salesReturns.returnStatus, "CANCELLED")))
          .limit(1)
          .for("update");
        if (existingReturn) {
          throw new TRPCError({ code: "CONFLICT", message: "Invoices with recorded returns cannot be cancelled. Record another return for the remaining items instead." });
        }

        const [existingPayment] = await tx.select({ paymentId: salePayments.paymentId })
          .from(salePayments)
          .where(and(eq(salePayments.saleId, sale.saleId), eq(salePayments.status, "COMPLETED")))
          .limit(1)
          .for("update");
        if (existingPayment) {
          throw new TRPCError({ code: "CONFLICT", message: "Invoices with recorded payments cannot be cancelled. Process a sales return and refund instead." });
        }

        if (sale.saleStatus === "DRAFT") {
          if (sale.journalId) {
            throw new TRPCError({ code: "CONFLICT", message: "Cannot cancel a draft that already references a journal entry." });
          }
          await tx.update(sales).set({
            saleStatus: "CANCELLED",
            paymentStatus: "UNPAID",
            dueAmount: "0.00",
            notes: input.reason,
          }).where(and(eq(sales.saleId, sale.saleId), eq(sales.saleStatus, "DRAFT")));
          await tx.insert(auditLogs).values({
            userId: ctx.user.id,
            branchId: branch.branchId,
            action: "CANCELLED",
            moduleName: "sales",
            recordType: "sale",
            recordId: String(sale.saleId),
            oldValues: { saleStatus: "DRAFT", dueAmount: sale.dueAmount },
            newValues: { invoiceNumber: sale.invoiceNumber, saleStatus: "CANCELLED", reason: input.reason },
          });
          return { saleId: sale.saleId, status: "CANCELLED" as const, reversalJournalNumber: null };
        }

        if (!sale.journalId) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Finalized sales invoice is missing its accounting journal." });
        }
        const reversal = await reversePostedJournal(tx, {
          branchId: branch.branchId,
          journalId: sale.journalId,
          journalDate: input.cancelDate,
          description: `Cancel sales invoice ${sale.invoiceNumber}: ${input.reason}`.slice(0, 255),
          createdBy: ctx.user.id,
        });

        const items = await tx.select({
          productId: saleItems.productId,
          variantId: saleItems.variantId,
          quantity: saleItems.quantity,
          costPriceSnapshot: saleItems.costPriceSnapshot,
        }).from(saleItems).where(eq(saleItems.saleId, sale.saleId)).orderBy(asc(saleItems.saleItemId)).for("update");
        const grouped = new Map<string, { productId: number; variantId: number | null; quantityMilli: bigint; unitCostCents: bigint }>();
        for (const item of items) {
          const key = `${item.productId}:${item.variantId ?? "base"}`;
          const qty = quantityToMilli(item.quantity);
          const current = grouped.get(key);
          if (current) current.quantityMilli += qty;
          else grouped.set(key, {
            productId: item.productId,
            variantId: item.variantId,
            quantityMilli: qty,
            unitCostCents: moneyToCents(item.costPriceSnapshot),
          });
        }
        const restoredStock: Array<{ productId: number; variantId: number | null; quantity: string }> = [];
        for (const item of [...grouped.values()].sort((a, b) => a.productId - b.productId || (a.variantId ?? 0) - (b.variantId ?? 0))) {
          const variantCondition = item.variantId === null ? isNull(stockBalances.variantId) : eq(stockBalances.variantId, item.variantId);
          let [balance] = await tx.select().from(stockBalances).where(and(
            eq(stockBalances.branchId, branch.branchId),
            eq(stockBalances.warehouseId, sale.warehouseId),
            eq(stockBalances.productId, item.productId),
            variantCondition,
          )).for("update").limit(1);
          const qtyText = milliToQuantity(item.quantityMilli);
          if (balance) {
            await tx.update(stockBalances).set({
              quantityOnHand: milliToQuantity(quantityToMilli(balance.quantityOnHand) + item.quantityMilli),
            }).where(eq(stockBalances.stockId, balance.stockId));
          } else {
            await tx.insert(stockBalances).values({
              branchId: branch.branchId,
              warehouseId: sale.warehouseId,
              productId: item.productId,
              variantId: item.variantId,
              quantityOnHand: qtyText,
            });
          }
          await tx.insert(stockMovements).values({
            branchId: branch.branchId,
            warehouseId: sale.warehouseId,
            productId: item.productId,
            variantId: item.variantId,
            movementType: "REVERSAL",
            quantity: qtyText,
            unitCost: centsToMoney(item.unitCostCents),
            referenceType: "SALE_CANCELLATION",
            referenceId: sale.saleId,
            movementDate: `${input.cancelDate} 00:00:00`,
            createdBy: ctx.user.id,
            notes: `Cancelled invoice ${sale.invoiceNumber}: ${input.reason}`,
          });
          restoredStock.push({ productId: item.productId, variantId: item.variantId, quantity: qtyText });
        }

        await tx.update(sales).set({
          saleStatus: "CANCELLED",
          paymentStatus: "UNPAID",
          dueAmount: "0.00",
          notes: input.reason,
        }).where(and(eq(sales.saleId, sale.saleId), eq(sales.saleStatus, "FINALIZED")));
        await tx.insert(auditLogs).values({
          userId: ctx.user.id,
          branchId: branch.branchId,
          action: "CANCELLED",
          moduleName: "sales",
          recordType: "sale",
          recordId: String(sale.saleId),
          oldValues: { saleStatus: "FINALIZED", dueAmount: sale.dueAmount },
          newValues: {
            invoiceNumber: sale.invoiceNumber,
            saleStatus: "CANCELLED",
            reversalJournalNumber: reversal.journalNumber,
            reason: input.reason,
            restoredStock,
          },
        });
        return { saleId: sale.saleId, status: "CANCELLED" as const, reversalJournalNumber: reversal.journalNumber };
      });
    }),
    createReturn: erpProcedure("sales", "return").input(saleReturnInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const returnNumber = reference("SRET");

      return db.transaction(async tx => {
        const [sale] = await tx.select().from(sales).where(and(
          eq(sales.saleId, input.saleId),
          eq(sales.branchId, branch.branchId),
          isNull(sales.deletedAt),
        )).for("update").limit(1);
        if (!sale) throw new TRPCError({ code: "NOT_FOUND", message: "Sales invoice was not found in the active branch." });
        if (sale.saleStatus !== "FINALIZED") {
          throw new TRPCError({ code: "CONFLICT", message: "Only finalized sales invoices can accept returns." });
        }
        const period = await resolveOpenPeriod(tx, branch.branchId, input.returnDate, "return date");

        let customerContactId: number | null = null;
        if (sale.customerId !== null) {
          const [customer] = await tx.select({ contactId: contacts.contactId })
            .from(customerProfiles)
            .innerJoin(contacts, eq(customerProfiles.contactId, contacts.contactId))
            .where(and(eq(customerProfiles.customerId, sale.customerId), eq(contacts.branchId, branch.branchId)))
            .limit(1);
          customerContactId = customer?.contactId ?? null;
        }

        const allSaleItems = await tx.select().from(saleItems)
          .where(eq(saleItems.saleId, sale.saleId))
          .orderBy(asc(saleItems.saleItemId))
          .for("update");
        const saleItemById = new Map(allSaleItems.map(item => [item.saleItemId, item]));
        for (const line of input.lines) {
          if (!saleItemById.has(line.saleItemId)) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "One or more selected lines do not belong to this sales invoice." });
          }
        }

        const priorReturnRows = await tx.select({
          saleItemId: salesReturnItems.saleItemId,
          returnedQty: sql<string>`coalesce(sum(${salesReturnItems.quantity}), 0)`,
        }).from(salesReturnItems)
          .innerJoin(salesReturns, eq(salesReturnItems.returnId, salesReturns.returnId))
          .where(and(
            eq(salesReturns.saleId, sale.saleId),
            ne(salesReturns.returnStatus, "CANCELLED"),
          ))
          .groupBy(salesReturnItems.saleItemId);
        const returnedByItem = new Map(priorReturnRows.map(row => [row.saleItemId, quantityToMilli(row.returnedQty)]));

        let returnTotalCents = 0n;
        let restockCostCents = 0n;
        const preparedLines = input.lines.map(line => {
          const saleItem = saleItemById.get(line.saleItemId)!;
          const qtyMilli = quantityToMilli(line.quantity);
          const alreadyReturned = returnedByItem.get(line.saleItemId) ?? 0n;
          const soldMilli = quantityToMilli(saleItem.quantity);
          if (alreadyReturned + qtyMilli > soldMilli) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: `Return quantity exceeds remaining returnable quantity (${milliToQuantity(soldMilli - alreadyReturned)}).`,
            });
          }
          const lineRefundCents = multiplyCentsByMilli(moneyToCents(saleItem.unitPrice), qtyMilli);
          returnTotalCents += lineRefundCents;
          const lineCostCents = multiplyCentsByMilli(moneyToCents(saleItem.costPriceSnapshot), qtyMilli);
          if (line.restock) restockCostCents += lineCostCents;
          returnedByItem.set(line.saleItemId, alreadyReturned + qtyMilli);
          return {
            saleItem,
            quantity: milliToQuantity(qtyMilli),
            quantityMilli: qtyMilli,
            restock: line.restock,
            lineRefundCents,
          };
        });
        if (returnTotalCents <= 0n) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Return total must be greater than zero." });
        }
        const allItemsReturned = allSaleItems.every(item =>
          (returnedByItem.get(item.saleItemId) ?? 0n) >= quantityToMilli(item.quantity),
        );

        const accountCodes = restockCostCents > 0n ? ["1200", "4000", "1300", "5000"] : ["1200", "4000"];
        const accountsByCode = await getActiveAccountsByCode(
          tx,
          branch.branchId,
          accountCodes,
          "Configure active Accounts Receivable (1200), Sales Revenue (4000), Inventory (1300), and Cost of Goods Sold (5000) accounts before processing sales returns.",
        );

        const returnTotal = centsToMoney(returnTotalCents);
        const [returnResult] = await tx.insert(salesReturns).values({
          branchId: branch.branchId,
          saleId: sale.saleId,
          customerId: sale.customerId,
          returnNumber,
          returnDate: `${input.returnDate} 00:00:00`,
          returnReason: input.reason,
          refundAmount: returnTotal,
          returnStatus: "COMPLETED",
          createdBy: ctx.user.id,
        });
        const returnId = Number((returnResult as { insertId?: number }).insertId);

        for (const line of preparedLines) {
          await tx.insert(salesReturnItems).values({
            returnId,
            saleItemId: line.saleItem.saleItemId,
            productId: line.saleItem.productId,
            variantId: line.saleItem.variantId,
            quantity: line.quantity,
            refundPrice: line.saleItem.unitPrice,
            restockStatus: line.restock ? "RESTOCKED" : "REJECTED",
          });
        }

        const restockGrouped = new Map<string, { productId: number; variantId: number | null; quantityMilli: bigint; unitCostCents: bigint }>();
        for (const line of preparedLines) {
          if (!line.restock) continue;
          const key = `${line.saleItem.productId}:${line.saleItem.variantId ?? "base"}`;
          const current = restockGrouped.get(key);
          if (current) current.quantityMilli += line.quantityMilli;
          else restockGrouped.set(key, {
            productId: line.saleItem.productId,
            variantId: line.saleItem.variantId,
            quantityMilli: line.quantityMilli,
            unitCostCents: moneyToCents(line.saleItem.costPriceSnapshot),
          });
        }
        for (const item of [...restockGrouped.values()].sort((a, b) => a.productId - b.productId || (a.variantId ?? 0) - (b.variantId ?? 0))) {
          const variantCondition = item.variantId === null ? isNull(stockBalances.variantId) : eq(stockBalances.variantId, item.variantId);
          const [balance] = await tx.select().from(stockBalances).where(and(
            eq(stockBalances.branchId, branch.branchId),
            eq(stockBalances.warehouseId, sale.warehouseId),
            eq(stockBalances.productId, item.productId),
            variantCondition,
          )).for("update").limit(1);
          const qtyText = milliToQuantity(item.quantityMilli);
          if (balance) {
            await tx.update(stockBalances).set({
              quantityOnHand: milliToQuantity(quantityToMilli(balance.quantityOnHand) + item.quantityMilli),
            }).where(eq(stockBalances.stockId, balance.stockId));
          } else {
            await tx.insert(stockBalances).values({
              branchId: branch.branchId,
              warehouseId: sale.warehouseId,
              productId: item.productId,
              variantId: item.variantId,
              quantityOnHand: qtyText,
            });
          }
          await tx.insert(stockMovements).values({
            branchId: branch.branchId,
            warehouseId: sale.warehouseId,
            productId: item.productId,
            variantId: item.variantId,
            movementType: "RETURN",
            quantity: qtyText,
            unitCost: centsToMoney(item.unitCostCents),
            referenceType: "SALE_RETURN",
            referenceId: returnId,
            movementDate: `${input.returnDate} 00:00:00`,
            createdBy: ctx.user.id,
            notes: `Return ${returnNumber} for ${sale.invoiceNumber}`,
          });
        }

        const journalLinesList = [
          { accountId: accountsByCode.get("4000")!, contactId: customerContactId, debit: returnTotal, credit: "0.00", description: `Return ${returnNumber}` },
          { accountId: accountsByCode.get("1200")!, contactId: customerContactId, debit: "0.00", credit: returnTotal, description: `Return ${returnNumber} (${sale.invoiceNumber})` },
        ];
        if (restockCostCents > 0n) {
          const restockCost = centsToMoney(restockCostCents);
          journalLinesList.push(
            { accountId: accountsByCode.get("1300")!, contactId: null, debit: restockCost, credit: "0.00", description: `Restock ${returnNumber}` },
            { accountId: accountsByCode.get("5000")!, contactId: null, debit: "0.00", credit: restockCost, description: `COGS reversal ${returnNumber}` },
          );
        }
        const journal = await postBalancedJournal(tx, {
          branchId: branch.branchId,
          fiscalYearId: period.fiscalYearId,
          periodId: period.periodId,
          journalDate: input.returnDate,
          sourceType: "SALE_RETURN",
          sourceId: returnId,
          description: `Sales return ${returnNumber} for ${sale.invoiceNumber}`,
          createdBy: ctx.user.id,
          lines: journalLinesList,
        });
        await tx.update(salesReturns).set({ journalId: journal.journalId }).where(eq(salesReturns.returnId, returnId));

        const currentDue = moneyToCents(sale.dueAmount);
        const appliedToDue = returnTotalCents < currentDue ? returnTotalCents : currentDue;
        const nextDue = currentDue - appliedToDue;
        const overpaidCredit = returnTotalCents - appliedToDue;
        const paidCents = moneyToCents(sale.paidAmount);
        const nextPaymentStatus = nextDue === 0n && paidCents > 0n
          ? "PAID"
          : paidCents > 0n
            ? "PARTIAL"
            : "UNPAID";
        await tx.update(sales).set({
          dueAmount: centsToMoney(nextDue),
          paymentStatus: nextPaymentStatus,
          saleStatus: allItemsReturned ? "RETURNED" : "FINALIZED",
        }).where(eq(sales.saleId, sale.saleId));

        let creditNoteNumber: string | null = null;
        if (sale.customerId !== null && overpaidCredit > 0n) {
          creditNoteNumber = reference("CN");
          await tx.insert(salesCreditNotes).values({
            branchId: branch.branchId,
            customerId: sale.customerId,
            salesReturnId: returnId,
            creditNoteNumber,
            creditAmount: centsToMoney(overpaidCredit),
            creditDate: input.returnDate,
            status: "ISSUED",
            journalId: journal.journalId,
            createdBy: ctx.user.id,
          });
        }

        await tx.insert(auditLogs).values({
          userId: ctx.user.id,
          branchId: branch.branchId,
          action: "RETURNED",
          moduleName: "sales",
          recordType: "sales_return",
          recordId: String(returnId),
          newValues: {
            returnNumber,
            invoiceNumber: sale.invoiceNumber,
            returnTotal,
            appliedToDue: centsToMoney(appliedToDue),
            overpaidCredit: centsToMoney(overpaidCredit),
            creditNoteNumber,
            journalNumber: journal.journalNumber,
            saleStatus: allItemsReturned ? "RETURNED" : "FINALIZED",
          },
        });
        return {
          returnId,
          returnNumber,
          journalNumber: journal.journalNumber,
          refundAmount: returnTotal,
          creditNoteNumber,
          creditAmount: centsToMoney(overpaidCredit),
          saleStatus: allItemsReturned ? "RETURNED" as const : "FINALIZED" as const,
        };
      });
    }),
    issueRefund: erpProcedure("sales", "refund").input(saleRefundInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const refundCents = moneyToCents(input.amount);

      return db.transaction(async tx => {
        const [ret] = await tx.select().from(salesReturns).where(and(
          eq(salesReturns.returnId, input.returnId),
          eq(salesReturns.branchId, branch.branchId),
        )).for("update").limit(1);
        if (!ret) throw new TRPCError({ code: "NOT_FOUND", message: "Sales return was not found in the active branch." });
        if (ret.returnStatus !== "COMPLETED") {
          throw new TRPCError({ code: "CONFLICT", message: "Only completed sales returns can be refunded." });
        }
        const [sale] = await tx.select().from(sales).where(and(
          eq(sales.saleId, ret.saleId),
          eq(sales.branchId, branch.branchId),
        )).for("update").limit(1);
        if (!sale) throw new TRPCError({ code: "NOT_FOUND", message: "Associated sales invoice was not found." });

        const [creditNote] = await tx.select().from(salesCreditNotes)
          .where(eq(salesCreditNotes.salesReturnId, ret.returnId))
          .for("update")
          .limit(1);
        const [refundedForReturnRow] = await tx.select({
          total: sql<string>`coalesce(sum(${salesRefunds.refundAmount}), 0)`,
        }).from(salesRefunds)
          .where(and(eq(salesRefunds.returnId, ret.returnId), eq(salesRefunds.status, "COMPLETED")));
        const refundedForReturn = moneyToCents(refundedForReturnRow.total);

        const [totalRefundedForSaleRow] = await tx.select({
          total: sql<string>`coalesce(sum(${salesRefunds.refundAmount}), 0)`,
        }).from(salesRefunds)
          .innerJoin(salesReturns, eq(salesRefunds.returnId, salesReturns.returnId))
          .where(and(eq(salesReturns.saleId, sale.saleId), eq(salesRefunds.status, "COMPLETED")));
        const totalRefundedForSale = moneyToCents(totalRefundedForSaleRow.total);

        let maxRefundable: bigint;
        if (sale.customerId !== null) {
          if (!creditNote || creditNote.status !== "ISSUED") {
            throw new TRPCError({ code: "CONFLICT", message: "This return has no open refundable credit balance." });
          }
          maxRefundable = moneyToCents(creditNote.creditAmount) - refundedForReturn;
        } else {
          const [totalReturnedRow] = await tx.select({
            total: sql<string>`coalesce(sum(${salesReturns.refundAmount}), 0)`,
          }).from(salesReturns)
            .where(and(eq(salesReturns.saleId, sale.saleId), eq(salesReturns.returnStatus, "COMPLETED")));
          const grandTotal = moneyToCents(sale.grandTotal);
          const paidAmount = moneyToCents(sale.paidAmount);
          const unpaidPortion = grandTotal > paidAmount ? grandTotal - paidAmount : 0n;
          const totalReturned = moneyToCents(totalReturnedRow.total);
          const saleOverpaid = totalReturned > unpaidPortion ? totalReturned - unpaidPortion : 0n;
          const saleRemaining = saleOverpaid > totalRefundedForSale ? saleOverpaid - totalRefundedForSale : 0n;
          const returnRemaining = moneyToCents(ret.refundAmount) - refundedForReturn;
          maxRefundable = saleRemaining < returnRemaining ? saleRemaining : returnRemaining;
        }
        if (maxRefundable <= 0n || refundCents > maxRefundable) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `Refund exceeds the refundable balance (${centsToMoney(maxRefundable > 0n ? maxRefundable : 0n)}).`,
          });
        }

        let customerContactId: number | null = null;
        if (sale.customerId !== null) {
          const [customer] = await tx.select({ contactId: contacts.contactId })
            .from(customerProfiles)
            .innerJoin(contacts, eq(customerProfiles.contactId, contacts.contactId))
            .where(and(eq(customerProfiles.customerId, sale.customerId), eq(contacts.branchId, branch.branchId)))
            .limit(1);
          customerContactId = customer?.contactId ?? null;
        }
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
        if (refundCents > accountBalance) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "The selected financial account does not have enough recorded balance." });
        }
        const [method] = await tx.select({ methodName: paymentMethods.methodName }).from(paymentMethods)
          .where(and(
            eq(paymentMethods.paymentMethodId, input.paymentMethodId),
            eq(paymentMethods.status, 1),
            eq(paymentMethods.affectsCash, 1),
          )).limit(1);
        if (!method) throw new TRPCError({ code: "BAD_REQUEST", message: "Select an active payment method that records a cash or bank movement." });

        const period = await resolveOpenPeriod(tx, branch.branchId, input.refundDate, "refund date");
        const accountsByCode = await getActiveAccountsByCode(
          tx,
          branch.branchId,
          ["1200"],
          "Configure the active Accounts Receivable account (code 1200) before issuing customer refunds.",
        );
        const amount = centsToMoney(refundCents);
        const [refundResult] = await tx.insert(salesRefunds).values({
          returnId: ret.returnId,
          financialAccountId: account.accountId,
          refundAmount: amount,
          refundMethod: method.methodName,
          refundDate: `${input.refundDate} 00:00:00`,
          referenceNumber: input.referenceNumber || null,
          status: "COMPLETED",
        });
        const refundId = Number((refundResult as { insertId?: number }).insertId);
        const journal = await postBalancedJournal(tx, {
          branchId: branch.branchId,
          fiscalYearId: period.fiscalYearId,
          periodId: period.periodId,
          journalDate: input.refundDate,
          sourceType: "SALE_REFUND",
          sourceId: refundId,
          description: `Customer refund for ${ret.returnNumber}`,
          createdBy: ctx.user.id,
          lines: [
            { accountId: accountsByCode.get("1200")!, contactId: customerContactId, debit: amount, credit: "0.00", description: `Refund ${ret.returnNumber}` },
            { accountId: account.glAccountId, contactId: customerContactId, debit: "0.00", credit: amount, description: `Refund ${input.referenceNumber ?? ret.returnNumber}`.trim() },
          ],
        });
        await tx.update(salesRefunds).set({ journalId: journal.journalId }).where(eq(salesRefunds.refundId, refundId));
        await tx.update(financialAccounts).set({
          currentBalance: centsToMoney(accountBalance - refundCents),
        }).where(eq(financialAccounts.accountId, account.accountId));

        if (creditNote && refundedForReturn + refundCents >= moneyToCents(creditNote.creditAmount)) {
          await tx.update(salesCreditNotes).set({ status: "APPLIED" })
            .where(eq(salesCreditNotes.creditNoteId, creditNote.creditNoteId));
        }
        const paidCents = moneyToCents(sale.paidAmount);
        if (paidCents > 0n && totalRefundedForSale + refundCents >= paidCents && sale.saleStatus === "RETURNED") {
          await tx.update(sales).set({ paymentStatus: "REFUNDED" }).where(eq(sales.saleId, sale.saleId));
        }

        await tx.insert(auditLogs).values({
          userId: ctx.user.id,
          branchId: branch.branchId,
          action: "ISSUED_REFUND",
          moduleName: "sales",
          recordType: "sales_refund",
          recordId: String(refundId),
          newValues: {
            returnNumber: ret.returnNumber,
            invoiceNumber: sale.invoiceNumber,
            refundAmount: amount,
            refundMethod: method.methodName,
            journalNumber: journal.journalNumber,
          },
        });
        return {
          refundId,
          journalNumber: journal.journalNumber,
          refundAmount: amount,
          remainingRefundable: centsToMoney(maxRefundable - refundCents),
        };
      });
    }),
    applyCreditNote: erpProcedure("sales", "refund").input(applyCreditNoteInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      return db.transaction(async tx => {
        const [creditNote] = await tx.select().from(salesCreditNotes).where(and(
          eq(salesCreditNotes.creditNoteId, input.creditNoteId),
          eq(salesCreditNotes.branchId, branch.branchId),
        )).for("update").limit(1);
        if (!creditNote) throw new TRPCError({ code: "NOT_FOUND", message: "Credit note was not found in the active branch." });
        if (creditNote.status !== "ISSUED") {
          throw new TRPCError({ code: "CONFLICT", message: "Only issued credit notes can be applied." });
        }
        const sourceReturn = creditNote.salesReturnId
          ? (await tx.select({ saleId: salesReturns.saleId }).from(salesReturns)
            .where(eq(salesReturns.returnId, creditNote.salesReturnId)).limit(1))[0]
          : undefined;
        const refundedForReturn = creditNote.salesReturnId
          ? moneyToCents((await tx.select({
            total: sql<string>`coalesce(sum(${salesRefunds.refundAmount}), 0)`,
          }).from(salesRefunds)
            .where(and(eq(salesRefunds.returnId, creditNote.salesReturnId), eq(salesRefunds.status, "COMPLETED"))))[0].total)
          : 0n;
        const availableCredit = moneyToCents(creditNote.creditAmount) - refundedForReturn;
        if (availableCredit <= 0n) {
          throw new TRPCError({ code: "CONFLICT", message: "This credit note has no remaining balance to apply." });
        }
        const [targetSale] = await tx.select().from(sales).where(and(
          eq(sales.saleId, input.targetSaleId),
          eq(sales.branchId, branch.branchId),
          isNull(sales.deletedAt),
        )).for("update").limit(1);
        if (!targetSale) throw new TRPCError({ code: "NOT_FOUND", message: "Target sales invoice was not found." });
        if (sourceReturn && targetSale.saleId === sourceReturn.saleId) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Choose a different invoice than the one that generated this credit note." });
        }
        if (targetSale.saleStatus !== "FINALIZED" || targetSale.customerId !== creditNote.customerId) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Select a finalized invoice belonging to the same customer." });
        }
        const targetDue = moneyToCents(targetSale.dueAmount);
        if (targetDue < availableCredit) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `Target invoice balance (${centsToMoney(targetDue)}) must be at least the remaining credit note amount (${centsToMoney(availableCredit)}).`,
          });
        }
        const nextDue = targetDue - availableCredit;
        const nextPaid = moneyToCents(targetSale.paidAmount) + availableCredit;
        await tx.update(sales).set({
          paidAmount: centsToMoney(nextPaid),
          dueAmount: centsToMoney(nextDue),
          paymentStatus: nextDue === 0n ? "PAID" : "PARTIAL",
        }).where(eq(sales.saleId, targetSale.saleId));
        await tx.update(salesCreditNotes).set({ status: "APPLIED" })
          .where(eq(salesCreditNotes.creditNoteId, creditNote.creditNoteId));
        await tx.insert(auditLogs).values({
          userId: ctx.user.id,
          branchId: branch.branchId,
          action: "APPLIED_CREDIT_NOTE",
          moduleName: "sales",
          recordType: "sales_credit_note",
          recordId: String(creditNote.creditNoteId),
          newValues: {
            creditNoteNumber: creditNote.creditNoteNumber,
            targetInvoiceNumber: targetSale.invoiceNumber,
            appliedAmount: centsToMoney(availableCredit),
            remainingDue: centsToMoney(nextDue),
          },
        });
        return {
          creditNoteId: creditNote.creditNoteId,
          targetSaleId: targetSale.saleId,
          appliedAmount: centsToMoney(availableCredit),
          dueAmount: centsToMoney(nextDue),
        };
      });
    }),
    options: erpProcedure("sales", "create").query(async () => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const [customerRows, catalog] = await Promise.all([
        db.select({ id: customerProfiles.customerId, name: contacts.contactName })
          .from(customerProfiles).innerJoin(contacts, eq(customerProfiles.contactId, contacts.contactId))
          .where(and(
            eq(contacts.branchId, branch.branchId),
            eq(contacts.status, 1),
            isNull(contacts.deletedAt),
          )).orderBy(asc(contacts.contactName)),
        getCatalogOptionsForBranch(db, branch.branchId),
      ]);
      return { customers: customerRows, ...catalog };
    }),
    createDraft: erpProcedure("sales", "create").input(z.object({
      customerId: z.number().int().positive().optional(),
      lines: documentLines,
    })).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const warehouse = await getDefaultWarehouse(db, branch.branchId);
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
      const items = await resolveDocumentLines(db, branch.branchId, input.lines);
      const subtotal = items.reduce((sum, item) => sum + moneyToCents(item.saleLineTotal), 0n);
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
          variantId: item.variantId,
          unitId: item.unitId,
          unitQuantity: item.unitQuantity,
          conversionFactor: item.conversionFactor,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          lineTotal: item.saleLineTotal,
          costPriceSnapshot: item.unitCost,
        })));
        const [created] = await tx.select().from(sales).where(eq(sales.saleId, saleId)).limit(1);
        await tx.insert(auditLogs).values({
          userId: ctx.user.id,
          branchId: branch.branchId,
          action: "CREATED_DRAFT",
          moduleName: "sales",
          recordType: "sale",
          recordId: String(saleId),
          newValues: {
            invoiceNumber: created.invoiceNumber,
            customerId: input.customerId ?? null,
            grandTotal: created.grandTotal,
            lineCount: items.length,
          },
          ...extractAuditRequestMeta(ctx.req),
        });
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
      const { items } = await fetchBranchPurchases(db, branch.branchId, { search: input?.search, limit: 500, offset: 0 });
      return items;
    }),
    page: erpProcedure("purchases", "view").input(pageQueryInput).query(async ({ input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const { page, pageSize, offset } = normalizePageParams(input);
      const { items, total } = await fetchBranchPurchases(db, branch.branchId, { search: input?.search, limit: pageSize, offset });
      return buildPaginatedResult(items, total, page, pageSize);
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
    cancelOptions: erpProcedure("purchases", "cancel").query(async () => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      return { periods: await getOpenAccountingPeriods(db, branch.branchId) };
    }),
    returnOptions: erpProcedure("purchases", "return").query(async () => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      return { periods: await getOpenAccountingPeriods(db, branch.branchId) };
    }),
    refundOptions: erpProcedure("purchases", "refund").query(async () => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const [{ accounts, methods }, periods] = await Promise.all([
        getActiveCashAccountsAndMethods(db, branch.branchId),
        getOpenAccountingPeriods(db, branch.branchId),
      ]);
      return { accounts, methods, periods };
    }),
    returnableItems: erpProcedure("purchases", "return").input(z.object({
      purchaseId: z.number().int().positive(),
    })).query(async ({ input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const [purchase] = await db.select({
        purchaseId: purchaseInvoices.purchaseId,
        purchaseStatus: purchaseInvoices.purchaseStatus,
      }).from(purchaseInvoices).where(and(
        eq(purchaseInvoices.purchaseId, input.purchaseId),
        eq(purchaseInvoices.branchId, branch.branchId),
        isNull(purchaseInvoices.deletedAt),
      )).limit(1);
      if (!purchase) throw new TRPCError({ code: "NOT_FOUND", message: "Purchase invoice was not found in the active branch." });
      if (purchase.purchaseStatus !== "FINALIZED") return [];

      const items = await db.select({
        purchaseItemId: purchaseItems.purchaseItemId,
        productId: purchaseItems.productId,
        variantId: purchaseItems.variantId,
        variantName: productVariants.variantName,
        productName: products.productName,
        sku: products.sku,
        purchasedQuantity: purchaseItems.quantity,
        unitCost: purchaseItems.unitCost,
      }).from(purchaseItems)
        .innerJoin(products, eq(purchaseItems.productId, products.productId))
        .leftJoin(productVariants, eq(purchaseItems.variantId, productVariants.variantId))
        .where(eq(purchaseItems.purchaseId, purchase.purchaseId))
        .orderBy(asc(purchaseItems.purchaseItemId));
      if (!items.length) return [];

      const returnedRows = await db.select({
        purchaseItemId: purchaseReturnItems.purchaseItemId,
        returnedQty: sql<string>`coalesce(sum(${purchaseReturnItems.quantity}), 0)`,
      }).from(purchaseReturnItems)
        .innerJoin(purchaseReturns, eq(purchaseReturnItems.purchaseReturnId, purchaseReturns.purchaseReturnId))
        .where(and(
          eq(purchaseReturns.purchaseId, purchase.purchaseId),
          ne(purchaseReturns.returnStatus, "CANCELLED"),
        ))
        .groupBy(purchaseReturnItems.purchaseItemId);
      const returnedByItem = new Map(returnedRows.map(row => [row.purchaseItemId, quantityToMilli(row.returnedQty)]));

      return items.map(item => {
        const purchasedMilli = quantityToMilli(item.purchasedQuantity);
        const returnedMilli = returnedByItem.get(item.purchaseItemId) ?? 0n;
        const remainingMilli = purchasedMilli > returnedMilli ? purchasedMilli - returnedMilli : 0n;
        return {
          ...item,
          purchasedQuantity: milliToQuantity(purchasedMilli),
          returnedQuantity: milliToQuantity(returnedMilli),
          remainingQuantity: milliToQuantity(remainingMilli),
        };
      });
    }),
    returns: erpProcedure("purchases", "view").query(async () => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const returnRows = await db.select({
        purchaseReturnId: purchaseReturns.purchaseReturnId,
        returnNumber: purchaseReturns.returnNumber,
        returnDate: purchaseReturns.returnDate,
        reason: purchaseReturns.reason,
        totalAmount: purchaseReturns.totalAmount,
        returnStatus: purchaseReturns.returnStatus,
        purchaseId: purchaseInvoices.purchaseId,
        invoiceNumber: purchaseInvoices.purchaseInvoiceNumber,
        supplierId: purchaseReturns.supplierId,
        supplierName: contacts.contactName,
        debitNoteId: purchaseDebitNotes.debitNoteId,
        debitNoteNumber: purchaseDebitNotes.debitNoteNumber,
        debitNoteAmount: purchaseDebitNotes.debitAmount,
        debitNoteStatus: purchaseDebitNotes.status,
      }).from(purchaseReturns)
        .innerJoin(purchaseInvoices, eq(purchaseReturns.purchaseId, purchaseInvoices.purchaseId))
        .innerJoin(supplierProfiles, eq(purchaseReturns.supplierId, supplierProfiles.supplierId))
        .innerJoin(contacts, eq(supplierProfiles.contactId, contacts.contactId))
        .leftJoin(purchaseDebitNotes, eq(purchaseDebitNotes.purchaseReturnId, purchaseReturns.purchaseReturnId))
        .where(eq(purchaseReturns.branchId, branch.branchId))
        .orderBy(desc(purchaseReturns.returnDate), desc(purchaseReturns.purchaseReturnId))
        .limit(500);
      if (!returnRows.length) return [];

      const returnIds = returnRows.map(row => row.purchaseReturnId);
      const refundRows = await db.select({
        purchaseReturnId: purchaseRefunds.purchaseReturnId,
        total: sql<string>`coalesce(sum(${purchaseRefunds.amount}), 0)`,
      }).from(purchaseRefunds)
        .where(and(inArray(purchaseRefunds.purchaseReturnId, returnIds), eq(purchaseRefunds.status, "COMPLETED")))
        .groupBy(purchaseRefunds.purchaseReturnId);
      const refundedByReturn = new Map(refundRows.map(row => [row.purchaseReturnId, moneyToCents(row.total)]));

      return returnRows.map(row => {
        const refundedCents = refundedByReturn.get(row.purchaseReturnId) ?? 0n;
        const availableCents = row.returnStatus === "COMPLETED"
          && row.debitNoteId !== null
          && row.debitNoteStatus === "ISSUED"
          && row.debitNoteAmount !== null
          ? moneyToCents(row.debitNoteAmount) - refundedCents
          : 0n;
        return {
          purchaseReturnId: row.purchaseReturnId,
          returnNumber: row.returnNumber,
          returnDate: row.returnDate,
          reason: row.reason,
          totalAmount: row.totalAmount,
          returnStatus: row.returnStatus,
          purchaseId: row.purchaseId,
          invoiceNumber: row.invoiceNumber,
          supplierId: row.supplierId,
          supplierName: row.supplierName,
          debitNoteId: row.debitNoteId,
          debitNoteNumber: row.debitNoteNumber,
          debitNoteStatus: row.debitNoteStatus,
          refundedAmount: centsToMoney(refundedCents),
          availableRefund: centsToMoney(availableCents > 0n ? availableCents : 0n),
        };
      });
    }),
    debitNotes: erpProcedure("purchases", "view").query(async () => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const rows = await db.select({
        debitNoteId: purchaseDebitNotes.debitNoteId,
        debitNoteNumber: purchaseDebitNotes.debitNoteNumber,
        debitDate: purchaseDebitNotes.debitDate,
        debitAmount: purchaseDebitNotes.debitAmount,
        status: purchaseDebitNotes.status,
        supplierId: purchaseDebitNotes.supplierId,
        supplierName: contacts.contactName,
        purchaseReturnId: purchaseDebitNotes.purchaseReturnId,
        returnNumber: purchaseReturns.returnNumber,
        sourcePurchaseId: purchaseReturns.purchaseId,
      }).from(purchaseDebitNotes)
        .innerJoin(purchaseReturns, eq(purchaseDebitNotes.purchaseReturnId, purchaseReturns.purchaseReturnId))
        .innerJoin(supplierProfiles, eq(purchaseDebitNotes.supplierId, supplierProfiles.supplierId))
        .innerJoin(contacts, eq(supplierProfiles.contactId, contacts.contactId))
        .where(eq(purchaseReturns.branchId, branch.branchId))
        .orderBy(desc(purchaseDebitNotes.debitDate), desc(purchaseDebitNotes.debitNoteId))
        .limit(500);
      if (!rows.length) return [];

      const returnIds = [...new Set(rows.map(row => row.purchaseReturnId))];
      const refundRows = await db.select({
        purchaseReturnId: purchaseRefunds.purchaseReturnId,
        total: sql<string>`coalesce(sum(${purchaseRefunds.amount}), 0)`,
      }).from(purchaseRefunds)
        .where(and(inArray(purchaseRefunds.purchaseReturnId, returnIds), eq(purchaseRefunds.status, "COMPLETED")))
        .groupBy(purchaseRefunds.purchaseReturnId);
      const refundedByReturn = new Map(refundRows.map(row => [row.purchaseReturnId, moneyToCents(row.total)]));

      return rows.map(row => {
        const refundedCents = refundedByReturn.get(row.purchaseReturnId) ?? 0n;
        const remainingCents = row.status === "ISSUED"
          ? moneyToCents(row.debitAmount) - refundedCents
          : 0n;
        return {
          ...row,
          refundedAmount: centsToMoney(refundedCents),
          availableAmount: centsToMoney(remainingCents > 0n ? remainingCents : 0n),
        };
      });
    }),
    cancel: erpProcedure("purchases", "cancel").input(purchaseCancelInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      return db.transaction(async tx => {
        const [purchase] = await tx.select().from(purchaseInvoices).where(and(
          eq(purchaseInvoices.purchaseId, input.purchaseId),
          eq(purchaseInvoices.branchId, branch.branchId),
          isNull(purchaseInvoices.deletedAt),
        )).for("update").limit(1);
        if (!purchase) throw new TRPCError({ code: "NOT_FOUND", message: "Purchase invoice was not found in the active branch." });
        if (purchase.purchaseStatus === "CANCELLED") {
          throw new TRPCError({ code: "CONFLICT", message: "This purchase invoice is already cancelled." });
        }
        if (purchase.purchaseStatus === "RETURNED") {
          throw new TRPCError({ code: "CONFLICT", message: "Returned purchase invoices cannot be cancelled." });
        }

        const [existingReturn] = await tx.select({ purchaseReturnId: purchaseReturns.purchaseReturnId })
          .from(purchaseReturns)
          .where(and(eq(purchaseReturns.purchaseId, purchase.purchaseId), ne(purchaseReturns.returnStatus, "CANCELLED")))
          .limit(1)
          .for("update");
        if (existingReturn) {
          throw new TRPCError({ code: "CONFLICT", message: "Invoices with recorded returns cannot be cancelled. Record another return for the remaining items instead." });
        }

        const [existingPayment] = await tx.select({ paymentId: purchasePayments.paymentId })
          .from(purchasePayments)
          .where(and(eq(purchasePayments.purchaseId, purchase.purchaseId), eq(purchasePayments.status, "COMPLETED")))
          .limit(1)
          .for("update");
        if (existingPayment) {
          throw new TRPCError({ code: "CONFLICT", message: "Invoices with recorded payments cannot be cancelled. Process a purchase return and refund instead." });
        }

        if (purchase.purchaseStatus === "DRAFT") {
          if (purchase.journalId) {
            throw new TRPCError({ code: "CONFLICT", message: "Cannot cancel a draft that already references a journal entry." });
          }
          const [existingReceipt] = await tx.select({ receiptId: goodsReceipts.receiptId })
            .from(goodsReceipts)
            .where(and(eq(goodsReceipts.purchaseId, purchase.purchaseId), eq(goodsReceipts.status, "RECEIVED")))
            .limit(1)
            .for("update");
          if (existingReceipt) {
            throw new TRPCError({ code: "CONFLICT", message: "Draft purchases with received goods cannot be cancelled directly. Finalize and return the items instead." });
          }
          await tx.update(purchaseInvoices).set({
            purchaseStatus: "CANCELLED",
            paymentStatus: "UNPAID",
            dueAmount: "0.00",
          }).where(and(eq(purchaseInvoices.purchaseId, purchase.purchaseId), eq(purchaseInvoices.purchaseStatus, "DRAFT")));
          await tx.insert(auditLogs).values({
            userId: ctx.user.id,
            branchId: branch.branchId,
            action: "CANCELLED",
            moduleName: "purchases",
            recordType: "purchase_invoice",
            recordId: String(purchase.purchaseId),
            oldValues: { purchaseStatus: "DRAFT", dueAmount: purchase.dueAmount },
            newValues: { invoiceNumber: purchase.purchaseInvoiceNumber, purchaseStatus: "CANCELLED", reason: input.reason },
          });
          return { purchaseId: purchase.purchaseId, status: "CANCELLED" as const, reversalJournalNumber: null };
        }

        if (!purchase.journalId) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Finalized purchase invoice is missing its accounting journal." });
        }
        const items = await tx.select({
          productId: purchaseItems.productId,
          variantId: purchaseItems.variantId,
          quantity: purchaseItems.quantity,
          unitCost: purchaseItems.unitCost,
        }).from(purchaseItems).where(eq(purchaseItems.purchaseId, purchase.purchaseId))
          .orderBy(asc(purchaseItems.purchaseItemId)).for("update");
        const grouped = new Map<string, { productId: number; variantId: number | null; quantityMilli: bigint; unitCostCents: bigint }>();
        for (const item of items) {
          const key = `${item.productId}:${item.variantId ?? "base"}`;
          const qty = quantityToMilli(item.quantity);
          const current = grouped.get(key);
          if (current) current.quantityMilli += qty;
          else grouped.set(key, {
            productId: item.productId,
            variantId: item.variantId,
            quantityMilli: qty,
            unitCostCents: moneyToCents(item.unitCost),
          });
        }
        const deductedStock: Array<{ productId: number; variantId: number | null; quantity: string }> = [];
        for (const item of [...grouped.values()].sort((a, b) => a.productId - b.productId || (a.variantId ?? 0) - (b.variantId ?? 0))) {
          const variantCondition = item.variantId === null ? isNull(stockBalances.variantId) : eq(stockBalances.variantId, item.variantId);
          const [balance] = await tx.select().from(stockBalances).where(and(
            eq(stockBalances.branchId, branch.branchId),
            eq(stockBalances.warehouseId, purchase.warehouseId),
            eq(stockBalances.productId, item.productId),
            variantCondition,
          )).for("update").limit(1);
          const available = balance ? quantityToMilli(balance.quantityOnHand) : 0n;
          if (!balance || available < item.quantityMilli) {
            throw new TRPCError({
              code: "PRECONDITION_FAILED",
              message: `Insufficient stock to cancel purchase for product ${item.productId}. Available: ${milliToQuantity(available)}; required: ${milliToQuantity(item.quantityMilli)}.`,
            });
          }
          const qtyText = milliToQuantity(item.quantityMilli);
          await tx.update(stockBalances).set({
            quantityOnHand: milliToQuantity(available - item.quantityMilli),
          }).where(eq(stockBalances.stockId, balance.stockId));
          await tx.insert(stockMovements).values({
            branchId: branch.branchId,
            warehouseId: purchase.warehouseId,
            productId: item.productId,
            variantId: item.variantId,
            movementType: "REVERSAL",
            quantity: qtyText,
            unitCost: centsToMoney(item.unitCostCents),
            referenceType: "PURCHASE_CANCELLATION",
            referenceId: purchase.purchaseId,
            movementDate: `${input.cancelDate} 00:00:00`,
            createdBy: ctx.user.id,
            notes: `Cancelled purchase ${purchase.purchaseInvoiceNumber}: ${input.reason}`,
          });
          deductedStock.push({ productId: item.productId, variantId: item.variantId, quantity: qtyText });
        }

        const reversal = await reversePostedJournal(tx, {
          branchId: branch.branchId,
          journalId: purchase.journalId,
          journalDate: input.cancelDate,
          description: `Cancel purchase invoice ${purchase.purchaseInvoiceNumber}: ${input.reason}`.slice(0, 255),
          createdBy: ctx.user.id,
        });
        await tx.update(purchaseInvoices).set({
          purchaseStatus: "CANCELLED",
          paymentStatus: "UNPAID",
          dueAmount: "0.00",
        }).where(and(eq(purchaseInvoices.purchaseId, purchase.purchaseId), eq(purchaseInvoices.purchaseStatus, "FINALIZED")));
        await tx.insert(auditLogs).values({
          userId: ctx.user.id,
          branchId: branch.branchId,
          action: "CANCELLED",
          moduleName: "purchases",
          recordType: "purchase_invoice",
          recordId: String(purchase.purchaseId),
          oldValues: { purchaseStatus: "FINALIZED", dueAmount: purchase.dueAmount },
          newValues: {
            invoiceNumber: purchase.purchaseInvoiceNumber,
            purchaseStatus: "CANCELLED",
            reversalJournalNumber: reversal.journalNumber,
            reason: input.reason,
            deductedStock,
          },
        });
        return { purchaseId: purchase.purchaseId, status: "CANCELLED" as const, reversalJournalNumber: reversal.journalNumber };
      });
    }),
    createReturn: erpProcedure("purchases", "return").input(purchaseReturnInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const returnNumber = reference("PRET");

      return db.transaction(async tx => {
        const [purchase] = await tx.select().from(purchaseInvoices).where(and(
          eq(purchaseInvoices.purchaseId, input.purchaseId),
          eq(purchaseInvoices.branchId, branch.branchId),
          isNull(purchaseInvoices.deletedAt),
        )).for("update").limit(1);
        if (!purchase) throw new TRPCError({ code: "NOT_FOUND", message: "Purchase invoice was not found in the active branch." });
        if (purchase.purchaseStatus !== "FINALIZED") {
          throw new TRPCError({ code: "CONFLICT", message: "Only finalized purchase invoices can be returned." });
        }
        const period = await resolveOpenPeriod(tx, branch.branchId, input.returnDate, "return date");
        const [supplier] = await tx.select({ contactId: contacts.contactId })
          .from(supplierProfiles)
          .innerJoin(contacts, eq(supplierProfiles.contactId, contacts.contactId))
          .where(and(eq(supplierProfiles.supplierId, purchase.supplierId), eq(contacts.branchId, branch.branchId)))
          .limit(1);
        if (!supplier) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "The supplier is unavailable in the active branch." });

        const allPurchaseItems = await tx.select().from(purchaseItems)
          .where(eq(purchaseItems.purchaseId, purchase.purchaseId))
          .orderBy(asc(purchaseItems.purchaseItemId))
          .for("update");
        const purchaseItemById = new Map(allPurchaseItems.map(item => [item.purchaseItemId, item]));
        for (const line of input.lines) {
          if (!purchaseItemById.has(line.purchaseItemId)) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "One or more selected lines do not belong to this purchase invoice." });
          }
        }

        const priorReturnRows = await tx.select({
          purchaseItemId: purchaseReturnItems.purchaseItemId,
          returnedQty: sql<string>`coalesce(sum(${purchaseReturnItems.quantity}), 0)`,
        }).from(purchaseReturnItems)
          .innerJoin(purchaseReturns, eq(purchaseReturnItems.purchaseReturnId, purchaseReturns.purchaseReturnId))
          .where(and(
            eq(purchaseReturns.purchaseId, purchase.purchaseId),
            ne(purchaseReturns.returnStatus, "CANCELLED"),
          ))
          .groupBy(purchaseReturnItems.purchaseItemId);
        const returnedByItem = new Map(priorReturnRows.map(row => [row.purchaseItemId, quantityToMilli(row.returnedQty)]));

        let returnTotalCents = 0n;
        const preparedLines = input.lines.map(line => {
          const purchaseItem = purchaseItemById.get(line.purchaseItemId)!;
          const qtyMilli = quantityToMilli(line.quantity);
          const alreadyReturned = returnedByItem.get(line.purchaseItemId) ?? 0n;
          const purchasedMilli = quantityToMilli(purchaseItem.quantity);
          if (alreadyReturned + qtyMilli > purchasedMilli) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: `Return quantity exceeds remaining returnable quantity (${milliToQuantity(purchasedMilli - alreadyReturned)}).`,
            });
          }
          const lineTotalCents = multiplyCentsByMilli(moneyToCents(purchaseItem.unitCost), qtyMilli);
          returnTotalCents += lineTotalCents;
          returnedByItem.set(line.purchaseItemId, alreadyReturned + qtyMilli);
          return {
            purchaseItem,
            quantity: milliToQuantity(qtyMilli),
            quantityMilli: qtyMilli,
            lineTotal: centsToMoney(lineTotalCents),
          };
        });
        if (returnTotalCents <= 0n) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Return total must be greater than zero." });
        }
        const allItemsReturned = allPurchaseItems.every(item =>
          (returnedByItem.get(item.purchaseItemId) ?? 0n) >= quantityToMilli(item.quantity),
        );

        const stockGrouped = new Map<string, { productId: number; variantId: number | null; quantityMilli: bigint; unitCostCents: bigint }>();
        for (const line of preparedLines) {
          const key = `${line.purchaseItem.productId}:${line.purchaseItem.variantId ?? "base"}`;
          const current = stockGrouped.get(key);
          if (current) current.quantityMilli += line.quantityMilli;
          else stockGrouped.set(key, {
            productId: line.purchaseItem.productId,
            variantId: line.purchaseItem.variantId,
            quantityMilli: line.quantityMilli,
            unitCostCents: moneyToCents(line.purchaseItem.unitCost),
          });
        }
        for (const item of [...stockGrouped.values()].sort((a, b) => a.productId - b.productId || (a.variantId ?? 0) - (b.variantId ?? 0))) {
          const variantCondition = item.variantId === null ? isNull(stockBalances.variantId) : eq(stockBalances.variantId, item.variantId);
          const [balance] = await tx.select().from(stockBalances).where(and(
            eq(stockBalances.branchId, branch.branchId),
            eq(stockBalances.warehouseId, purchase.warehouseId),
            eq(stockBalances.productId, item.productId),
            variantCondition,
          )).for("update").limit(1);
          const available = balance ? quantityToMilli(balance.quantityOnHand) : 0n;
          if (!balance || available < item.quantityMilli) {
            throw new TRPCError({
              code: "PRECONDITION_FAILED",
              message: `Insufficient stock to return product ${item.productId}. Available: ${milliToQuantity(available)}; requested: ${milliToQuantity(item.quantityMilli)}.`,
            });
          }
          await tx.update(stockBalances).set({
            quantityOnHand: milliToQuantity(available - item.quantityMilli),
          }).where(eq(stockBalances.stockId, balance.stockId));
        }

        const accountsByCode = await getActiveAccountsByCode(
          tx,
          branch.branchId,
          ["1300", "2000"],
          "Configure active Inventory (1300) and Accounts Payable (2000) accounts before processing purchase returns.",
        );
        const returnTotal = centsToMoney(returnTotalCents);
        const [returnResult] = await tx.insert(purchaseReturns).values({
          branchId: branch.branchId,
          purchaseId: purchase.purchaseId,
          supplierId: purchase.supplierId,
          returnNumber,
          returnDate: `${input.returnDate} 00:00:00`,
          reason: input.reason,
          totalAmount: returnTotal,
          returnStatus: "COMPLETED",
          createdBy: ctx.user.id,
        });
        const purchaseReturnId = Number((returnResult as { insertId?: number }).insertId);

        for (const line of preparedLines) {
          await tx.insert(purchaseReturnItems).values({
            purchaseReturnId,
            purchaseItemId: line.purchaseItem.purchaseItemId,
            productId: line.purchaseItem.productId,
            variantId: line.purchaseItem.variantId,
            quantity: line.quantity,
            unitCost: line.purchaseItem.unitCost,
            lineTotal: line.lineTotal,
          });
        }
        for (const item of [...stockGrouped.values()].sort((a, b) => a.productId - b.productId || (a.variantId ?? 0) - (b.variantId ?? 0))) {
          await tx.insert(stockMovements).values({
            branchId: branch.branchId,
            warehouseId: purchase.warehouseId,
            productId: item.productId,
            variantId: item.variantId,
            movementType: "RETURN",
            quantity: milliToQuantity(item.quantityMilli),
            unitCost: centsToMoney(item.unitCostCents),
            referenceType: "PURCHASE_RETURN",
            referenceId: purchaseReturnId,
            movementDate: `${input.returnDate} 00:00:00`,
            createdBy: ctx.user.id,
            notes: `Return ${returnNumber} for ${purchase.purchaseInvoiceNumber}`,
          });
        }

        const journal = await postBalancedJournal(tx, {
          branchId: branch.branchId,
          fiscalYearId: period.fiscalYearId,
          periodId: period.periodId,
          journalDate: input.returnDate,
          sourceType: "PURCHASE_RETURN",
          sourceId: purchaseReturnId,
          description: `Purchase return ${returnNumber} for ${purchase.purchaseInvoiceNumber}`,
          createdBy: ctx.user.id,
          lines: [
            { accountId: accountsByCode.get("2000")!, contactId: supplier.contactId, debit: returnTotal, credit: "0.00", description: `Return ${returnNumber} (${purchase.purchaseInvoiceNumber})` },
            { accountId: accountsByCode.get("1300")!, contactId: supplier.contactId, debit: "0.00", credit: returnTotal, description: `Return ${returnNumber}` },
          ],
        });
        await tx.update(purchaseReturns).set({ journalId: journal.journalId }).where(eq(purchaseReturns.purchaseReturnId, purchaseReturnId));

        const currentDue = moneyToCents(purchase.dueAmount);
        const appliedToDue = returnTotalCents < currentDue ? returnTotalCents : currentDue;
        const nextDue = currentDue - appliedToDue;
        const overpaidDebit = returnTotalCents - appliedToDue;
        const paidCents = moneyToCents(purchase.paidAmount);
        const nextPaymentStatus = nextDue === 0n && paidCents > 0n
          ? "PAID"
          : paidCents > 0n
            ? "PARTIAL"
            : "UNPAID";
        await tx.update(purchaseInvoices).set({
          dueAmount: centsToMoney(nextDue),
          paymentStatus: nextPaymentStatus,
          purchaseStatus: allItemsReturned ? "RETURNED" : "FINALIZED",
        }).where(eq(purchaseInvoices.purchaseId, purchase.purchaseId));

        let debitNoteNumber: string | null = null;
        if (overpaidDebit > 0n) {
          debitNoteNumber = reference("DN");
          await tx.insert(purchaseDebitNotes).values({
            purchaseReturnId,
            debitNoteNumber,
            supplierId: purchase.supplierId,
            debitAmount: centsToMoney(overpaidDebit),
            debitDate: input.returnDate,
            status: "ISSUED",
            journalId: journal.journalId,
          });
        }

        await tx.insert(auditLogs).values({
          userId: ctx.user.id,
          branchId: branch.branchId,
          action: "RETURNED",
          moduleName: "purchases",
          recordType: "purchase_return",
          recordId: String(purchaseReturnId),
          newValues: {
            returnNumber,
            invoiceNumber: purchase.purchaseInvoiceNumber,
            returnTotal,
            appliedToDue: centsToMoney(appliedToDue),
            overpaidDebit: centsToMoney(overpaidDebit),
            debitNoteNumber,
            journalNumber: journal.journalNumber,
            purchaseStatus: allItemsReturned ? "RETURNED" : "FINALIZED",
          },
        });
        return {
          purchaseReturnId,
          returnNumber,
          journalNumber: journal.journalNumber,
          totalAmount: returnTotal,
          debitNoteNumber,
          debitAmount: centsToMoney(overpaidDebit),
          purchaseStatus: allItemsReturned ? "RETURNED" as const : "FINALIZED" as const,
        };
      });
    }),
    receiveRefund: erpProcedure("purchases", "refund").input(purchaseRefundInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const refundCents = moneyToCents(input.amount);

      return db.transaction(async tx => {
        const [ret] = await tx.select().from(purchaseReturns).where(and(
          eq(purchaseReturns.purchaseReturnId, input.purchaseReturnId),
          eq(purchaseReturns.branchId, branch.branchId),
        )).for("update").limit(1);
        if (!ret) throw new TRPCError({ code: "NOT_FOUND", message: "Purchase return was not found in the active branch." });
        if (ret.returnStatus !== "COMPLETED") {
          throw new TRPCError({ code: "CONFLICT", message: "Only completed purchase returns can receive refunds." });
        }
        const [purchase] = await tx.select().from(purchaseInvoices).where(and(
          eq(purchaseInvoices.purchaseId, ret.purchaseId),
          eq(purchaseInvoices.branchId, branch.branchId),
        )).for("update").limit(1);
        if (!purchase) throw new TRPCError({ code: "NOT_FOUND", message: "Associated purchase invoice was not found." });

        const [debitNote] = await tx.select().from(purchaseDebitNotes)
          .where(eq(purchaseDebitNotes.purchaseReturnId, ret.purchaseReturnId))
          .for("update")
          .limit(1);
        if (!debitNote || debitNote.status !== "ISSUED") {
          throw new TRPCError({ code: "CONFLICT", message: "This purchase return has no open refundable debit note balance." });
        }
        const [refundedForReturnRow] = await tx.select({
          total: sql<string>`coalesce(sum(${purchaseRefunds.amount}), 0)`,
        }).from(purchaseRefunds)
          .where(and(eq(purchaseRefunds.purchaseReturnId, ret.purchaseReturnId), eq(purchaseRefunds.status, "COMPLETED")));
        const refundedForReturn = moneyToCents(refundedForReturnRow.total);
        const maxRefundable = moneyToCents(debitNote.debitAmount) - refundedForReturn;
        if (maxRefundable <= 0n || refundCents > maxRefundable) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `Refund exceeds the refundable debit note balance (${centsToMoney(maxRefundable > 0n ? maxRefundable : 0n)}).`,
          });
        }

        const [supplier] = await tx.select({ contactId: contacts.contactId })
          .from(supplierProfiles)
          .innerJoin(contacts, eq(supplierProfiles.contactId, contacts.contactId))
          .where(and(eq(supplierProfiles.supplierId, purchase.supplierId), eq(contacts.branchId, branch.branchId)))
          .limit(1);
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
        const [method] = await tx.select({ methodName: paymentMethods.methodName }).from(paymentMethods)
          .where(and(
            eq(paymentMethods.paymentMethodId, input.paymentMethodId),
            eq(paymentMethods.status, 1),
            eq(paymentMethods.affectsCash, 1),
          )).limit(1);
        if (!method) throw new TRPCError({ code: "BAD_REQUEST", message: "Select an active payment method that records a cash or bank movement." });

        const period = await resolveOpenPeriod(tx, branch.branchId, input.refundDate, "refund date");
        const accountsByCode = await getActiveAccountsByCode(
          tx,
          branch.branchId,
          ["2000"],
          "Configure the active Accounts Payable account (code 2000) before receiving supplier refunds.",
        );
        const amount = centsToMoney(refundCents);
        const [refundResult] = await tx.insert(purchaseRefunds).values({
          purchaseReturnId: ret.purchaseReturnId,
          financialAccountId: account.accountId,
          amount,
          refundMethod: method.methodName,
          refundDate: `${input.refundDate} 00:00:00`,
          referenceNumber: input.referenceNumber || null,
          status: "COMPLETED",
        });
        const refundId = Number((refundResult as { insertId?: number }).insertId);
        const journal = await postBalancedJournal(tx, {
          branchId: branch.branchId,
          fiscalYearId: period.fiscalYearId,
          periodId: period.periodId,
          journalDate: input.refundDate,
          sourceType: "PURCHASE_REFUND",
          sourceId: refundId,
          description: `Supplier refund for ${ret.returnNumber}`,
          createdBy: ctx.user.id,
          lines: [
            { accountId: account.glAccountId, contactId: supplier.contactId, debit: amount, credit: "0.00", description: `Refund ${input.referenceNumber ?? ret.returnNumber}`.trim() },
            { accountId: accountsByCode.get("2000")!, contactId: supplier.contactId, debit: "0.00", credit: amount, description: `Refund ${ret.returnNumber}` },
          ],
        });
        await tx.update(purchaseRefunds).set({ journalId: journal.journalId }).where(eq(purchaseRefunds.refundId, refundId));
        await tx.update(financialAccounts).set({
          currentBalance: centsToMoney(moneyToCents(account.currentBalance) + refundCents),
        }).where(eq(financialAccounts.accountId, account.accountId));

        if (refundedForReturn + refundCents >= moneyToCents(debitNote.debitAmount)) {
          await tx.update(purchaseDebitNotes).set({ status: "APPLIED" })
            .where(eq(purchaseDebitNotes.debitNoteId, debitNote.debitNoteId));
        }
        const [totalRefundedForPurchaseRow] = await tx.select({
          total: sql<string>`coalesce(sum(${purchaseRefunds.amount}), 0)`,
        }).from(purchaseRefunds)
          .innerJoin(purchaseReturns, eq(purchaseRefunds.purchaseReturnId, purchaseReturns.purchaseReturnId))
          .where(and(eq(purchaseReturns.purchaseId, purchase.purchaseId), eq(purchaseRefunds.status, "COMPLETED")));
        const totalRefundedForPurchase = moneyToCents(totalRefundedForPurchaseRow.total);
        const paidCents = moneyToCents(purchase.paidAmount);
        if (paidCents > 0n && totalRefundedForPurchase >= paidCents && purchase.purchaseStatus === "RETURNED") {
          await tx.update(purchaseInvoices).set({ paymentStatus: "REFUNDED" }).where(eq(purchaseInvoices.purchaseId, purchase.purchaseId));
        }

        await tx.insert(auditLogs).values({
          userId: ctx.user.id,
          branchId: branch.branchId,
          action: "RECEIVED_REFUND",
          moduleName: "purchases",
          recordType: "purchase_refund",
          recordId: String(refundId),
          newValues: {
            returnNumber: ret.returnNumber,
            invoiceNumber: purchase.purchaseInvoiceNumber,
            refundAmount: amount,
            refundMethod: method.methodName,
            journalNumber: journal.journalNumber,
          },
        });
        return {
          refundId,
          journalNumber: journal.journalNumber,
          refundAmount: amount,
          remainingRefundable: centsToMoney(maxRefundable - refundCents),
        };
      });
    }),
    applyDebitNote: erpProcedure("purchases", "refund").input(applyDebitNoteInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      return db.transaction(async tx => {
        const [debitNote] = await tx.select().from(purchaseDebitNotes)
          .where(eq(purchaseDebitNotes.debitNoteId, input.debitNoteId))
          .for("update")
          .limit(1);
        if (!debitNote) throw new TRPCError({ code: "NOT_FOUND", message: "Debit note was not found." });
        const [sourceReturn] = await tx.select({
          purchaseId: purchaseReturns.purchaseId,
          branchId: purchaseReturns.branchId,
        }).from(purchaseReturns)
          .where(and(eq(purchaseReturns.purchaseReturnId, debitNote.purchaseReturnId), eq(purchaseReturns.branchId, branch.branchId)))
          .limit(1);
        if (!sourceReturn) throw new TRPCError({ code: "NOT_FOUND", message: "Debit note was not found in the active branch." });
        if (debitNote.status !== "ISSUED") {
          throw new TRPCError({ code: "CONFLICT", message: "Only issued debit notes can be applied." });
        }
        const [refundedRow] = await tx.select({
          total: sql<string>`coalesce(sum(${purchaseRefunds.amount}), 0)`,
        }).from(purchaseRefunds)
          .where(and(eq(purchaseRefunds.purchaseReturnId, debitNote.purchaseReturnId), eq(purchaseRefunds.status, "COMPLETED")));
        const availableDebit = moneyToCents(debitNote.debitAmount) - moneyToCents(refundedRow.total);
        if (availableDebit <= 0n) {
          throw new TRPCError({ code: "CONFLICT", message: "This debit note has no remaining balance to apply." });
        }
        const [targetPurchase] = await tx.select().from(purchaseInvoices).where(and(
          eq(purchaseInvoices.purchaseId, input.targetPurchaseId),
          eq(purchaseInvoices.branchId, branch.branchId),
          isNull(purchaseInvoices.deletedAt),
        )).for("update").limit(1);
        if (!targetPurchase) throw new TRPCError({ code: "NOT_FOUND", message: "Target purchase invoice was not found." });
        if (targetPurchase.purchaseId === sourceReturn.purchaseId) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Choose a different invoice than the one that generated this debit note." });
        }
        if (targetPurchase.purchaseStatus !== "FINALIZED" || targetPurchase.supplierId !== debitNote.supplierId) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Select a finalized invoice belonging to the same supplier." });
        }
        const targetDue = moneyToCents(targetPurchase.dueAmount);
        if (targetDue < availableDebit) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `Target invoice balance (${centsToMoney(targetDue)}) must be at least the remaining debit note amount (${centsToMoney(availableDebit)}).`,
          });
        }
        const nextDue = targetDue - availableDebit;
        const nextPaid = moneyToCents(targetPurchase.paidAmount) + availableDebit;
        await tx.update(purchaseInvoices).set({
          paidAmount: centsToMoney(nextPaid),
          dueAmount: centsToMoney(nextDue),
          paymentStatus: nextDue === 0n ? "PAID" : "PARTIAL",
        }).where(eq(purchaseInvoices.purchaseId, targetPurchase.purchaseId));
        await tx.update(purchaseDebitNotes).set({ status: "APPLIED" })
          .where(eq(purchaseDebitNotes.debitNoteId, debitNote.debitNoteId));
        await tx.insert(auditLogs).values({
          userId: ctx.user.id,
          branchId: branch.branchId,
          action: "APPLIED_DEBIT_NOTE",
          moduleName: "purchases",
          recordType: "purchase_debit_note",
          recordId: String(debitNote.debitNoteId),
          newValues: {
            debitNoteNumber: debitNote.debitNoteNumber,
            targetInvoiceNumber: targetPurchase.purchaseInvoiceNumber,
            appliedAmount: centsToMoney(availableDebit),
            remainingDue: centsToMoney(nextDue),
          },
        });
        return {
          debitNoteId: debitNote.debitNoteId,
          targetPurchaseId: targetPurchase.purchaseId,
          appliedAmount: centsToMoney(availableDebit),
          dueAmount: centsToMoney(nextDue),
        };
      });
    }),
    options: erpProcedure("purchases", "create").query(async () => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const [supplierRows, catalog] = await Promise.all([
        db.select({ id: supplierProfiles.supplierId, name: contacts.contactName })
          .from(supplierProfiles).innerJoin(contacts, eq(supplierProfiles.contactId, contacts.contactId))
          .where(and(
            eq(contacts.branchId, branch.branchId),
            eq(contacts.status, 1),
            isNull(contacts.deletedAt),
          )).orderBy(asc(contacts.contactName)),
        getCatalogOptionsForBranch(db, branch.branchId),
      ]);
      return { suppliers: supplierRows, ...catalog };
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
      const items = await resolveDocumentLines(db, branch.branchId, input.lines);
      const subtotal = items.reduce((sum, item) => sum + moneyToCents(item.purchaseLineTotal), 0n);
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
          variantId: item.variantId,
          unitId: item.unitId,
          unitQuantity: item.unitQuantity,
          conversionFactor: item.conversionFactor,
          quantity: item.quantity,
          unitCost: item.unitCost,
          lineTotal: item.purchaseLineTotal,
        })));
        const [created] = await tx.select().from(purchaseInvoices).where(eq(purchaseInvoices.purchaseId, purchaseId)).limit(1);
        await tx.insert(auditLogs).values({
          userId: ctx.user.id,
          branchId: branch.branchId,
          action: "CREATED_DRAFT",
          moduleName: "purchases",
          recordType: "purchase_invoice",
          recordId: String(purchaseId),
          newValues: {
            purchaseInvoiceNumber: created.purchaseInvoiceNumber,
            supplierId: input.supplierId,
            grandTotal: created.grandTotal,
            lineCount: items.length,
          },
          ...extractAuditRequestMeta(ctx.req),
        });
        return created;
      });
    }),
  }),

  expenses: router({
    options: erpProcedure("expenses", "create").query(async () => {
      const db = await requiredDb();
      return db.select({ id: expenseCategories.categoryId, name: expenseCategories.categoryName })
        .from(expenseCategories).where(and(eq(expenseCategories.status, 1), isNull(expenseCategories.deletedAt)))
        .orderBy(asc(expenseCategories.categoryName));
    }),
    payeeOptions: erpProcedure("expenses", "create").query(async () => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      return db.select({
        id: contacts.contactId,
        name: contacts.contactName,
        type: contacts.contactType,
      }).from(contacts).where(and(
        eq(contacts.branchId, branch.branchId),
        eq(contacts.status, 1),
        isNull(contacts.deletedAt),
      )).orderBy(asc(contacts.contactName));
    }),
    approvalOptions: erpProcedure("expenses", "approve").query(async () => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      return { periods: await getOpenAccountingPeriods(db, branch.branchId) };
    }),
    paymentOptions: erpProcedure("expenses", "pay").query(async () => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const [{ accounts, methods }, periods] = await Promise.all([
        getActiveCashAccountsAndMethods(db, branch.branchId),
        getOpenAccountingPeriods(db, branch.branchId),
      ]);
      return { accounts, methods, periods };
    }),
    list: erpProcedure("expenses", "view").input(z.object({ search: z.string().trim().max(100).optional() }).optional()).query(async ({ input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const { items } = await fetchBranchExpenses(db, branch.branchId, { search: input?.search, limit: 500, offset: 0 });
      return items;
    }),
    page: erpProcedure("expenses", "view").input(pageQueryInput).query(async ({ input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const { page, pageSize, offset } = normalizePageParams(input);
      const { items, total } = await fetchBranchExpenses(db, branch.branchId, { search: input?.search, limit: pageSize, offset });
      return buildPaginatedResult(items, total, page, pageSize);
    }),
    payments: erpProcedure("expenses", "view").query(async () => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      return db.select({
        expensePaymentId: expensePayments.expensePaymentId,
        expenseId: expensePayments.expenseId,
        expenseNumber: expenses.expenseNumber,
        categoryName: expenseCategories.categoryName,
        accountName: financialAccounts.accountName,
        amount: expensePayments.amount,
        paymentDate: expensePayments.paymentDate,
        paymentMethod: expensePayments.paymentMethod,
        status: expensePayments.status,
      }).from(expensePayments)
        .innerJoin(expenses, eq(expensePayments.expenseId, expenses.expenseId))
        .innerJoin(expenseCategories, eq(expenses.categoryId, expenseCategories.categoryId))
        .innerJoin(financialAccounts, eq(expensePayments.financialAccountId, financialAccounts.accountId))
        .where(eq(expenses.branchId, branch.branchId))
        .orderBy(desc(expensePayments.paymentDate), desc(expensePayments.expensePaymentId))
        .limit(500);
    }),
    createPending: erpProcedure("expenses", "create").input(expenseInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      return db.transaction(async tx => {
        const [category] = await tx.select({ categoryId: expenseCategories.categoryId, categoryName: expenseCategories.categoryName })
          .from(expenseCategories)
          .where(and(eq(expenseCategories.categoryId, input.categoryId), eq(expenseCategories.status, 1), isNull(expenseCategories.deletedAt)))
          .limit(1);
        if (!category) throw new TRPCError({ code: "BAD_REQUEST", message: "Expense category was not found." });
        if (input.payeeContactId) {
          const [payee] = await tx.select({ contactId: contacts.contactId }).from(contacts).where(and(
            eq(contacts.contactId, input.payeeContactId),
            eq(contacts.branchId, branch.branchId),
            eq(contacts.status, 1),
            isNull(contacts.deletedAt),
          )).limit(1);
          if (!payee) throw new TRPCError({ code: "BAD_REQUEST", message: "Selected payee was not found in the active branch." });
        }
        const expenseNumber = reference("EXP");
        const amount = decimal(input.totalAmount);
        const [result] = await tx.insert(expenses).values({
          branchId: branch.branchId,
          categoryId: input.categoryId,
          payeeContactId: input.payeeContactId ?? null,
          expenseNumber,
          expenseDate: input.expenseDate,
          description: input.description,
          referenceNumber: input.referenceNumber || null,
          subtotal: amount,
          totalAmount: amount,
          approvalStatus: "PENDING",
          expenseStatus: "UNPAID",
          createdBy: ctx.user.id,
        });
        const expenseId = Number((result as { insertId?: number }).insertId);
        await tx.insert(auditLogs).values({
          userId: ctx.user.id,
          branchId: branch.branchId,
          action: "CREATED",
          moduleName: "expenses",
          recordType: "expense",
          recordId: String(expenseId),
          newValues: {
            expenseNumber,
            categoryName: category.categoryName,
            expenseDate: input.expenseDate,
            totalAmount: amount,
            approvalStatus: "PENDING",
          },
        });
        const [created] = await tx.select().from(expenses).where(eq(expenses.expenseId, expenseId)).limit(1);
        return created;
      });
    }),
    approve: erpProcedure("expenses", "approve").input(expenseApproveInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      return db.transaction(async tx => {
        const [expense] = await tx.select().from(expenses).where(and(
          eq(expenses.expenseId, input.expenseId),
          eq(expenses.branchId, branch.branchId),
          isNull(expenses.deletedAt),
        )).for("update").limit(1);
        if (!expense) throw new TRPCError({ code: "NOT_FOUND", message: "Expense was not found in the active branch." });
        if ((expense.approvalStatus !== "PENDING" && expense.approvalStatus !== "DRAFT") || expense.journalId) {
          throw new TRPCError({ code: "CONFLICT", message: "Only an unposted pending or draft expense can be approved." });
        }
        const totalCents = moneyToCents(expense.totalAmount);
        if (totalCents <= 0n) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Expense total must be greater than zero." });
        }
        const period = await resolveOpenPeriod(tx, branch.branchId, input.postingDate, "approval posting date");
        const accountsByCode = await getActiveAccountsByCode(
          tx,
          branch.branchId,
          ["6000", "2000"],
          "Configure active Operating Expenses (6000) and Accounts Payable (2000) accounts before approving expenses.",
        );
        const amount = centsToMoney(totalCents);
        const journal = await postBalancedJournal(tx, {
          branchId: branch.branchId,
          fiscalYearId: period.fiscalYearId,
          periodId: period.periodId,
          journalDate: input.postingDate,
          sourceType: "EXPENSE_APPROVAL",
          sourceId: expense.expenseId,
          description: `Expense ${expense.expenseNumber}: ${expense.description ?? ""}`.trim().slice(0, 255),
          createdBy: ctx.user.id,
          lines: [
            { accountId: accountsByCode.get("6000")!, contactId: expense.payeeContactId, debit: amount, credit: "0.00", description: expense.description },
            { accountId: accountsByCode.get("2000")!, contactId: expense.payeeContactId, debit: "0.00", credit: amount, description: `Expense ${expense.expenseNumber}` },
          ],
        });
        const approvedAt = new Date().toISOString().slice(0, 19).replace("T", " ");
        await tx.update(expenses).set({
          approvalStatus: "APPROVED",
          expenseStatus: "UNPAID",
          journalId: journal.journalId,
          approvedBy: ctx.user.id,
          approvedAt,
        }).where(eq(expenses.expenseId, expense.expenseId));
        await tx.insert(auditLogs).values({
          userId: ctx.user.id,
          branchId: branch.branchId,
          action: "APPROVED",
          moduleName: "expenses",
          recordType: "expense",
          recordId: String(expense.expenseId),
          oldValues: { approvalStatus: expense.approvalStatus },
          newValues: {
            expenseNumber: expense.expenseNumber,
            approvalStatus: "APPROVED",
            totalAmount: amount,
            journalNumber: journal.journalNumber,
            postingDate: input.postingDate,
          },
        });
        return { expenseId: expense.expenseId, journalNumber: journal.journalNumber, approvalStatus: "APPROVED" as const };
      });
    }),
    reject: erpProcedure("expenses", "approve").input(expenseRejectInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      return db.transaction(async tx => {
        const [expense] = await tx.select().from(expenses).where(and(
          eq(expenses.expenseId, input.expenseId),
          eq(expenses.branchId, branch.branchId),
          isNull(expenses.deletedAt),
        )).for("update").limit(1);
        if (!expense) throw new TRPCError({ code: "NOT_FOUND", message: "Expense was not found in the active branch." });
        if ((expense.approvalStatus !== "PENDING" && expense.approvalStatus !== "DRAFT") || expense.journalId) {
          throw new TRPCError({ code: "CONFLICT", message: "Only an unposted pending or draft expense can be rejected." });
        }
        const [existingPayment] = await tx.select({ expensePaymentId: expensePayments.expensePaymentId })
          .from(expensePayments)
          .where(and(eq(expensePayments.expenseId, expense.expenseId), eq(expensePayments.status, "COMPLETED")))
          .limit(1);
        if (existingPayment) {
          throw new TRPCError({ code: "CONFLICT", message: "Expenses with recorded payments cannot be rejected." });
        }
        const approvedAt = new Date().toISOString().slice(0, 19).replace("T", " ");
        await tx.update(expenses).set({
          approvalStatus: "REJECTED",
          approvedBy: ctx.user.id,
          approvedAt,
        }).where(eq(expenses.expenseId, expense.expenseId));
        await tx.insert(auditLogs).values({
          userId: ctx.user.id,
          branchId: branch.branchId,
          action: "REJECTED",
          moduleName: "expenses",
          recordType: "expense",
          recordId: String(expense.expenseId),
          oldValues: { approvalStatus: expense.approvalStatus },
          newValues: { expenseNumber: expense.expenseNumber, approvalStatus: "REJECTED", reason: input.reason },
        });
        return { expenseId: expense.expenseId, approvalStatus: "REJECTED" as const };
      });
    }),
    cancel: erpProcedure("expenses", "approve").input(expenseCancelInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      return db.transaction(async tx => {
        const [expense] = await tx.select().from(expenses).where(and(
          eq(expenses.expenseId, input.expenseId),
          eq(expenses.branchId, branch.branchId),
          isNull(expenses.deletedAt),
        )).for("update").limit(1);
        if (!expense) throw new TRPCError({ code: "NOT_FOUND", message: "Expense was not found in the active branch." });
        if (expense.approvalStatus === "CANCELLED" || expense.approvalStatus === "REJECTED") {
          throw new TRPCError({ code: "CONFLICT", message: "This expense can no longer be cancelled." });
        }
        const [existingPayment] = await tx.select({ expensePaymentId: expensePayments.expensePaymentId })
          .from(expensePayments)
          .where(and(eq(expensePayments.expenseId, expense.expenseId), eq(expensePayments.status, "COMPLETED")))
          .limit(1);
        if (existingPayment) {
          throw new TRPCError({ code: "CONFLICT", message: "Approved expenses with recorded payments cannot be cancelled." });
        }

        if (expense.approvalStatus === "PENDING" || expense.approvalStatus === "DRAFT") {
          if (expense.journalId) {
            throw new TRPCError({ code: "CONFLICT", message: "Cannot cancel an expense that already references a journal entry." });
          }
          await tx.update(expenses).set({
            approvalStatus: "CANCELLED",
            expenseStatus: "UNPAID",
          }).where(eq(expenses.expenseId, expense.expenseId));
          await tx.insert(auditLogs).values({
            userId: ctx.user.id,
            branchId: branch.branchId,
            action: "CANCELLED",
            moduleName: "expenses",
            recordType: "expense",
            recordId: String(expense.expenseId),
            oldValues: { approvalStatus: expense.approvalStatus },
            newValues: { expenseNumber: expense.expenseNumber, approvalStatus: "CANCELLED", reason: input.reason },
          });
          return { expenseId: expense.expenseId, approvalStatus: "CANCELLED" as const, reversalJournalNumber: null };
        }

        if (!expense.journalId) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Approved expense is missing its accounting journal." });
        }
        const reversal = await reversePostedJournal(tx, {
          branchId: branch.branchId,
          journalId: expense.journalId,
          journalDate: input.cancelDate,
          description: `Cancel expense ${expense.expenseNumber}: ${input.reason}`.slice(0, 255),
          createdBy: ctx.user.id,
        });
        await tx.update(expenses).set({
          approvalStatus: "CANCELLED",
          expenseStatus: "UNPAID",
        }).where(eq(expenses.expenseId, expense.expenseId));
        await tx.insert(auditLogs).values({
          userId: ctx.user.id,
          branchId: branch.branchId,
          action: "CANCELLED",
          moduleName: "expenses",
          recordType: "expense",
          recordId: String(expense.expenseId),
          oldValues: { approvalStatus: "APPROVED" },
          newValues: {
            expenseNumber: expense.expenseNumber,
            approvalStatus: "CANCELLED",
            reversalJournalNumber: reversal.journalNumber,
            reason: input.reason,
          },
        });
        return { expenseId: expense.expenseId, approvalStatus: "CANCELLED" as const, reversalJournalNumber: reversal.journalNumber };
      });
    }),
    pay: erpProcedure("expenses", "pay").input(expensePayInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const paymentCents = moneyToCents(input.amount);
      return db.transaction(async tx => {
        const [expense] = await tx.select().from(expenses).where(and(
          eq(expenses.expenseId, input.expenseId),
          eq(expenses.branchId, branch.branchId),
          isNull(expenses.deletedAt),
        )).for("update").limit(1);
        if (!expense) throw new TRPCError({ code: "NOT_FOUND", message: "Expense was not found in the active branch." });
        if (expense.approvalStatus !== "APPROVED") {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Only approved expenses can be paid." });
        }
        const [paidRow] = await tx.select({
          paidTotal: sql<string>`coalesce(sum(${expensePayments.amount}), 0)`,
        }).from(expensePayments)
          .where(and(eq(expensePayments.expenseId, expense.expenseId), eq(expensePayments.status, "COMPLETED")));
        const alreadyPaidCents = moneyToCents(paidRow.paidTotal);
        const totalCents = moneyToCents(expense.totalAmount);
        const dueCents = totalCents > alreadyPaidCents ? totalCents - alreadyPaidCents : 0n;
        if (dueCents <= 0n) {
          throw new TRPCError({ code: "CONFLICT", message: "This expense has already been paid in full." });
        }
        if (paymentCents > dueCents) {
          throw new TRPCError({ code: "BAD_REQUEST", message: `Payment exceeds remaining expense balance (${centsToMoney(dueCents)}).` });
        }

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
        if (paymentCents > accountBalance) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "The selected financial account does not have enough recorded balance." });
        }
        const [method] = await tx.select({ methodName: paymentMethods.methodName }).from(paymentMethods)
          .where(and(
            eq(paymentMethods.paymentMethodId, input.paymentMethodId),
            eq(paymentMethods.status, 1),
            eq(paymentMethods.affectsCash, 1),
          )).limit(1);
        if (!method) throw new TRPCError({ code: "BAD_REQUEST", message: "Select an active payment method that records a cash or bank movement." });

        const period = await resolveOpenPeriod(tx, branch.branchId, input.paymentDate, "payment date");
        const accountsByCode = await getActiveAccountsByCode(
          tx,
          branch.branchId,
          ["2000"],
          "Configure the active Accounts Payable account (code 2000) before paying expenses.",
        );
        const amount = centsToMoney(paymentCents);
        const [paymentResult] = await tx.insert(expensePayments).values({
          expenseId: expense.expenseId,
          financialAccountId: account.accountId,
          amount,
          paymentDate: `${input.paymentDate} 00:00:00`,
          paymentMethod: method.methodName,
          status: "COMPLETED",
        });
        const expensePaymentId = Number((paymentResult as { insertId?: number }).insertId);
        const journal = await postBalancedJournal(tx, {
          branchId: branch.branchId,
          fiscalYearId: period.fiscalYearId,
          periodId: period.periodId,
          journalDate: input.paymentDate,
          sourceType: "EXPENSE_PAYMENT",
          sourceId: expensePaymentId,
          description: `Expense payment for ${expense.expenseNumber}`,
          createdBy: ctx.user.id,
          lines: [
            { accountId: accountsByCode.get("2000")!, contactId: expense.payeeContactId, debit: amount, credit: "0.00", description: `Expense ${expense.expenseNumber}` },
            { accountId: account.glAccountId, contactId: expense.payeeContactId, debit: "0.00", credit: amount, description: `Payment ${input.referenceNumber ?? expense.expenseNumber}`.trim() },
          ],
        });
        await tx.update(expensePayments).set({ journalId: journal.journalId })
          .where(eq(expensePayments.expensePaymentId, expensePaymentId));
        await tx.update(financialAccounts).set({
          currentBalance: centsToMoney(accountBalance - paymentCents),
        }).where(eq(financialAccounts.accountId, account.accountId));

        const remainingDue = dueCents - paymentCents;
        const nextStatus = remainingDue === 0n ? "PAID" as const : "PARTIAL" as const;
        await tx.update(expenses).set({
          expenseStatus: nextStatus,
          financialAccountId: account.accountId,
          paymentMethod: method.methodName,
          referenceNumber: input.referenceNumber || expense.referenceNumber,
        }).where(eq(expenses.expenseId, expense.expenseId));
        await tx.insert(auditLogs).values({
          userId: ctx.user.id,
          branchId: branch.branchId,
          action: "PAID",
          moduleName: "expenses",
          recordType: "expense_payment",
          recordId: String(expensePaymentId),
          newValues: {
            expenseNumber: expense.expenseNumber,
            paymentAmount: amount,
            remainingDue: centsToMoney(remainingDue),
            paymentMethod: method.methodName,
            journalNumber: journal.journalNumber,
            expenseStatus: nextStatus,
          },
        });
        return {
          expensePaymentId,
          journalNumber: journal.journalNumber,
          dueAmount: centsToMoney(remainingDue),
          expenseStatus: nextStatus,
        };
      });
    }),
  }),

  dayBook: router({
    list: erpProcedure("daybook", "view").query(async () => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const { items } = await fetchBranchDaybookReport(db, branch.branchId, { limit: 500, offset: 0 });
      return items;
    }),
    page: erpProcedure("daybook", "view").input(pageQueryInput).query(async ({ input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const { page, pageSize, offset } = normalizePageParams(input);
      const { items, total } = await fetchBranchDaybookReport(db, branch.branchId, { search: input?.search, limit: pageSize, offset });
      return buildPaginatedResult(items, total, page, pageSize);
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
    transferOptions: erpProcedure("daybook", "transfer").query(async () => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const [accounts, periods] = await Promise.all([
        db.select({
          accountId: financialAccounts.accountId,
          accountName: financialAccounts.accountName,
          accountType: financialAccounts.accountType,
          currentBalance: financialAccounts.currentBalance,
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
        getOpenAccountingPeriods(db, branch.branchId),
      ]);
      return { accounts, periods };
    }),
    transfers: erpProcedure("daybook", "view").query(async () => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const { items } = await fetchBranchTransfers(db, branch.branchId, { limit: 500, offset: 0 });
      return items;
    }),
    transfersPage: erpProcedure("daybook", "view").input(pageQueryInput).query(async ({ input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const { page, pageSize, offset } = normalizePageParams(input);
      const { items, total } = await fetchBranchTransfers(db, branch.branchId, { search: input?.search, limit: pageSize, offset });
      return buildPaginatedResult(items, total, page, pageSize);
    }),
    transferAccounts: erpProcedure("daybook", "transfer").input(accountTransferInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const transferCents = moneyToCents(input.amount);
      const referenceNumber = input.referenceNumber || reference("ATRF");

      return db.transaction(async tx => {
        const accountIds = [input.fromAccountId, input.toAccountId].sort((a, b) => a - b);
        const lockedAccounts = await tx.select({
          accountId: financialAccounts.accountId,
          accountName: financialAccounts.accountName,
          glAccountId: financialAccounts.glAccountId,
          currentBalance: financialAccounts.currentBalance,
        }).from(financialAccounts)
          .innerJoin(chartOfAccounts, eq(financialAccounts.glAccountId, chartOfAccounts.accountId))
          .where(and(
            inArray(financialAccounts.accountId, accountIds),
            eq(financialAccounts.branchId, branch.branchId),
            eq(financialAccounts.status, 1),
            eq(chartOfAccounts.status, 1),
            eq(chartOfAccounts.accountType, "ASSET"),
            isNull(chartOfAccounts.deletedAt),
            or(isNull(chartOfAccounts.branchId), eq(chartOfAccounts.branchId, branch.branchId)),
          ))
          .orderBy(asc(financialAccounts.accountId))
          .for("update");
        if (lockedAccounts.length !== 2) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Both accounts must be active cash or bank accounts in this branch." });
        }
        const fromAccount = lockedAccounts.find(account => account.accountId === input.fromAccountId)!;
        const toAccount = lockedAccounts.find(account => account.accountId === input.toAccountId)!;
        if (fromAccount.glAccountId === toAccount.glAccountId) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Both accounts must map to distinct general ledger accounts." });
        }
        const fromBalance = moneyToCents(fromAccount.currentBalance);
        if (transferCents > fromBalance) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `Insufficient balance in ${fromAccount.accountName}. Available: ${centsToMoney(fromBalance)}.`,
          });
        }
        const period = await resolveOpenPeriod(tx, branch.branchId, input.transferDate, "transfer date");
        const amount = centsToMoney(transferCents);
        const description = input.description || `Transfer from ${fromAccount.accountName} to ${toAccount.accountName}`;

        const [transferResult] = await tx.insert(accountTransfers).values({
          branchId: branch.branchId,
          fromAccountId: fromAccount.accountId,
          toAccountId: toAccount.accountId,
          amount,
          transferDate: `${input.transferDate} 00:00:00`,
          referenceNumber,
          description: description.slice(0, 255),
          status: "POSTED",
          createdBy: ctx.user.id,
        });
        const transferId = Number((transferResult as { insertId?: number }).insertId);
        const journal = await postBalancedJournal(tx, {
          branchId: branch.branchId,
          fiscalYearId: period.fiscalYearId,
          periodId: period.periodId,
          journalDate: input.transferDate,
          sourceType: "ACCOUNT_TRANSFER",
          sourceId: transferId,
          description: description.slice(0, 255),
          createdBy: ctx.user.id,
          lines: [
            { accountId: toAccount.glAccountId, contactId: null, debit: amount, credit: "0.00", description: `Transfer in (${referenceNumber})` },
            { accountId: fromAccount.glAccountId, contactId: null, debit: "0.00", credit: amount, description: `Transfer out (${referenceNumber})` },
          ],
        });
        await tx.update(accountTransfers).set({ journalId: journal.journalId })
          .where(eq(accountTransfers.transferId, transferId));
        await tx.update(financialAccounts).set({
          currentBalance: centsToMoney(fromBalance - transferCents),
        }).where(eq(financialAccounts.accountId, fromAccount.accountId));
        await tx.update(financialAccounts).set({
          currentBalance: centsToMoney(moneyToCents(toAccount.currentBalance) + transferCents),
        }).where(eq(financialAccounts.accountId, toAccount.accountId));
        await tx.insert(auditLogs).values({
          userId: ctx.user.id,
          branchId: branch.branchId,
          action: "TRANSFERRED",
          moduleName: "daybook",
          recordType: "account_transfer",
          recordId: String(transferId),
          newValues: {
            referenceNumber,
            fromAccountName: fromAccount.accountName,
            toAccountName: toAccount.accountName,
            amount,
            transferDate: input.transferDate,
            journalNumber: journal.journalNumber,
          },
        });
        return {
          transferId,
          referenceNumber,
          journalNumber: journal.journalNumber,
          amount,
          status: "POSTED" as const,
        };
      });
    }),
    cancelTransfer: erpProcedure("daybook", "transfer").input(accountTransferCancelInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      return db.transaction(async tx => {
        const [transfer] = await tx.select().from(accountTransfers).where(and(
          eq(accountTransfers.transferId, input.transferId),
          eq(accountTransfers.branchId, branch.branchId),
        )).for("update").limit(1);
        if (!transfer) throw new TRPCError({ code: "NOT_FOUND", message: "Account transfer was not found in the active branch." });
        if (transfer.status !== "POSTED" || !transfer.journalId) {
          throw new TRPCError({ code: "CONFLICT", message: "Only posted account transfers can be cancelled." });
        }

        const accountIds = [transfer.fromAccountId, transfer.toAccountId].sort((a, b) => a - b);
        const lockedAccounts = await tx.select({
          accountId: financialAccounts.accountId,
          accountName: financialAccounts.accountName,
          currentBalance: financialAccounts.currentBalance,
        }).from(financialAccounts)
          .where(and(
            inArray(financialAccounts.accountId, accountIds),
            eq(financialAccounts.branchId, branch.branchId),
          ))
          .orderBy(asc(financialAccounts.accountId))
          .for("update");
        if (lockedAccounts.length !== 2) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: "One or both transfer accounts are unavailable." });
        }
        const fromAccount = lockedAccounts.find(account => account.accountId === transfer.fromAccountId)!;
        const toAccount = lockedAccounts.find(account => account.accountId === transfer.toAccountId)!;
        const amountCents = moneyToCents(transfer.amount);
        const toBalance = moneyToCents(toAccount.currentBalance);
        if (amountCents > toBalance) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `Insufficient balance in ${toAccount.accountName} to reverse this transfer. Available: ${centsToMoney(toBalance)}.`,
          });
        }

        const reversal = await reversePostedJournal(tx, {
          branchId: branch.branchId,
          journalId: transfer.journalId,
          journalDate: input.cancelDate,
          description: `Cancel transfer ${transfer.referenceNumber ?? transfer.transferId}: ${input.reason}`.slice(0, 255),
          createdBy: ctx.user.id,
        });
        await tx.update(financialAccounts).set({
          currentBalance: centsToMoney(toBalance - amountCents),
        }).where(eq(financialAccounts.accountId, toAccount.accountId));
        await tx.update(financialAccounts).set({
          currentBalance: centsToMoney(moneyToCents(fromAccount.currentBalance) + amountCents),
        }).where(eq(financialAccounts.accountId, fromAccount.accountId));
        await tx.update(accountTransfers).set({ status: "CANCELLED" })
          .where(eq(accountTransfers.transferId, transfer.transferId));
        await tx.insert(auditLogs).values({
          userId: ctx.user.id,
          branchId: branch.branchId,
          action: "CANCELLED",
          moduleName: "daybook",
          recordType: "account_transfer",
          recordId: String(transfer.transferId),
          oldValues: { status: "POSTED" },
          newValues: {
            referenceNumber: transfer.referenceNumber,
            status: "CANCELLED",
            reversalJournalNumber: reversal.journalNumber,
            reason: input.reason,
          },
        });
        return {
          transferId: transfer.transferId,
          status: "CANCELLED" as const,
          reversalJournalNumber: reversal.journalNumber,
        };
      });
    }),
    capitalOptions: erpProcedure("daybook", "capital").query(async () => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const [accounts, equityAccounts, periods] = await Promise.all([
        db.select({
          accountId: financialAccounts.accountId,
          accountName: financialAccounts.accountName,
          accountType: financialAccounts.accountType,
          currentBalance: financialAccounts.currentBalance,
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
          accountId: chartOfAccounts.accountId,
          accountCode: chartOfAccounts.accountCode,
          accountName: chartOfAccounts.accountName,
        }).from(chartOfAccounts)
          .where(and(
            eq(chartOfAccounts.status, 1),
            eq(chartOfAccounts.accountType, "EQUITY"),
            isNull(chartOfAccounts.deletedAt),
            or(isNull(chartOfAccounts.branchId), eq(chartOfAccounts.branchId, branch.branchId)),
          )).orderBy(asc(chartOfAccounts.accountCode)),
        getOpenAccountingPeriods(db, branch.branchId),
      ]);
      return { accounts, equityAccounts, periods };
    }),
    capitalEntries: erpProcedure("daybook", "view").query(async () => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const { items } = await fetchBranchDaybookEntries(db, branch.branchId, ["INVESTMENT", "DRAWING"], { limit: 500, offset: 0 });
      return items;
    }),
    capitalEntriesPage: erpProcedure("daybook", "view").input(pageQueryInput).query(async ({ input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const { page, pageSize, offset } = normalizePageParams(input);
      const { items, total } = await fetchBranchDaybookEntries(db, branch.branchId, ["INVESTMENT", "DRAWING"], { search: input?.search, limit: pageSize, offset });
      return buildPaginatedResult(items, total, page, pageSize);
    }),
    postCapitalEntry: erpProcedure("daybook", "capital").input(capitalEntryInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      return db.transaction(async tx => {
        const equityQuery = input.equityAccountId
          ? and(
            eq(chartOfAccounts.accountId, input.equityAccountId),
            eq(chartOfAccounts.accountType, "EQUITY"),
            eq(chartOfAccounts.status, 1),
            isNull(chartOfAccounts.deletedAt),
            or(isNull(chartOfAccounts.branchId), eq(chartOfAccounts.branchId, branch.branchId)),
          )
          : and(
            eq(chartOfAccounts.branchId, branch.branchId),
            eq(chartOfAccounts.accountCode, "3000"),
            eq(chartOfAccounts.accountType, "EQUITY"),
            eq(chartOfAccounts.status, 1),
            isNull(chartOfAccounts.deletedAt),
          );
        const [equityAccount] = await tx.select({
          accountId: chartOfAccounts.accountId,
          accountCode: chartOfAccounts.accountCode,
          accountName: chartOfAccounts.accountName,
        }).from(chartOfAccounts).where(equityQuery).for("update").limit(1);
        if (!equityAccount) {
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: "Configure an active Owner Capital equity account (code 3000) before posting capital entries.",
          });
        }
        const defaultDesc = input.entryType === "INVESTMENT"
          ? "Owner capital investment"
          : "Owner capital withdrawal";
        return postDaybookLedgerEntry(tx, {
          branchId: branch.branchId,
          userId: ctx.user.id,
          entryType: input.entryType,
          financialAccountId: input.financialAccountId,
          offsetAccount: equityAccount,
          contactId: input.contactId ?? null,
          amountStr: input.amount,
          entryDate: input.entryDate,
          referenceNumber: input.referenceNumber || null,
          description: (input.description || defaultDesc).slice(0, 255),
          entryPrefix: input.entryType === "INVESTMENT" ? "CAP" : "DRW",
          sourceType: input.entryType === "INVESTMENT" ? "CAPITAL_INVESTMENT" : "CAPITAL_DRAWING",
          auditAction: input.entryType === "INVESTMENT" ? "INVESTED_CAPITAL" : "WITHDREW_CAPITAL",
        });
      });
    }),
    cancelCapitalEntry: erpProcedure("daybook", "capital").input(capitalEntryCancelInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      return db.transaction(tx => cancelDaybookLedgerEntry(tx, {
        branchId: branch.branchId,
        userId: ctx.user.id,
        entryId: input.entryId,
        allowedTypes: ["INVESTMENT", "DRAWING"],
        notFoundMessage: "Capital or withdrawal entry was not found in the active branch.",
        cancelDate: input.cancelDate,
        reason: input.reason,
      }));
    }),
    entryOptions: erpProcedure("daybook", "entry").query(async () => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const [accounts, glAccounts, contactRows, periods] = await Promise.all([
        db.select({
          accountId: financialAccounts.accountId,
          accountName: financialAccounts.accountName,
          accountType: financialAccounts.accountType,
          glAccountId: financialAccounts.glAccountId,
          currentBalance: financialAccounts.currentBalance,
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
          accountId: chartOfAccounts.accountId,
          accountCode: chartOfAccounts.accountCode,
          accountName: chartOfAccounts.accountName,
          accountType: chartOfAccounts.accountType,
        }).from(chartOfAccounts)
          .where(and(
            eq(chartOfAccounts.status, 1),
            isNull(chartOfAccounts.deletedAt),
            or(isNull(chartOfAccounts.branchId), eq(chartOfAccounts.branchId, branch.branchId)),
          )).orderBy(asc(chartOfAccounts.accountCode)),
        db.select({
          contactId: contacts.contactId,
          contactName: contacts.contactName,
          contactType: contacts.contactType,
        }).from(contacts)
          .where(and(
            eq(contacts.branchId, branch.branchId),
            eq(contacts.status, 1),
            isNull(contacts.deletedAt),
          )).orderBy(asc(contacts.contactName)),
        getOpenAccountingPeriods(db, branch.branchId),
      ]);
      return { accounts, glAccounts, contacts: contactRows, periods };
    }),
    entries: erpProcedure("daybook", "view").query(async () => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const { items } = await fetchBranchDaybookEntries(db, branch.branchId, ["RECEIPT", "PAYMENT"], { limit: 500, offset: 0 });
      return items;
    }),
    entriesPage: erpProcedure("daybook", "view").input(pageQueryInput).query(async ({ input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const { page, pageSize, offset } = normalizePageParams(input);
      const { items, total } = await fetchBranchDaybookEntries(db, branch.branchId, ["RECEIPT", "PAYMENT"], { search: input?.search, limit: pageSize, offset });
      return buildPaginatedResult(items, total, page, pageSize);
    }),
    postEntry: erpProcedure("daybook", "entry").input(daybookEntryInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      return db.transaction(async tx => {
        const [offsetAccount] = await tx.select({
          accountId: chartOfAccounts.accountId,
          accountCode: chartOfAccounts.accountCode,
          accountName: chartOfAccounts.accountName,
        }).from(chartOfAccounts).where(and(
          eq(chartOfAccounts.accountId, input.offsetAccountId),
          eq(chartOfAccounts.status, 1),
          isNull(chartOfAccounts.deletedAt),
          or(isNull(chartOfAccounts.branchId), eq(chartOfAccounts.branchId, branch.branchId)),
        )).for("update").limit(1);
        if (!offsetAccount) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Select an active offset ledger account." });
        }
        return postDaybookLedgerEntry(tx, {
          branchId: branch.branchId,
          userId: ctx.user.id,
          entryType: input.entryType,
          financialAccountId: input.financialAccountId,
          offsetAccount,
          contactId: input.contactId ?? null,
          amountStr: input.amount,
          entryDate: input.entryDate,
          referenceNumber: input.referenceNumber || null,
          description: input.description,
          entryPrefix: input.entryType === "RECEIPT" ? "RCP" : "PAY",
          sourceType: input.entryType === "RECEIPT" ? "DAYBOOK_RECEIPT" : "DAYBOOK_PAYMENT",
          auditAction: input.entryType === "RECEIPT" ? "RECORDED_RECEIPT" : "RECORDED_PAYMENT",
        });
      });
    }),
    cancelEntry: erpProcedure("daybook", "entry").input(capitalEntryCancelInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      return db.transaction(tx => cancelDaybookLedgerEntry(tx, {
        branchId: branch.branchId,
        userId: ctx.user.id,
        entryId: input.entryId,
        allowedTypes: ["RECEIPT", "PAYMENT"],
        notFoundMessage: "Day-book receipt or payment was not found in the active branch.",
        cancelDate: input.cancelDate,
        reason: input.reason,
      }));
    }),
    registerOptions: erpProcedure("daybook", "register").query(async () => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const [accounts, openSessions] = await Promise.all([
        db.select({
          accountId: financialAccounts.accountId,
          accountName: financialAccounts.accountName,
          accountType: financialAccounts.accountType,
          currentBalance: financialAccounts.currentBalance,
        }).from(financialAccounts)
          .where(and(eq(financialAccounts.branchId, branch.branchId), eq(financialAccounts.status, 1)))
          .orderBy(asc(financialAccounts.accountName)),
        db.select({
          financialAccountId: cashRegisterSessions.financialAccountId,
        }).from(cashRegisterSessions)
          .where(and(eq(cashRegisterSessions.branchId, branch.branchId), eq(cashRegisterSessions.status, "OPEN"))),
      ]);
      const openIds = new Set(openSessions.map(session => session.financialAccountId));
      return {
        accounts: accounts.map(account => ({ ...account, hasOpenSession: openIds.has(account.accountId) })),
      };
    }),
    registerSessions: erpProcedure("daybook", "view").query(async () => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const { items } = await fetchBranchRegisterSessions(db, branch.branchId, { limit: 500, offset: 0 });
      return items;
    }),
    registerSessionsPage: erpProcedure("daybook", "view").input(pageQueryInput).query(async ({ input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const { page, pageSize, offset } = normalizePageParams(input);
      const { items, total } = await fetchBranchRegisterSessions(db, branch.branchId, { limit: pageSize, offset });
      return buildPaginatedResult(items, total, page, pageSize);
    }),
    openRegister: erpProcedure("daybook", "register").input(openRegisterInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const openedAt = new Date().toISOString().slice(0, 19).replace("T", " ");
      const openingBalance = normalizeJournalMoney(input.openingBalance);

      return db.transaction(async tx => {
        const [account] = await tx.select({
          accountId: financialAccounts.accountId,
          accountName: financialAccounts.accountName,
          currentBalance: financialAccounts.currentBalance,
        }).from(financialAccounts)
          .where(and(
            eq(financialAccounts.accountId, input.financialAccountId),
            eq(financialAccounts.branchId, branch.branchId),
            eq(financialAccounts.status, 1),
          )).for("update").limit(1);
        if (!account) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Select an active financial account in this branch." });
        }
        const [existingOpen] = await tx.select({ registerId: cashRegisterSessions.registerId })
          .from(cashRegisterSessions)
          .where(and(
            eq(cashRegisterSessions.branchId, branch.branchId),
            eq(cashRegisterSessions.financialAccountId, account.accountId),
            eq(cashRegisterSessions.status, "OPEN"),
          )).for("update").limit(1);
        if (existingOpen) {
          throw new TRPCError({ code: "CONFLICT", message: `${account.accountName} already has an open register session.` });
        }

        const [result] = await tx.insert(cashRegisterSessions).values({
          branchId: branch.branchId,
          userId: ctx.user.id,
          financialAccountId: account.accountId,
          openingBalance,
          openedAt,
          status: "OPEN",
        });
        const registerId = Number((result as { insertId?: number }).insertId);
        await tx.insert(auditLogs).values({
          userId: ctx.user.id,
          branchId: branch.branchId,
          action: "OPENED_REGISTER",
          moduleName: "daybook",
          recordType: "cash_register_session",
          recordId: String(registerId),
          newValues: {
            accountName: account.accountName,
            openingBalance,
            expectedBookBalance: account.currentBalance,
            openedAt,
          },
        });
        return {
          registerId,
          accountName: account.accountName,
          openingBalance,
          expectedBalance: account.currentBalance,
          status: "OPEN" as const,
        };
      });
    }),
    closeRegister: erpProcedure("daybook", "register").input(closeRegisterInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const closedAt = new Date().toISOString().slice(0, 19).replace("T", " ");
      const closingBalance = normalizeJournalMoney(input.closingBalance);

      return db.transaction(async tx => {
        const [session] = await tx.select().from(cashRegisterSessions)
          .where(and(
            eq(cashRegisterSessions.registerId, input.registerId),
            eq(cashRegisterSessions.branchId, branch.branchId),
          )).for("update").limit(1);
        if (!session) throw new TRPCError({ code: "NOT_FOUND", message: "Cash register session was not found in the active branch." });
        if (session.status !== "OPEN") {
          throw new TRPCError({ code: "CONFLICT", message: "This cash register session is already closed." });
        }
        if (session.userId !== ctx.user.id && ctx.user.role !== "admin" && !input.forceClose) {
          throw new TRPCError({ code: "FORBIDDEN", message: "Only the user who opened this session or an administrator can close it without force close." });
        }

        const [account] = await tx.select({
          accountId: financialAccounts.accountId,
          accountName: financialAccounts.accountName,
          currentBalance: financialAccounts.currentBalance,
        }).from(financialAccounts)
          .where(eq(financialAccounts.accountId, session.financialAccountId))
          .for("update")
          .limit(1);
        if (!account) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Financial account for this register is unavailable." });

        const closingCents = moneyToCents(closingBalance);
        const expectedCents = moneyToCents(account.currentBalance);
        const diffCents = closingCents - expectedCents;
        const variance = `${diffCents < 0n ? "-" : ""}${centsToMoney(diffCents < 0n ? -diffCents : diffCents)}`;
        const nextStatus = input.forceClose ? "FORCE_CLOSED" as const : "CLOSED" as const;

        await tx.update(cashRegisterSessions).set({
          closingBalance,
          closedAt,
          status: nextStatus,
        }).where(eq(cashRegisterSessions.registerId, session.registerId));

        await tx.insert(auditLogs).values({
          userId: ctx.user.id,
          branchId: branch.branchId,
          action: nextStatus === "FORCE_CLOSED" ? "FORCE_CLOSED_REGISTER" : "CLOSED_REGISTER",
          moduleName: "daybook",
          recordType: "cash_register_session",
          recordId: String(session.registerId),
          oldValues: { status: "OPEN", openingBalance: session.openingBalance },
          newValues: {
            accountName: account.accountName,
            closingBalance,
            expectedBookBalance: account.currentBalance,
            variance,
            status: nextStatus,
            closedAt,
            notes: input.notes || null,
          },
        });
        return {
          registerId: session.registerId,
          status: nextStatus,
          openingBalance: session.openingBalance,
          closingBalance,
          expectedBalance: account.currentBalance,
          variance,
        };
      });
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
      return db.transaction(async tx => {
        const reversal = await reversePostedJournal(tx, {
          branchId: branch.branchId,
          journalId: input.journalId,
          journalDate: input.journalDate,
          description: input.description,
          createdBy: ctx.user.id,
        });
        return { ...reversal, status: "POSTED" as const };
      });
    }),
    journals: erpProcedure("accounting", "view").query(async () => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const { items } = await fetchBranchJournals(db, branch.branchId, { limit: 500, offset: 0 });
      return items;
    }),
    journalsPage: erpProcedure("accounting", "view").input(pageQueryInput).query(async ({ input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const { page, pageSize, offset } = normalizePageParams(input);
      const { items, total } = await fetchBranchJournals(db, branch.branchId, { search: input?.search, limit: pageSize, offset });
      return buildPaginatedResult(items, total, page, pageSize);
    }),
    trialBalance: erpProcedure("accounting", "view").query(async () => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const { items } = await fetchBranchTrialBalance(db, branch.branchId, { limit: 500, offset: 0 });
      return items;
    }),
    trialBalancePage: erpProcedure("accounting", "view").input(pageQueryInput).query(async ({ input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const { page, pageSize, offset } = normalizePageParams(input);
      const { items, total } = await fetchBranchTrialBalance(db, branch.branchId, { search: input?.search, limit: pageSize, offset });
      return buildPaginatedResult(items, total, page, pageSize);
    }),
    reportOptions: erpProcedure("accounting", "view").query(async () => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const [accounts, contactRows] = await Promise.all([
        db.select({
          accountId: chartOfAccounts.accountId,
          accountCode: chartOfAccounts.accountCode,
          accountName: chartOfAccounts.accountName,
          accountType: chartOfAccounts.accountType,
          normalBalance: chartOfAccounts.normalBalance,
        }).from(chartOfAccounts).where(and(
          eq(chartOfAccounts.status, 1),
          isNull(chartOfAccounts.deletedAt),
          or(isNull(chartOfAccounts.branchId), eq(chartOfAccounts.branchId, branch.branchId)),
        )).orderBy(asc(chartOfAccounts.accountCode)),
        db.select({
          contactId: contacts.contactId,
          contactCode: contacts.contactCode,
          contactName: contacts.contactName,
          contactType: contacts.contactType,
        }).from(contacts).where(and(
          eq(contacts.branchId, branch.branchId),
          eq(contacts.status, 1),
          isNull(contacts.deletedAt),
        )).orderBy(asc(contacts.contactName)),
      ]);
      return { accounts, contacts: contactRows };
    }),
    accountLedger: erpProcedure("accounting", "view").input(z.object({
      accountId: z.number().int().positive(),
      fromDate: z.string().date().optional(),
      toDate: z.string().date().optional(),
    })).query(async ({ input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const [account] = await db.select({
        accountId: chartOfAccounts.accountId,
        accountCode: chartOfAccounts.accountCode,
        accountName: chartOfAccounts.accountName,
        accountType: chartOfAccounts.accountType,
        normalBalance: chartOfAccounts.normalBalance,
      }).from(chartOfAccounts).where(and(
        eq(chartOfAccounts.accountId, input.accountId),
        isNull(chartOfAccounts.deletedAt),
        or(isNull(chartOfAccounts.branchId), eq(chartOfAccounts.branchId, branch.branchId)),
      )).limit(1);
      if (!account) throw new TRPCError({ code: "NOT_FOUND", message: "Account was not found in the active branch." });

      let openingCents = 0n;
      if (input.fromDate) {
        const [openingRow] = await db.select({
          debit: sql<string>`coalesce(sum(${journalLines.debit}), 0)`,
          credit: sql<string>`coalesce(sum(${journalLines.credit}), 0)`,
        }).from(journalLines)
          .innerJoin(journalEntries, eq(journalLines.journalId, journalEntries.journalId))
          .where(and(
            eq(journalLines.accountId, account.accountId),
            eq(journalEntries.branchId, branch.branchId),
            inArray(journalEntries.postingStatus, ["POSTED", "REVERSED"]),
            lt(journalEntries.journalDate, input.fromDate),
          ));
        const openDr = moneyToCents(openingRow?.debit ?? "0.00");
        const openCr = moneyToCents(openingRow?.credit ?? "0.00");
        openingCents = account.normalBalance === "DEBIT" ? openDr - openCr : openCr - openDr;
      }

      const conditions = [
        eq(journalLines.accountId, account.accountId),
        eq(journalEntries.branchId, branch.branchId),
        inArray(journalEntries.postingStatus, ["POSTED", "REVERSED"]),
      ];
      if (input.fromDate) conditions.push(gte(journalEntries.journalDate, input.fromDate));
      if (input.toDate) conditions.push(lte(journalEntries.journalDate, input.toDate));

      const rows = await db.select({
        journalLineId: journalLines.journalLineId,
        journalId: journalEntries.journalId,
        journalNumber: journalEntries.journalNumber,
        journalDate: journalEntries.journalDate,
        sourceType: journalEntries.sourceType,
        journalDescription: journalEntries.description,
        lineDescription: journalLines.description,
        debit: journalLines.debit,
        credit: journalLines.credit,
        contactName: contacts.contactName,
      }).from(journalLines)
        .innerJoin(journalEntries, eq(journalLines.journalId, journalEntries.journalId))
        .leftJoin(contacts, eq(journalLines.contactId, contacts.contactId))
        .where(and(...conditions))
        .orderBy(asc(journalEntries.journalDate), asc(journalEntries.journalId), asc(journalLines.journalLineId))
        .limit(1000);

      let runningCents = openingCents;
      let totalDebitCents = 0n;
      let totalCreditCents = 0n;
      const entries = rows.map(row => {
        const dr = moneyToCents(row.debit);
        const cr = moneyToCents(row.credit);
        totalDebitCents += dr;
        totalCreditCents += cr;
        runningCents += account.normalBalance === "DEBIT" ? dr - cr : cr - dr;
        return {
          journalLineId: row.journalLineId,
          journalId: row.journalId,
          journalNumber: row.journalNumber,
          journalDate: row.journalDate,
          sourceType: row.sourceType,
          description: row.lineDescription || row.journalDescription || "",
          contactName: row.contactName,
          debit: row.debit,
          credit: row.credit,
          runningBalance: signedCentsToMoney(runningCents),
        };
      });

      return {
        account,
        openingBalance: signedCentsToMoney(openingCents),
        closingBalance: signedCentsToMoney(runningCents),
        totalDebit: centsToMoney(totalDebitCents),
        totalCredit: centsToMoney(totalCreditCents),
        entries,
      };
    }),
    contactLedger: erpProcedure("accounting", "view").input(z.object({
      contactId: z.number().int().positive(),
      fromDate: z.string().date().optional(),
      toDate: z.string().date().optional(),
    })).query(async ({ input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const [contact] = await db.select({
        contactId: contacts.contactId,
        contactCode: contacts.contactCode,
        contactName: contacts.contactName,
        contactType: contacts.contactType,
      }).from(contacts).where(and(
        eq(contacts.contactId, input.contactId),
        eq(contacts.branchId, branch.branchId),
        isNull(contacts.deletedAt),
      )).limit(1);
      if (!contact) throw new TRPCError({ code: "NOT_FOUND", message: "Contact was not found in the active branch." });

      let openingCents = 0n;
      if (input.fromDate) {
        const [openingRow] = await db.select({
          debit: sql<string>`coalesce(sum(${journalLines.debit}), 0)`,
          credit: sql<string>`coalesce(sum(${journalLines.credit}), 0)`,
        }).from(journalLines)
          .innerJoin(journalEntries, eq(journalLines.journalId, journalEntries.journalId))
          .innerJoin(chartOfAccounts, eq(journalLines.accountId, chartOfAccounts.accountId))
          .where(and(
            eq(journalLines.contactId, contact.contactId),
            eq(journalEntries.branchId, branch.branchId),
            inArray(journalEntries.postingStatus, ["POSTED", "REVERSED"]),
            inArray(chartOfAccounts.accountCode, ["1200", "2000"]),
            lt(journalEntries.journalDate, input.fromDate),
          ));
        openingCents = moneyToCents(openingRow?.debit ?? "0.00") - moneyToCents(openingRow?.credit ?? "0.00");
      }

      const conditions = [
        eq(journalLines.contactId, contact.contactId),
        eq(journalEntries.branchId, branch.branchId),
        inArray(journalEntries.postingStatus, ["POSTED", "REVERSED"]),
        inArray(chartOfAccounts.accountCode, ["1200", "2000"]),
      ];
      if (input.fromDate) conditions.push(gte(journalEntries.journalDate, input.fromDate));
      if (input.toDate) conditions.push(lte(journalEntries.journalDate, input.toDate));

      const rows = await db.select({
        journalLineId: journalLines.journalLineId,
        journalId: journalEntries.journalId,
        journalNumber: journalEntries.journalNumber,
        journalDate: journalEntries.journalDate,
        sourceType: journalEntries.sourceType,
        journalDescription: journalEntries.description,
        lineDescription: journalLines.description,
        accountCode: chartOfAccounts.accountCode,
        accountName: chartOfAccounts.accountName,
        debit: journalLines.debit,
        credit: journalLines.credit,
      }).from(journalLines)
        .innerJoin(journalEntries, eq(journalLines.journalId, journalEntries.journalId))
        .innerJoin(chartOfAccounts, eq(journalLines.accountId, chartOfAccounts.accountId))
        .where(and(...conditions))
        .orderBy(asc(journalEntries.journalDate), asc(journalEntries.journalId), asc(journalLines.journalLineId))
        .limit(1000);

      let runningCents = openingCents;
      let totalDebitCents = 0n;
      let totalCreditCents = 0n;
      const entries = rows.map(row => {
        const dr = moneyToCents(row.debit);
        const cr = moneyToCents(row.credit);
        totalDebitCents += dr;
        totalCreditCents += cr;
        runningCents += dr - cr;
        return {
          journalLineId: row.journalLineId,
          journalId: row.journalId,
          journalNumber: row.journalNumber,
          journalDate: row.journalDate,
          sourceType: row.sourceType,
          accountCode: row.accountCode,
          accountName: row.accountName,
          description: row.lineDescription || row.journalDescription || "",
          debit: row.debit,
          credit: row.credit,
          runningBalance: signedCentsToMoney(runningCents),
        };
      });

      return {
        contact,
        openingBalance: signedCentsToMoney(openingCents),
        closingBalance: signedCentsToMoney(runningCents),
        totalDebit: centsToMoney(totalDebitCents),
        totalCredit: centsToMoney(totalCreditCents),
        entries,
      };
    }),
    aging: erpProcedure("accounting", "view").input(z.object({
      partyType: z.enum(["CUSTOMER", "SUPPLIER"]),
      asOfDate: z.string().date().optional(),
    })).query(async ({ input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const asOfDate = input.asOfDate ?? new Date().toISOString().slice(0, 10);

      type BucketRow = {
        partyId: number;
        contactCode: string;
        partyName: string;
        invoiceCount: number;
        currentCents: bigint;
        days31to60Cents: bigint;
        days61to90Cents: bigint;
        over90Cents: bigint;
        totalDueCents: bigint;
      };
      const byParty = new Map<number, BucketRow>();

      const addInvoice = (partyId: number, contactCode: string, partyName: string, docDate: string, dueAmount: string) => {
        const dueCents = moneyToCents(dueAmount);
        if (dueCents <= 0n) return;
        const ageDays = diffDaysUtc(asOfDate, docDate);
        let row = byParty.get(partyId);
        if (!row) {
          row = {
            partyId,
            contactCode,
            partyName,
            invoiceCount: 0,
            currentCents: 0n,
            days31to60Cents: 0n,
            days61to90Cents: 0n,
            over90Cents: 0n,
            totalDueCents: 0n,
          };
          byParty.set(partyId, row);
        }
        row.invoiceCount += 1;
        row.totalDueCents += dueCents;
        if (ageDays <= 30) row.currentCents += dueCents;
        else if (ageDays <= 60) row.days31to60Cents += dueCents;
        else if (ageDays <= 90) row.days61to90Cents += dueCents;
        else row.over90Cents += dueCents;
      };

      if (input.partyType === "CUSTOMER") {
        const rows = await db.select({
          customerId: sales.customerId,
          contactCode: contacts.contactCode,
          customerName: contacts.contactName,
          saleDate: sales.saleDate,
          dueAmount: sales.dueAmount,
        }).from(sales)
          .leftJoin(customerProfiles, eq(sales.customerId, customerProfiles.customerId))
          .leftJoin(contacts, eq(customerProfiles.contactId, contacts.contactId))
          .where(and(
            eq(sales.branchId, branch.branchId),
            eq(sales.saleStatus, "FINALIZED"),
            isNull(sales.deletedAt),
            sql`${sales.dueAmount} > 0`,
          ));
        for (const row of rows) {
          addInvoice(
            row.customerId ?? 0,
            row.contactCode ?? "WALKIN",
            row.customerName ?? "Walk-in customer",
            row.saleDate,
            row.dueAmount,
          );
        }
      } else {
        const rows = await db.select({
          supplierId: purchaseInvoices.supplierId,
          contactCode: contacts.contactCode,
          supplierName: contacts.contactName,
          purchaseDate: purchaseInvoices.purchaseDate,
          dueAmount: purchaseInvoices.dueAmount,
        }).from(purchaseInvoices)
          .innerJoin(supplierProfiles, eq(purchaseInvoices.supplierId, supplierProfiles.supplierId))
          .innerJoin(contacts, eq(supplierProfiles.contactId, contacts.contactId))
          .where(and(
            eq(purchaseInvoices.branchId, branch.branchId),
            eq(purchaseInvoices.purchaseStatus, "FINALIZED"),
            isNull(purchaseInvoices.deletedAt),
            sql`${purchaseInvoices.dueAmount} > 0`,
          ));
        for (const row of rows) {
          addInvoice(
            row.supplierId,
            row.contactCode,
            row.supplierName,
            row.purchaseDate,
            row.dueAmount,
          );
        }
      }

      const sorted = [...byParty.values()].sort((a, b) => (b.totalDueCents > a.totalDueCents ? 1 : b.totalDueCents < a.totalDueCents ? -1 : 0));
      let totalCurrent = 0n;
      let total31to60 = 0n;
      let total61to90 = 0n;
      let totalOver90 = 0n;
      let grandTotal = 0n;
      const rows = sorted.map(row => {
        totalCurrent += row.currentCents;
        total31to60 += row.days31to60Cents;
        total61to90 += row.days61to90Cents;
        totalOver90 += row.over90Cents;
        grandTotal += row.totalDueCents;
        return {
          partyId: row.partyId,
          contactCode: row.contactCode,
          partyName: row.partyName,
          invoiceCount: row.invoiceCount,
          current: centsToMoney(row.currentCents),
          days31to60: centsToMoney(row.days31to60Cents),
          days61to90: centsToMoney(row.days61to90Cents),
          over90: centsToMoney(row.over90Cents),
          totalDue: centsToMoney(row.totalDueCents),
        };
      });

      return {
        partyType: input.partyType,
        asOfDate,
        rows,
        totals: {
          current: centsToMoney(totalCurrent),
          days31to60: centsToMoney(total31to60),
          days61to90: centsToMoney(total61to90),
          over90: centsToMoney(totalOver90),
          totalDue: centsToMoney(grandTotal),
        },
      };
    }),
    financialStatements: erpProcedure("accounting", "view").input(z.object({
      fromDate: z.string().date().optional(),
      toDate: z.string().date().optional(),
    }).optional()).query(async ({ input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const asOfDate = input?.toDate ?? new Date().toISOString().slice(0, 10);

      const pnlConditions = [
        eq(journalEntries.branchId, branch.branchId),
        inArray(journalEntries.postingStatus, ["POSTED", "REVERSED"]),
        lte(journalEntries.journalDate, asOfDate),
      ];
      if (input?.fromDate) pnlConditions.push(gte(journalEntries.journalDate, input.fromDate));

      const [pnlRows, bsRows] = await Promise.all([
        db.select({
          accountId: chartOfAccounts.accountId,
          accountCode: chartOfAccounts.accountCode,
          accountName: chartOfAccounts.accountName,
          accountType: chartOfAccounts.accountType,
          debit: sql<string>`coalesce(sum(${journalLines.debit}), 0)`,
          credit: sql<string>`coalesce(sum(${journalLines.credit}), 0)`,
        }).from(chartOfAccounts)
          .leftJoin(journalLines, eq(journalLines.accountId, chartOfAccounts.accountId))
          .leftJoin(journalEntries, and(eq(journalLines.journalId, journalEntries.journalId), ...pnlConditions))
          .where(and(
            eq(chartOfAccounts.branchId, branch.branchId),
            inArray(chartOfAccounts.accountType, ["REVENUE", "EXPENSE"]),
          ))
          .groupBy(chartOfAccounts.accountId)
          .orderBy(asc(chartOfAccounts.accountCode)),
        db.select({
          accountId: chartOfAccounts.accountId,
          accountCode: chartOfAccounts.accountCode,
          accountName: chartOfAccounts.accountName,
          accountType: chartOfAccounts.accountType,
          debit: sql<string>`coalesce(sum(${journalLines.debit}), 0)`,
          credit: sql<string>`coalesce(sum(${journalLines.credit}), 0)`,
        }).from(chartOfAccounts)
          .leftJoin(journalLines, eq(journalLines.accountId, chartOfAccounts.accountId))
          .leftJoin(journalEntries, and(
            eq(journalLines.journalId, journalEntries.journalId),
            eq(journalEntries.branchId, branch.branchId),
            inArray(journalEntries.postingStatus, ["POSTED", "REVERSED"]),
            lte(journalEntries.journalDate, asOfDate),
          ))
          .where(eq(chartOfAccounts.branchId, branch.branchId))
          .groupBy(chartOfAccounts.accountId)
          .orderBy(asc(chartOfAccounts.accountCode)),
      ]);

      const revenue: Array<{ accountId: number; accountCode: string; accountName: string; amount: string }> = [];
      const expensesList: Array<{ accountId: number; accountCode: string; accountName: string; amount: string }> = [];
      let totalRevenueCents = 0n;
      let totalExpenseCents = 0n;
      for (const row of pnlRows) {
        const dr = moneyToCents(row.debit);
        const cr = moneyToCents(row.credit);
        if (row.accountType === "REVENUE") {
          const net = cr - dr;
          totalRevenueCents += net;
          if (net !== 0n) revenue.push({ accountId: row.accountId, accountCode: row.accountCode, accountName: row.accountName, amount: signedCentsToMoney(net) });
        } else {
          const net = dr - cr;
          totalExpenseCents += net;
          if (net !== 0n) expensesList.push({ accountId: row.accountId, accountCode: row.accountCode, accountName: row.accountName, amount: signedCentsToMoney(net) });
        }
      }

      const assets: Array<{ accountId: number; accountCode: string; accountName: string; amount: string }> = [];
      const liabilities: Array<{ accountId: number; accountCode: string; accountName: string; amount: string }> = [];
      const equity: Array<{ accountId: number; accountCode: string; accountName: string; amount: string }> = [];
      let totalAssetsCents = 0n;
      let totalLiabilitiesCents = 0n;
      let totalEquityCents = 0n;
      let cumulativeRevenueCents = 0n;
      let cumulativeExpenseCents = 0n;

      for (const row of bsRows) {
        const dr = moneyToCents(row.debit);
        const cr = moneyToCents(row.credit);
        if (row.accountType === "ASSET") {
          const net = dr - cr;
          totalAssetsCents += net;
          if (net !== 0n) assets.push({ accountId: row.accountId, accountCode: row.accountCode, accountName: row.accountName, amount: signedCentsToMoney(net) });
        } else if (row.accountType === "LIABILITY") {
          const net = cr - dr;
          totalLiabilitiesCents += net;
          if (net !== 0n) liabilities.push({ accountId: row.accountId, accountCode: row.accountCode, accountName: row.accountName, amount: signedCentsToMoney(net) });
        } else if (row.accountType === "EQUITY") {
          const net = cr - dr;
          totalEquityCents += net;
          if (net !== 0n) equity.push({ accountId: row.accountId, accountCode: row.accountCode, accountName: row.accountName, amount: signedCentsToMoney(net) });
        } else if (row.accountType === "REVENUE") {
          cumulativeRevenueCents += cr - dr;
        } else if (row.accountType === "EXPENSE") {
          cumulativeExpenseCents += dr - cr;
        }
      }

      const retainedEarningsCents = cumulativeRevenueCents - cumulativeExpenseCents;
      const totalLiabilitiesAndEquityCents = totalLiabilitiesCents + totalEquityCents + retainedEarningsCents;

      return {
        fromDate: input?.fromDate ?? null,
        toDate: asOfDate,
        profitAndLoss: {
          revenue,
          expenses: expensesList,
          totalRevenue: signedCentsToMoney(totalRevenueCents),
          totalExpenses: signedCentsToMoney(totalExpenseCents),
          netProfit: signedCentsToMoney(totalRevenueCents - totalExpenseCents),
        },
        balanceSheet: {
          assets,
          liabilities,
          equity,
          currentEarnings: signedCentsToMoney(retainedEarningsCents),
          totalAssets: signedCentsToMoney(totalAssetsCents),
          totalLiabilities: signedCentsToMoney(totalLiabilitiesCents),
          totalEquity: signedCentsToMoney(totalEquityCents + retainedEarningsCents),
          totalLiabilitiesAndEquity: signedCentsToMoney(totalLiabilitiesAndEquityCents),
        },
      };
    }),
    stockValuation: erpProcedure("accounting", "view").query(async () => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const rows = await db.select({
        stockId: stockBalances.stockId,
        warehouseName: warehouses.warehouseName,
        productId: products.productId,
        sku: products.sku,
        productName: products.productName,
        variantId: stockBalances.variantId,
        variantSku: productVariants.variantSku,
        variantName: productVariants.variantName,
        unitSymbol: units.unitSymbol,
        quantityOnHand: stockBalances.quantityOnHand,
        productCost: products.purchasePrice,
        variantCost: productVariants.purchasePrice,
      }).from(stockBalances)
        .innerJoin(warehouses, eq(stockBalances.warehouseId, warehouses.warehouseId))
        .innerJoin(products, eq(stockBalances.productId, products.productId))
        .innerJoin(units, eq(products.unitId, units.unitId))
        .leftJoin(productVariants, eq(stockBalances.variantId, productVariants.variantId))
        .where(and(
          eq(stockBalances.branchId, branch.branchId),
          eq(products.status, 1),
          isNull(products.deletedAt),
        ))
        .orderBy(asc(warehouses.warehouseName), asc(products.productName), asc(productVariants.variantName))
        .limit(1000);

      let totalUnitsMilli = 0n;
      let totalValueCents = 0n;
      const items = rows.map(row => {
        const qtyMilli = quantityToMilli(row.quantityOnHand);
        const unitCostStr = row.variantCost ?? row.productCost;
        const unitCostCents = moneyToCents(unitCostStr);
        const valueCents = multiplyCentsByMilli(unitCostCents, qtyMilli);
        totalUnitsMilli += qtyMilli;
        totalValueCents += valueCents;
        return {
          stockId: row.stockId,
          warehouseName: row.warehouseName,
          sku: row.variantSku ?? row.sku,
          productName: row.productName,
          variantName: row.variantName,
          unitSymbol: row.unitSymbol,
          quantityOnHand: row.quantityOnHand,
          unitCost: unitCostStr,
          stockValue: centsToMoney(valueCents),
        };
      });

      return {
        items,
        totalQuantity: milliToQuantity(totalUnitsMilli),
        totalValue: centsToMoney(totalValueCents),
      };
    }),
  }),

  pos: router({
    options: erpProcedure("sales", "pos").query(async () => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const [warehouseRows, customerRows, catalog, { accounts, methods }, periods, stockRows] = await Promise.all([
        db.select({
          warehouseId: warehouses.warehouseId,
          warehouseName: warehouses.warehouseName,
          warehouseCode: warehouses.warehouseCode,
        }).from(warehouses).where(and(
          eq(warehouses.branchId, branch.branchId),
          eq(warehouses.status, 1),
          isNull(warehouses.deletedAt),
        )).orderBy(asc(warehouses.warehouseId)),
        db.select({
          id: customerProfiles.customerId,
          name: contacts.contactName,
          creditLimit: customerProfiles.creditLimit,
        }).from(customerProfiles).innerJoin(contacts, eq(customerProfiles.contactId, contacts.contactId))
          .where(and(
            eq(contacts.branchId, branch.branchId),
            eq(contacts.status, 1),
            isNull(contacts.deletedAt),
          )).orderBy(asc(contacts.contactName)),
        getCatalogOptionsForBranch(db, branch.branchId),
        getActiveCashAccountsAndMethods(db, branch.branchId),
        getOpenAccountingPeriods(db, branch.branchId),
        db.select({
          warehouseId: stockBalances.warehouseId,
          productId: stockBalances.productId,
          variantId: stockBalances.variantId,
          quantityOnHand: stockBalances.quantityOnHand,
        }).from(stockBalances).where(eq(stockBalances.branchId, branch.branchId)),
      ]);
      return {
        warehouses: warehouseRows,
        customers: customerRows,
        ...catalog,
        accounts,
        methods,
        periods,
        stock: stockRows,
      };
    }),
    sessions: erpProcedure("sales", "view").query(async () => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const { items } = await fetchBranchPosSessions(db, branch.branchId, { limit: 500, offset: 0 });
      return items;
    }),
    sessionsPage: erpProcedure("sales", "view").input(pageQueryInput).query(async ({ input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const { page, pageSize, offset } = normalizePageParams(input);
      const { items, total } = await fetchBranchPosSessions(db, branch.branchId, { limit: pageSize, offset });
      return buildPaginatedResult(items, total, page, pageSize);
    }),
    activeSession: erpProcedure("sales", "pos").query(async ({ ctx }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const [session] = await db.select({
        sessionId: posSessions.sessionId,
        warehouseId: posSessions.warehouseId,
        warehouseName: warehouses.warehouseName,
        userId: posSessions.userId,
        openingCash: posSessions.openingCash,
        expectedCash: posSessions.expectedCash,
        openedAt: posSessions.openedAt,
        sessionStatus: posSessions.sessionStatus,
      }).from(posSessions)
        .leftJoin(warehouses, eq(posSessions.warehouseId, warehouses.warehouseId))
        .where(and(
          eq(posSessions.branchId, branch.branchId),
          eq(posSessions.userId, ctx.user.id),
          eq(posSessions.sessionStatus, "OPEN"),
        ))
        .orderBy(desc(posSessions.sessionId))
        .limit(1);
      if (!session) return null;

      const transactions = await db.select({
        transactionId: posSessionTransactions.transactionId,
        saleId: posSessionTransactions.saleId,
        invoiceNumber: sales.invoiceNumber,
        transactionType: posSessionTransactions.transactionType,
        amount: posSessionTransactions.amount,
        transactionDate: posSessionTransactions.transactionDate,
        notes: posSessionTransactions.notes,
      }).from(posSessionTransactions)
        .leftJoin(sales, eq(posSessionTransactions.saleId, sales.saleId))
        .where(eq(posSessionTransactions.sessionId, session.sessionId))
        .orderBy(desc(posSessionTransactions.transactionId))
        .limit(200);

      return { ...session, transactions };
    }),
    openSession: erpProcedure("sales", "pos").input(posOpenSessionInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const openedAt = new Date().toISOString().slice(0, 19).replace("T", " ");
      const openingCash = normalizeJournalMoney(input.openingCash);

      return db.transaction(async tx => {
        const [warehouse] = await tx.select({
          warehouseId: warehouses.warehouseId,
          warehouseName: warehouses.warehouseName,
        }).from(warehouses).where(and(
          eq(warehouses.warehouseId, input.warehouseId),
          eq(warehouses.branchId, branch.branchId),
          eq(warehouses.status, 1),
          isNull(warehouses.deletedAt),
        )).for("update").limit(1);
        if (!warehouse) throw new TRPCError({ code: "BAD_REQUEST", message: "Selected warehouse is unavailable in this branch." });

        const [existingOpen] = await tx.select({ sessionId: posSessions.sessionId })
          .from(posSessions)
          .where(and(
            eq(posSessions.branchId, branch.branchId),
            eq(posSessions.userId, ctx.user.id),
            eq(posSessions.sessionStatus, "OPEN"),
          ))
          .for("update")
          .limit(1);
        if (existingOpen) {
          throw new TRPCError({ code: "CONFLICT", message: "You already have an open POS session. Close it before opening another." });
        }

        const [result] = await tx.insert(posSessions).values({
          branchId: branch.branchId,
          warehouseId: warehouse.warehouseId,
          userId: ctx.user.id,
          openingCash,
          expectedCash: openingCash,
          openedAt,
          sessionStatus: "OPEN",
        });
        const sessionId = Number((result as { insertId?: number }).insertId);
        await tx.insert(auditLogs).values({
          userId: ctx.user.id,
          branchId: branch.branchId,
          action: "OPENED_POS_SESSION",
          moduleName: "sales",
          recordType: "pos_session",
          recordId: String(sessionId),
          newValues: { warehouseName: warehouse.warehouseName, openingCash, openedAt },
        });
        return {
          sessionId,
          warehouseId: warehouse.warehouseId,
          warehouseName: warehouse.warehouseName,
          openingCash,
          expectedCash: openingCash,
          sessionStatus: "OPEN" as const,
        };
      });
    }),
    cashMovement: erpProcedure("sales", "pos").input(posCashMovementInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const amountCents = moneyToCents(input.amount);
      const now = new Date().toISOString().slice(0, 19).replace("T", " ");

      return db.transaction(async tx => {
        const [session] = await tx.select().from(posSessions).where(and(
          eq(posSessions.sessionId, input.sessionId),
          eq(posSessions.branchId, branch.branchId),
        )).for("update").limit(1);
        if (!session) throw new TRPCError({ code: "NOT_FOUND", message: "POS session was not found." });
        if (session.sessionStatus !== "OPEN") {
          throw new TRPCError({ code: "CONFLICT", message: "Cash movements can only be recorded on an open POS session." });
        }
        if (session.userId !== ctx.user.id && ctx.user.role !== "admin") {
          throw new TRPCError({ code: "FORBIDDEN", message: "Only the session owner or an administrator can record drawer movements." });
        }
        const expectedCents = moneyToCents(session.expectedCash ?? session.openingCash);
        if (input.movementType === "CASH_OUT" && amountCents > expectedCents) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `Cash drop exceeds expected drawer cash (${centsToMoney(expectedCents)}).`,
          });
        }
        const nextExpectedCents = input.movementType === "CASH_IN"
          ? expectedCents + amountCents
          : expectedCents - amountCents;
        const amount = centsToMoney(amountCents);
        const expectedCash = centsToMoney(nextExpectedCents);

        const [txRes] = await tx.insert(posSessionTransactions).values({
          sessionId: session.sessionId,
          transactionType: input.movementType,
          amount,
          transactionDate: now,
          notes: input.notes,
        });
        await tx.update(posSessions).set({ expectedCash }).where(eq(posSessions.sessionId, session.sessionId));
        await tx.insert(auditLogs).values({
          userId: ctx.user.id,
          branchId: branch.branchId,
          action: input.movementType,
          moduleName: "sales",
          recordType: "pos_session",
          recordId: String(session.sessionId),
          newValues: { movementType: input.movementType, amount, expectedCash, notes: input.notes },
        });
        return {
          transactionId: Number((txRes as { insertId?: number }).insertId),
          expectedCash,
        };
      });
    }),
    checkout: erpProcedure("sales", "pos").input(posCheckoutInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const discountCents = moneyToCents(input.discountAmount);
      const paymentCents = moneyToCents(input.paymentAmount);

      const resolvedLines = await resolveDocumentLines(db, branch.branchId, input.lines);
      const subtotalCents = resolvedLines.reduce((sum, item) => sum + moneyToCents(item.saleLineTotal), 0n);
      if (subtotalCents <= 0n) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "POS cart subtotal must be greater than zero." });
      }
      if (discountCents >= subtotalCents) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Discount must be less than the cart subtotal." });
      }
      const grandTotalCents = subtotalCents - discountCents;
      if (paymentCents > grandTotalCents) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Payment amount cannot exceed the checkout total." });
      }
      if (!input.customerId && paymentCents < grandTotalCents) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Walk-in POS sales must be paid in full at checkout." });
      }
      if (paymentCents > 0n && (!input.financialAccountId || !input.paymentMethodId)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Select a cash/bank account and payment method for checkout payment." });
      }

      return db.transaction(async tx => {
        const [session] = await tx.select().from(posSessions).where(and(
          eq(posSessions.sessionId, input.sessionId),
          eq(posSessions.branchId, branch.branchId),
        )).for("update").limit(1);
        if (!session) throw new TRPCError({ code: "NOT_FOUND", message: "POS session was not found." });
        if (session.sessionStatus !== "OPEN" || !session.warehouseId) {
          throw new TRPCError({ code: "CONFLICT", message: "Checkout requires an open POS session with an assigned warehouse." });
        }
        if (session.userId !== ctx.user.id && ctx.user.role !== "admin") {
          throw new TRPCError({ code: "FORBIDDEN", message: "Only the session owner or an administrator can check out on this POS session." });
        }
        const warehouseId = session.warehouseId;
        const period = await resolveOpenPeriod(tx, branch.branchId, input.saleDate, "sale date");

        let customerContactId: number | null = null;
        const dueCents = grandTotalCents - paymentCents;
        if (input.customerId !== undefined) {
          const [customer] = await tx.select({
            customerId: customerProfiles.customerId,
            creditLimit: customerProfiles.creditLimit,
            contactId: contacts.contactId,
          }).from(customerProfiles).innerJoin(contacts, eq(customerProfiles.contactId, contacts.contactId))
            .where(and(
              eq(customerProfiles.customerId, input.customerId),
              eq(contacts.branchId, branch.branchId),
              eq(contacts.status, 1),
              isNull(contacts.deletedAt),
            )).for("update").limit(1);
          if (!customer) throw new TRPCError({ code: "BAD_REQUEST", message: "Selected customer is unavailable in the active branch." });
          customerContactId = customer.contactId;
          if (dueCents > 0n) {
            const [outstanding] = await tx.select({
              amount: sql<string>`coalesce(sum(${sales.dueAmount}), 0)`,
            }).from(sales).where(and(
              eq(sales.customerId, customer.customerId),
              eq(sales.branchId, branch.branchId),
              eq(sales.saleStatus, "FINALIZED"),
            ));
            const creditLimit = moneyToCents(customer.creditLimit);
            const exposure = moneyToCents(outstanding.amount) + dueCents;
            if (creditLimit > 0n && exposure > creditLimit) {
              throw new TRPCError({
                code: "PRECONDITION_FAILED",
                message: `Checkout balance would exceed the customer's credit limit of ${centsToMoney(creditLimit)}.`,
              });
            }
          }
        }

        // Aggregate base stock requirements by product + variant
        const stockGrouped = new Map<string, {
          productId: number;
          variantId: number | null;
          quantityMilli: bigint;
          unitCostCents: bigint;
        }>();
        let costCents = 0n;
        for (const line of resolvedLines) {
          const qtyMilli = quantityToMilli(line.quantity);
          const lineUnitCostCents = moneyToCents(line.unitCost);
          costCents += multiplyCentsByMilli(lineUnitCostCents, qtyMilli);
          const key = `${line.productId}:${line.variantId ?? "base"}`;
          const current = stockGrouped.get(key);
          if (current) current.quantityMilli += qtyMilli;
          else stockGrouped.set(key, {
            productId: line.productId,
            variantId: line.variantId,
            quantityMilli: qtyMilli,
            unitCostCents: lineUnitCostCents,
          });
        }

        for (const item of [...stockGrouped.values()].sort((a, b) => a.productId - b.productId || (a.variantId ?? 0) - (b.variantId ?? 0))) {
          const balanceConditions = [
            eq(stockBalances.branchId, branch.branchId),
            eq(stockBalances.warehouseId, warehouseId),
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
          await tx.update(stockBalances).set({
            quantityOnHand: milliToQuantity(available - item.quantityMilli),
          }).where(eq(stockBalances.stockId, balance.stockId));
        }

        const accountCodes = costCents > 0n ? ["1200", "4000", "5000", "1300"] : ["1200", "4000"];
        const accountsByCode = await getActiveAccountsByCode(
          tx,
          branch.branchId,
          accountCodes,
          "Configure active Accounts Receivable (1200), Sales Revenue (4000), Inventory (1300), and Cost of Goods Sold (5000) accounts before POS checkout.",
        );

        const invoiceNumber = reference("POS");
        const subtotalStr = centsToMoney(subtotalCents);
        const discountStr = centsToMoney(discountCents);
        const grandTotalStr = centsToMoney(grandTotalCents);
        const paidStr = centsToMoney(paymentCents);
        const dueStr = centsToMoney(dueCents);
        const paymentStatus = dueCents === 0n ? "PAID" as const : paymentCents > 0n ? "PARTIAL" as const : "UNPAID" as const;

        const [saleResult] = await tx.insert(sales).values({
          branchId: branch.branchId,
          warehouseId,
          customerId: input.customerId ?? null,
          invoiceNumber,
          saleDate: `${input.saleDate} 00:00:00`,
          subtotal: subtotalStr,
          discountAmount: discountStr,
          grandTotal: grandTotalStr,
          paidAmount: paidStr,
          dueAmount: dueStr,
          paymentStatus,
          saleStatus: "FINALIZED",
          notes: input.notes || null,
          createdBy: ctx.user.id,
        });
        const saleId = Number((saleResult as { insertId?: number }).insertId);

        await tx.insert(saleItems).values(resolvedLines.map(item => ({
          saleId,
          productId: item.productId,
          variantId: item.variantId,
          unitId: item.unitId,
          unitQuantity: item.unitQuantity,
          conversionFactor: item.conversionFactor,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          lineTotal: item.saleLineTotal,
          costPriceSnapshot: item.unitCost,
        })));

        for (const item of [...stockGrouped.values()].sort((a, b) => a.productId - b.productId || (a.variantId ?? 0) - (b.variantId ?? 0))) {
          await tx.insert(stockMovements).values({
            branchId: branch.branchId,
            warehouseId,
            productId: item.productId,
            variantId: item.variantId,
            movementType: "OUT",
            quantity: milliToQuantity(item.quantityMilli),
            unitCost: centsToMoney(item.unitCostCents),
            referenceType: "SALE",
            referenceId: saleId,
            movementDate: `${input.saleDate} 00:00:00`,
            createdBy: ctx.user.id,
            notes: `POS checkout ${invoiceNumber}`,
          });
        }

        const saleJournalLines = [
          { accountId: accountsByCode.get("1200")!, contactId: customerContactId, debit: grandTotalStr, credit: "0.00", description: `POS ${invoiceNumber}` },
          { accountId: accountsByCode.get("4000")!, contactId: customerContactId, debit: "0.00", credit: grandTotalStr, description: `POS ${invoiceNumber}` },
        ];
        if (costCents > 0n) {
          const costStr = centsToMoney(costCents);
          saleJournalLines.push(
            { accountId: accountsByCode.get("5000")!, contactId: null, debit: costStr, credit: "0.00", description: `Cost of ${invoiceNumber}` },
            { accountId: accountsByCode.get("1300")!, contactId: null, debit: "0.00", credit: costStr, description: `Cost of ${invoiceNumber}` },
          );
        }
        const saleJournal = await postBalancedJournal(tx, {
          branchId: branch.branchId,
          fiscalYearId: period.fiscalYearId,
          periodId: period.periodId,
          journalDate: input.saleDate,
          sourceType: "SALE_FINALIZATION",
          sourceId: saleId,
          description: `POS invoice ${invoiceNumber}`,
          createdBy: ctx.user.id,
          lines: saleJournalLines,
        });
        await tx.update(sales).set({ journalId: saleJournal.journalId }).where(eq(sales.saleId, saleId));

        let paymentJournalNumber: string | null = null;
        let nextExpectedCash = session.expectedCash ?? session.openingCash;

        if (paymentCents > 0n) {
          const [account] = await tx.select({
            accountId: financialAccounts.accountId,
            accountType: financialAccounts.accountType,
            glAccountId: financialAccounts.glAccountId,
            currentBalance: financialAccounts.currentBalance,
          }).from(financialAccounts)
            .innerJoin(chartOfAccounts, eq(financialAccounts.glAccountId, chartOfAccounts.accountId))
            .where(and(
              eq(financialAccounts.accountId, input.financialAccountId!),
              eq(financialAccounts.branchId, branch.branchId),
              eq(financialAccounts.status, 1),
              eq(chartOfAccounts.status, 1),
              eq(chartOfAccounts.accountType, "ASSET"),
              isNull(chartOfAccounts.deletedAt),
              or(isNull(chartOfAccounts.branchId), eq(chartOfAccounts.branchId, branch.branchId)),
            )).for("update").limit(1);
          if (!account) throw new TRPCError({ code: "BAD_REQUEST", message: "Select an active cash or bank account for checkout." });

          const [method] = await tx.select({
            paymentMethodId: paymentMethods.paymentMethodId,
            methodCode: paymentMethods.methodCode,
            methodName: paymentMethods.methodName,
          }).from(paymentMethods)
            .where(and(
              eq(paymentMethods.paymentMethodId, input.paymentMethodId!),
              eq(paymentMethods.status, 1),
              eq(paymentMethods.affectsCash, 1),
            )).limit(1);
          if (!method) throw new TRPCError({ code: "BAD_REQUEST", message: "Select an active payment method for checkout." });

          const [payResult] = await tx.insert(salePayments).values({
            saleId,
            financialAccountId: account.accountId,
            paymentMethodId: method.paymentMethodId,
            amount: paidStr,
            paymentDate: `${input.saleDate} 00:00:00`,
            referenceNumber: input.referenceNumber || null,
            receivedBy: ctx.user.id,
            status: "COMPLETED",
          });
          const paymentId = Number((payResult as { insertId?: number }).insertId);

          const payJournal = await postBalancedJournal(tx, {
            branchId: branch.branchId,
            fiscalYearId: period.fiscalYearId,
            periodId: period.periodId,
            journalDate: input.saleDate,
            sourceType: "CUSTOMER_RECEIPT",
            sourceId: paymentId,
            description: `POS payment for ${invoiceNumber}`,
            createdBy: ctx.user.id,
            lines: [
              { accountId: account.glAccountId, contactId: customerContactId, debit: paidStr, credit: "0.00", description: `POS ${method.methodName} (${invoiceNumber})` },
              { accountId: accountsByCode.get("1200")!, contactId: customerContactId, debit: "0.00", credit: paidStr, description: `POS ${invoiceNumber}` },
            ],
          });
          paymentJournalNumber = payJournal.journalNumber;
          await tx.update(salePayments).set({ journalId: payJournal.journalId }).where(eq(salePayments.paymentId, paymentId));
          await tx.update(financialAccounts).set({
            currentBalance: centsToMoney(moneyToCents(account.currentBalance) + paymentCents),
          }).where(eq(financialAccounts.accountId, account.accountId));

          const isCashDrawer = account.accountType === "CASH" || method.methodCode === "CASH";
          if (isCashDrawer) {
            nextExpectedCash = centsToMoney(moneyToCents(nextExpectedCash) + paymentCents);
            await tx.update(posSessions).set({ expectedCash: nextExpectedCash }).where(eq(posSessions.sessionId, session.sessionId));
          }
          await tx.insert(posSessionTransactions).values({
            sessionId: session.sessionId,
            saleId,
            transactionType: "SALE",
            amount: paidStr,
            transactionDate: new Date().toISOString().slice(0, 19).replace("T", " "),
            notes: isCashDrawer ? `${method.methodName} drawer receipt` : `${method.methodName} (non-cash)`,
          });
        }

        await tx.insert(auditLogs).values({
          userId: ctx.user.id,
          branchId: branch.branchId,
          action: "POS_CHECKOUT",
          moduleName: "sales",
          recordType: "sale",
          recordId: String(saleId),
          newValues: {
            sessionId: session.sessionId,
            invoiceNumber,
            subtotal: subtotalStr,
            discountAmount: discountStr,
            grandTotal: grandTotalStr,
            paidAmount: paidStr,
            dueAmount: dueStr,
            journalNumber: saleJournal.journalNumber,
            paymentJournalNumber,
          },
        });

        return {
          saleId,
          invoiceNumber,
          journalNumber: saleJournal.journalNumber,
          paymentJournalNumber,
          grandTotal: grandTotalStr,
          paidAmount: paidStr,
          dueAmount: dueStr,
          expectedCash: nextExpectedCash,
        };
      });
    }),
    closeSession: erpProcedure("sales", "pos").input(posCloseSessionInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const branch = await getDefaultBranch(db);
      const closedAt = new Date().toISOString().slice(0, 19).replace("T", " ");
      const actualCash = normalizeJournalMoney(input.actualCash);

      return db.transaction(async tx => {
        const [session] = await tx.select().from(posSessions).where(and(
          eq(posSessions.sessionId, input.sessionId),
          eq(posSessions.branchId, branch.branchId),
        )).for("update").limit(1);
        if (!session) throw new TRPCError({ code: "NOT_FOUND", message: "POS session was not found." });
        if (session.sessionStatus !== "OPEN") {
          throw new TRPCError({ code: "CONFLICT", message: "This POS session is already closed." });
        }
        if (session.userId !== ctx.user.id && ctx.user.role !== "admin" && !input.forceClose) {
          throw new TRPCError({ code: "FORBIDDEN", message: "Only the session owner or an administrator can close this POS session." });
        }

        const expectedCents = moneyToCents(session.expectedCash ?? session.openingCash);
        const actualCents = moneyToCents(actualCash);
        const cashDifference = signedCentsToMoney(actualCents - expectedCents);
        const nextStatus = input.forceClose ? "FORCE_CLOSED" as const : "CLOSED" as const;

        await tx.update(posSessions).set({
          closingCash: actualCash,
          actualCash,
          cashDifference,
          closedAt,
          sessionStatus: nextStatus,
        }).where(eq(posSessions.sessionId, session.sessionId));

        await tx.insert(auditLogs).values({
          userId: ctx.user.id,
          branchId: branch.branchId,
          action: nextStatus === "FORCE_CLOSED" ? "FORCE_CLOSED_POS_SESSION" : "CLOSED_POS_SESSION",
          moduleName: "sales",
          recordType: "pos_session",
          recordId: String(session.sessionId),
          oldValues: { sessionStatus: "OPEN", openingCash: session.openingCash },
          newValues: {
            expectedCash: centsToMoney(expectedCents),
            actualCash,
            cashDifference,
            sessionStatus: nextStatus,
            closedAt,
            notes: input.notes || null,
          },
        });
        return {
          sessionId: session.sessionId,
          sessionStatus: nextStatus,
          expectedCash: centsToMoney(expectedCents),
          actualCash,
          cashDifference,
        };
      });
    }),
  }),

  administration: router({
    overview: adminProcedure.query(async ({ ctx }) => {
      const db = await requiredDb();
      const [
        branchRows,
        roleRows,
        permissionRows,
        rolePermissionRows,
        fiscalYearRows,
        periodRows,
        settingRows,
        taxRateRows,
      ] = await Promise.all([
        db.select({
          id: branches.branchId,
          code: branches.branchCode,
          name: branches.branchName,
          address: branches.address,
          phone: branches.phone,
          status: branches.status,
          isDefault: branches.isDefault,
        }).from(branches).where(isNull(branches.deletedAt)).orderBy(asc(branches.branchName)),
        db.select().from(roles).where(isNull(roles.deletedAt)).orderBy(asc(roles.roleName)),
        db.select().from(permissions).orderBy(asc(permissions.moduleName), asc(permissions.actionName), asc(permissions.permissionName)),
        db.select({
          roleId: rolePermissions.roleId,
          permissionId: rolePermissions.permissionId,
        }).from(rolePermissions),
        db.select({
          fiscalYearId: fiscalYears.fiscalYearId,
          branchId: fiscalYears.branchId,
          yearName: fiscalYears.yearName,
          startDate: fiscalYears.startDate,
          endDate: fiscalYears.endDate,
          status: fiscalYears.status,
        }).from(fiscalYears).orderBy(desc(fiscalYears.startDate)),
        db.select({
          periodId: accountingPeriods.periodId,
          fiscalYearId: accountingPeriods.fiscalYearId,
          fiscalYearName: fiscalYears.yearName,
          branchId: fiscalYears.branchId,
          periodName: accountingPeriods.periodName,
          startDate: accountingPeriods.startDate,
          endDate: accountingPeriods.endDate,
          periodStatus: accountingPeriods.periodStatus,
        }).from(accountingPeriods)
          .innerJoin(fiscalYears, eq(accountingPeriods.fiscalYearId, fiscalYears.fiscalYearId))
          .orderBy(desc(fiscalYears.startDate), asc(accountingPeriods.startDate)),
        db.select().from(companySettings).orderBy(asc(companySettings.settingGroup), asc(companySettings.settingKey), asc(companySettings.branchId)),
        db.select().from(taxRates).orderBy(asc(taxRates.taxName)),
      ]);
      return {
        user: ctx.user,
        branches: branchRows,
        roles: roleRows,
        permissions: permissionRows,
        rolePermissions: rolePermissionRows,
        fiscalYears: fiscalYearRows,
        periods: periodRows,
        settings: settingRows,
        taxRates: taxRateRows,
      };
    }),
    users: adminProcedure.query(async () => {
      const db = await requiredDb();
      const { items } = await fetchAdminUsers(db, {});
      return items;
    }),
    usersPage: adminProcedure.input(pageQueryInput).query(async ({ input }) => {
      const db = await requiredDb();
      const { page, pageSize, offset } = normalizePageParams(input);
      const { items, total } = await fetchAdminUsers(db, { search: input?.search, limit: pageSize, offset });
      return buildPaginatedResult(items, total, page, pageSize);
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
            ...extractAuditRequestMeta(ctx.req),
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
    updateUserProfile: adminProcedure.input(adminUserProfileInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const email = input.email.toLowerCase();
      try {
        return await db.transaction(async tx => {
          const [target] = await tx.select({
            id: users.id,
            name: users.name,
            email: users.email,
            role: users.role,
          }).from(users).where(eq(users.id, input.userId)).limit(1).for("update");
          if (!target) throw new TRPCError({ code: "NOT_FOUND", message: "User account was not found." });
          if (target.role === "admin") {
            throw new TRPCError({ code: "FORBIDDEN", message: "Full administrator access is managed outside user management." });
          }
          await tx.update(users).set({ name: input.name, email }).where(eq(users.id, target.id));
          await tx.insert(auditLogs).values({
            userId: ctx.user.id,
            action: "UPDATED",
            moduleName: "administration",
            recordType: "user",
            recordId: String(target.id),
            oldValues: { name: target.name, email: target.email },
            newValues: { name: input.name, email },
          });
          return { success: true as const };
        });
      } catch (error) {
        if (isDuplicateUserEmailError(error)) {
          throw new TRPCError({ code: "CONFLICT", message: "An account already uses this email address." });
        }
        throw error;
      }
    }),
    resetUserPassword: adminProcedure.input(adminUserPasswordResetInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const passwordHash = await hashPassword(input.newPassword);
      return db.transaction(async tx => {
        const [target] = await tx.select({
          id: users.id,
          email: users.email,
          role: users.role,
          loginMethod: users.loginMethod,
        }).from(users).where(eq(users.id, input.userId)).limit(1).for("update");
        if (!target) throw new TRPCError({ code: "NOT_FOUND", message: "User account was not found." });
        if (target.role === "admin") {
          throw new TRPCError({ code: "FORBIDDEN", message: "Full administrator access is managed outside user management." });
        }
        if (target.loginMethod !== "local") {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Only local-password accounts can have passwords reset here." });
        }
        await tx.update(users).set({
          authPasswordHash: passwordHash,
          failedLoginAttempts: 0,
          lockedUntil: null,
          authSessionVersion: sql`${users.authSessionVersion} + 1`,
        }).where(eq(users.id, target.id));
        await tx.insert(auditLogs).values({
          userId: ctx.user.id,
          action: "PASSWORD_RESET",
          moduleName: "administration",
          recordType: "user",
          recordId: String(target.id),
          newValues: { email: target.email, sessionsRevoked: true },
          ...extractAuditRequestMeta(ctx.req),
        });
        return { success: true as const };
      });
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
    addUserRoleAssignment: adminProcedure.input(adminUserAddRoleInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      return db.transaction(async tx => {
        const [target] = await tx.select({ id: users.id, role: users.role, email: users.email })
          .from(users).where(eq(users.id, input.userId)).limit(1).for("update");
        if (!target) throw new TRPCError({ code: "NOT_FOUND", message: "User account was not found." });
        if (target.role === "admin") {
          throw new TRPCError({ code: "FORBIDDEN", message: "Full administrator access is managed outside user management." });
        }
        const [role] = await tx.select({ roleId: roles.roleId, roleName: roles.roleName })
          .from(roles)
          .where(and(eq(roles.roleId, input.roleId), eq(roles.status, 1), isNull(roles.deletedAt)))
          .limit(1);
        if (!role) throw new TRPCError({ code: "BAD_REQUEST", message: "Choose an active SIMS role." });

        let branchName: string | null = null;
        if (input.branchId !== null) {
          const [branch] = await tx.select({ branchId: branches.branchId, branchName: branches.branchName })
            .from(branches)
            .where(and(eq(branches.branchId, input.branchId), eq(branches.status, 1), isNull(branches.deletedAt)))
            .limit(1);
          if (!branch) throw new TRPCError({ code: "BAD_REQUEST", message: "Choose an active branch." });
          branchName = branch.branchName;
        }

        const [existing] = await tx.select({ userRoleId: userRoles.userRoleId })
          .from(userRoles)
          .where(and(
            eq(userRoles.userId, target.id),
            eq(userRoles.roleId, role.roleId),
            input.branchId === null ? isNull(userRoles.branchId) : eq(userRoles.branchId, input.branchId),
          )).limit(1);
        if (existing) {
          throw new TRPCError({ code: "CONFLICT", message: "This role and branch assignment already exists for the user." });
        }

        const [res] = await tx.insert(userRoles).values({
          userId: target.id,
          roleId: role.roleId,
          branchId: input.branchId,
        });
        await tx.insert(auditLogs).values({
          userId: ctx.user.id,
          branchId: input.branchId,
          action: "ASSIGNED_ROLE",
          moduleName: "administration",
          recordType: "user",
          recordId: String(target.id),
          newValues: { email: target.email, roleId: role.roleId, roleName: role.roleName, branchId: input.branchId, branchName },
        });
        return { userRoleId: Number((res as { insertId?: number }).insertId) };
      });
    }),
    removeUserRoleAssignment: adminProcedure.input(z.object({
      userRoleId: z.number().int().positive(),
    })).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      return db.transaction(async tx => {
        const [existing] = await tx.select({
          userRoleId: userRoles.userRoleId,
          userId: userRoles.userId,
          roleId: userRoles.roleId,
          branchId: userRoles.branchId,
          roleName: roles.roleName,
        }).from(userRoles)
          .innerJoin(roles, eq(userRoles.roleId, roles.roleId))
          .where(eq(userRoles.userRoleId, input.userRoleId))
          .limit(1).for("update");
        if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "Role assignment was not found." });

        await tx.delete(userRoles).where(eq(userRoles.userRoleId, existing.userRoleId));
        await tx.insert(auditLogs).values({
          userId: ctx.user.id,
          branchId: existing.branchId,
          action: "REMOVED_ROLE",
          moduleName: "administration",
          recordType: "user",
          recordId: String(existing.userId),
          oldValues: { roleId: existing.roleId, roleName: existing.roleName, branchId: existing.branchId },
        });
        return { success: true as const };
      });
    }),
    setUserPermissionOverride: adminProcedure.input(adminUserPermissionOverrideInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      return db.transaction(async tx => {
        const [target] = await tx.select({ id: users.id, role: users.role, email: users.email })
          .from(users).where(eq(users.id, input.userId)).limit(1).for("update");
        if (!target) throw new TRPCError({ code: "NOT_FOUND", message: "User account was not found." });
        if (target.role === "admin") {
          throw new TRPCError({ code: "FORBIDDEN", message: "Full administrator access is managed outside user management." });
        }
        const [perm] = await tx.select({ permissionId: permissions.permissionId, moduleName: permissions.moduleName, actionName: permissions.actionName })
          .from(permissions).where(eq(permissions.permissionId, input.permissionId)).limit(1);
        if (!perm) throw new TRPCError({ code: "BAD_REQUEST", message: "Permission was not found." });

        if (input.branchId !== null) {
          const [branch] = await tx.select({ branchId: branches.branchId })
            .from(branches)
            .where(and(eq(branches.branchId, input.branchId), isNull(branches.deletedAt)))
            .limit(1);
          if (!branch) throw new TRPCError({ code: "BAD_REQUEST", message: "Selected branch was not found." });
        }

        const scopeCondition = and(
          eq(userPermissions.userId, target.id),
          eq(userPermissions.permissionId, perm.permissionId),
          input.branchId === null ? isNull(userPermissions.branchId) : eq(userPermissions.branchId, input.branchId),
        );
        const [existing] = await tx.select().from(userPermissions).where(scopeCondition).limit(1).for("update");

        if (input.mode === "INHERIT") {
          if (existing) {
            await tx.delete(userPermissions).where(eq(userPermissions.userPermissionId, existing.userPermissionId));
          }
        } else {
          const isAllowed = input.mode === "ALLOW" ? 1 : 0;
          if (existing) {
            await tx.update(userPermissions).set({ isAllowed }).where(eq(userPermissions.userPermissionId, existing.userPermissionId));
          } else {
            await tx.insert(userPermissions).values({
              userId: target.id,
              permissionId: perm.permissionId,
              branchId: input.branchId,
              isAllowed,
            });
          }
        }

        await tx.insert(auditLogs).values({
          userId: ctx.user.id,
          branchId: input.branchId,
          action: "UPDATED_USER_PERMISSION",
          moduleName: "administration",
          recordType: "user",
          recordId: String(target.id),
          oldValues: existing ? { mode: Number(existing.isAllowed) === 1 ? "ALLOW" : "DENY" } : { mode: "INHERIT" },
          newValues: {
            email: target.email,
            permission: `${perm.moduleName}.${perm.actionName}`,
            branchId: input.branchId,
            mode: input.mode,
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
          ...(!input.isActive ? { authSessionVersion: sql`${users.authSessionVersion} + 1` } : {}),
        }).where(eq(users.id, target.id));
        await tx.insert(auditLogs).values({
          userId: ctx.user.id,
          action: input.isActive ? "ACTIVATED" : "DEACTIVATED",
          moduleName: "administration",
          recordType: "user",
          recordId: String(target.id),
          oldValues: { email: target.email, isActive: Number(target.isActive) },
          newValues: { email: target.email, isActive: input.isActive },
          ...extractAuditRequestMeta(ctx.req),
        });
        return { success: true as const, changed: true as const };
      });
    }),
    createRole: adminProcedure.input(roleCreateInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      try {
        return await db.transaction(async tx => {
          const [res] = await tx.insert(roles).values({
            roleName: input.roleName,
            description: input.description || null,
            status: 1,
          });
          const roleId = Number((res as { insertId?: number }).insertId);
          await tx.insert(auditLogs).values({
            userId: ctx.user.id,
            action: "CREATED",
            moduleName: "administration",
            recordType: "role",
            recordId: String(roleId),
            newValues: { roleName: input.roleName, description: input.description || null },
          });
          return { roleId };
        });
      } catch (error) {
        if (isDuplicateEntryError(error)) {
          throw new TRPCError({ code: "CONFLICT", message: "A role with this name already exists." });
        }
        throw error;
      }
    }),
    updateRole: adminProcedure.input(roleUpdateInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      try {
        return await db.transaction(async tx => {
          const [existing] = await tx.select().from(roles)
            .where(and(eq(roles.roleId, input.roleId), isNull(roles.deletedAt)))
            .limit(1).for("update");
          if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "Role was not found." });
          if (existing.roleName === "Super Admin" && !input.status) {
            throw new TRPCError({ code: "CONFLICT", message: "Super Admin cannot be deactivated." });
          }

          await tx.update(roles).set({
            roleName: input.roleName,
            description: input.description || null,
            status: input.status ? 1 : 0,
          }).where(eq(roles.roleId, existing.roleId));

          await tx.insert(auditLogs).values({
            userId: ctx.user.id,
            action: "UPDATED",
            moduleName: "administration",
            recordType: "role",
            recordId: String(existing.roleId),
            oldValues: { roleName: existing.roleName, description: existing.description, status: existing.status },
            newValues: { roleName: input.roleName, description: input.description || null, status: input.status ? 1 : 0 },
          });
          return { success: true as const };
        });
      } catch (error) {
        if (isDuplicateEntryError(error)) {
          throw new TRPCError({ code: "CONFLICT", message: "A role with this name already exists." });
        }
        throw error;
      }
    }),
    setRolePermissions: adminProcedure.input(rolePermissionsUpdateInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const uniqueIds = Array.from(new Set(input.permissionIds));
      return db.transaction(async tx => {
        const [role] = await tx.select().from(roles)
          .where(and(eq(roles.roleId, input.roleId), isNull(roles.deletedAt)))
          .limit(1).for("update");
        if (!role) throw new TRPCError({ code: "NOT_FOUND", message: "Role was not found." });

        if (uniqueIds.length > 0) {
          const validPerms = await tx.select({ permissionId: permissions.permissionId })
            .from(permissions)
            .where(inArray(permissions.permissionId, uniqueIds));
          if (validPerms.length !== uniqueIds.length) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "One or more selected permissions do not exist." });
          }
        }

        const previous = await tx.select({ permissionId: rolePermissions.permissionId })
          .from(rolePermissions)
          .where(eq(rolePermissions.roleId, role.roleId));

        await tx.delete(rolePermissions).where(eq(rolePermissions.roleId, role.roleId));
        if (uniqueIds.length > 0) {
          await tx.insert(rolePermissions).values(
            uniqueIds.map(permissionId => ({ roleId: role.roleId, permissionId })),
          );
        }

        await tx.insert(auditLogs).values({
          userId: ctx.user.id,
          action: "UPDATED_ROLE_PERMISSIONS",
          moduleName: "administration",
          recordType: "role",
          recordId: String(role.roleId),
          oldValues: { permissionIds: previous.map(p => p.permissionId) },
          newValues: { roleName: role.roleName, permissionIds: uniqueIds },
          ...extractAuditRequestMeta(ctx.req),
        });
        return { success: true as const, count: uniqueIds.length };
      });
    }),
    createBranch: adminProcedure.input(branchCreateInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const branchCode = input.branchCode.toUpperCase();
      try {
        return await db.transaction(async tx => {
          if (input.isDefault) {
            await tx.update(branches).set({ isDefault: 0 }).where(eq(branches.isDefault, 1));
          }
          const [res] = await tx.insert(branches).values({
            branchCode,
            branchName: input.branchName,
            address: input.address || null,
            phone: input.phone || null,
            isDefault: input.isDefault ? 1 : 0,
            status: 1,
          });
          const branchId = Number((res as { insertId?: number }).insertId);

          if (input.initializeDefaults) {
            await tx.insert(warehouses).values({
              branchId,
              warehouseCode: "MAIN",
              warehouseName: `${input.branchName} Main Warehouse`,
              address: input.address || null,
              status: 1,
            });
            const groups = await tx.select().from(accountGroups);
            const groupByName = new Map(groups.map(g => [g.groupName, g.accountGroupId]));
            const coaSeed: Array<{ code: string; name: string; type: "ASSET" | "LIABILITY" | "EQUITY" | "REVENUE" | "EXPENSE"; balance: "DEBIT" | "CREDIT"; group: string }> = [
              { code: "1000", name: "Cash in Hand", type: "ASSET", balance: "DEBIT", group: "Assets" },
              { code: "1010", name: "Bank Accounts", type: "ASSET", balance: "DEBIT", group: "Assets" },
              { code: "1200", name: "Accounts Receivable", type: "ASSET", balance: "DEBIT", group: "Assets" },
              { code: "1300", name: "Inventory", type: "ASSET", balance: "DEBIT", group: "Assets" },
              { code: "2000", name: "Accounts Payable", type: "LIABILITY", balance: "CREDIT", group: "Liabilities" },
              { code: "3000", name: "Owner Capital", type: "EQUITY", balance: "CREDIT", group: "Equity" },
              { code: "4000", name: "Sales Revenue", type: "REVENUE", balance: "CREDIT", group: "Revenue" },
              { code: "5000", name: "Cost of Goods Sold", type: "EXPENSE", balance: "DEBIT", group: "Expenses" },
              { code: "6000", name: "Operating Expenses", type: "EXPENSE", balance: "DEBIT", group: "Expenses" },
            ];
            const validCoa = coaSeed.filter(item => groupByName.has(item.group));
            if (validCoa.length > 0) {
              await tx.insert(chartOfAccounts).values(validCoa.map(item => ({
                branchId,
                accountGroupId: groupByName.get(item.group)!,
                accountCode: item.code,
                accountName: item.name,
                accountType: item.type,
                normalBalance: item.balance,
                isSystemAccount: 1,
                status: 1,
              })));
              const [cashGl] = await tx.select({ accountId: chartOfAccounts.accountId })
                .from(chartOfAccounts)
                .where(and(eq(chartOfAccounts.branchId, branchId), eq(chartOfAccounts.accountCode, "1000")))
                .limit(1);
              if (cashGl) {
                await tx.insert(financialAccounts).values({
                  branchId,
                  glAccountId: cashGl.accountId,
                  accountName: "Cash Register",
                  accountType: "CASH",
                  openingBalance: "0.00",
                  currentBalance: "0.00",
                  status: 1,
                });
              }
            }
          }

          await tx.insert(auditLogs).values({
            userId: ctx.user.id,
            branchId,
            action: "CREATED",
            moduleName: "administration",
            recordType: "branch",
            recordId: String(branchId),
            newValues: { branchCode, branchName: input.branchName, isDefault: input.isDefault, initializeDefaults: input.initializeDefaults },
          });
          return { branchId };
        });
      } catch (error) {
        if (isDuplicateEntryError(error)) {
          throw new TRPCError({ code: "CONFLICT", message: "A branch with this code already exists." });
        }
        throw error;
      }
    }),
    updateBranch: adminProcedure.input(branchUpdateInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const branchCode = input.branchCode.toUpperCase();
      try {
        return await db.transaction(async tx => {
          const [existing] = await tx.select().from(branches)
            .where(and(eq(branches.branchId, input.branchId), isNull(branches.deletedAt)))
            .limit(1).for("update");
          if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "Branch was not found." });

          if (input.isDefault && !input.status) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "The default branch must remain active." });
          }
          if (Number(existing.isDefault) === 1 && !input.isDefault) {
            throw new TRPCError({ code: "CONFLICT", message: "Set another active branch as default before unsetting this branch." });
          }
          if (Number(existing.isDefault) === 1 && !input.status) {
            throw new TRPCError({ code: "CONFLICT", message: "Cannot deactivate the active default branch." });
          }

          if (input.isDefault) {
            await tx.update(branches).set({ isDefault: 0 }).where(and(eq(branches.isDefault, 1), ne(branches.branchId, existing.branchId)));
          }

          await tx.update(branches).set({
            branchCode,
            branchName: input.branchName,
            address: input.address || null,
            phone: input.phone || null,
            status: input.status ? 1 : 0,
            isDefault: input.isDefault ? 1 : 0,
          }).where(eq(branches.branchId, existing.branchId));

          await tx.insert(auditLogs).values({
            userId: ctx.user.id,
            branchId: existing.branchId,
            action: "UPDATED",
            moduleName: "administration",
            recordType: "branch",
            recordId: String(existing.branchId),
            oldValues: { branchCode: existing.branchCode, branchName: existing.branchName, status: existing.status, isDefault: existing.isDefault },
            newValues: { branchCode, branchName: input.branchName, status: input.status ? 1 : 0, isDefault: input.isDefault ? 1 : 0 },
          });
          return { success: true as const };
        });
      } catch (error) {
        if (isDuplicateEntryError(error)) {
          throw new TRPCError({ code: "CONFLICT", message: "A branch with this code already exists." });
        }
        throw error;
      }
    }),
    setPeriodStatus: adminProcedure.input(accountingPeriodStatusInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      return db.transaction(async tx => {
        const [period] = await tx.select({
          periodId: accountingPeriods.periodId,
          fiscalYearId: accountingPeriods.fiscalYearId,
          periodName: accountingPeriods.periodName,
          periodStatus: accountingPeriods.periodStatus,
          branchId: fiscalYears.branchId,
        }).from(accountingPeriods)
          .innerJoin(fiscalYears, eq(accountingPeriods.fiscalYearId, fiscalYears.fiscalYearId))
          .where(eq(accountingPeriods.periodId, input.periodId))
          .limit(1).for("update");
        if (!period) throw new TRPCError({ code: "NOT_FOUND", message: "Accounting period was not found." });
        if (period.periodStatus === "LOCKED" && input.periodStatus !== "LOCKED") {
          throw new TRPCError({ code: "CONFLICT", message: "Locked accounting periods cannot be reopened." });
        }

        await tx.update(accountingPeriods).set({
          periodStatus: input.periodStatus,
        }).where(eq(accountingPeriods.periodId, period.periodId));

        await tx.insert(auditLogs).values({
          userId: ctx.user.id,
          branchId: period.branchId,
          action: "UPDATED_PERIOD_STATUS",
          moduleName: "administration",
          recordType: "accounting_period",
          recordId: String(period.periodId),
          oldValues: { periodStatus: period.periodStatus },
          newValues: { periodName: period.periodName, periodStatus: input.periodStatus },
        });
        return { success: true as const };
      });
    }),
    saveSettings: adminProcedure.input(saveSettingsBatchInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      return db.transaction(async tx => {
        if (input.branchId !== null) {
          const [branch] = await tx.select({ branchId: branches.branchId })
            .from(branches)
            .where(and(eq(branches.branchId, input.branchId), isNull(branches.deletedAt)))
            .limit(1);
          if (!branch) throw new TRPCError({ code: "BAD_REQUEST", message: "Selected branch was not found." });
        }

        const changes: Array<{ key: string; oldValue: string | null; newValue: string }> = [];
        for (const item of input.items) {
          const scope = and(
            eq(companySettings.settingKey, item.settingKey),
            input.branchId === null ? isNull(companySettings.branchId) : eq(companySettings.branchId, input.branchId),
          );
          const [existing] = await tx.select().from(companySettings).where(scope).limit(1).for("update");
          if (existing) {
            if (existing.settingValue !== item.settingValue || existing.settingGroup !== item.settingGroup) {
              await tx.update(companySettings).set({
                settingValue: item.settingValue,
                settingGroup: item.settingGroup,
                updatedBy: ctx.user.id,
              }).where(eq(companySettings.settingId, existing.settingId));
              changes.push({ key: item.settingKey, oldValue: existing.settingValue, newValue: item.settingValue });
            }
          } else {
            await tx.insert(companySettings).values({
              branchId: input.branchId,
              settingKey: item.settingKey,
              settingValue: item.settingValue,
              settingGroup: item.settingGroup,
              updatedBy: ctx.user.id,
            });
            changes.push({ key: item.settingKey, oldValue: null, newValue: item.settingValue });
          }
        }

        if (changes.length > 0) {
          await tx.insert(auditLogs).values({
            userId: ctx.user.id,
            branchId: input.branchId,
            action: "UPDATED",
            moduleName: "administration",
            recordType: "company_setting",
            recordId: input.branchId === null ? "global" : `branch:${input.branchId}`,
            newValues: { branchId: input.branchId, changes },
          });
        }
        return { success: true as const, updatedCount: changes.length };
      });
    }),
    createTaxRate: adminProcedure.input(taxRateCreateInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const pctStr = input.taxPercentage.toFixed(3);
      try {
        return await db.transaction(async tx => {
          const [res] = await tx.insert(taxRates).values({
            taxName: input.taxName,
            taxPercentage: pctStr,
            taxType: input.taxType,
            status: 1,
          });
          const taxId = Number((res as { insertId?: number }).insertId);
          await tx.insert(auditLogs).values({
            userId: ctx.user.id,
            action: "CREATED",
            moduleName: "administration",
            recordType: "tax_rate",
            recordId: String(taxId),
            newValues: { taxName: input.taxName, taxPercentage: pctStr, taxType: input.taxType },
          });
          return { taxId };
        });
      } catch (error) {
        if (isDuplicateEntryError(error)) {
          throw new TRPCError({ code: "CONFLICT", message: "A tax rate with this name already exists." });
        }
        throw error;
      }
    }),
    updateTaxRate: adminProcedure.input(taxRateUpdateInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const pctStr = input.taxPercentage.toFixed(3);
      try {
        return await db.transaction(async tx => {
          const [existing] = await tx.select().from(taxRates).where(eq(taxRates.taxId, input.taxId)).limit(1).for("update");
          if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "Tax rate was not found." });

          await tx.update(taxRates).set({
            taxName: input.taxName,
            taxPercentage: pctStr,
            taxType: input.taxType,
            status: input.status ? 1 : 0,
          }).where(eq(taxRates.taxId, existing.taxId));

          await tx.insert(auditLogs).values({
            userId: ctx.user.id,
            action: "UPDATED",
            moduleName: "administration",
            recordType: "tax_rate",
            recordId: String(existing.taxId),
            oldValues: { taxName: existing.taxName, taxPercentage: existing.taxPercentage, taxType: existing.taxType, status: existing.status },
            newValues: { taxName: input.taxName, taxPercentage: pctStr, taxType: input.taxType, status: input.status ? 1 : 0 },
          });
          return { success: true as const };
        });
      } catch (error) {
        if (isDuplicateEntryError(error)) {
          throw new TRPCError({ code: "CONFLICT", message: "A tax rate with this name already exists." });
        }
        throw error;
      }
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
    auditLogOptions: adminProcedure.query(async () => {
      const db = await requiredDb();
      const [moduleRows, actionRows, recordTypeRows, userRows, branchRows] = await Promise.all([
        db.selectDistinct({ value: auditLogs.moduleName }).from(auditLogs).orderBy(asc(auditLogs.moduleName)),
        db.selectDistinct({ value: auditLogs.action }).from(auditLogs).orderBy(asc(auditLogs.action)),
        db.selectDistinct({ value: auditLogs.recordType }).from(auditLogs).orderBy(asc(auditLogs.recordType)),
        db.select({ id: users.id, name: users.name, email: users.email }).from(users).orderBy(asc(users.name), asc(users.email)),
        db.select({ id: branches.branchId, code: branches.branchCode, name: branches.branchName })
          .from(branches).where(isNull(branches.deletedAt)).orderBy(asc(branches.branchName)),
      ]);
      return {
        modules: moduleRows.map(r => r.value),
        actions: actionRows.map(r => r.value),
        recordTypes: recordTypeRows.map(r => r.value).filter((v): v is string => Boolean(v)),
        users: userRows,
        branches: branchRows,
      };
    }),
    auditLogs: adminProcedure.input(auditLogQueryInput).query(async ({ input }) => {
      const db = await requiredDb();
      const limit = input?.limit ?? 100;
      const offset = input?.offset ?? 0;
      const filters = [];

      if (input?.moduleName) filters.push(eq(auditLogs.moduleName, input.moduleName));
      if (input?.action) filters.push(eq(auditLogs.action, input.action));
      if (input?.recordType) filters.push(eq(auditLogs.recordType, input.recordType));
      if (input?.recordId) filters.push(eq(auditLogs.recordId, input.recordId));
      if (input?.userId) filters.push(eq(auditLogs.userId, input.userId));
      if (input?.branchId) filters.push(eq(auditLogs.branchId, input.branchId));
      if (input?.fromDate) filters.push(gte(auditLogs.createdAt, new Date(`${input.fromDate}T00:00:00.000Z`)));
      if (input?.toDate) filters.push(lte(auditLogs.createdAt, new Date(`${input.toDate}T23:59:59.999Z`)));
      if (input?.search) {
        const pattern = `%${input.search}%`;
        filters.push(sql`(
          ${auditLogs.action} LIKE ${pattern}
          OR ${auditLogs.moduleName} LIKE ${pattern}
          OR coalesce(${auditLogs.recordType}, '') LIKE ${pattern}
          OR coalesce(${auditLogs.recordId}, '') LIKE ${pattern}
          OR coalesce(${auditLogs.ipAddress}, '') LIKE ${pattern}
          OR coalesce(${users.name}, '') LIKE ${pattern}
          OR coalesce(${users.email}, '') LIKE ${pattern}
          OR coalesce(CAST(${auditLogs.newValues} AS CHAR), '') LIKE ${pattern}
          OR coalesce(CAST(${auditLogs.oldValues} AS CHAR), '') LIKE ${pattern}
        )`);
      }

      const whereClause = filters.length > 0 ? and(...filters) : sql`true`;
      const [items, countRows] = await Promise.all([
        db.select({
          auditId: auditLogs.auditId,
          userId: auditLogs.userId,
          userName: users.name,
          userEmail: users.email,
          branchId: auditLogs.branchId,
          branchCode: branches.branchCode,
          branchName: branches.branchName,
          action: auditLogs.action,
          moduleName: auditLogs.moduleName,
          recordType: auditLogs.recordType,
          recordId: auditLogs.recordId,
          oldValues: auditLogs.oldValues,
          newValues: auditLogs.newValues,
          ipAddress: auditLogs.ipAddress,
          userAgent: auditLogs.userAgent,
          createdAt: auditLogs.createdAt,
        }).from(auditLogs)
          .leftJoin(users, eq(auditLogs.userId, users.id))
          .leftJoin(branches, eq(auditLogs.branchId, branches.branchId))
          .where(whereClause)
          .orderBy(desc(auditLogs.createdAt), desc(auditLogs.auditId))
          .limit(limit)
          .offset(offset),
        db.select({ total: sql<number>`count(*)` })
          .from(auditLogs)
          .leftJoin(users, eq(auditLogs.userId, users.id))
          .where(whereClause),
      ]);

      return {
        items,
        total: Number(countRows[0]?.total ?? 0),
        limit,
        offset,
      };
    }),
  }),
});
