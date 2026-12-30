import { COOKIE_NAME } from "@shared/const";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { protectedProcedure, publicProcedure, router } from "./_core/trpc";
import { authActionTokens, auditLogs, businessRecords, users } from "../drizzle/schema";
import { getDb } from "./db";
import { and, desc, eq, gte, isNull, lt, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { erpRouter } from "./erpRouter";
import { sdk } from "./_core/sdk";
import { hashPassword, verifyPassword } from "./_core/passwords";
import { authActionTokenTtlMs, createAuthActionToken, hashAuthActionToken, type AuthActionPurpose } from "./_core/authActionTokens";
import { sendAuthActionEmail } from "./_core/authEmail";
import { extractAuditRequestMeta } from "./_core/audit";
import { buildPaginatedResult, normalizePageParams } from "./_core/pagination";

const recordModule = z.enum(["inventory", "sales", "purchases", "contacts", "day-book", "expenses", "accounting", "administration"]);
const recordStatus = z.enum(["Paid", "Pending", "Overdue", "Open", "Received", "Draft"]);
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_FAILED_LOGINS = 5;
const LOCKOUT_MS = 15 * 60 * 1000;
const AUTH_ACTION_REQUEST_LIMIT = 3;
const AUTH_ACTION_REQUEST_WINDOW_MS = 15 * 60 * 1000;
const GENERIC_AUTH_ACTION_MESSAGE = "If an eligible account exists and email delivery is configured, it may receive further instructions.";
const DUMMY_PASSWORD_HASH = hashPassword("SIMS invalid user dummy password");
type Database = NonNullable<Awaited<ReturnType<typeof getDb>>>;
const recordInput = z.object({
  module: recordModule,
  title: z.string().trim().min(1).max(180),
  reference: z.string().trim().min(1).max(80),
  amount: z.number().finite().min(0).max(999999999),
  status: recordStatus.default("Open"),
  details: z.string().trim().max(2000).optional(),
});

async function requiredDb() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Business database is unavailable." });
  return db;
}

async function issueAuthActionToken(
  db: Database,
  userId: number,
  purpose: AuthActionPurpose,
) {
  return db.transaction(async tx => {
    const [user] = await tx.select({
      id: users.id,
      email: users.email,
      name: users.name,
      loginMethod: users.loginMethod,
      isActive: users.isActive,
      emailVerifiedAt: users.emailVerifiedAt,
    }).from(users).where(eq(users.id, userId)).limit(1).for("update");
    if (
      !user ||
      !user.email ||
      user.loginMethod !== "local" ||
      !user.isActive ||
      (purpose === "EMAIL_VERIFICATION" ? Boolean(user.emailVerifiedAt) : !user.emailVerifiedAt)
    ) return null;

    const now = new Date();
    await tx.delete(authActionTokens).where(and(
      eq(authActionTokens.userId, user.id),
      lt(authActionTokens.expiresAt, new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)),
    ));
    const recentTokens = await tx.select({ id: authActionTokens.authActionTokenId })
      .from(authActionTokens)
      .where(and(
        eq(authActionTokens.userId, user.id),
        eq(authActionTokens.purpose, purpose),
        gte(authActionTokens.createdAt, new Date(now.getTime() - AUTH_ACTION_REQUEST_WINDOW_MS)),
      ))
      .limit(AUTH_ACTION_REQUEST_LIMIT);
    if (recentTokens.length >= AUTH_ACTION_REQUEST_LIMIT) return null;

    await tx.update(authActionTokens).set({ usedAt: now }).where(and(
      eq(authActionTokens.userId, user.id),
      eq(authActionTokens.purpose, purpose),
      isNull(authActionTokens.usedAt),
    ));
    const action = createAuthActionToken();
    await tx.insert(authActionTokens).values({
      userId: user.id,
      purpose,
      tokenHash: action.tokenHash,
      expiresAt: new Date(now.getTime() + authActionTokenTtlMs[purpose]),
    });
    return { ...action, email: user.email, name: user.name };
  });
}

async function sendActionEmail(
  purpose: AuthActionPurpose,
  recipient: { email: string; name: string | null; token: string } | null,
): Promise<boolean> {
  if (!recipient) return false;
  return sendAuthActionEmail({ purpose, ...recipient });
}

