import { useEffect, useState } from "react";
import { CircleCheck, CircleX, Clock, ShieldOff, type LucideIcon } from "lucide-react";
import { formatManila } from "../lib/dates";
import { adminApi } from "../lib/api";
import { ADMIN_PAGE_SIZE, type SmsLogRow } from "../lib/api/admin";
import type { SmsKind, SmsStatus } from "../lib/types";
import { ErrorNote } from "./AdminLayout";

// SMS log (ARCHITECTURE.md §10, PRD FR-D5): outgoing and incoming texts, newest first.
// Numbers arrive already masked from adminApi; this screen never sees a full number.

type Direction = "out" | "in";
type OutRow = Extract<SmsLogRow, { direction: "out" }>;
type InRow = Extract<SmsLogRow, { direction: "in" }>;

const KIND_WORDS: Record<SmsKind, string> = {
  oops: "Refusal notice",
  ayos_ack: "AYOS accepted",
  ayos_denied: "AYOS denied",
  mali_ack: "MALI received",
  dispute_upheld: "Dispute upheld",
  dispute_overturned: "Dispute overturned",
  recheck_failed: "Re-check failed",
  nudge: "Reminder (nudge)",
  scoreboard: "Purok scoreboard",
  help: "Help reply",
  stop_ack: "STOP confirmed",
  start_ack: "START confirmed",
  score_ack: "SCORE confirmed",
};

// Icon + word for every status, never color alone; no green (green is the BENTA color)
const STATUS: Record<SmsStatus, { word: string; icon: LucideIcon; tone: string; note?: string }> = {
  queued: { word: "Queued", icon: Clock, tone: "text-gray-700" },
  sending: { word: "Sending", icon: Clock, tone: "text-gray-700" },
  sent_to_gateway: { word: "Sent to gateway", icon: Clock, tone: "text-gray-700" },
  sent: { word: "Sent", icon: Clock, tone: "text-gray-700" },
  delivered: { word: "Delivered", icon: CircleCheck, tone: "text-teal-800" },
  failed: { word: "Failed", icon: CircleX, tone: "text-red-700" },
  blocked_allowlist: { word: "Blocked", icon: ShieldOff, tone: "text-gray-700", note: "Not on team list · not sent" },
};

// handle_inbound results (ARCHITECTURE.md §5.4); an unknown code shows as the code alone
const RESULT_WORDS: Record<string, string> = {
  unknown_sender: "Unknown sender (no reply)",
  ayos_no_open_tag: "AYOS, no open notice",
  ayos_duplicate: "AYOS, already handled",
  ayos_denied: "AYOS denied",
  ayos_accepted: "AYOS accepted",
  mali_no_open_tag: "MALI, no open notice",
  mali_duplicate: "MALI, already used",
  dispute_opened: "Dispute opened",
  thanks_no_crew: "SALAMAT, no crew found",
  thanks_recorded: "SALAMAT recorded",
  score_opt_in: "Scoreboard opt-in",
  opted_out: "Opted out (STOP)",
  opted_in: "Opted back in (START)",
  unknown_keyword: "Unknown keyword",
};

const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700 focus-visible:ring-offset-2";

/** A plain word on top, the database code underneath for debugging. */
function WordAndCode({ word, code }: { word: string | null; code: string }) {
  return (
    <>
      <span className="block text-gray-900">{word ?? code}</span>
      {word !== null && <span className="block font-mono text-xs text-gray-700">{code}</span>}
    </>
  );
}

function Th({ children }: { children: string }) {
  return (
    <th scope="col" className="px-3 py-2 font-semibold">
      {children}
    </th>
  );
}

