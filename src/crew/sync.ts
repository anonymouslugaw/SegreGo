import { manilaToday } from "../lib/dates";
import { crewApi, isApiError, photoPath, type ApiErrorKind } from "../lib/api";
import { readProfile } from "../lib/auth";
import type { CheckInsert, ReasonCode, RouteStopRow } from "../lib/types";
import { db, type OutboxCheck, type RouteStop } from "./db";
import { t } from "./strings";

// Sync engine: route cache (ARCHITECTURE.md §8.4), check logging (§8.2) and the sync run (§8.3).

export type RouteDownload =
  | { state: "idle" }
  | { state: "loading" }
  | { state: "error"; error: unknown };

// A tiny store so screens can show download progress with useSyncExternalStore
let download: RouteDownload = { state: "idle" };
const listeners = new Set<() => void>();
let inFlight: Promise<void> | null = null;
let startupDone = false;
// Set while logout waits for running work: nothing new may start and write after the wipe
let paused = false;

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
    if (paused) return Promise.resolve();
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
    await db.syncLog.add({ at: Date.now(), type: "error", message: `route: ${detail}`, ...errorKind(error) });
    throw error;
  }
}

/**
 * On app start (once per load) and whenever the cache is stale, download if online.
 * Errors are kept in the download store for the screen to show, not thrown.
 */
export async function refreshRouteIfNeeded(): Promise<void> {
  if (!navigator.onLine || paused) return;
  // Signed out (just after a logout wipe): a download would only fail and log an error
  if (!(await readProfile())) return;
  const stale = isRouteStale(await readRouteDate());
  if (startupDone && !stale) return;
  startupDone = true;
  // The error is already in the download store, where the Today screen shows it
  await downloadRoute().catch(() => undefined);
}

/** The hidden demo toggle (long-press the date): flips force mode and downloads again. */
export async function toggleForceRoute(): Promise<void> {
  if (paused) return;
  await db.meta.put({ key: "forceRoute", value: !(await readForceRoute()) });
  // As above: a failure is shown from the download store
  if (navigator.onLine) await downloadRoute().catch(() => undefined);
}

/** Called on logout so the next sign-in counts as a fresh start. */
export function resetRouteState(): void {
  startupDone = false;
  setDownload({ state: "idle" });
}

// ---- Sync run (ARCHITECTURE.md §8.3) ----

const BATCH_SIZE = 50;
const INTERVAL_MS = 30_000;
const BACKOFF_MS = [5_000, 10_000, 20_000, 40_000, 60_000];

/** What the badge shows (P3). failures counts failed runs in a row; 0 after a success. */
export interface SyncStatus {
  running: boolean;
  failures: number;
  lastError: string | null;
  /** Kind of the last failure, so the badge can pick plain Filipino words */
  errorKind: ApiErrorKind | null;
  needsLogin: boolean;
}

let status: SyncStatus = { running: false, failures: 0, lastError: null, errorKind: null, needsLogin: false };
const statusListeners = new Set<() => void>();
let retryTimer: ReturnType<typeof setTimeout> | null = null;
// Automatic runs wait until this time after a failure; the I-sync ngayon button does not
let backoffUntil = 0;

function setStatus(next: Partial<SyncStatus>): void {
  status = { ...status, ...next };
  for (const listener of statusListeners) listener();
}

export function subscribeSyncStatus(listener: () => void): () => void {
  statusListeners.add(listener);
  return () => statusListeners.delete(listener);
}

export function getSyncStatus(): SyncStatus {
  return status;
}

/** 5 s, 10 s, 20 s, 40 s, then 60 s for every later failure in a row. */
export function backoffDelay(failures: number): number {
  return BACKOFF_MS[Math.min(failures, BACKOFF_MS.length) - 1] ?? 0;
}

function clearRetry(): void {
  if (retryTimer !== null) clearTimeout(retryTimer);
  retryTimer = null;
}

// In-memory lock: a second sync() while one runs gets the same run, never a parallel push
let syncInFlight: Promise<void> | null = null;
// Checks the current run is pushing: still "pending" locally, but maybe already on the server
const pushing = new Set<string>();

