import { useEffect, useState } from "react";
import { CircleCheck, Clock, ExternalLink, Gavel, TriangleAlert, Undo2, type LucideIcon } from "lucide-react";
import { formatManila } from "../lib/dates";
import { adminApi } from "../lib/api";
import type { DisputeRow } from "../lib/api/admin";
import type { DisputeStatus } from "../lib/types";
import { ErrorNote, REASONS } from "./AdminLayout";

// Disputes (ARCHITECTURE.md §10, PRD §6.5): residents who replied MALI to a refusal notice.
// Pending ones come oldest due first, each with a live countdown to its deadline.

type Tab = "pending" | "decided";
type Decision = "upheld" | "overturned";

const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700 focus-visible:ring-offset-2";

// Icon + word for each outcome; no green (green is the BENTA color)
const DECISION: Record<Exclude<DisputeStatus, "pending">, { word: string; icon: LucideIcon }> = {
  upheld: { word: "Upheld", icon: Gavel },
  overturned: { word: "Overturned", icon: Undo2 },
};

// What each button does, and what the household will get (PRD §7.3 dispute_upheld / dispute_overturned)
const ACTION: Record<Decision, { button: string; confirm: string }> = {
  upheld: {
    button: "Uphold",
    confirm: "Uphold this refusal? The household gets an SMS that the refusal stands and to fix it before the next pick-up.",
  },
  overturned: {
    button: "Overturn",
    confirm: "Overturn this refusal? The household gets an apology SMS and its strike points are removed.",
  },
};

/** The current time, refreshed every `everyMs` so countdowns move on their own. */
function useNow(everyMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(id);
  }, [everyMs]);
  return now;
}

/** "23 h 14 m": hours can go past 24 because the window is counted in hours (dispute_hours). */
function hoursMinutes(ms: number): string {
  const minutes = Math.floor(Math.abs(ms) / 60_000);
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} m`;
}

function ReasonChip({ reason }: { reason: DisputeRow["reason"] }) {
  const r = REASONS[reason];
  return (
    <span className="flex flex-wrap items-center gap-2">
      <span className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-sm font-semibold text-white ${r.bar}`}>
        <r.icon aria-hidden="true" className="size-4 shrink-0" />
        {reason}
      </span>
      <span className="text-gray-900">{r.label}</span>
    </span>
  );
}

