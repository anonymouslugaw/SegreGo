import { useEffect, useState } from "react";
import { Navigate, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  FlaskConical,
  House,
  LayoutDashboard,
  LogOut,
  MessageSquare,
  Palette,
  Printer,
  Recycle,
  Scale,
  Scissors,
  Settings,
  Shuffle,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import { APP_NAME } from "../config";
import { adminApi, isApiError } from "../lib/api";
import type { ReasonCode } from "../lib/types";

// PRD §7.2, shared by the admin pages: every reason has icon + color + word.
// `bar` is the chip color as a Tailwind class (the -700 steps match the PRD hex values).
export const REASONS: Record<ReasonCode, { label: string; icon: LucideIcon; bar: string }> = {
  HALO: { label: "Wet and dry mixed", icon: Shuffle, bar: "bg-amber-700" },
  KULAY: { label: "Wrong bag color for the content", icon: Palette, bar: "bg-violet-700" },
  BENTA: { label: "Sellable bottles or cans thrown in", icon: Recycle, bar: "bg-emerald-700" },
  PANGANIB: { label: "Batteries, bulbs, spray cans", icon: TriangleAlert, bar: "bg-red-700" },
  MATULIS: { label: "Unwrapped glass or sharp objects", icon: Scissors, bar: "bg-slate-700" },
};

// Dashboard frame (ARCHITECTURE.md §10): teal sidebar on wide screens, a top menu on small ones.
// It is also the guard: only a signed-in coordinator or admin sees the pages inside it.

const NAV: { to: string; label: string; icon: LucideIcon }[] = [
  { to: "/admin", label: "Overview", icon: LayoutDashboard },
  { to: "/admin/disputes", label: "Disputes", icon: Scale },
  { to: "/admin/households", label: "Households", icon: House },
  { to: "/admin/sms", label: "SMS log", icon: MessageSquare },
  { to: "/admin/settings", label: "Settings", icon: Settings },
  { to: "/admin/simulation", label: "Simulation", icon: FlaskConical },
  { to: "/admin/print", label: "Weekly summary", icon: Printer },
];

// White focus ring that shows up on the teal sidebar
const SIDEBAR_FOCUS =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-teal-800";

/** Plain-English words for a failed dashboard call; the technical detail is shown separately. */
export function adminErrorText(error: unknown): string {
  if (isApiError(error, "bad_credentials")) return "Wrong email or password.";
  if (isApiError(error, "forbidden")) return "Not a coordinator account.";
  if (isApiError(error, "network")) return "No connection. Try again.";
  if (isApiError(error, "session_expired")) return "Your sign-in has ended. Please sign in again.";
  return "Something went wrong. Try again.";
}

/** The error in plain words, with the developer detail folded away underneath. */
export function ErrorNote({ error }: { error: unknown }) {
  const detail = error instanceof Error ? error.message : String(error);
  return (
    <div role="alert" className="text-red-700">
      <p className="font-medium">{adminErrorText(error)}</p>
      <details className="mt-1 text-sm text-gray-700">
        <summary className="cursor-pointer rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700">
          Details
        </summary>
        <p className="mt-1 break-words font-mono">{detail}</p>
      </details>
    </div>
  );
}

/** A plain table under a "Show numbers" fold, so every chart can be read without the picture. */
export function NumbersTable({ head, rows }: { head: string[]; rows: (string | number)[][] }) {
  return (
    <details className="mt-3">
      <summary className="cursor-pointer rounded text-sm font-medium text-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700">
        Show numbers
      </summary>
      <table className="mt-2 w-full text-left text-sm text-gray-900">
        <thead>
          <tr className="border-b border-gray-300">
            {head.map((h) => (
              <th key={h} scope="col" className="py-1 pr-4 font-semibold">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-b border-gray-200">
              {r.map((c, j) => (
                <td key={j} className="py-1 pr-4">
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

type Check = { state: "checking" } | { state: "in" } | { state: "out" } | { state: "error"; error: unknown };

export default function AdminLayout() {
  const location = useLocation();
  const navigate = useNavigate();
  const [check, setCheck] = useState<Check>({ state: "checking" });
  const [attempt, setAttempt] = useState(0);
  const [signOutError, setSignOutError] = useState<unknown>(null);

  // After a reload the session may still be there; ask before showing the login screen
  useEffect(() => {
    let current = true;
    adminApi.getMyRole().then(
      (role) => current && setCheck(role ? { state: "in" } : { state: "out" }),
      (error: unknown) => current && setCheck({ state: "error", error }),
    );
    return () => {
      current = false;
    };
  }, [attempt]);

  async function signOut() {
    setSignOutError(null);
    try {
      await adminApi.signOut();
      navigate("/admin/login", { replace: true });
    } catch (error) {
      setSignOutError(error);
    }
  }

  if (check.state === "checking") {
    return (
      <p role="status" className="p-8 text-center text-lg text-gray-700">
        Checking your sign-in…
      </p>
    );
  }
  if (check.state === "out") {
    return <Navigate to="/admin/login" replace state={{ from: location.pathname }} />;
  }
  if (check.state === "error") {
    return (
      <div className="mx-auto max-w-md p-8">
        <ErrorNote error={check.error} />
        <button
          type="button"
          onClick={() => {
            setCheck({ state: "checking" });
            setAttempt((n) => n + 1);
          }}
          className="mt-4 rounded-md bg-teal-700 px-4 py-2 font-medium text-white hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700 focus-visible:ring-offset-2"
        >
          Try again
        </button>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 md:flex">
      <aside className="bg-teal-800 text-white md:flex md:w-60 md:shrink-0 md:flex-col print:hidden">
        <p className="px-4 pt-4 pb-2 text-lg font-bold md:pt-6">
          {APP_NAME}
          <span className="block text-sm font-normal text-teal-100">Barangay dashboard</span>
        </p>
        <nav aria-label="Dashboard" className="flex gap-1 overflow-x-auto px-2 pb-2 md:flex-col md:overflow-visible">
          {NAV.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              end={to === "/admin"}
              className={({ isActive }) =>
                `flex shrink-0 items-center gap-3 rounded-md px-3 py-2 whitespace-nowrap ${SIDEBAR_FOCUS} ${
                  isActive ? "bg-white font-semibold text-teal-900" : "text-white hover:bg-teal-700"
                }`
              }
            >
              <Icon aria-hidden="true" className="size-5 shrink-0" />
              {label}
            </NavLink>
          ))}
        </nav>
        <div className="px-2 pb-3 md:mt-auto md:pb-6">
          <button
            type="button"
            onClick={signOut}
            className={`flex w-full items-center gap-3 rounded-md px-3 py-2 text-white hover:bg-teal-700 ${SIDEBAR_FOCUS}`}
          >
            <LogOut aria-hidden="true" className="size-5 shrink-0" />
            Sign out
          </button>
          {signOutError !== null && (
            <p role="alert" className="mt-2 px-3 text-sm text-white">
              Couldn't sign out: {adminErrorText(signOutError)}
            </p>
          )}
        </div>
      </aside>
      <div className="min-w-0 flex-1 bg-white">
        <Outlet />
      </div>
    </div>
  );
}
