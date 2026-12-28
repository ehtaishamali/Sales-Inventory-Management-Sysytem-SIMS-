import { createHash, randomBytes } from "node:crypto";

export type AuthActionPurpose = "EMAIL_VERIFICATION" | "PASSWORD_RESET";

export const authActionTokenTtlMs: Record<AuthActionPurpose, number> = {
  EMAIL_VERIFICATION: 24 * 60 * 60 * 1000,
  PASSWORD_RESET: 60 * 60 * 1000,
};

export function createAuthActionToken() {
  const token = randomBytes(32).toString("base64url");
  return {
    token,
    tokenHash: hashAuthActionToken(token),
  };
}

export function hashAuthActionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
