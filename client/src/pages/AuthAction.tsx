import { useState, type FormEvent } from "react";
import { useLocation } from "wouter";
import { ArrowLeft, ArrowRight, LoaderCircle, Mail, Store } from "lucide-react";
import { trpc } from "@/lib/trpc";

type AuthActionMode = "forgot-password" | "verify-email" | "reset-password";

function currentToken(): string {
  return new URLSearchParams(window.location.hash.slice(1)).get("token") ?? "";
}

export default function AuthAction({ mode }: { mode: AuthActionMode }) {
  const [location, setLocation] = useLocation();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const token = currentToken();
  const [message, setMessage] = useState("");
  const requestPasswordReset = trpc.auth.requestPasswordReset.useMutation({
    onSuccess: result => setMessage(result.message),
  });
  const requestEmailVerification = trpc.auth.requestEmailVerification.useMutation({
    onSuccess: result => setMessage(result.message),
  });
  const verifyEmail = trpc.auth.verifyEmail.useMutation({
    onSuccess: () => setMessage("Your email address is verified. You can now sign in."),
  });
  const resetPassword = trpc.auth.resetPassword.useMutation({
    onSuccess: () => setMessage("Your password has been updated. Sign in with the new password."),
  });
  const activeMutation = mode === "forgot-password" ? requestPasswordReset
    : mode === "verify-email" && !token ? requestEmailVerification
      : mode === "verify-email" ? verifyEmail
        : resetPassword;
  const pending = activeMutation.isPending;
  const error = activeMutation.error;
  const title = mode === "forgot-password" ? "Reset your password"
    : mode === "verify-email" ? "Verify your email"
      : "Choose a new password";

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage("");
    if (mode === "forgot-password") requestPasswordReset.mutate({ email });
    else if (mode === "verify-email" && !token) requestEmailVerification.mutate({ email });
    else if (mode === "verify-email") verifyEmail.mutate({ token });
    else resetPassword.mutate({ token, password });
  }

  const isRequestForm = mode === "forgot-password" || (mode === "verify-email" && !token);
  const needsToken = (mode === "reset-password" || mode === "verify-email") && !token;

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-10 text-slate-900">
      <div className="mx-auto flex min-h-[80vh] max-w-md flex-col justify-center">
        <div className="mb-7 text-center">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-700 text-white shadow-lg shadow-blue-900/15">
            {isRequestForm ? <Mail size={24} aria-hidden="true" /> : <Store size={25} aria-hidden="true" />}
          </div>
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          <p className="mt-2 text-sm text-slate-600">Sales, inventory, and business management</p>
        </div>

        <form onSubmit={submit} className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          {isRequestForm && <>
            <p className="mb-5 text-sm text-slate-600">
              If the account is eligible, SIMS will send an email with a secure, time-limited link.
            </p>
            <label htmlFor="email" className="mb-1.5 block text-sm font-medium">Email address</label>
            <input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              required
              maxLength={320}
              value={email}
              onChange={event => setEmail(event.target.value)}
              className="mb-5 h-11 w-full rounded-lg border border-slate-300 px-3 text-base outline-none transition focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
            />
          </>}

          {mode === "reset-password" && <>
            {needsToken
              ? <p className="mb-5 text-sm text-red-800" role="alert">This page needs a password-reset link. Request a new one below.</p>
              : <>
                <p className="mb-5 text-sm text-slate-600">Choose a password with at least 12 characters. Resetting it signs out other sessions.</p>
                <label htmlFor="password" className="mb-1.5 block text-sm font-medium">New password</label>
                <input
                  id="password"
                  name="password"
                  type="password"
                  autoComplete="new-password"
                  minLength={12}
                  maxLength={256}
                  required
                  value={password}
                  onChange={event => setPassword(event.target.value)}
                  className="mb-5 h-11 w-full rounded-lg border border-slate-300 px-3 text-base outline-none transition focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
                />
              </>}
          </>}

          {mode === "verify-email" && token && !message && (
            <p className="mb-5 text-sm text-slate-600">Confirm the secure link sent to your email address.</p>
          )}

          {error && <p className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">{error.message}</p>}
          {message && <p className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900" role="status">{message}</p>}
          {isRequestForm && <p className="mt-4 text-xs text-slate-500">If no email arrives, contact a SIMS administrator. Never share a password or recovery link.</p>}

          {!needsToken && !message && <button
            type="submit"
            disabled={pending}
            className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white transition hover:bg-blue-800 focus:outline-none focus:ring-2 focus:ring-blue-300 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {pending
              ? <><LoaderCircle size={17} className="animate-spin" aria-hidden="true" /> Processing…</>
              : isRequestForm
                ? <>Send email <ArrowRight size={16} aria-hidden="true" /></>
                : mode === "verify-email"
                  ? <>Verify email <ArrowRight size={16} aria-hidden="true" /></>
                  : <>Update password <ArrowRight size={16} aria-hidden="true" /></>}
          </button>}

          {needsToken && <button
            type="button"
            className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white hover:bg-blue-800"
            onClick={() => setLocation("/forgot-password")}
          >Request a new link</button>}

          {error && !isRequestForm && <button
            type="button"
            className="mt-2 flex h-11 w-full items-center justify-center rounded-lg border border-slate-300 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            onClick={() => setLocation(mode === "verify-email" ? "/verify-email" : "/forgot-password")}
          >Request a new link</button>}

          {message && <button type="button" onClick={() => setLocation("/login")} className="mt-2 flex h-11 w-full items-center justify-center gap-2 rounded-lg border border-slate-300 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50">
            Return to sign in
          </button>}
        </form>

        {!message && <button
          type="button"
          onClick={() => setLocation("/login")}
          className="mx-auto mt-5 flex items-center gap-1 rounded px-2 py-1 text-sm text-slate-600 hover:text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-300"
        >
          <ArrowLeft size={15} aria-hidden="true" /> Return to sign in
        </button>}
      </div>
    </main>
  );
}
