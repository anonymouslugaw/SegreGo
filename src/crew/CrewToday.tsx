import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Heart, LoaderCircle, LogOut } from "lucide-react";
import { APP_NAME } from "../config";
import { isApiError } from "../lib/api";
import { logoutCrew, useProfile, useUnsyncedCount } from "../lib/auth";
import { formatManila, manilaToday } from "../lib/dates";
import { db, type OutboxCheck, type RouteStop } from "./db";
import ReasonSheet from "./ReasonSheet";
import { bagRule, readSettings } from "./reasons";
import StopCard from "./StopCard";
import SyncBadge from "./SyncBadge";
import { t } from "./strings";
import {
  getRouteDownload,
  isRouteStale,
  readForceRoute,
  readRouteDate,
  readThanks,
  refreshRouteIfNeeded,
  startSyncLoop,
  subscribeRouteDownload,
  toggleForceRoute,
} from "./sync";

// Today screen (ARCHITECTURE.md §8.5). E2 builds the header and the cached route grouped by
// purok; E3 adds StopCard (Nakolekta/Hindi buttons, swipes), E4 the reason sheet and E8 the
// SALAMAT banner.

const LONG_PRESS_MS = 800;

interface PurokGroup {
  purokName: string;
  stops: RouteStop[];
}

function groupByPurok(stops: RouteStop[]): PurokGroup[] {
  const groups: PurokGroup[] = [];
  for (const stop of stops) {
    const last = groups.at(-1);
    if (last && last.purokName === stop.purokName) last.stops.push(stop);
    else groups.push({ purokName: stop.purokName, stops: [stop] });
  }
  return groups;
}