export function toCheckInsert(check: OutboxCheck, deviceId: string): CheckInsert {
  return {
    id: check.id,
    household_id: check.householdId,
    crew_id: check.crewId,
    route_id: check.routeId,
    checked_at: check.checkedAt,
    result: check.result,
    reason: check.reason,
    photo_path: check.photoPath,
    device_id: deviceId,
  };
}

/** Pushes up to 50 waiting checks. Only one run at a time; does nothing offline. */
export function sync(): Promise<void> {
  if (!syncInFlight) {
    if (paused) return Promise.resolve();
    setStatus({ running: true });
    // Pruned after every run, failed ones too: a failing run is what adds error entries
    syncInFlight = runSync().finally(pruneSyncLog).finally(() => {
      syncInFlight = null;
      setStatus({ running: false });
    });
  }
  return syncInFlight;
}

/** The Sync log keeps this many entries (E6), so the table and its screen stay small on cheap phones. */
export const SYNC_LOG_KEEP = 200;

/** Deletes all but the newest SYNC_LOG_KEEP Sync log entries (primary key order = write order). */
export async function pruneSyncLog(): Promise<void> {
  const old = await db.syncLog.reverse().offset(SYNC_LOG_KEEP).primaryKeys();
  if (old.length > 0) await db.syncLog.bulkDelete(old);
}

async function runSync(): Promise<void> {
  if (!navigator.onLine || status.needsLogin) return;
  const profile = await readProfile();
  if (!profile) return;

  // Read and mark in one transaction, so undoCheck (also a transaction) sees either the
  // row before this run took it or the mark, never a row that is being pushed unmarked
  const batch = await db.transaction("rw", db.outbox, async () => {
    // Oldest first; "error" rows are retried with the pending ones
    const rows = await db.outbox.where("status").anyOf("pending", "error").sortBy("createdAt");
    const taken = rows.slice(0, BATCH_SIZE);
    for (const check of taken) pushing.add(check.id);
    return taken;
  });
  if (batch.length > 0) {
    try {
      // Photos first, so a row that has one goes up with its photo_path in the insert
      for (const check of batch) {
        if (check.hasPhoto && check.photoPath === null) check.photoPath = await uploadPhoto(check);
      }
      await pushBatch(batch, profile.deviceId);
    } finally {
      // Only after the status is written: until then the row still reads "pending"
      pushing.clear();
    }
    await logReceipts(batch);
  }
  await attachLatePhotos();
  await db.transaction("rw", db.outbox, db.photos, async () => {
    const done = await db.outbox.where("status").equals("synced").filter((c) => c.photoPath !== null).primaryKeys();
    await db.photos.bulkDelete(done);
  });
  // Every successful run, even with nothing to push: a SALAMAT arrives without any crew action
  await refreshThanks();
  await refreshRouteIfNeeded();
}

const THANKS_DAYS = 7; // PRD BR-30: "ngayong linggo" is the last 7 days

/** The cached SALAMAT count (E8), or null before the first refresh on this phone. */
export async function readThanks(): Promise<number | null> {
  const row = await db.meta.get("thanks");
  return typeof row?.value === "number" ? row.value : null;
}

/** Caches get_crew_thanks for offline display. A failure keeps the old count and is only logged. */
async function refreshThanks(): Promise<void> {
  try {
    const count = await crewApi.getCrewThanks(THANKS_DAYS);
    await db.meta.put({ key: "thanks", value: count });
  } catch (error) {
    await db.syncLog.add({ at: Date.now(), type: "error", message: `thanks: ${errorDetail(error)}`, ...errorKind(error) });
  }
}

/** The kind for an error log entry, so the Sync log can word it in Filipino (E6 P1). */
function errorKind(error: unknown): { kind?: ApiErrorKind } {
  return isApiError(error) ? { kind: error.kind } : {};
}

