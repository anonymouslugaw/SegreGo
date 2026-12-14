import { manilaToday } from "../lib/dates";
import { crewApi } from "../lib/api";
import type { RouteStopRow } from "../lib/types";
import { db, type RouteStop } from "./db";

// Route part of the sync engine (ARCHITECTURE.md §8.4). The check outbox is added in E5.

export type RouteDownload =
  | { state: "idle" }
  | { state: "loading" }
  | { state: "error"; error: unknown };

// A tiny store so screens can show download progress with useSyncExternalStore
let download: RouteDownload = { state: "idle" };
const listeners = new Set<() => void>();
let inFlight: Promise<void> | null = null;
let startupDone = false;

function setDownload(next: RouteDownload): void {
  download = next;
  for (const listener of listeners) listener();
}

export function subscribeRouteDownload(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getRouteDownload(): RouteDownload {
  return download;
}

export async function readRouteDate(): Promise<string | null> {
  const row = await db.meta.get("routeDate");
  return typeof row?.value === "string" ? row.value : null;
}

export async function readForceRoute(): Promise<boolean> {
  const row = await db.meta.get("forceRoute");
  return row?.value === true;
}

export function isRouteStale(routeDate: string | null, today: string = manilaToday()): boolean {
  return routeDate !== today;
}

function toStop(row: RouteStopRow, kept: Map<string, RouteStop["localResult"]>): RouteStop {
  return {
    householdId: row.household_id,
    routeId: row.route_id,
    seq: row.seq,
    label: row.label,
    addressHint: row.address_hint,
    purokName: row.purok_name,
    isRecheck: row.is_recheck,
    recheckReason: row.recheck_reason,
    // An unsynced local result beats the server's older view of the same day
    localResult: kept.get(row.household_id) ?? row.last_result,
  };
}

/** Downloads today's route and replaces the cache. Concurrent calls share one request. */
export function downloadRoute(): Promise<void> {
  if (!inFlight) {
    inFlight = runDownload().finally(() => {
      inFlight = null;
    });
  }
  return inFlight;
}

async function runDownload(): Promise<void> {
  setDownload({ state: "loading" });
  try {
    const today = manilaToday();
    const rows = await crewApi.getCrewRoute(today, await readForceRoute());
    await db.transaction("rw", db.route, db.meta, async () => {
      const kept = new Map<string, RouteStop["localResult"]>();
      if ((await readRouteDate()) === today) {
        await db.route.each((s) => {
          if (s.localResult) kept.set(s.householdId, s.localResult);
        });
      }
      await db.route.clear();
      await db.route.bulkPut(rows.map((r) => toStop(r, kept)));
      await db.meta.put({ key: "routeDate", value: today });
    });
    setDownload({ state: "idle" });
  } catch (error) {
    setDownload({ state: "error", error });
    // Crew errors stay in the Sync log (RULES.md §8.8)
    const detail = error instanceof Error ? error.message : String(error);
    await db.syncLog.add({ at: Date.now(), type: "error", message: `route: ${detail}` });
    throw error;
  }
}

/**
 * On app start (once per load) and whenever the cache is stale, download if online.
 * Errors are kept in the download store for the screen to show, not thrown.
 */
export async function refreshRouteIfNeeded(): Promise<void> {
  if (!navigator.onLine) return;
  const stale = isRouteStale(await readRouteDate());
  if (startupDone && !stale) return;
  startupDone = true;
  // The error is already in the download store, where the Today screen shows it
  await downloadRoute().catch(() => undefined);
}

/** The hidden demo toggle (long-press the date): flips force mode and downloads again. */
export async function toggleForceRoute(): Promise<void> {
  await db.meta.put({ key: "forceRoute", value: !(await readForceRoute()) });
  // As above: a failure is shown from the download store
  if (navigator.onLine) await downloadRoute().catch(() => undefined);
}

/** Called on logout so the next sign-in counts as a fresh start. */
export function resetRouteState(): void {
  startupDone = false;
  setDownload({ state: "idle" });
}
