import { useState, type FormEvent } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { z } from "zod";
import { LoaderCircle } from "lucide-react";
import { APP_NAME } from "../config";
import { adminApi } from "../lib/api";
import { ErrorNote } from "./AdminLayout";

// Coordinator sign-in (ARCHITECTURE.md §10, PRD FR-D1). A crew account is refused by adminApi.

// Where the guard sent us from, so we can go back there after signing in
const FromSchema = z.object({ from: z.string().startsWith("/admin") });

const INPUT =
  "mt-1 w-full rounded-md border border-gray-400 px-3 py-2 text-base text-gray-900 " +
  "focus-visible:border-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700";

export default function AdminLogin() {
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await adminApi.signIn(email, password);
      const back = FromSchema.safeParse(location.state);
      navigate(back.success && back.data.from !== "/admin/login" ? back.data.from : "/admin", { replace: true });
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-gray-100 p-4">
      <div className="w-full max-w-sm rounded-lg bg-white p-6 shadow">
        <h1 className="text-xl font-bold text-gray-900">
          {APP_NAME} · <span className="text-teal-800">Barangay dashboard</span>
        </h1>
        <form onSubmit={submit} className="mt-6 space-y-4">
          <label className="block font-medium text-gray-900">
            Email
            <input
              type="email"
              autoComplete="username"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={INPUT}
            />
          </label>
          <label className="block font-medium text-gray-900">
            Password
            <input
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={INPUT}
            />
          </label>
          <button
            type="submit"
            disabled={busy}
            className="flex w-full items-center justify-center gap-2 rounded-md bg-teal-700 px-4 py-2 font-semibold text-white hover:bg-teal-800 disabled:cursor-wait disabled:opacity-75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700 focus-visible:ring-offset-2"
          >
            {busy && <LoaderCircle aria-hidden="true" className="size-5 animate-spin" />}
            {busy ? "Signing in…" : "Sign in"}
          </button>
        </form>
        {error !== null && (
          <div className="mt-4">
            <ErrorNote error={error} />
          </div>
        )}
      </div>
    </main>
  );
}