function errorDetail(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Uploads a check's photo and returns its path, or null to try again next run. A photo
 * never holds up its check (§8.3): failures are logged and the row goes up without it.
 */
async function uploadPhoto(check: OutboxCheck): Promise<string | null> {
  const stored = await db.photos.get(check.id);
  if (!stored) return null;
  const path = photoPath(check.crewId, check.id);
  try {
    await crewApi.uploadPhoto(path, stored.blob);
  } catch (error) {
    // An earlier try already uploaded it: the same path is fine
    if (!isApiError(error, "already_exists")) {
      await db.syncLog.add({ at: Date.now(), type: "error", checkId: check.id, message: `photo: ${errorDetail(error)}`, ...errorKind(error) });
      return null;
    }
  }
  await db.outbox.update(check.id, { photoPath: path });
  await db.syncLog.add({ at: Date.now(), type: "photo", checkId: check.id, message: path });
  return path;
}

/** Checks that synced before their photo went up get it through set_check_photo. */
async function attachLatePhotos(): Promise<void> {
  const late = await db.outbox
    .where("status")
    .equals("synced")
    .filter((c) => c.hasPhoto && c.photoPath === null)
    .limit(BATCH_SIZE)
    .toArray();
  for (const check of late) {
    const stored = await db.photos.get(check.id);
    if (!stored) continue;
    const path = photoPath(check.crewId, check.id);
    try {
      try {
        await crewApi.uploadPhoto(path, stored.blob);
      } catch (error) {
        if (!isApiError(error, "already_exists")) throw error;
      }
      await crewApi.setCheckPhoto(check.id, path);
    } catch (error) {
      // Logged; the photo is tried again on the next run
      await db.syncLog.add({ at: Date.now(), type: "error", checkId: check.id, message: `photo: ${errorDetail(error)}`, ...errorKind(error) });
      continue;
    }
    await db.outbox.update(check.id, { photoPath: path });
    await db.syncLog.add({ at: Date.now(), type: "photo", checkId: check.id, message: path });
  }
}

/** Server receipts into the Sync log; only checks with an SMS get one (team decision, E5 P3). */
async function logReceipts(batch: OutboxCheck[]): Promise<void> {
  try {
    const receipts = await crewApi.getSyncReceipts(batch.map((c) => c.id));
    const reasons = new Map(batch.map((c) => [c.id, c.reason ?? c.result]));
    const now = Date.now();
    await db.syncLog.bulkAdd(
      receipts
        .filter((r) => r.sms_status !== null)
        .map((r) => ({
          at: now,
          type: "receipt" as const,
          checkId: r.check_id,
          message: t("sync.receipt", { reason: reasons.get(r.check_id) ?? "" }),
        })),
    );
  } catch (error) {
    // The checks are already on the server; a missing receipt is only logged
    await db.syncLog.add({ at: Date.now(), type: "error", message: `receipts: ${errorDetail(error)}`, ...errorKind(error) });
  }
}

async function pushBatch(batch: OutboxCheck[], deviceId: string): Promise<void> {
  try {
    await crewApi.pushChecks(batch.map((check) => toCheckInsert(check, deviceId)));
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    if (isApiError(error, "session_expired")) {
      // Nothing reached the server: rows stay as they were, and sync waits for a new login
      clearRetry();
      setStatus({ needsLogin: true, lastError: detail, errorKind: "session_expired" });
      await db.syncLog.add({ at: Date.now(), type: "error", message: `${t("auth.relogin")}: ${detail}`, kind: "session_expired" });
      throw error;
    }
    const failures = status.failures + 1;
    const delay = backoffDelay(failures);
    backoffUntil = Date.now() + delay;
    setStatus({ failures, lastError: detail, errorKind: isApiError(error) ? error.kind : null });
    clearRetry();
    retryTimer = setTimeout(() => {
      retryTimer = null;
      requestSync();
    }, delay);
    await db.transaction("rw", db.outbox, db.syncLog, async () => {
      for (const check of batch) {
        await db.outbox.update(check.id, { status: "error", attempts: check.attempts + 1, lastError: detail });
      }
      await db.syncLog.add({ at: Date.now(), type: "error", message: `sync: ${detail}`, ...errorKind(error) });
    });
    throw error;
  }

  const now = Date.now();
  await db.transaction("rw", db.outbox, db.syncLog, async () => {
    for (const check of batch) {
      await db.outbox.update(check.id, { status: "synced", lastError: null });
      await db.syncLog.add({ at: now, type: "synced", checkId: check.id, message: check.reason ?? check.result });
    }
  });
  backoffUntil = 0;
  clearRetry();
  setStatus({ failures: 0, lastError: null, errorKind: null });
  // More than one batch waiting: keep going instead of waiting for the next tick
  if (batch.length === BATCH_SIZE) requestSync();
}

/**
 * Automatic trigger (log, start, online, 30 s, retry timer). Waits out the backoff and an
 * expired session. Failures are already in the Sync log and the status, so none is thrown.
 */
export function requestSync(): void {
  if (!navigator.onLine || paused || status.needsLogin || Date.now() < backoffUntil) return;
  // runSync logged the error, set the status and scheduled the retry
  void sync().catch(() => undefined);
}

/** The I-sync ngayon button: runs now, even during a backoff. */
export function syncNow(): Promise<void> {
  backoffUntil = 0;
  clearRetry();
  return sync();
}

/** Triggers of ARCHITECTURE.md §8.3: now (app start), the online event and every 30 s. Returns a stop function. */
export function startSyncLoop(): () => void {
  requestSync();
  const onOnline = () => requestSync();
  window.addEventListener("online", onOnline);
  const timer = setInterval(requestSync, INTERVAL_MS);
  return () => {
    window.removeEventListener("online", onOnline);
    clearInterval(timer);
  };
}

/** After a new login: the session is fresh, so sync resumes at once. */
export function resumeSyncAfterLogin(): void {
  backoffUntil = 0;
  clearRetry();
  setStatus({ needsLogin: false, failures: 0, lastError: null, errorKind: null });
  requestSync();
}

/**
 * Before the logout wipe: no new sync run or route download may start, and the ones already
 * running finish first, so nothing writes to the database after it is cleared.
 */
export async function stopSyncWork(): Promise<void> {
  paused = true;
  clearRetry();
  // A finishing run may have started a download (or the other way round), so wait for both
  while (syncInFlight || inFlight) {
    // Their failures are already in the Sync log and the status
    await Promise.allSettled([syncInFlight, inFlight]);
  }
}

/** When logout doesn't go ahead: sync carries on as before. */
export function resumeSyncWork(): void {
  paused = false;
  requestSync();
}

/** Called on logout and in tests: forget timers, backoff and status. */
export function resetSyncState(): void {
  paused = false;
  backoffUntil = 0;
  clearRetry();
  setStatus({ running: false, failures: 0, lastError: null, errorKind: null, needsLogin: false });
}

export type CheckResult = OutboxCheck["result"];

/**
 * Records one stop on this phone: the outbox row, the stop's localResult and a `queued`
 * Sync log entry, plus a refusal's photo (E7), all in one transaction: a closed app never
 * leaves them half-written, and a sync never sends the row before its photo is stored.
 */
export async function logCheck(
  stop: Pick<RouteStop, "householdId" | "routeId">,
  result: CheckResult,
  reason: ReasonCode | null = null,
  photo: Blob | null = null,
): Promise<OutboxCheck> {
  if ((result === "refused") !== (reason !== null)) {
    throw new Error(`logCheck: result ${result} needs ${result === "refused" ? "a" : "no"} reason`);
  }
  if (photo && result !== "refused") throw new Error("logCheck: only a refusal can have a photo");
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
    hasPhoto: photo !== null,
    photoPath: null,
    status: "pending",
    attempts: 0,
    lastError: null,
    createdAt: now,
  };
  await db.transaction("rw", db.outbox, db.route, db.syncLog, db.photos, async () => {
    await db.outbox.add(check);
    if (photo) await db.photos.add({ checkId: check.id, blob: photo });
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
  return db.transaction("rw", db.outbox, db.route, db.syncLog, db.photos, async () => {
    const check = await db.outbox.get(checkId);
    if (!check || check.status !== "pending" || pushing.has(checkId)) return false;
    await db.outbox.delete(checkId);
    await db.photos.delete(checkId);
    await db.route.update(check.householdId, { localResult: null });
    await db.syncLog.filter((entry) => entry.checkId === checkId && entry.type === "queued").delete();
    return true;
  });
}