function PhotoButton({ path }: { path: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function open() {
    setError(null);
    // Open the tab during the click itself; browsers block tabs opened later, after a wait
    const tab = window.open("", "_blank");
    if (!tab) {
      setError(new Error("The browser blocked the new tab. Allow pop-ups for this site and try again."));
      return;
    }
    tab.opener = null; // the photo page can't reach back into the dashboard
    setBusy(true);
    try {
      // Signed link lasts 60 s, so fetch a fresh one on every click
      tab.location.href = await adminApi.getPhotoUrl(path);
    } catch (e) {
      tab.close();
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <button
        type="button"
        onClick={open}
        disabled={busy}
        className={`inline-flex items-center gap-1 rounded-md border border-teal-700 px-3 py-1.5 font-medium text-teal-800 hover:bg-teal-50 disabled:opacity-60 ${FOCUS}`}
      >
        <ExternalLink aria-hidden="true" className="size-4 shrink-0" />
        {busy ? "Opening…" : "View photo"}
        <span className="sr-only">(opens in a new tab)</span>
      </button>
      {error !== null && (
        <div className="mt-2">
          <ErrorNote error={error} />
        </div>
      )}
    </div>
  );
}

/** Uphold / Overturn buttons; a click opens a confirm step with an optional note before anything is saved. */
function DecideControls({
  d,
  onDecided,
}: {
  d: DisputeRow;
  onDecided: (decision: Decision, decidedRows: DisputeRow[]) => void;
}) {
  const [choice, setChoice] = useState<Decision | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function confirm(decision: Decision) {
    setError(null);
    setBusy(true);
    try {
      await adminApi.decideDispute(d.id, decision, note);
      // The server quietly ignores a dispute that was already decided (for example by the
      // hourly auto job while this page sat open), so read back what really happened.
      // If this read fails, Try again is safe: deciding twice changes nothing.
      onDecided(decision, await adminApi.listDisputes("decided"));
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  }

  if (choice === null) {
    return (
      <div className="flex flex-wrap gap-2">
        {(["upheld", "overturned"] as const).map((decision) => {
          const Icon = DECISION[decision].icon;
          return (
            <button
              key={decision}
              type="button"
              onClick={() => setChoice(decision)}
              aria-label={`${ACTION[decision].button} ${d.household_label}`}
              className={`inline-flex items-center gap-1 rounded-md border border-teal-700 px-4 py-2 font-medium text-teal-800 hover:bg-teal-50 ${FOCUS}`}
            >
              <Icon aria-hidden="true" className="size-4 shrink-0" />
              {ACTION[decision].button}
            </button>
          );
        })}
      </div>
    );
  }

  const noteId = `note-${d.id}`;
  return (
    <div role="group" aria-label={`${ACTION[choice].button} ${d.household_label}`} className="rounded-md bg-gray-50 p-3">
      <p className="font-medium text-gray-900">{ACTION[choice].confirm}</p>
      <label htmlFor={noteId} className="mt-3 block text-sm font-medium text-gray-900">
        Note (optional)
      </label>
      <textarea
        id={noteId}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        disabled={busy}
        rows={2}
        autoFocus
        className={`mt-1 w-full rounded-md border border-gray-500 px-3 py-2 text-gray-900 ${FOCUS}`}
      />
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => confirm(choice)}
          disabled={busy}
          className={`rounded-md bg-teal-700 px-4 py-2 font-medium text-white hover:bg-teal-800 disabled:opacity-60 ${FOCUS}`}
        >
          {busy ? "Saving…" : "Confirm"}
        </button>
        <button
          type="button"
          onClick={() => {
            setChoice(null);
            setError(null);
          }}
          disabled={busy}
          className={`rounded-md border border-gray-500 px-4 py-2 font-medium text-gray-900 hover:bg-gray-100 disabled:opacity-60 ${FOCUS}`}
        >
          Cancel
        </button>
      </div>
      {error !== null && (
        <div className="mt-3">
          <ErrorNote error={error} />
        </div>
      )}
    </div>
  );
}

function PendingCard({
  d,
  now,
  onDecided,
}: {
  d: DisputeRow;
  now: number;
  onDecided: (decision: Decision, decidedRows: DisputeRow[]) => void;
}) {
  const left = new Date(d.due_at).getTime() - now;
  const overdue = left < 0;
  return (
    <li className={`rounded-lg border p-4 ${overdue ? "border-2 border-red-700" : "border-gray-300"}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h2 className="text-lg font-semibold text-gray-900">
          {d.household_label} <span className="font-normal text-gray-700">· Purok {d.purok_name}</span>
        </h2>
        {overdue ? (
          <p className="flex items-center gap-1 font-semibold text-red-700">
            <TriangleAlert aria-hidden="true" className="size-5 shrink-0" />
            Overdue by {hoursMinutes(left)}
          </p>
        ) : (
          <p className="flex items-center gap-1 font-medium text-gray-900">
            <Clock aria-hidden="true" className="size-5 shrink-0" />
            Due in {hoursMinutes(left)}
          </p>
        )}
      </div>
      <div className="mt-2">
        <ReasonChip reason={d.reason} />
      </div>
      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-gray-700">Crew</dt>
        <dd className="text-gray-900">{d.crew_code}</dd>
        <dt className="text-gray-700">Refused</dt>
        <dd className="text-gray-900">{formatManila(d.refused_on, { dateStyle: "medium" })}</dd>
        <dt className="text-gray-700">MALI reply</dt>
        <dd className="text-gray-900">{d.replied_at ? formatManila(d.replied_at) : "—"}</dd>
      </dl>
      <div className="mt-3">
        {d.photo_path ? <PhotoButton path={d.photo_path} /> : <p className="text-sm text-gray-700">No photo</p>}
      </div>
      <div className="mt-4 border-t border-gray-200 pt-3">
        <DecideControls d={d} onDecided={onDecided} />
      </div>
    </li>
  );
}

function Th({ children }: { children: string }) {
  return (
    <th scope="col" className="px-3 py-2 font-semibold">
      {children}
    </th>
  );
}

function DecidedTable({ rows }: { rows: DisputeRow[] }) {
  return (
    <table className="w-full text-left text-sm">
      <thead className="border-b border-gray-300 text-gray-900">
        <tr>
          <Th>Household</Th>
          <Th>Reason</Th>
          <Th>Decision</Th>
          <Th>Who decided</Th>
          <Th>Decided</Th>
          <Th>Note</Th>
        </tr>
      </thead>
      <tbody>
        {rows.map((d) => {
          const outcome = d.status === "pending" ? null : DECISION[d.status];
          return (
            <tr key={d.id} className="border-b border-gray-200 align-top">
              <td className="px-3 py-2 whitespace-nowrap text-gray-900">
                {d.household_label}
                <span className="block text-gray-700">Purok {d.purok_name}</span>
              </td>
              <td className="px-3 py-2">
                <ReasonChip reason={d.reason} />
              </td>
              <td className="px-3 py-2">
                {outcome && (
                  <span className="flex items-center gap-1 font-medium text-gray-900">
                    <outcome.icon aria-hidden="true" className="size-4 shrink-0" />
                    {outcome.word}
                  </span>
                )}
              </td>
              <td className="px-3 py-2 text-gray-900">{d.decided_by ?? "—"}</td>
              <td className="px-3 py-2 whitespace-nowrap text-gray-900">
                {d.decided_at ? formatManila(d.decided_at) : "—"}
              </td>
              <td className="px-3 py-2 text-gray-900">{d.note ?? "—"}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export default function Disputes() {
  const [tab, setTab] = useState<Tab>("pending");
  const [lists, setLists] = useState<Record<Tab, DisputeRow[] | null>>({ pending: null, decided: null });
  const [error, setError] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  const [saved, setSaved] = useState<string | null>(null);
  const now = useNow(60_000);
  const rows = lists[tab];

  // The card leaves Pending at once; the fresh Decided list is kept for the Decided tab
  function decided(d: DisputeRow, decision: Decision, decidedRows: DisputeRow[]) {
    setLists((l) => ({ pending: l.pending?.filter((x) => x.id !== d.id) ?? null, decided: decidedRows }));
    const row = decidedRows.find((x) => x.id === d.id);
    // Someone else (or the auto job) got there first, or this coordinator chose differently in another tab
    if (row && row.status !== "pending" && (row.decided_by !== "You" || row.status !== decision)) {
      setSaved(`${d.household_label} was already decided (${row.decided_by ?? "Unknown"} · ${DECISION[row.status].word}).`);
      return;
    }
    setSaved(`${d.household_label} ${decision}. If the household gets texts, the SMS is in the SMS log.`);
  }

  // Loads a tab the first time it is opened
  useEffect(() => {
    if (lists[tab]) return;
    let current = true;
    adminApi.listDisputes(tab).then(
      (r) => current && setLists((l) => ({ ...l, [tab]: r })),
      (e: unknown) => current && setError(e),
    );
    return () => {
      current = false;
    };
  }, [tab, lists, attempt]);

  const tabs: { id: Tab; label: string }[] = [
    { id: "pending", label: "Pending" },
    { id: "decided", label: "Decided" },
  ];

  return (
    <main className="space-y-4 p-4 md:p-8">
      <header>
        <h1 className="text-2xl font-bold text-gray-900">Disputes</h1>
        <p className="text-gray-700">Households that replied MALI to a refusal notice. Oldest due first.</p>
      </header>

      <div role="tablist" aria-label="Dispute status" className="flex gap-2 border-b border-gray-300">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls="disputes-panel"
            onClick={() => {
              setError(null);
              setSaved(null);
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

      <section id="disputes-panel" role="tabpanel" aria-labelledby={`tab-${tab}`} className="overflow-x-auto">
        <div role="status">
          {saved !== null && (
            <p className="mb-3 flex items-center gap-2 font-medium text-teal-800">
              <CircleCheck aria-hidden="true" className="size-5 shrink-0" />
              {saved}
            </p>
          )}
        </div>
        {rows && rows.length === 0 && (
          <p className="text-gray-700">{tab === "pending" ? "No open disputes." : "No decided disputes yet."}</p>
        )}
        {rows && rows.length > 0 &&
          (tab === "pending" ? (
            <ul className="space-y-3">
              {rows.map((d) => (
                <PendingCard key={d.id} d={d} now={now} onDecided={(decision, decidedRows) => decided(d, decision, decidedRows)} />
              ))}
            </ul>
          ) : (
            <DecidedTable rows={rows} />
          ))}
      </section>

      {rows === null && error === null && (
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
    </main>
  );
}