function dispatchAuthActionEmail(
  purpose: AuthActionPurpose,
  recipient: { email: string; name: string | null; token: string } | null,
): void {
  if (!recipient) return;
  void sendActionEmail(purpose, recipient).catch(() => {
    console.error("[Email] Auth action dispatch failed unexpectedly.");
  });
}

export const appRouter = router({
    // if you need to use socket.io, read and register route in server/_core/index.ts, all api should start with '/api/' so that the gateway can route correctly
  system: systemRouter,
  auth: router({
    me: publicProcedure.query(opts => opts.ctx.user),
    login: publicProcedure.input(z.object({
      email: z.string().trim().email().max(320),
      password: z.string().min(1).max(256),
    })).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const normalizedEmail = input.email.toLowerCase();
      const reqMeta = extractAuditRequestMeta(ctx.req);
      const now = new Date();
      const authenticatedUser = await db.transaction(async tx => {
        const matchingUsers = await tx.select().from(users)
          .where(sql`lower(${users.email}) = ${normalizedEmail}`)
          .limit(2)
          .for("update");
        if (matchingUsers.length !== 1) {
          await verifyPassword(input.password, await DUMMY_PASSWORD_HASH);
          await tx.insert(auditLogs).values({
            action: "LOGIN_FAILED",
            moduleName: "auth_session",
            recordType: "auth_session",
            newValues: { email: normalizedEmail, reason: "UNKNOWN_ACCOUNT" },
            ...reqMeta,
          });
          return null;
        }

        const user = matchingUsers[0]!;
        if (!user.isActive || (user.loginMethod === "local" && !user.emailVerifiedAt)) {
          await verifyPassword(input.password, await DUMMY_PASSWORD_HASH);
          await tx.insert(auditLogs).values({
            userId: user.id,
            action: "LOGIN_FAILED",
            moduleName: "auth_session",
            recordType: "auth_session",
            recordId: String(user.id),
            newValues: { email: normalizedEmail, reason: !user.isActive ? "ACCOUNT_INACTIVE" : "EMAIL_UNVERIFIED" },
            ...reqMeta,
          });
          return null;
        }
        if (user.lockedUntil && user.lockedUntil.getTime() > now.getTime()) {
          await verifyPassword(input.password, user.authPasswordHash ?? await DUMMY_PASSWORD_HASH);
          await tx.insert(auditLogs).values({
            userId: user.id,
            action: "LOGIN_FAILED",
            moduleName: "auth_session",
            recordType: "auth_session",
            recordId: String(user.id),
            newValues: { email: normalizedEmail, reason: "ACCOUNT_LOCKED" },
            ...reqMeta,
          });
          return null;
        }
        const passwordMatches = user.authPasswordHash
          ? await verifyPassword(input.password, user.authPasswordHash)
          : (await verifyPassword(input.password, await DUMMY_PASSWORD_HASH), false);
        if (!passwordMatches) {
          const previousAttempts = user.lockedUntil && user.lockedUntil.getTime() <= now.getTime()
            ? 0
            : user.failedLoginAttempts;
          const failedLoginAttempts = previousAttempts + 1;
          await tx.update(users).set({
            failedLoginAttempts,
            lockedUntil: failedLoginAttempts >= MAX_FAILED_LOGINS
              ? new Date(now.getTime() + LOCKOUT_MS)
              : null,
          }).where(eq(users.id, user.id));
          await tx.insert(auditLogs).values({
            userId: user.id,
            action: "LOGIN_FAILED",
            moduleName: "auth_session",
            recordType: "auth_session",
            recordId: String(user.id),
            newValues: { email: normalizedEmail, reason: "INVALID_PASSWORD", failedLoginAttempts },
            ...reqMeta,
          });
          return null;
        }

        await tx.update(users).set({
          failedLoginAttempts: 0,
          lockedUntil: null,
          lastSignedIn: now,
        }).where(eq(users.id, user.id));
        await tx.insert(auditLogs).values({
          userId: user.id,
          action: "LOGIN_SUCCESS",
          moduleName: "auth_session",
          recordType: "auth_session",
          recordId: String(user.id),
          newValues: { email: user.email },
          ...reqMeta,
        });
        return user;
      });

      if (!authenticatedUser) {
        throw new TRPCError({ code: "UNAUTHORIZED", message: "Invalid email or password." });
      }

      let sessionToken: string;
      try {
        sessionToken = await sdk.createSessionToken(authenticatedUser.openId, {
          name: authenticatedUser.name ?? "",
          expiresInMs: SESSION_TTL_MS,
          authSessionVersion: authenticatedUser.authSessionVersion,
        });
      } catch {
        throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Sign-in is temporarily unavailable." });
      }
      ctx.res.cookie(COOKIE_NAME, sessionToken, {
        ...getSessionCookieOptions(ctx.req, { crossSite: false }),
        maxAge: SESSION_TTL_MS,
      });
      return {
        success: true as const,
        user: {
          id: authenticatedUser.id,
          email: authenticatedUser.email,
          name: authenticatedUser.name,
          role: authenticatedUser.role,
        },
      };
    }),
    logout: publicProcedure.mutation(async ({ ctx }) => {
      if (ctx.user) {
        const db = await getDb();
        if (db) {
          await db.insert(auditLogs).values({
            userId: ctx.user.id,
            action: "LOGOUT",
            moduleName: "auth_session",
            recordType: "auth_session",
            recordId: String(ctx.user.id),
            newValues: { email: ctx.user.email },
            ...extractAuditRequestMeta(ctx.req),
          }).catch(() => undefined);
        }
      }
      const cookieOptions = getSessionCookieOptions(ctx.req, { crossSite: ctx.user?.loginMethod !== "local" });
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return {
        success: true,
      } as const;
    }),
    requestPasswordReset: publicProcedure.input(z.object({
      email: z.string().trim().email().max(320),
    })).mutation(async ({ input }) => {
      const db = await requiredDb();
      const email = input.email.toLowerCase();
      const [user] = await db.select({ id: users.id })
        .from(users)
        .where(sql`lower(${users.email}) = ${email}`)
        .limit(1);
      if (user) {
        const action = await issueAuthActionToken(db, user.id, "PASSWORD_RESET");
        dispatchAuthActionEmail("PASSWORD_RESET", action);
      }
      return { message: GENERIC_AUTH_ACTION_MESSAGE };
    }),
    requestEmailVerification: publicProcedure.input(z.object({
      email: z.string().trim().email().max(320),
    })).mutation(async ({ input }) => {
      const db = await requiredDb();
      const email = input.email.toLowerCase();
      const [user] = await db.select({ id: users.id })
        .from(users)
        .where(sql`lower(${users.email}) = ${email}`)
        .limit(1);
      if (user) {
        const action = await issueAuthActionToken(db, user.id, "EMAIL_VERIFICATION");
        dispatchAuthActionEmail("EMAIL_VERIFICATION", action);
      }
      return { message: GENERIC_AUTH_ACTION_MESSAGE };
    }),
    verifyEmail: publicProcedure.input(z.object({
      token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    })).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const reqMeta = extractAuditRequestMeta(ctx.req);
      const now = new Date();
      const tokenHash = hashAuthActionToken(input.token);
      const [candidate] = await db.select({
        userId: authActionTokens.userId,
      }).from(authActionTokens).where(and(
        eq(authActionTokens.tokenHash, tokenHash),
        eq(authActionTokens.purpose, "EMAIL_VERIFICATION"),
      )).limit(1);
      if (!candidate) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "This verification link is invalid or expired. Request a new email." });
      }
      const verified = await db.transaction(async tx => {
        const [user] = await tx.select({
          id: users.id,
          email: users.email,
          loginMethod: users.loginMethod,
          isActive: users.isActive,
          emailVerifiedAt: users.emailVerifiedAt,
        }).from(users).where(eq(users.id, candidate.userId)).limit(1).for("update");
        if (!user || !user.email || user.loginMethod !== "local" || !user.isActive) return false;
        const [action] = await tx.select().from(authActionTokens)
          .where(and(
            eq(authActionTokens.tokenHash, tokenHash),
            eq(authActionTokens.purpose, "EMAIL_VERIFICATION"),
          ))
          .limit(1)
          .for("update");
        if (
          !action ||
          action.userId !== user.id ||
          action.usedAt ||
          action.expiresAt.getTime() <= now.getTime()
        ) return false;
        if (!user.emailVerifiedAt) {
          await tx.update(users).set({ emailVerifiedAt: now }).where(eq(users.id, user.id));
          await tx.insert(auditLogs).values({
            userId: user.id,
            action: "EMAIL_VERIFIED",
            moduleName: "authentication",
            recordType: "user",
            recordId: String(user.id),
            newValues: { email: user.email },
            ...reqMeta,
          });
        }
        await tx.update(authActionTokens).set({ usedAt: now }).where(and(
          eq(authActionTokens.userId, user.id),
          eq(authActionTokens.purpose, "EMAIL_VERIFICATION"),
          isNull(authActionTokens.usedAt),
        ));
        return true;
      });
      if (!verified) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "This verification link is invalid or expired. Request a new email." });
      }
      return { success: true as const };
    }),
    resetPassword: publicProcedure.input(z.object({
      token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
      password: z.string().min(12).max(256),
    })).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const reqMeta = extractAuditRequestMeta(ctx.req);
      const tokenHash = hashAuthActionToken(input.token);
      const now = new Date();
      const [candidate] = await db.select({
        authActionTokenId: authActionTokens.authActionTokenId,
        userId: authActionTokens.userId,
        usedAt: authActionTokens.usedAt,
        expiresAt: authActionTokens.expiresAt,
      }).from(authActionTokens).where(and(
        eq(authActionTokens.tokenHash, tokenHash),
        eq(authActionTokens.purpose, "PASSWORD_RESET"),
      )).limit(1);
      if (!candidate || candidate.usedAt || candidate.expiresAt.getTime() <= now.getTime()) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "This password-reset link is invalid or expired. Request a new email." });
      }
      const passwordHash = await hashPassword(input.password);
      const reset = await db.transaction(async tx => {
        const [user] = await tx.select({
          id: users.id,
          email: users.email,
          loginMethod: users.loginMethod,
          isActive: users.isActive,
          emailVerifiedAt: users.emailVerifiedAt,
        }).from(users).where(eq(users.id, candidate.userId)).limit(1).for("update");
        if (!user || !user.email || user.loginMethod !== "local" || !user.isActive || !user.emailVerifiedAt) return false;
        const [action] = await tx.select().from(authActionTokens)
          .where(eq(authActionTokens.authActionTokenId, candidate.authActionTokenId))
          .limit(1)
          .for("update");
        if (
          !action ||
          action.userId !== user.id ||
          action.tokenHash !== tokenHash ||
          action.purpose !== "PASSWORD_RESET" ||
          action.usedAt ||
          action.expiresAt.getTime() <= now.getTime()
        ) return false;

        await tx.update(users).set({
          authPasswordHash: passwordHash,
          failedLoginAttempts: 0,
          lockedUntil: null,
          authSessionVersion: sql`${users.authSessionVersion} + 1`,
        }).where(eq(users.id, user.id));
        await tx.update(authActionTokens).set({ usedAt: now }).where(and(
          eq(authActionTokens.userId, user.id),
          isNull(authActionTokens.usedAt),
        ));
        await tx.insert(auditLogs).values({
          userId: user.id,
          action: "PASSWORD_RESET",
          moduleName: "authentication",
          recordType: "user",
          recordId: String(user.id),
          newValues: { email: user.email, sessionsRevoked: true },
          ...reqMeta,
        });
        return true;
      });
      if (!reset) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "This password-reset link is invalid or expired. Request a new email." });
      }
      return { success: true as const };
    }),
  }),
  erp: erpRouter,
  records: router({
    list: protectedProcedure.input(z.object({
      module: recordModule.optional(),
      limit: z.number().int().min(1).max(500).default(250),
      offset: z.number().int().min(0).default(0),
    }).optional()).query(async ({ ctx, input }) => {
      const db = await requiredDb();
      const where = input?.module
        ? and(eq(businessRecords.userId, ctx.user.id), eq(businessRecords.module, input.module))
        : eq(businessRecords.userId, ctx.user.id);
      return db.select().from(businessRecords)
        .where(where)
        .orderBy(desc(businessRecords.createdAt), desc(businessRecords.id))
        .limit(input?.limit ?? 250)
        .offset(input?.offset ?? 0);
    }),
    page: protectedProcedure.input(z.object({
      module: recordModule.optional(),
      search: z.string().trim().max(120).optional(),
      page: z.number().int().min(1).default(1),
      pageSize: z.number().int().min(1).max(200).default(25),
      cursor: z.number().int().positive().optional(),
    }).optional()).query(async ({ ctx, input }) => {
      const db = await requiredDb();
      const { page, pageSize, offset } = normalizePageParams(input);
      const conditions = [eq(businessRecords.userId, ctx.user.id)];
      if (input?.module) conditions.push(eq(businessRecords.module, input.module));
      if (input?.search) {
        const pattern = `%${input.search}%`;
        conditions.push(sql`(${businessRecords.title} LIKE ${pattern} OR ${businessRecords.reference} LIKE ${pattern})`);
      }
      const baseWhere = and(...conditions);
      const cursorWhere = input?.cursor ? and(baseWhere, lt(businessRecords.id, input.cursor)) : baseWhere;

      const [items, countRows] = await Promise.all([
        db.select().from(businessRecords)
          .where(cursorWhere)
          .orderBy(desc(businessRecords.id))
          .limit(pageSize)
          .offset(input?.cursor ? 0 : offset),
        db.select({ total: sql<number>`count(*)` })
          .from(businessRecords)
          .where(baseWhere),
      ]);
      const total = Number(countRows[0]?.total ?? 0);
      const nextCursor = items.length === pageSize ? items[items.length - 1]?.id ?? null : null;
      return {
        ...buildPaginatedResult(items, total, page, pageSize),
        nextCursor,
      };
    }),
    create: protectedProcedure.input(recordInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const reqMeta = extractAuditRequestMeta(ctx.req);
      return db.transaction(async tx => {
        const [result] = await tx.insert(businessRecords).values({ ...input, userId: ctx.user.id });
        const id = Number((result as { insertId?: number }).insertId);
        const [created] = await tx.select().from(businessRecords).where(and(eq(businessRecords.id, id), eq(businessRecords.userId, ctx.user.id))).limit(1);
        await tx.insert(auditLogs).values({
          userId: ctx.user.id,
          action: "CREATED",
          moduleName: "records",
          recordType: "business_record",
          recordId: String(id),
          newValues: { module: input.module, reference: input.reference, amount: input.amount, status: input.status },
          ...reqMeta,
        });
        return created;
      });
    }),
    update: protectedProcedure.input(z.object({
      id: z.number().int().positive(),
      status: recordStatus.optional(),
      title: z.string().trim().min(1).max(180).optional(),
      amount: z.number().finite().min(0).max(999999999).optional(),
      details: z.string().trim().max(2000).optional(),
    }).refine(data => Object.keys(data).length > 1, "Provide at least one field to update.")).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const reqMeta = extractAuditRequestMeta(ctx.req);
      const { id, ...changes } = input;
      return db.transaction(async tx => {
        const [existing] = await tx.select().from(businessRecords).where(and(eq(businessRecords.id, id), eq(businessRecords.userId, ctx.user.id))).limit(1).for("update");
        if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "Record not found." });
        await tx.update(businessRecords).set(changes).where(and(eq(businessRecords.id, id), eq(businessRecords.userId, ctx.user.id)));
        const [updated] = await tx.select().from(businessRecords).where(and(eq(businessRecords.id, id), eq(businessRecords.userId, ctx.user.id))).limit(1);
        await tx.insert(auditLogs).values({
          userId: ctx.user.id,
          action: "UPDATED",
          moduleName: "records",
          recordType: "business_record",
          recordId: String(id),
          oldValues: { status: existing.status, title: existing.title, amount: existing.amount },
          newValues: changes,
          ...reqMeta,
        });
        return updated;
      });
    }),
    remove: protectedProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const reqMeta = extractAuditRequestMeta(ctx.req);
      return db.transaction(async tx => {
        const [existing] = await tx.select().from(businessRecords).where(and(eq(businessRecords.id, input.id), eq(businessRecords.userId, ctx.user.id))).limit(1).for("update");
        await tx.delete(businessRecords).where(and(eq(businessRecords.id, input.id), eq(businessRecords.userId, ctx.user.id)));
        if (existing) {
          await tx.insert(auditLogs).values({
            userId: ctx.user.id,
            action: "REMOVED",
            moduleName: "records",
            recordType: "business_record",
            recordId: String(input.id),
            oldValues: { module: existing.module, reference: existing.reference, title: existing.title, amount: existing.amount },
            ...reqMeta,
          });
        }
        return { success: true };
      });
    }),
  }),
});

export type AppRouter = typeof appRouter;
