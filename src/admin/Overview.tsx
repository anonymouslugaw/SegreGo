import { useEffect, useState, type ReactNode } from "react";
import {
  ArrowDown,
  ArrowUp,
  Palette,
  Recycle,
  Scissors,
  Shuffle,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { formatManila, manilaToday } from "../lib/dates";
import { adminApi, isMockMode } from "../lib/api";
import { addDays, weekStartOf, type OverviewKpis } from "../lib/api/admin";
import type { PurokWeeklyRow, ReasonCode, ResolutionWeeklyRow } from "../lib/types";
import { ErrorNote } from "./AdminLayout";

// Overview (ARCHITECTURE.md §10, PRD FR-D2): KPI cards, refusals by reason, and two charts.
// Recharts is only imported by admin pages, so it stays out of the crew app's bundle.

const WEEKS = 4;
const TEAL = "#0f766e"; // teal-700, the app's accent
const GRID = "#d1d5db"; // gray-300: quiet grid lines
const AXIS_TEXT = "#4b5563"; // gray-600: secondary text

// PRD §7.2: every reason has icon + color + word. Colors are the chip colors (Tailwind -700 steps).
const REASONS: Record<ReasonCode, { label: string; icon: LucideIcon; bar: string }> = {
  HALO: { label: "Wet and dry mixed", icon: Shuffle, bar: "bg-amber-700" },
  KULAY: { label: "Wrong bag color for the content", icon: Palette, bar: "bg-violet-700" },
  BENTA: { label: "Sellable bottles or cans thrown in", icon: Recycle, bar: "bg-emerald-700" },
  PANGANIB: { label: "Batteries, bulbs, spray cans", icon: TriangleAlert, bar: "bg-red-700" },
  MATULIS: { label: "Unwrapped glass or sharp objects", icon: Scissors, bar: "bg-slate-700" },
};

interface OverviewData {
  kpis: OverviewKpis;
  purok: PurokWeeklyRow[];
  resolution: ResolutionWeeklyRow[];
  byReason: { reason: ReasonCode; count: number }[];
}

const pct = (n: number | null) => (n === null ? "—" : `${n.toFixed(1)}%`);
const shortWeek = (weekStart: string) => formatManila(weekStart, { month: "short", day: "numeric" });

/** Says where the numbers come from, on every chart (PRD §9). Never "Live" in mock mode. */
function DataLabel() {
  return isMockMode ? (
    <p className="text-sm font-semibold text-red-700">MOCK DATA · not real</p>
  ) : (
    <p className="text-sm text-gray-700">Live data · demo barangay (fictional)</p>
  );
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-lg border border-gray-300 bg-white p-4">
      <h2 className="text-sm font-medium text-gray-700">{title}</h2>
      <div className="mt-1">{children}</div>
    </section>
  );
}

function Big({ children }: { children: ReactNode }) {
  return <p className="text-3xl font-bold text-gray-900">{children}</p>;
}

function NoData() {
  return (
    <>
      <Big>—</Big>
      <p className="text-gray-700">No data yet</p>
    </>
  );
}

/** A plain table under a "Show numbers" fold, so every chart can be read without the picture. */
function NumbersTable({ head, rows }: { head: string[]; rows: (string | number)[][] }) {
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

function KpiCards({ kpis }: { kpis: OverviewKpis }) {
  const now = kpis.refusal_rate_this_week_pct;
  const last = kpis.refusal_rate_last_week_pct;
  // For refusals, going up is bad: up is red, down is teal, never green for up
  const trend = now === null || last === null || now === last ? null : now > last ? "up" : "down";

  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
      <Card title="Resolution rate (last 4 weeks)">
        {kpis.resolution_rate_4w_pct === null ? <NoData /> : <Big>{pct(kpis.resolution_rate_4w_pct)}</Big>}
      </Card>
      <Card title="First-pass refusal rate">
        {now === null && last === null ? (
          <NoData />
        ) : (
          <>
            <p className="flex items-center gap-1 text-3xl font-bold text-gray-900">
              {pct(now)}
              {trend === "up" && <ArrowUp aria-hidden="true" className="size-7 text-red-700" />}
              {trend === "down" && <ArrowDown aria-hidden="true" className="size-7 text-teal-700" />}
              {trend && <span className="sr-only">{trend === "up" ? "up from last week" : "down from last week"}</span>}
            </p>
            <p className="text-gray-700">this week</p>
            <p className="text-gray-700">{pct(last)} last week</p>
          </>
        )}
      </Card>
      <Card title="Open disputes">
        <Big>{kpis.open_disputes}</Big>
        {kpis.overdue_disputes > 0 ? (
          <p className="flex items-center gap-1 font-medium text-red-700">
            <TriangleAlert aria-hidden="true" className="size-4" />
            {kpis.overdue_disputes} overdue
          </p>
        ) : (
          <p className="text-gray-700">0 overdue</p>
        )}
      </Card>
      <Card title="SMS this week">
        <p className="text-2xl font-bold text-gray-900">
          {kpis.sms_sent_this_week} sent · {kpis.sms_delivered_this_week} delivered
        </p>
      </Card>
      <Card title="Households that can't get SMS">
        <Big>{kpis.households_no_sms.toLocaleString("en-PH")}</Big>
        <p className="text-gray-700">No consent, opted out, or no number</p>
        <p className="text-gray-700">Demo: only team phones have numbers</p>
      </Card>
    </div>
  );
}

