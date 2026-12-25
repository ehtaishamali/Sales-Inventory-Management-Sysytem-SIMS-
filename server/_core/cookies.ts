import type { CookieOptions, Request } from "express";

export function getSessionCookieOptions(req: Request, options: { crossSite?: boolean } = {}): CookieOptions {
  const forwardedProto = req.headers["x-forwarded-proto"];
  const proxyProtocol = Array.isArray(forwardedProto) ? forwardedProto[0] : forwardedProto;
  const secure = req.secure || req.protocol === "https" || proxyProtocol?.split(",")[0]?.trim() === "https";
  return {
    httpOnly: true,
    path: "/",
    sameSite: secure && options.crossSite !== false ? "none" : "lax",
    secure,
  };
}
