type AuditRequestLike = {
  headers?: Record<string, unknown>;
  ip?: unknown;
  socket?: { remoteAddress?: unknown };
} | undefined | null;

/** Extracts client IP address and User-Agent from HTTP requests while tolerating test callers. */
export function extractAuditRequestMeta(req: AuditRequestLike): {
  ipAddress: string | null;
  userAgent: string | null;
} {
  if (!req || typeof req !== "object") {
    return { ipAddress: null, userAgent: null };
  }
  const headers = req.headers && typeof req.headers === "object" ? req.headers : undefined;
  const forwarded = headers?.["x-forwarded-for"];
  let rawIp: unknown = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  if (typeof rawIp === "string" && rawIp.includes(",")) {
    rawIp = rawIp.split(",")[0];
  }
  if (typeof rawIp !== "string" || !rawIp.trim()) {
    rawIp = typeof req.ip === "string" ? req.ip : req.socket?.remoteAddress;
  }
  const ipAddress = typeof rawIp === "string" && rawIp.trim()
    ? rawIp.trim().slice(0, 45)
    : null;

  const rawUa = headers?.["user-agent"];
  const uaStr = Array.isArray(rawUa) ? rawUa[0] : rawUa;
  const userAgent = typeof uaStr === "string" && uaStr.trim()
    ? uaStr.trim().slice(0, 500)
    : null;

  return { ipAddress, userAgent };
}
