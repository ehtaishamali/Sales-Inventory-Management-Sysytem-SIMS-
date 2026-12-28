import nodemailer from "nodemailer";
import type { AuthActionPurpose } from "./authActionTokens";

type AuthEmailConfig = {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  password: string;
  from: string;
  publicUrl: URL;
};

type SmtpOptions = Pick<AuthEmailConfig, "host" | "port" | "secure"> & {
  requireTLS: boolean;
  auth: { user: string; pass: string };
  tls: { minVersion: "TLSv1.2" };
  connectionTimeout: number;
  greetingTimeout: number;
  socketTimeout: number;
};

type AuthEmailMessage = {
  from: string;
  to: string;
  subject: string;
  text: string;
  html: string;
};

type AuthEmailDelivery = (smtp: SmtpOptions, message: AuthEmailMessage) => Promise<void>;

function readAuthEmailConfig(): AuthEmailConfig | null {
  const {
    SIMS_SMTP_HOST: host,
    SIMS_SMTP_PORT: rawPort,
    SIMS_SMTP_SECURE: rawSecure,
    SIMS_SMTP_USER: user,
    SIMS_SMTP_PASSWORD: password,
    SIMS_EMAIL_FROM: from,
    SIMS_PUBLIC_URL: rawPublicUrl,
  } = process.env;
  const port = Number(rawPort);
  if (
    !host?.trim() ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535 ||
    !["true", "false"].includes(rawSecure ?? "") ||
    !user?.trim() ||
    !password ||
    !from?.trim() ||
    /[\r\n]/.test(from) ||
    !rawPublicUrl
  ) return null;

  try {
    const publicUrl = new URL(rawPublicUrl);
    if (
      !["http:", "https:"].includes(publicUrl.protocol) ||
      (process.env.NODE_ENV === "production" && publicUrl.protocol !== "https:") ||
      publicUrl.username ||
      publicUrl.password ||
      publicUrl.search ||
      publicUrl.hash
    ) return null;
    return {
      host: host.trim(),
      port,
      secure: rawSecure === "true",
      user: user.trim(),
      password,
      from: from.trim(),
      publicUrl,
    };
  } catch {
    return null;
  }
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, character => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]!);
}

function safeErrorCode(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && /^[A-Z0-9_]{1,40}$/.test(code)
    ? code
    : "UNKNOWN";
}

const deliverThroughSmtp: AuthEmailDelivery = async (smtp, message) => {
  const transporter = nodemailer.createTransport(smtp);
  await transporter.sendMail(message);
};

export async function sendAuthActionEmail(input: {
  purpose: AuthActionPurpose;
  email: string;
  name: string | null;
  token: string;
}, deliver: AuthEmailDelivery = deliverThroughSmtp): Promise<boolean> {
  const config = readAuthEmailConfig();
  if (!config) {
    console.error("[Email] Auth email delivery unavailable (SMTP_NOT_CONFIGURED).");
    return false;
  }

  const isVerification = input.purpose === "EMAIL_VERIFICATION";
  const actionPath = isVerification ? "/verify-email" : "/reset-password";
  const actionUrl = new URL(actionPath, config.publicUrl);
  actionUrl.hash = new URLSearchParams({ token: input.token }).toString();
  const action = isVerification ? "verify your email address" : "reset your SIMS password";
  const greeting = input.name?.trim() || "SIMS user";
  const subject = isVerification ? "Verify your SIMS email address" : "Reset your SIMS password";
  const text = `Hello ${greeting},\n\nUse the link below to ${action}:\n${actionUrl.href}\n\nThis link expires in ${isVerification ? "24 hours" : "1 hour"}. If you did not request this, you can ignore this email.\n`;
  const html = `<p>Hello ${escapeHtml(greeting)},</p><p>Use the link below to ${action}:</p><p><a href="${escapeHtml(actionUrl.href)}">${escapeHtml(actionUrl.href)}</a></p><p>This link expires in ${isVerification ? "24 hours" : "1 hour"}. If you did not request this, you can ignore this email.</p>`;

  try {
    await deliver({
      host: config.host,
      port: config.port,
      secure: config.secure,
      requireTLS: !config.secure,
      auth: { user: config.user, pass: config.password },
      tls: { minVersion: "TLSv1.2" },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 30_000,
    }, {
      from: config.from,
      to: input.email,
      subject,
      text,
      html,
    });
    return true;
  } catch (error) {
    console.error(`[Email] Auth email delivery failed (${safeErrorCode(error)}).`);
    return false;
  }
}
