import { useEffect, useSyncExternalStore } from "react";
import { Link } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import {
  ArrowLeft,
  Camera,
  CircleAlert,
  CircleCheck,
  Clock,
  MessageSquareText,
  RefreshCw,
  type LucideIcon,
} from "lucide-react";
import { formatManila, manilaToday } from "../lib/dates";
import type { ReasonCode } from "../lib/types";
import { db, type SyncLogEntry } from "./db";
import { REASONS } from "./reasons";
import { t } from "./strings";
import { getSyncStatus, startSyncLoop, subscribeSyncStatus, SYNC_LOG_KEEP, syncNow } from "./sync";

// Sync log screen (ARCHITECTURE.md §8.5): newest first, every queued, synced, photo, receipt
// and error entry, with I-sync ngayon at the top. Errors stay here (PRD §9, RULES.md §8.8).

const BUTTON =
  "flex min-h-14 items-center gap-2 rounded-xl px-4 font-semibold " +
  "focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-teal-700 disabled:opacity-40";

export interface LogRow {
  entry: SyncLogEntry;
  /** The stop's label, or null when the route cache no longer has it (an older day). */
  stop: string | null;
  reason: ReasonCode | null;
}

/** The newest entries, each joined to its check and stop so a row can name the house. */
// Same limit as the pruning, so entries added between two syncs never make the list longer
export async function readLogRows(limit: number = SYNC_LOG_KEEP): Promise<LogRow[]> {
  // Primary key order, so entries written in the same millisecond keep their order
  const entries = await db.syncLog.reverse().limit(limit).toArray();
  const checkIds = [...new Set(entries.flatMap((e) => (e.checkId ? [e.checkId] : [])))];
  const checks = await db.outbox.bulkGet(checkIds);
  const byCheck = new Map(checks.flatMap((c) => (c ? [[c.id, c] as const] : [])));
  const householdIds = [...new Set([...byCheck.values()].map((c) => c.householdId))];
  const stops = await db.route.bulkGet(householdIds);
  const labels = new Map(stops.flatMap((s) => (s ? [[s.householdId, s.label] as const] : [])));
  return entries.map((entry) => {
    const check = entry.checkId ? byCheck.get(entry.checkId) : undefined;
    return {
      entry,
      stop: check ? (labels.get(check.householdId) ?? null) : null,
      reason: check?.reason ?? null,
    };
  });
}

/** The Filipino line for an error entry; the English detail goes in the Detalye fold. */
export function errorText(entry: SyncLogEntry): string {
  if (entry.kind === "session_expired") return t("auth.relogin");
  return t("sync.error", { message: entry.kind === "network" ? t("sync.noSignal") : t("sync.serverProblem") });
}

const ICONS: Record<SyncLogEntry["type"], LucideIcon> = {
  queued: Clock,
  synced: CircleCheck,
  photo: Camera,
  receipt: MessageSquareText,
  error: CircleAlert,
};

/** Time only for today's entries; earlier ones also get the Manila date ("Dis 16, 4:34 AM"). */
export function entryTime(at: number, now: Date = new Date()): string {
  if (manilaToday(new Date(at)) === manilaToday(now)) {
    return formatManila(at, { hour: "numeric", minute: "2-digit", second: "2-digit" }, "fil-PH");
  }
  return formatManila(at, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }, "fil-PH");
}

function rowText({ entry, stop, reason }: LogRow): string {
  // A check whose stop left the cache (yesterday's route) still gets a line, just unnamed
  const name = stop ?? "—";
  switch (entry.type) {
    case "queued":
      return t("sync.queued", { stop: name });
    case "synced":
      return t("sync.synced", { stop: name });
    case "photo":
      return t("sync.photo", { stop: name });
    case "receipt":
      // Worded here, not from the saved text, so receipts saved with the reason code (E5)
      // show the crew label too. Without the check, the saved text is all there is.
      return reason ? t("sync.receipt", { reason: REASONS[reason].label }) : entry.message;
    case "error":
      return errorText(entry);
  }
}

function ReasonChip({ code }: { code: ReasonCode }) {
  const { label, icon: Icon, color } = REASONS[code];
  return (
    <span
      className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-base font-semibold text-white"
      style={{ backgroundColor: color }}
    >
      <Icon aria-hidden="true" size={18} />
      {label}
    </span>
  );
}

function LogItem({ row }: { row: LogRow }) {
  const { entry, reason } = row;
  const Icon = ICONS[entry.type];
  const isError = entry.type === "error";
  return (
    <li className={`flex gap-3 border-b border-gray-200 px-4 py-3 ${isError ? "bg-red-50 text-red-800" : ""}`}>
      <Icon aria-hidden="true" size={24} className={`mt-0.5 shrink-0 ${isError ? "" : "text-teal-800"}`} />
      <div className="min-w-0 flex-1">
        <p className="text-lg font-semibold break-words">{rowText(row)}</p>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <time dateTime={new Date(entry.at).toISOString()} className="text-base text-gray-800">
            {entryTime(entry.at)}
          </time>
          {reason && entry.type !== "error" && entry.type !== "receipt" && <ReasonChip code={reason} />}
        </div>
        {isError && (
          // For the developer: the crew reads the Filipino line above (RULES.md §8.8)
          <details className="mt-1 text-base text-gray-900">
            <summary className="cursor-pointer py-1 font-semibold">{t("sync.detail")}</summary>
            <p className="font-mono text-sm break-words">{entry.message}</p>
          </details>
        )}
      </div>
    </li>
  );
}

export function SyncLogList({ rows }: { rows: LogRow[] }) {
  return (
    <ol aria-live="polite">
      {rows.map((row) => (
        <LogItem key={row.entry.logId ?? `${row.entry.at}-${row.entry.type}`} row={row} />
      ))}
    </ol>
  );
}

export default function SyncLog() {
  const rows = useLiveQuery(() => readLogRows(), []);
  const status = useSyncExternalStore(subscribeSyncStatus, getSyncStatus);
  // Today runs the loop too, but only while it is on screen: syncing must not stop here
  useEffect(() => startSyncLoop(), []);

  return (
    <main className="mx-auto min-h-screen max-w-lg bg-white text-lg text-gray-900">
      {/* Wraps on 320 px phones, where the two 18 px buttons don't fit side by side */}
      <header className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 border-b-2 border-gray-200 bg-white px-4 py-3">
        <Link to="/crew" className={`${BUTTON} border-2 border-gray-500`}>
          <ArrowLeft aria-hidden="true" size={22} />
          {t("back")}
        </Link>
        <button
          type="button"
          // The failure is already in this log and the sync status
          onClick={() => void syncNow().catch(() => undefined)}
          disabled={status.running}
          className={`${BUTTON} bg-teal-800 text-white`}
        >
          <RefreshCw aria-hidden="true" size={22} className={status.running ? "animate-spin" : ""} />
          {t("sync.now")}
        </button>
      </header>
      {rows && <SyncLogList rows={rows} />}
    </main>
  );
}
