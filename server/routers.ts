import { COOKIE_NAME } from "@shared/const";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { protectedProcedure, publicProcedure, router } from "./_core/trpc";
import { businessRecords, users } from "../drizzle/schema";
import { getDb } from "./db";
import { and, desc, eq, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { erpRouter } from "./erpRouter";
import { sdk } from "./_core/sdk";
import { hashPassword, verifyPassword } from "./_core/passwords";

const recordModule = z.enum(["inventory", "sales", "purchases", "contacts", "day-book", "expenses", "accounting", "administration"]);
const recordStatus = z.enum(["Paid", "Pending", "Overdue", "Open", "Received", "Draft"]);
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_FAILED_LOGINS = 5;
const LOCKOUT_MS = 15 * 60 * 1000;
const DUMMY_PASSWORD_HASH = hashPassword("SIMS invalid user dummy password");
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
      const now = new Date();
      const authenticatedUser = await db.transaction(async tx => {
        const matchingUsers = await tx.select().from(users)
          .where(sql`lower(${users.email}) = ${normalizedEmail}`)
          .limit(2)
          .for("update");
        if (matchingUsers.length !== 1) {
          await verifyPassword(input.password, await DUMMY_PASSWORD_HASH);
          return null;
        }

        const user = matchingUsers[0]!;
        if (!user.isActive) {
          await verifyPassword(input.password, await DUMMY_PASSWORD_HASH);
          return null;
        }
        if (user.lockedUntil && user.lockedUntil.getTime() > now.getTime()) {
          await verifyPassword(input.password, user.authPasswordHash ?? await DUMMY_PASSWORD_HASH);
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
          return null;
        }

        await tx.update(users).set({
          failedLoginAttempts: 0,
          lockedUntil: null,
          lastSignedIn: now,
        }).where(eq(users.id, user.id));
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
    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req, { crossSite: ctx.user?.loginMethod !== "local" });
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return {
        success: true,
      } as const;
    }),
  }),
  erp: erpRouter,
  records: router({
    list: protectedProcedure.input(z.object({ module: recordModule.optional() }).optional()).query(async ({ ctx, input }) => {
      const db = await requiredDb();
      const where = input?.module
        ? and(eq(businessRecords.userId, ctx.user.id), eq(businessRecords.module, input.module))
        : eq(businessRecords.userId, ctx.user.id);
      return db.select().from(businessRecords).where(where).orderBy(desc(businessRecords.createdAt)).limit(250);
    }),
    create: protectedProcedure.input(recordInput).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const [result] = await db.insert(businessRecords).values({ ...input, userId: ctx.user.id });
      const id = Number((result as { insertId?: number }).insertId);
      const [created] = await db.select().from(businessRecords).where(and(eq(businessRecords.id, id), eq(businessRecords.userId, ctx.user.id))).limit(1);
      return created;
    }),
    update: protectedProcedure.input(z.object({
      id: z.number().int().positive(),
      status: recordStatus.optional(),
      title: z.string().trim().min(1).max(180).optional(),
      amount: z.number().finite().min(0).max(999999999).optional(),
      details: z.string().trim().max(2000).optional(),
    }).refine(data => Object.keys(data).length > 1, "Provide at least one field to update.")).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      const { id, ...changes } = input;
      await db.update(businessRecords).set(changes).where(and(eq(businessRecords.id, id), eq(businessRecords.userId, ctx.user.id)));
      const [updated] = await db.select().from(businessRecords).where(and(eq(businessRecords.id, id), eq(businessRecords.userId, ctx.user.id))).limit(1);
      if (!updated) throw new TRPCError({ code: "NOT_FOUND", message: "Record not found." });
      return updated;
    }),
    remove: protectedProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
      const db = await requiredDb();
      await db.delete(businessRecords).where(and(eq(businessRecords.id, input.id), eq(businessRecords.userId, ctx.user.id)));
      return { success: true };
    }),
  }),
});

export type AppRouter = typeof appRouter;
