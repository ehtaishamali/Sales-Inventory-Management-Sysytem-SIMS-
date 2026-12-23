import { and, eq, isNull, or } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import {
  branches,
  permissions,
  rolePermissions,
  roles,
  userPermissions,
  userRoles,
} from "../../drizzle/schema";
import { getDb } from "../db";
import { protectedProcedure } from "./trpc";

export function erpProcedure(moduleName: string, actionName: string) {
  return protectedProcedure.use(async ({ ctx, next }) => {
    if (ctx.user.role === "admin") return next({ ctx });

    const db = await getDb();
    if (!db) {
      throw new TRPCError({
        code: "SERVICE_UNAVAILABLE",
        message: "Business database is unavailable.",
      });
    }

    const [branch] = await db.select({ branchId: branches.branchId })
      .from(branches)
      .where(and(
        eq(branches.status, 1),
        eq(branches.isDefault, 1),
        isNull(branches.deletedAt),
      ))
      .limit(1);
    if (!branch) {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: "The active business branch is not configured.",
      });
    }

    const [permission] = await db.select({ permissionId: permissions.permissionId })
      .from(permissions)
      .where(and(
        eq(permissions.moduleName, moduleName),
        eq(permissions.actionName, actionName),
      ))
      .limit(1);
    if (!permission) throw forbidden();

    const overrides = await db.select({ isAllowed: userPermissions.isAllowed })
      .from(userPermissions)
      .where(and(
        eq(userPermissions.userId, ctx.user.id),
        eq(userPermissions.permissionId, permission.permissionId),
        or(isNull(userPermissions.branchId), eq(userPermissions.branchId, branch.branchId)),
      ));

    if (overrides.some(override => Number(override.isAllowed) === 0)) throw forbidden();
    const directGrant = overrides.some(override => Number(override.isAllowed) === 1);

    const [roleGrant] = await db.select({ permissionId: rolePermissions.permissionId })
      .from(userRoles)
      .innerJoin(roles, eq(userRoles.roleId, roles.roleId))
      .innerJoin(rolePermissions, eq(roles.roleId, rolePermissions.roleId))
      .where(and(
        eq(userRoles.userId, ctx.user.id),
        eq(roles.status, 1),
        isNull(roles.deletedAt),
        eq(rolePermissions.permissionId, permission.permissionId),
        or(isNull(userRoles.branchId), eq(userRoles.branchId, branch.branchId)),
      ))
      .limit(1);

    if (!directGrant && !roleGrant) throw forbidden();
    return next({ ctx });
  });
}

function forbidden() {
  return new TRPCError({
    code: "FORBIDDEN",
    message: "You are not authorized to perform this action in the active branch.",
  });
}
