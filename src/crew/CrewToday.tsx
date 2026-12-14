import { useEffect, useRef, useSyncExternalStore } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Check, LoaderCircle, LogOut, X } from "lucide-react";
import { APP_NAME } from "../config";
import { isApiError } from "../lib/api";
import { logoutCrew, useProfile, useUnsyncedCount } from "../lib/auth";
import { formatManila, manilaToday } from "../lib/dates";
import { db, type RouteStop } from "./db";
import { t } from "./strings";
import {
  getRouteDownload,
  isRouteStale,
  readForceRoute,
  readRouteDate,
  refreshRouteIfNeeded,
  subscribeRouteDownload,
  toggleForceRoute,
} from "./sync";

// Today screen (ARCHITECTURE.md §8.5). E2 builds the header and the cached route grouped by
// purok; E3 adds StopCard, the Nakolekta/Hindi buttons and swipes to this file.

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
  const unsynced = useUnsyncedCount() ?? 0;
  const download = useSyncExternalStore(subscribeRouteDownload, getRouteDownload);
  const pressTimer = useRef<number | null>(null);
  const today = manilaToday();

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
            {unsynced > 0 && <p className="mt-1 text-right font-semibold">{t("today.pending", { n: unsynced })}</p>}
          </div>
        </div>
      </header>

      <RouteBody stops={stops} routeDate={routeDate} today={today} download={download} />
    </main>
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

  return (
    <div>
      {groupByPurok(stops).map((group) => (
        <section key={group.purokName} aria-labelledby={`purok-${group.purokName}`}>
          <h2
            id={`purok-${group.purokName}`}
            className="sticky top-[5.5rem] bg-gray-100 px-4 py-2 text-xl font-bold"
          >
            {t("today.purok", { name: group.purokName })} · {group.stops.length}
          </h2>
          <ul>
            {group.stops.map((stop) => (
              <StopRow key={stop.householdId} stop={stop} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function StopRow({ stop }: { stop: RouteStop }) {
  return (
    <li className="flex min-h-14 items-center justify-between gap-3 border-b border-gray-200 px-4 py-2">
      <div>
        <p className="text-xl font-semibold">{stop.label}</p>
        {stop.addressHint && <p className="text-gray-700">{stop.addressHint}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {stop.isRecheck && (
          <span className="rounded-md bg-amber-600 px-2 py-1 font-bold text-white">{t("today.recheck")}</span>
        )}
        {stop.localResult === "collected" && (
          <span className="flex items-center gap-1 font-semibold text-green-800">
            <Check aria-hidden="true" size={22} />
            {t("today.collected")}
          </span>
        )}
        {stop.localResult === "refused" && (
          <span className="flex items-center gap-1 font-semibold text-red-700">
            <X aria-hidden="true" size={22} />
            {t("today.refused")}
          </span>
        )}
      </div>
    </li>
  );
}