function ReasonBars({ byReason }: { byReason: { reason: ReasonCode; count: number }[] }) {
  const max = Math.max(1, ...byReason.map((r) => r.count));
  // Fixed PRD order; a reason with no refusals still shows, as an empty bar with 0
  const ordered = (Object.keys(REASONS) as ReasonCode[]).map((reason) => ({
    reason,
    count: byReason.find((r) => r.reason === reason)?.count ?? 0,
  }));

  return (
    <section className="rounded-lg border border-gray-300 bg-white p-4">
      <h2 className="text-lg font-semibold text-gray-900">Refusals by reason this week (first pass)</h2>
      <DataLabel />
      <ul className="mt-3 space-y-3">
        {ordered.map(({ reason, count }) => {
          const { label, icon: Icon, bar } = REASONS[reason];
          return (
            <li key={reason}>
              <p className="flex items-center gap-2 text-gray-900">
                <Icon aria-hidden="true" className="size-5 shrink-0" />
                {label}
              </p>
              <div className="mt-1 flex items-center gap-3">
                <div className="h-4 flex-1 rounded border border-gray-300 bg-gray-100">
                  <div className={`h-full rounded ${bar}`} style={{ width: `${(100 * count) / max}%` }} />
                </div>
                <span className="w-12 text-right font-semibold text-gray-900 tabular-nums">{count}</span>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function PurokCharts({ rows, weeks }: { rows: PurokWeeklyRow[]; weeks: string[] }) {
  const puroks = [...new Map(rows.map((r) => [r.purok_id, r.purok_name])).entries()].sort((a, b) =>
    a[1].localeCompare(b[1], "en", { numeric: true }),
  );
  // Same 0–max scale on every small chart so the puroks can be compared at a glance
  const top = Math.max(5, ...rows.map((r) => r.refusal_rate_pct ?? 0));
  const yMax = Math.ceil(top / 5) * 5;
  const rateOf = (purokId: string, week: string) =>
    rows.find((r) => r.purok_id === purokId && r.week_start === week)?.refusal_rate_pct ?? null;

  return (
    <section className="rounded-lg border border-gray-300 bg-white p-4">
      <h2 className="text-lg font-semibold text-gray-900">Refusal rate by purok (first pass, % per week)</h2>
      <DataLabel />
      {puroks.length === 0 ? (
        <p className="mt-3 text-gray-700">No checks yet. Numbers appear after the crew syncs a route.</p>
      ) : (
        <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {puroks.map(([id, name]) => (
            <figure key={id}>
              <figcaption className="font-medium text-gray-900">Purok {name}</figcaption>
              <div className="h-36">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={weeks.map((w) => ({ week: shortWeek(w), rate: rateOf(id, w) }))}
                    margin={{ top: 8, right: 12, bottom: 0, left: -12 }}
                  >
                    <CartesianGrid stroke={GRID} strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="week" tick={{ fill: AXIS_TEXT, fontSize: 12 }} stroke={GRID} />
                    <YAxis domain={[0, yMax]} unit="%" tick={{ fill: AXIS_TEXT, fontSize: 12 }} stroke={GRID} />
                    <Tooltip formatter={(v) => [pct(typeof v === "number" ? v : null), "Refusal rate"]} />
                    <Line
                      type="monotone"
                      dataKey="rate"
                      stroke={TEAL}
                      strokeWidth={2}
                      dot={{ r: 4, fill: TEAL, stroke: "#ffffff", strokeWidth: 2 }}
                      isAnimationActive={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </figure>
          ))}
        </div>
      )}
      <NumbersTable
        head={["Purok", ...weeks.map((w) => `Week of ${shortWeek(w)}`)]}
        rows={puroks.map(([id, name]) => [`Purok ${name}`, ...weeks.map((w) => pct(rateOf(id, w)))])}
      />
    </section>
  );
}

function ResolutionChart({ rows, weeks }: { rows: ResolutionWeeklyRow[]; weeks: string[] }) {
  const data = weeks.map((w) => {
    const r = rows.find((x) => x.week_start === w);
    return { week: shortWeek(w), rate: r?.resolution_rate_pct ?? null, resolved: r?.resolved ?? 0, closed: r?.closed ?? 0 };
  });

  return (
    <section className="rounded-lg border border-gray-300 bg-white p-4">
      <h2 className="text-lg font-semibold text-gray-900">Resolution rate per week (% of closed tags resolved)</h2>
      <DataLabel />
      <div className="mt-3 h-56">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: -12 }}>
            <CartesianGrid stroke={GRID} strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="week" tick={{ fill: AXIS_TEXT, fontSize: 12 }} stroke={GRID} />
            <YAxis domain={[0, 100]} unit="%" tick={{ fill: AXIS_TEXT, fontSize: 12 }} stroke={GRID} />
            <Tooltip
              cursor={{ fill: "#f3f4f6" }}
              formatter={(v, _name, item) => {
                const p = item.payload as { resolved: number; closed: number };
                return typeof v === "number"
                  ? [`${pct(v)} (${p.resolved} of ${p.closed} closed)`, "Resolved"]
                  : ["No closed tags yet", "Resolved"];
              }}
            />
            <Bar dataKey="rate" fill={TEAL} radius={[4, 4, 0, 0]} maxBarSize={48} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <NumbersTable
        head={["Week of", "Resolution rate", "Resolved", "Closed"]}
        rows={data.map((d) => [d.week, pct(d.rate), d.resolved, d.closed])}
      />
    </section>
  );
}

export default function Overview() {
  const [data, setData] = useState<OverviewData | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  const thisWeek = weekStartOf(manilaToday());
  const weeks = Array.from({ length: WEEKS }, (_, i) => addDays(thisWeek, -7 * (WEEKS - 1 - i)));

  useEffect(() => {
    let current = true;
    Promise.all([
      adminApi.getKpis(),
      adminApi.getPurokWeekly(WEEKS),
      adminApi.getResolutionWeekly(WEEKS),
      adminApi.getRefusalsByReason(thisWeek),
    ]).then(
      ([kpis, purok, resolution, byReason]) => current && setData({ kpis, purok, resolution, byReason }),
      (e: unknown) => current && setError(e),
    );
    return () => {
      current = false;
    };
  }, [attempt, thisWeek]);

  return (
    <main className="space-y-6 p-4 md:p-8">
      <header>
        <h1 className="text-2xl font-bold text-gray-900">Overview</h1>
        <p className="text-gray-700">
          Week of {formatManila(thisWeek, { month: "short", day: "numeric", year: "numeric" })}
        </p>
      </header>

      {error !== null ? (
        <div className="max-w-md">
          <ErrorNote error={error} />
          <button
            type="button"
            onClick={() => {
              setError(null);
              setAttempt((n) => n + 1);
            }}
            className="mt-4 rounded-md bg-teal-700 px-4 py-2 font-medium text-white hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700 focus-visible:ring-offset-2"
          >
            Try again
          </button>
        </div>
      ) : data === null ? (
        <p role="status" className="text-gray-700">
          Loading…
        </p>
      ) : (
        <>
          <KpiCards kpis={data.kpis} />
          <div className="grid gap-6 xl:grid-cols-2">
            <ReasonBars byReason={data.byReason} />
            <ResolutionChart rows={data.resolution} weeks={weeks} />
          </div>
          <PurokCharts rows={data.purok} weeks={weeks} />
        </>
      )}
    </main>
  );
}
