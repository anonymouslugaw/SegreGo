import { useEffect, useState } from "react";
import { Printer } from "lucide-react";
import { formatManila, manilaToday } from "../lib/dates";
import { adminApi, isMockMode } from "../lib/api";
import { addDays, weekStartOf, type OverviewKpis } from "../lib/api/admin";
import type { PurokWeeklyRow, ReasonCode } from "../lib/types";
import { ErrorNote, REASONS } from "./AdminLayout";

// Printable weekly summary (ARCHITECTURE.md §10, PRD FR-D8): the Overview numbers and a purok
// table as plain text, printed with the browser. The sidebar and buttons hide on paper (print:hidden).

const WEEKS = 4;
const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700 focus-visible:ring-offset-2";

interface SummaryData {
  kpis: OverviewKpis;
  purok: PurokWeeklyRow[];
  byReason: { reason: ReasonCode; count: number }[];
}

const pct = (n: number | null) => (n === null ? "—" : `${n.toFixed(1)}%`);
const shortWeek = (weekStart: string) => formatManila(weekStart, { month: "short", day: "numeric" });

function Kpis({ kpis }: { kpis: OverviewKpis }) {
  const items: [string, string][] = [
    ["Resolution rate (last 4 weeks)", pct(kpis.resolution_rate_4w_pct)],
    [
      "First-pass refusal rate",
      `${pct(kpis.refusal_rate_this_week_pct)} this week · ${pct(kpis.refusal_rate_last_week_pct)} last week`,
    ],
    ["Open disputes", `${kpis.open_disputes} (${kpis.overdue_disputes} overdue)`],
    ["SMS this week", `${kpis.sms_sent_this_week} sent · ${kpis.sms_delivered_this_week} delivered`],
    [
      "Households that can't get SMS",
      `${kpis.households_no_sms.toLocaleString("en-PH")} (no consent, opted out, or no number; demo: only team phones have numbers)`,
    ],
  ];
  return (
    <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[auto_1fr]">
      {items.map(([term, value]) => (
        <div key={term} className="contents">
          <dt className="text-gray-700">{term}</dt>
          <dd className="font-semibold text-gray-900">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Table({ head, rows }: { head: string[]; rows: (string | number)[][] }) {
  return (
    <table className="mt-2 w-full text-left text-sm text-gray-900">
      <thead>
        <tr className="border-b border-gray-500">
          {head.map((h) => (
            <th key={h} scope="col" className="py-1 pr-4 font-semibold">
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i} className="border-b border-gray-300">
            {r.map((c, j) => (
              <td key={j} className="py-1 pr-4">
                {c}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function PrintSummary() {
  const [data, setData] = useState<SummaryData | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  const thisWeek = weekStartOf(manilaToday());
  const weeks = Array.from({ length: WEEKS }, (_, i) => addDays(thisWeek, -7 * (WEEKS - 1 - i)));

  useEffect(() => {
    let current = true;
    Promise.all([adminApi.getKpis(), adminApi.getPurokWeekly(WEEKS), adminApi.getRefusalsByReason(thisWeek)]).then(
      ([kpis, purok, byReason]) => current && setData({ kpis, purok, byReason }),
      (e: unknown) => current && setError(e),
    );
    return () => {
      current = false;
    };
  }, [attempt, thisWeek]);

  const purokNames = new Map((data?.purok ?? []).map((r) => [r.purok_id, r.purok_name]));
  const puroks = [...purokNames.entries()].sort((a, b) => a[1].localeCompare(b[1], "en", { numeric: true }));
  const rateOf = (purokId: string, week: string) =>
    data?.purok.find((r) => r.purok_id === purokId && r.week_start === week)?.refusal_rate_pct ?? null;

  return (
    <main className="space-y-6 p-4 md:p-8 print:p-0">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Weekly summary</h1>
          <p className="text-gray-700">
            Week of {formatManila(thisWeek, { month: "short", day: "numeric", year: "numeric" })}
          </p>
          {isMockMode ? (
            <p className="font-semibold text-red-700">MOCK DATA · not real</p>
          ) : (
            <p className="text-gray-700">Live data · demo barangay (fictional)</p>
          )}
        </div>
        <button
          type="button"
          onClick={() => window.print()}
          disabled={data === null}
          className={`inline-flex items-center gap-2 rounded-md bg-teal-700 px-4 py-2 font-medium text-white hover:bg-teal-800 disabled:opacity-60 print:hidden ${FOCUS}`}
        >
          <Printer aria-hidden="true" className="size-5 shrink-0" />
          Print
        </button>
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
            className={`mt-4 rounded-md bg-teal-700 px-4 py-2 font-medium text-white hover:bg-teal-800 print:hidden ${FOCUS}`}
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
          <section>
            <h2 className="text-lg font-semibold text-gray-900">This week at a glance</h2>
            <div className="mt-2">
              <Kpis kpis={data.kpis} />
            </div>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-gray-900">Refusals by reason this week (first pass)</h2>
            <Table
              head={["Reason", "Meaning", "Refusals"]}
              rows={(Object.keys(REASONS) as ReasonCode[]).map((reason) => [
                reason,
                REASONS[reason].label,
                data.byReason.find((r) => r.reason === reason)?.count ?? 0,
              ])}
            />
          </section>

          <section>
            <h2 className="text-lg font-semibold text-gray-900">Refusal rate by purok (first pass, % per week)</h2>
            {puroks.length === 0 ? (
              <p className="mt-2 text-gray-700">No checks yet. Numbers appear after the crew syncs a route.</p>
            ) : (
              <Table
                head={["Purok", ...weeks.map((w) => `Week of ${shortWeek(w)}`)]}
                rows={puroks.map(([id, name]) => [`Purok ${name}`, ...weeks.map((w) => pct(rateOf(id, w)))])}
              />
            )}
          </section>
        </>
      )}
    </main>
  );
}