function OutTable({ rows }: { rows: OutRow[] }) {
  return (
    <table className="w-full text-left text-sm">
      <thead className="border-b border-gray-300 text-gray-900">
        <tr>
          <Th>Time</Th>
          <Th>Kind</Th>
          <Th>To</Th>
          <Th>Status</Th>
          <Th>Dedupe key</Th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => {
          const s = STATUS[r.status];
          return (
            <tr key={r.id} className="border-b border-gray-200 align-top">
              <td className="px-3 py-2 whitespace-nowrap text-gray-900">{formatManila(r.at)}</td>
              <td className="px-3 py-2">
                <WordAndCode word={KIND_WORDS[r.kind]} code={r.kind} />
              </td>
              <td className="px-3 py-2 whitespace-nowrap text-gray-900 tabular-nums">{r.phone_masked ?? "Unknown number"}</td>
              <td className="px-3 py-2">
                <span className={`flex items-center gap-1 font-medium ${s.tone}`}>
                  <s.icon aria-hidden="true" className="size-4 shrink-0" />
                  {s.word}
                </span>
                {s.note && <span className="block text-xs text-gray-700">{s.note}</span>}
                <span className="block font-mono text-xs text-gray-700">{r.status}</span>
              </td>
              <td className="px-3 py-2 font-mono text-xs break-all text-gray-700">{r.dedupe_key}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function InTable({ rows }: { rows: InRow[] }) {
  return (
    <table className="w-full text-left text-sm">
      <thead className="border-b border-gray-300 text-gray-900">
        <tr>
          <Th>Time</Th>
          <Th>From</Th>
          <Th>Keyword</Th>
          <Th>Result</Th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.id} className="border-b border-gray-200 align-top">
            <td className="px-3 py-2 whitespace-nowrap text-gray-900">{formatManila(r.at)}</td>
            <td className="px-3 py-2 whitespace-nowrap text-gray-900 tabular-nums">{r.phone_masked ?? "Unknown number"}</td>
            <td className="px-3 py-2 font-mono text-gray-900">{r.keyword ?? "—"}</td>
            <td className="px-3 py-2">
              {r.result === null ? (
                <span className="text-gray-700">Not handled yet</span>
              ) : (
                <WordAndCode word={RESULT_WORDS[r.result] ?? null} code={r.result} />
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

interface Page {
  rows: SmsLogRow[];
  page: number; // last page loaded
  done: boolean; // fewer than a full page came back: nothing older
}

export default function SmsLog() {
  const [tab, setTab] = useState<Direction>("out");
  const [pages, setPages] = useState<Record<Direction, Page | null>>({ out: null, in: null });
  const [want, setWant] = useState<Record<Direction, number>>({ out: 0, in: 0 });
  const [error, setError] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  const page = pages[tab];
  const loading = error === null && (page === null || page.page < want[tab]);

  // Loads the page this tab wants, if it isn't loaded yet; older pages are added below
  useEffect(() => {
    const have = pages[tab];
    const next = want[tab];
    if (have && have.page >= next) return;
    let current = true;
    adminApi.listSms(tab, next).then(
      (rows) =>
        current &&
        setPages((p) => ({
          ...p,
          [tab]: { rows: [...(p[tab]?.rows ?? []), ...rows], page: next, done: rows.length < ADMIN_PAGE_SIZE },
        })),
      (e: unknown) => current && setError(e),
    );
    return () => {
      current = false;
    };
  }, [tab, want, pages, attempt]);

  const tabs: { id: Direction; label: string }[] = [
    { id: "out", label: "Outgoing" },
    { id: "in", label: "Incoming" },
  ];

  return (
    <main className="space-y-4 p-4 md:p-8">
      <header>
        <h1 className="text-2xl font-bold text-gray-900">SMS log</h1>
        <p className="text-gray-700">Newest first. Numbers are always masked.</p>
      </header>

      <div role="tablist" aria-label="Direction" className="flex gap-2 border-b border-gray-300">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls="sms-panel"
            onClick={() => {
              setError(null);
              setTab(t.id);
            }}
            className={`-mb-px rounded-t-md border-b-2 px-4 py-2 font-medium ${FOCUS} ${
              tab === t.id ? "border-teal-700 text-teal-800" : "border-transparent text-gray-700 hover:text-gray-900"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <section id="sms-panel" role="tabpanel" aria-labelledby={`tab-${tab}`} className="overflow-x-auto">
        {page && page.rows.length === 0 && (
          <p className="text-gray-700">
            {tab === "out" ? "No texts sent yet." : "No texts received yet."}
          </p>
        )}
        {page && page.rows.length > 0 &&
          (tab === "out" ? (
            <OutTable rows={page.rows.filter((r): r is OutRow => r.direction === "out")} />
          ) : (
            <InTable rows={page.rows.filter((r): r is InRow => r.direction === "in")} />
          ))}
      </section>

      {loading && (
        <p role="status" className="text-gray-700">
          Loading…
        </p>
      )}
      {error !== null && (
        <div className="max-w-md">
          <ErrorNote error={error} />
          <button
            type="button"
            onClick={() => {
              setError(null);
              setAttempt((n) => n + 1);
            }}
            className={`mt-4 rounded-md bg-teal-700 px-4 py-2 font-medium text-white hover:bg-teal-800 ${FOCUS}`}
          >
            Try again
          </button>
        </div>
      )}
      {page && !page.done && !loading && error === null && (
        <button
          type="button"
          onClick={() => setWant((w) => ({ ...w, [tab]: page.page + 1 }))}
          className={`rounded-md border border-teal-700 px-4 py-2 font-medium text-teal-800 hover:bg-teal-50 ${FOCUS}`}
        >
          Older
        </button>
      )}
    </main>
  );
}