function errorDetail(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export default function CrewToday() {
  const profile = useProfile();
  const stops = useLiveQuery(() => db.route.orderBy("seq").toArray(), []);
  const routeDate = useLiveQuery(readRouteDate, []);
  const forced = useLiveQuery(readForceRoute, []);
  const settings = useLiveQuery(readSettings, []);
  const unsynced = useUnsyncedCount() ?? 0;
  const download = useSyncExternalStore(subscribeRouteDownload, getRouteDownload);
  const pressTimer = useRef<number | null>(null);
  const today = manilaToday();

  // Sync triggers live while the Today screen is open (ARCHITECTURE.md §8.3)
  useEffect(() => startSyncLoop(), []);

  useEffect(() => {
    void refreshRouteIfNeeded();
    const onOnline = () => void refreshRouteIfNeeded();
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, []);

  function startPress() {
    pressTimer.current = window.setTimeout(() => {
      pressTimer.current = null;
      void toggleForceRoute();
    }, LONG_PRESS_MS);
  }

  function cancelPress() {
    if (pressTimer.current !== null) window.clearTimeout(pressTimer.current);
    pressTimer.current = null;
  }

  async function logout() {
    try {
      await logoutCrew();
    } catch (error) {
      // Crew errors live in the Sync log (RULES.md §8.8); the button stays for another try
      await db.syncLog.add({ at: Date.now(), type: "error", message: `logout: ${errorDetail(error)}` });
    }
  }

  return (
    <main className="mx-auto min-h-screen max-w-lg bg-white text-lg text-gray-900">
      <header className="sticky top-0 z-10 border-b-2 border-gray-200 bg-white px-4 py-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="font-semibold text-teal-800">
              {APP_NAME} · {profile?.crewCode}
            </p>
            {/* Hidden demo toggle: long-press the date to force today's route (§8.4) */}
            <h1
              className={`select-none text-2xl font-bold ${forced ? "text-teal-800 underline decoration-dotted" : ""}`}
              onPointerDown={startPress}
              onPointerUp={cancelPress}
              onPointerLeave={cancelPress}
              onPointerCancel={cancelPress}
              onContextMenu={(e) => e.preventDefault()}
            >
              {formatManila(today, { weekday: "long", month: "long", day: "numeric" }, "fil-PH")}
            </h1>
            {settings && <p className="font-semibold">{bagRule(settings)}</p>}
          </div>
          <div className="flex flex-col items-end">
            <button
              type="button"
              onClick={() => void logout()}
              disabled={unsynced > 0}
              className="flex min-h-14 items-center gap-2 rounded-xl border-2 border-gray-500 px-4 font-semibold disabled:opacity-40 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-teal-700"
            >
              <LogOut aria-hidden="true" size={22} />
              {t("logout")}
            </button>
          </div>
        </div>
        <div className="mt-2">
          <SyncBadge />
        </div>
        <ThanksBanner />
      </header>

      <RouteBody stops={stops} routeDate={routeDate} today={today} download={download} />
    </main>
  );
}

/** "{n} salamat ngayong linggo" from the count cached after each sync; hidden at 0 (PRD BR-30). */
export function ThanksBanner() {
  const thanks = useLiveQuery(readThanks, []);
  if (!thanks) return null;
  return (
    <p className="mt-2 flex items-center gap-2 rounded-xl bg-teal-50 px-4 py-2 text-lg font-semibold text-teal-900">
      <Heart aria-hidden="true" size={22} />
      {t("today.thanks", { n: thanks })}
    </p>
  );
}

function RouteBody({
  stops,
  routeDate,
  today,
  download,
}: {
  stops: RouteStop[] | undefined;
  routeDate: string | null | undefined;
  today: string;
  download: ReturnType<typeof getRouteDownload>;
}) {
  if (stops === undefined || routeDate === undefined) return null;

  if (isRouteStale(routeDate, today)) {
    if (download.state === "loading") {
      return (
        <div className="flex justify-center p-8" aria-busy="true">
          <LoaderCircle aria-hidden="true" className="animate-spin text-teal-800" size={40} />
        </div>
      );
    }
    const relogin = download.state === "error" && isApiError(download.error, "session_expired");
    return (
      <p
        role="alert"
        data-error-detail={download.state === "error" ? errorDetail(download.error) : undefined}
        className="m-4 rounded-xl border-2 border-amber-700 bg-amber-50 p-4 text-xl font-bold"
      >
        {relogin ? t("auth.relogin") : t("today.staleRoute")}
      </p>
    );
  }

  if (stops.length === 0) {
    return <p className="p-8 text-center text-xl font-semibold">{t("today.noRoute")}</p>;
  }

  return <StopList stops={stops} />;
}

// Cheap phones slow down with hundreds of cards, so each part renders this many at a time
const PAGE_SIZE = 50;
// ARCHITECTURE.md §8.2 step 4 and PRD FR-C8
const UNDO_MS = 10_000;

interface RecentCheck {
  checkId: string;
  until: number;
}

export function StopList({ stops }: { stops: RouteStop[] }) {
  const [openLimit, setOpenLimit] = useState(PAGE_SIZE);
  const [doneLimit, setDoneLimit] = useState(PAGE_SIZE);
  // householdId → the check just logged there. Kept 10 s so its I-undo stays under the thumb
  // (team decision, E3 P3) before the stop moves to Tapos na.
  const [recent, setRecent] = useState<ReadonlyMap<string, RecentCheck>>(new Map());
  const [refusing, setRefusing] = useState<RouteStop | null>(null);

  useEffect(() => {
    if (recent.size === 0) return;
    const soonest = Math.min(...[...recent.values()].map((r) => r.until));
    const timer = window.setTimeout(() => {
      setRecent((prev) => new Map([...prev].filter(([, r]) => r.until > Date.now())));
    }, Math.max(0, soonest - Date.now()));
    return () => window.clearTimeout(timer);
  }, [recent]);

  function onLogged(check: OutboxCheck) {
    setRecent((prev) => new Map(prev).set(check.householdId, { checkId: check.id, until: Date.now() + UNDO_MS }));
  }

  function onUndone(stop: RouteStop) {
    setRecent((prev) => {
      const next = new Map(prev);
      next.delete(stop.householdId);
      return next;
    });
  }

  // Route order is kept in both parts, so the first open stop is always the next one to visit
  const open = stops.filter((s) => s.localResult === null || recent.has(s.householdId));
  const done = stops.filter((s) => s.localResult !== null && !recent.has(s.householdId));
  const openPerPurok = new Map<string, number>();
  for (const stop of stops) {
    if (stop.localResult === null) openPerPurok.set(stop.purokName, (openPerPurok.get(stop.purokName) ?? 0) + 1);
  }

  function card(stop: RouteStop) {
    return (
      <StopCard
        key={stop.householdId}
        stop={stop}
        undoCheckId={recent.get(stop.householdId)?.checkId ?? null}
        onLogged={onLogged}
        onRefuse={setRefusing}
        onUndone={onUndone}
      />
    );
  }

  return (
    <div>
      {groupByPurok(open.slice(0, openLimit)).map((group) => (
        <section key={group.purokName} aria-labelledby={`purok-${group.purokName}`}>
          <h2 id={`purok-${group.purokName}`} className={HEADING}>
            {t("today.purok", { name: group.purokName })} · {openPerPurok.get(group.purokName)}
          </h2>
          <ul>
            {group.stops.map(card)}
          </ul>
        </section>
      ))}
      {open.length > openLimit && <ShowMore onClick={() => setOpenLimit((n) => n + PAGE_SIZE)} />}

      {done.length > 0 && (
        <section aria-labelledby="stops-done">
          <h2 id="stops-done" className={HEADING}>
            {t("today.done")} · {done.length}
          </h2>
          <ul>
            {done.slice(0, doneLimit).map(card)}
          </ul>
          {done.length > doneLimit && <ShowMore onClick={() => setDoneLimit((n) => n + PAGE_SIZE)} />}
        </section>
      )}
      {refusing && <ReasonSheet stop={refusing} onLogged={onLogged} onClose={() => setRefusing(null)} />}
    </div>
  );
}

const HEADING = "sticky top-[5.5rem] bg-gray-100 px-4 py-2 text-xl font-bold";

function ShowMore({ onClick }: { onClick: () => void }) {
  return (
    <div className="p-4">
      <button
        type="button"
        onClick={onClick}
        className="min-h-14 w-full rounded-xl border-2 border-teal-800 text-xl font-bold text-teal-800 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-teal-700"
      >
        {t("today.showMore")}
      </button>
    </div>
  );
}
