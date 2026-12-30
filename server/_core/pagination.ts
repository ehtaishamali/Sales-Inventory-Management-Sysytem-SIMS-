import { z } from "zod";

export const pageQueryInput = z.object({
  search: z.string().trim().max(120).optional(),
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(200).default(25),
}).optional();

export const variantPageQueryInput = z.object({
  productId: z.number().int().positive().optional(),
  search: z.string().trim().max(120).optional(),
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(200).default(25),
}).optional();

export function normalizePageParams(input?: { page?: number; pageSize?: number }) {
  const pageSize = Math.min(200, Math.max(1, input?.pageSize ?? 25));
  const page = Math.max(1, input?.page ?? 1);
  const offset = (page - 1) * pageSize;
  return { page, pageSize, offset };
}

export function buildPaginatedResult<T>(
  items: T[],
  total: number,
  page: number,
  pageSize: number,
) {
  const safeTotal = Number.isFinite(total) && total >= 0 ? total : 0;
  const totalPages = Math.max(1, Math.ceil(safeTotal / pageSize));
  return {
    items,
    total: safeTotal,
    page,
    pageSize,
    totalPages,
    hasPrevious: page > 1,
    hasNext: page * pageSize < safeTotal,
  };
}
