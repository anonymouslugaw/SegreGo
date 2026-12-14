import { manilaToday } from "../lib/dates";
import { crewApi } from "../lib/api";
import { readProfile } from "../lib/auth";
import type { ReasonCode, RouteStopRow } from "../lib/types";
import { db, type OutboxCheck, type RouteStop } from "./db";

// Sync engine: route cache (ARCHITECTURE.md §8.4) and check logging (§8.2). The sync run is added in E5.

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

// ---- Check outbox (ARCHITECTURE.md §8.2). E5 adds the real sync() run. ----

/** Asks the sync engine to run soon. A no-op until E5 adds the sync run. */
export function requestSync(): void {
  // Intentionally empty: E5 replaces this with the online-only, single-flight sync()
}

export type CheckResult = OutboxCheck["result"];

/**
 * Records one stop on this phone: the outbox row, the stop's localResult and a `queued`
 * Sync log entry, all in one transaction so a closed app never leaves them half-written.
 */
export async function logCheck(
  stop: Pick<RouteStop, "householdId" | "routeId">,
  result: CheckResult,
  reason: ReasonCode | null = null,
): Promise<OutboxCheck> {
  if ((result === "refused") !== (reason !== null)) {
    throw new Error(`logCheck: result ${result} needs ${result === "refused" ? "a" : "no"} reason`);
  }
  const profile = await readProfile();
  if (!profile) throw new Error("logCheck: no crew signed in on this phone");

  const now = Date.now();
  const check: OutboxCheck = {
    id: crypto.randomUUID(),
    householdId: stop.householdId,
    routeId: stop.routeId,
    crewId: profile.crewId,
    checkedAt: new Date(now).toISOString(),
    result,
    reason,
    hasPhoto: false,
    photoPath: null,
    status: "pending",
    attempts: 0,
    lastError: null,
    createdAt: now,
  };
  await db.transaction("rw", db.outbox, db.route, db.syncLog, async () => {
    await db.outbox.add(check);
    await db.route.update(stop.householdId, { localResult: result });
    await db.syncLog.add({
      at: now,
      type: "queued",
      checkId: check.id,
      message: reason ? `${result} ${reason}` : result,
    });
  });
  requestSync();
  return check;
}

/**
 * Undoes a check while it is still `pending` (ARCHITECTURE.md §8.2 step 4). A check that
 * synced, or whose sync failed and may have reached the server, stays. Its queued Sync log
 * entry goes too (team decision, E3 P3): the log shows only checks that really wait to send.
 * Returns false when the check could not be undone.
 */
export async function undoCheck(checkId: string): Promise<boolean> {
  return db.transaction("rw", db.outbox, db.route, db.syncLog, async () => {
    const check = await db.outbox.get(checkId);
    if (!check || check.status !== "pending") return false;
    await db.outbox.delete(checkId);
    await db.route.update(check.householdId, { localResult: null });
    await db.syncLog.filter((entry) => entry.checkId === checkId && entry.type === "queued").delete();
    return true;
  });
}
