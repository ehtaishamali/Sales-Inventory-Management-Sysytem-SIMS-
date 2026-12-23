import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import {
  branches,
  chartOfAccounts,
  contacts,
  customerProfiles,
  daybookReport,
  expenseCategories,
  expenses,
  financialAccounts,
  inventoryCategories,
  journalEntries,
  journalLines,
  products,
  purchaseInvoices,
  purchaseItems,
  roles,
  sales,
  saleItems,
  stockBalances,
  supplierProfiles,
  units,
  warehouses,
} from "../drizzle/schema";
import { getDb } from "./db";
import { adminProcedure, router } from "./_core/trpc";
import { erpProcedure } from "./_core/erpAuthorization";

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
  quantity: z.number().finite().positive().max(999999),
})).min(1).max(100);

const expenseInput = z.object({
  categoryId: z.number().int().positive(),
  expenseDate: z.string().date(),
  description: z.string().trim().min(1).max(255),
  totalAmount: z.number().finite().positive().max(999999999),
  payeeContactId: z.number().int().positive().optional(),
});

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
      const items = input.lines.map(line => {
        const product = productById.get(line.productId)!;
        const unitPrice = Number(product.sellingPrice);
        return { ...line, unitPrice, unitCost: Number(product.purchasePrice), lineTotal: Number((unitPrice * line.quantity).toFixed(2)) };
      });
      const subtotal = items.reduce((sum, item) => sum + item.lineTotal, 0);
      return db.transaction(async tx => {
        const [result] = await tx.insert(sales).values({
          branchId: branch.branchId,
          warehouseId: warehouse.warehouseId,
          customerId: input.customerId ?? null,
          invoiceNumber: reference("INV"),
          saleDate: new Date().toISOString().slice(0, 19).replace("T", " "),
          subtotal: decimal(subtotal),
          grandTotal: decimal(subtotal),
          dueAmount: decimal(subtotal),
          saleStatus: "DRAFT",
          paymentStatus: subtotal > 0 ? "UNPAID" : "PAID",
          createdBy: ctx.user.id,
        });
        const saleId = Number((result as { insertId?: number }).insertId);
        await tx.insert(saleItems).values(items.map(item => ({
          saleId,
          productId: item.productId,
          quantity: String(item.quantity),
          unitPrice: decimal(item.unitPrice),
          lineTotal: decimal(item.lineTotal),
          costPriceSnapshot: decimal(item.unitCost),
        })));
        const [created] = await tx.select().from(sales).where(eq(sales.saleId, saleId)).limit(1);
        return created;
      });
    }),
  }),

  purchases: router({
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
      const items = input.lines.map(line => {
        const product = productById.get(line.productId)!;
        const unitCost = Number(product.purchasePrice);
        return { ...line, unitCost, lineTotal: Number((unitCost * line.quantity).toFixed(2)) };
      });
      const subtotal = items.reduce((sum, item) => sum + item.lineTotal, 0);
      return db.transaction(async tx => {
        const [result] = await tx.insert(purchaseInvoices).values({
          branchId: branch.branchId,
          supplierId: input.supplierId,
          warehouseId: warehouse.warehouseId,
          purchaseInvoiceNumber: reference("PINV"),
          purchaseDate: new Date().toISOString().slice(0, 19).replace("T", " "),
          subtotal: decimal(subtotal),
          grandTotal: decimal(subtotal),
          dueAmount: decimal(subtotal),
          purchaseStatus: "DRAFT",
          paymentStatus: subtotal > 0 ? "UNPAID" : "PAID",
          createdBy: ctx.user.id,
        });
        const purchaseId = Number((result as { insertId?: number }).insertId);
        await tx.insert(purchaseItems).values(items.map(item => ({
          purchaseId,
          productId: item.productId,
          quantity: String(item.quantity),
          unitCost: decimal(item.unitCost),
          lineTotal: decimal(item.lineTotal),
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
      const [branchRows, roleRows] = await Promise.all([
        db.select({ id: branches.branchId, code: branches.branchCode, name: branches.branchName, status: branches.status, isDefault: branches.isDefault })
          .from(branches).orderBy(asc(branches.branchName)),
        db.select().from(roles).orderBy(asc(roles.roleName)),
      ]);
      return { user: ctx.user, branches: branchRows, roles: roleRows };
    }),
  }),
});
