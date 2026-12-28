import { useEffect, useState, type FormEvent } from "react";
import { useLocation } from "wouter";
import { ArrowRight, LoaderCircle, LockKeyhole, Store } from "lucide-react";
import { trpc } from "@/lib/trpc";

function safeRedirect(value: string | null) {
  if (!value || !value.startsWith("/") || value.startsWith("//")) return "/";
  return value;
}

export default function Login() {
  const [location, setLocation] = useLocation();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const utils = trpc.useUtils();
  const me = trpc.auth.me.useQuery();
  const login = trpc.auth.login.useMutation({
    onSuccess: async () => {
      await utils.auth.me.invalidate();
      const query = location.includes("?") ? location.slice(location.indexOf("?") + 1) : "";
      setLocation(safeRedirect(new URLSearchParams(query).get("redirect")));
    },
  });

  useEffect(() => {
    if (me.data) setLocation("/");
  }, [me.data, setLocation]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    login.mutate({ email, password });
  }

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-10 text-slate-900">
      <div className="mx-auto flex min-h-[80vh] max-w-md flex-col justify-center">
        <div className="mb-7 text-center">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-700 text-white shadow-lg shadow-blue-900/15">
            <Store size={25} aria-hidden="true" />
          </div>
          <h1 className="text-2xl font-semibold tracking-tight">Sign in to SIMS</h1>
          <p className="mt-2 text-sm text-slate-600">Sales, inventory, and business management</p>
        </div>

        <form onSubmit={submit} className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          <label htmlFor="email" className="mb-1.5 block text-sm font-medium">Email address</label>
          <input
            id="email"
            name="email"
            type="email"
            autoComplete="username"
            required
            maxLength={320}
            value={email}
            onChange={event => setEmail(event.target.value)}
            className="mb-5 h-11 w-full rounded-lg border border-slate-300 px-3 text-base outline-none transition focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
          />

          <label htmlFor="password" className="mb-1.5 block text-sm font-medium">Password</label>
          <input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
            maxLength={256}
            value={password}
            onChange={event => setPassword(event.target.value)}
            className="h-11 w-full rounded-lg border border-slate-300 px-3 text-base outline-none transition focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
          />

          {login.error && (
            <p className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">
              {login.error.message}
            </p>
          )}

          <button
            type="submit"
            disabled={login.isPending || me.isLoading}
            className="mt-6 flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white transition hover:bg-blue-800 focus:outline-none focus:ring-2 focus:ring-blue-300 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {login.isPending
              ? <><LoaderCircle size={17} className="animate-spin" aria-hidden="true" /> Signing in…</>
              : <>Sign in <ArrowRight size={16} aria-hidden="true" /></>}
          </button>
          <p className="mt-5 flex items-center justify-center gap-1.5 text-center text-xs text-slate-500">
            <LockKeyhole size={13} aria-hidden="true" /> Your session is protected with a secure HTTP-only cookie.
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-x-4 gap-y-2 text-sm">
            <button type="button" className="text-blue-700 underline-offset-2 hover:underline" onClick={() => setLocation("/forgot-password")}>Forgot password?</button>
            <button type="button" className="text-blue-700 underline-offset-2 hover:underline" onClick={() => setLocation("/verify-email")}>Resend verification email</button>
          </div>
        </form>

        <button
          type="button"
          onClick={() => setLocation("/")}
          className="mx-auto mt-5 rounded px-2 py-1 text-sm text-slate-600 hover:text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-300"
        >
          Return to SIMS
        </button>
      </div>
    </main>
  );
}
