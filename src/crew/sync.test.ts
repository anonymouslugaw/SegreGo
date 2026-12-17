import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { act, cleanup, render, screen } from "@testing-library/react";
import { db, type PhotoBlob, type RouteStop } from "./db";
import { ApiError } from "../lib/api";
import { crewMock } from "../lib/api/crewMock";
import { manilaToday } from "../lib/dates";
import { logoutCrew } from "../lib/auth";
import SyncBadge from "./SyncBadge";
import {
  backoffDelay,
  downloadRoute,
  getSyncStatus,
  logCheck,
  pruneSyncLog,
  readThanks,
  requestSync,
  resetSyncState,
  resumeSyncAfterLogin,
  startSyncLoop,
  sync,
  SYNC_LOG_KEEP,
  syncNow,
  undoCheck,
} from "./sync";

// Sync talks to the in-memory mock, never to a real backend (ARCHITECTURE.md §15)
vi.mock("../lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/api")>()),
  crewApi: (await import("../lib/api/crewMock")).crewMock,
}));

const STOP: RouteStop = {
  householdId: "hh-1",
  routeId: "route-1",
  seq: 1,
  label: "Bahay 1",
  addressHint: null,
  purokName: "1",
  isRecheck: false,
  recheckReason: null,
  localResult: null,
};

async function signIn() {
  await db.meta.bulkPut([
    { key: "crewId", value: "crew-1" },
    { key: "crewCode", value: "TRUCK1" },
    { key: "deviceId", value: "device-1" },
  ]);
}

beforeEach(async () => {
  // Offline, so logging a check starts no sync and the check stays pending (E5)
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  await Promise.all(db.tables.map((table) => table.clear()));
  await db.route.put(STOP);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetSyncState();
});

describe("logCheck", () => {
  it("writes a pending outbox row, the stop's result and a queued log entry", async () => {
    await signIn();
    const check = await logCheck(STOP, "collected");

    const row = await db.outbox.get(check.id);
    expect(row).toMatchObject({
      householdId: "hh-1",
      routeId: "route-1",
      crewId: "crew-1",
      result: "collected",
      reason: null,
      status: "pending",
      attempts: 0,
    });
    expect((await db.route.get("hh-1"))?.localResult).toBe("collected");
    const log = await db.syncLog.toArray();
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ type: "queued", checkId: check.id });
  });

  it("gives every check its own id", async () => {
    await signIn();
    const a = await logCheck(STOP, "collected");
    const b = await logCheck(STOP, "refused", "HALO");
    expect(a.id).not.toBe(b.id);
    expect(await db.outbox.count()).toBe(2);
  });

  it("refuses a refusal without a reason and a collection with one", async () => {
    await signIn();
    await expect(logCheck(STOP, "refused")).rejects.toThrow();
    await expect(logCheck(STOP, "collected", "HALO")).rejects.toThrow();
    expect(await db.outbox.count()).toBe(0);
  });

  it("stores a refusal's photo with the row, and refuses a photo on a collection", async () => {
    await signIn();
    const blob = new Blob(["jpeg"], { type: "image/jpeg" });
    const check = await logCheck(STOP, "refused", "HALO", blob);
    expect(await db.outbox.get(check.id)).toMatchObject({ hasPhoto: true, photoPath: null });
    expect(await db.photos.get(check.id)).toBeDefined();

    await expect(logCheck(STOP, "collected", null, blob)).rejects.toThrow(/only a refusal/);
    expect(await db.outbox.count()).toBe(1);
  });

  it("writes nothing when no crew is signed in", async () => {
    await expect(logCheck(STOP, "collected")).rejects.toThrow(/no crew/);
    expect(await db.outbox.count()).toBe(0);
    expect((await db.route.get("hh-1"))?.localResult).toBeNull();
  });
});

describe("undoCheck", () => {
  it("removes a pending check, its result and its queued log entry", async () => {
    await signIn();
    const check = await logCheck(STOP, "collected");
    expect(await undoCheck(check.id)).toBe(true);
    expect(await db.outbox.count()).toBe(0);
    expect((await db.route.get("hh-1"))?.localResult).toBeNull();
    expect(await db.syncLog.count()).toBe(0);
  });

  it("keeps a check that has synced or whose sync failed", async () => {
    await signIn();
    for (const status of ["synced", "error"] as const) {
      const check = await logCheck(STOP, "collected");
      await db.outbox.update(check.id, { status });
      expect(await undoCheck(check.id)).toBe(false);
      expect(await db.outbox.get(check.id)).toBeDefined();
    }
    expect((await db.route.get("hh-1"))?.localResult).toBe("collected");
  });

  it("removes the photo of an undone refusal", async () => {
    await signIn();
    const check = await logCheck(STOP, "refused", "HALO", new Blob(["jpeg"], { type: "image/jpeg" }));
    expect(await undoCheck(check.id)).toBe(true);
    expect(await db.photos.count()).toBe(0);
  });

  it("returns false for an unknown check", async () => {
    expect(await undoCheck("missing")).toBe(false);
  });
});

describe("sync", () => {
  async function signInMock(): Promise<RouteStop[]> {
    crewMock.reset();
    const { crewId, crewCode } = await crewMock.signIn("TRUCK1", "000000");
    await db.meta.bulkPut([
      { key: "crewId", value: crewId },
      { key: "crewCode", value: crewCode },
      { key: "deviceId", value: "device-1" },
    ]);
    const rows = await crewMock.getCrewRoute(manilaToday(), true);
    return rows.slice(0, 60).map((r, i) => ({
      ...STOP,
      householdId: r.household_id,
      routeId: r.route_id,
      seq: i + 1,
    }));
  }

  function goOnline() {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  }

  it("sends pending checks once and marks them synced", async () => {
    const stops = await signInMock();
    const a = await logCheck(stops[0]!, "collected");
    const b = await logCheck(stops[1]!, "refused", "HALO");
    goOnline();

    await sync();
    await sync();

    expect(crewMock.storedChecks().map((c) => c.id).sort()).toEqual([a.id, b.id].sort());
    expect((await db.outbox.toArray()).every((c) => c.status === "synced")).toBe(true);
    expect(await db.syncLog.where("type").equals("synced").count()).toBe(2);
  });

  it("sends at most 50 checks per run, oldest first", async () => {
    const stops = await signInMock();
    for (const stop of stops) await logCheck(stop, "collected");
    goOnline();

    await sync();
    expect(crewMock.storedChecks()).toHaveLength(50);
    expect(await db.outbox.where("status").equals("pending").count()).toBe(10);
    await sync();
    expect(crewMock.storedChecks()).toHaveLength(60);
  });

  it("marks the batch as error on a network failure and sends it on the next run", async () => {
    const stops = await signInMock();
    const check = await logCheck(stops[0]!, "collected");
    goOnline();
    crewMock.failNext(1);

    await expect(sync()).rejects.toThrow();
    expect(await db.outbox.get(check.id)).toMatchObject({ status: "error", attempts: 1 });
    expect(await db.syncLog.where("type").equals("error").count()).toBe(1);

    await sync();
    expect(await db.outbox.get(check.id)).toMatchObject({ status: "synced", lastError: null });
    expect(crewMock.storedChecks()).toHaveLength(1);
  });

  it("runs once at a time: a second call while one runs shares it", async () => {
    const stops = await signInMock();
    await logCheck(stops[0]!, "collected");
    goOnline();

    expect(sync()).toBe(sync());
    await sync();
  });

  it("does nothing offline", async () => {
    const stops = await signInMock();
    await logCheck(stops[0]!, "collected");

    await sync();
    expect(crewMock.storedChecks()).toHaveLength(0);
    expect(await db.outbox.where("status").equals("pending").count()).toBe(1);
  });

  it("refuses to undo a check while it is being pushed", async () => {
    const stops = await signInMock();
    const check = await logCheck(stops[0]!, "collected");
    goOnline();

    // Hold the push open: the server may already have the row while it still reads pending
    const push = crewMock.pushChecks.bind(crewMock);
    let release = () => {};
    const pushStarted = new Promise<void>((started) => {
      vi.spyOn(crewMock, "pushChecks").mockImplementation(async (rows) => {
        started();
        await new Promise<void>((r) => (release = r));
        return push(rows);
      });
    });

    const run = sync();
    await pushStarted;
    expect(await undoCheck(check.id)).toBe(false);
    release();
    await run;
    expect(crewMock.storedChecks()).toHaveLength(1);
    expect(await db.outbox.get(check.id)).toMatchObject({ status: "synced" });
  });

  it("a duplicate push is harmless: the server keeps one row and one SMS", async () => {
    const stops = await signInMock();
    const refused = await logCheck(stops[0]!, "refused", "HALO");
    goOnline();
    // The server stores the batch but its answer is lost, so the phone sends it again
    const push = crewMock.pushChecks.bind(crewMock);
    vi.spyOn(crewMock, "pushChecks").mockImplementationOnce(async (rows) => {
      await push(rows);
      throw new ApiError("network", "answer lost");
    });

    await expect(sync()).rejects.toThrow();
    expect(await db.outbox.get(refused.id)).toMatchObject({ status: "error" });
    // The crew presses I-sync ngayon three times in a row
    await syncNow();
    await syncNow();
    await syncNow();

    expect(crewMock.storedChecks()).toHaveLength(1);
    const receipts = await crewMock.getSyncReceipts([refused.id]);
    expect(receipts).toHaveLength(1);
    expect(receipts[0]?.oops_id).not.toBeNull();
    expect(await db.outbox.get(refused.id)).toMatchObject({ status: "synced" });
  });

  it("closing the app mid-sync loses nothing", async () => {
    const stops = await signInMock();
    for (const stop of stops.slice(0, 3)) await logCheck(stop, "collected");
    goOnline();

    // The push never answers while the app is open: it is closed while waiting
    let closeApp = () => {};
    const pushStarted = new Promise<void>((started) => {
      vi.spyOn(crewMock, "pushChecks").mockImplementation(() => {
        started();
        return new Promise<void>((_, reject) => {
          closeApp = () => reject(new ApiError("network", "app closed"));
        });
      });
    });
    const oldRun = sync();
    await pushStarted;

    // Reopen: fresh sync and db modules, same IndexedDB. The mocked api stays cached, so
    // crewMock plays a server that outlives the app
    vi.restoreAllMocks();
    goOnline();
    vi.resetModules();
    const reopened = await import("./sync");
    const { db: reopenedDb } = await import("./db");
    try {
      expect(await reopenedDb.outbox.where("status").equals("pending").count()).toBe(3);
      await reopened.sync();
      expect(crewMock.storedChecks()).toHaveLength(3);
      expect(await reopenedDb.outbox.where("status").equals("synced").count()).toBe(3);
    } finally {
      // Settle the old module's run so its lock doesn't hang the tests after this one
      closeApp();
      await oldRun.catch(() => undefined);
      reopened.resetSyncState();
      reopenedDb.close();
    }
  });
});

describe("when to sync", () => {
  async function signInMock(): Promise<RouteStop> {
    crewMock.reset();
    const { crewId, crewCode } = await crewMock.signIn("TRUCK1", "000000");
    await db.meta.bulkPut([
      { key: "crewId", value: crewId },
      { key: "crewCode", value: crewCode },
      { key: "deviceId", value: "device-1" },
    ]);
    const [row] = await crewMock.getCrewRoute(manilaToday(), true);
    if (!row) throw new Error("mock route is empty");
    return { ...STOP, householdId: row.household_id, routeId: row.route_id };
  }

  function goOnline() {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  }

  it("back online, waiting checks go up at once without a tap", async () => {
    const stop = await signInMock();
    const check = await logCheck(stop, "collected");
    const stopLoop = startSyncLoop();
    try {
      goOnline();
      window.dispatchEvent(new Event("online"));
      await vi.waitFor(async () => expect((await db.outbox.get(check.id))?.status).toBe("synced"));
    } finally {
      stopLoop();
    }
  });

  it("the 30 s tick sends waiting checks even if the online event was missed", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"], shouldAdvanceTime: true });
    const stop = await signInMock();
    const check = await logCheck(stop, "collected");
    const stopLoop = startSyncLoop();
    try {
      goOnline();
      await vi.advanceTimersByTimeAsync(30_000);
      await vi.waitFor(async () => expect((await db.outbox.get(check.id))?.status).toBe("synced"));
    } finally {
      stopLoop();
    }
  });

  it("backs off 5, 10, 20, 40 s, then 60 s", () => {
    expect([1, 2, 3, 4, 5, 9].map(backoffDelay)).toEqual([5_000, 10_000, 20_000, 40_000, 60_000, 60_000]);
  });

  it("recovers by itself after failNext(3)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], shouldAdvanceTime: true });
    const stop = await signInMock();
    const check = await logCheck(stop, "collected");
    crewMock.failNext(3);
    goOnline();

    requestSync();
    await vi.waitFor(() => expect(getSyncStatus().failures).toBe(1));
    // Inside the backoff, automatic triggers wait
    requestSync();
    expect(getSyncStatus().running).toBe(false);

    await vi.advanceTimersByTimeAsync(5_000);
    await vi.waitFor(() => expect(getSyncStatus().failures).toBe(2));
    await vi.advanceTimersByTimeAsync(10_000);
    await vi.waitFor(() => expect(getSyncStatus().failures).toBe(3));
    await vi.advanceTimersByTimeAsync(20_000);

    await vi.waitFor(async () => expect((await db.outbox.get(check.id))?.status).toBe("synced"));
    expect(getSyncStatus()).toMatchObject({ failures: 0, lastError: null });
    expect(crewMock.storedChecks()).toHaveLength(1);
  });

  it("I-sync ngayon runs at once, even during a backoff", async () => {
    const stop = await signInMock();
    const check = await logCheck(stop, "collected");
    crewMock.failNext(1);
    goOnline();

    await expect(sync()).rejects.toThrow();
    await syncNow();
    expect((await db.outbox.get(check.id))?.status).toBe("synced");
  });

  it("stops on an expired session and resumes after a new login", async () => {
    const stop = await signInMock();
    const check = await logCheck(stop, "refused", "HALO");
    await crewMock.signOut();
    goOnline();

    await expect(sync()).rejects.toThrow();
    expect(getSyncStatus().needsLogin).toBe(true);
    // Nothing reached the server, so the row is still just waiting
    expect(await db.outbox.get(check.id)).toMatchObject({ status: "pending", attempts: 0 });
    expect((await db.syncLog.where("type").equals("error").first())?.message).toMatch(/^Mag-login ulit/);

    await crewMock.signIn("TRUCK1", "000000");
    resumeSyncAfterLogin();
    await vi.waitFor(async () => expect((await db.outbox.get(check.id))?.status).toBe("synced"));
    expect(getSyncStatus().needsLogin).toBe(false);
  });
});

describe("receipts and photos", () => {
  async function signInMock(): Promise<RouteStop[]> {
    crewMock.reset();
    const { crewId, crewCode } = await crewMock.signIn("TRUCK1", "000000");
    await db.meta.bulkPut([
      { key: "crewId", value: crewId },
      { key: "crewCode", value: crewCode },
      { key: "deviceId", value: "device-1" },
      // Today's route is cached, so sync doesn't download it again
      { key: "routeDate", value: manilaToday() },
    ]);
    const rows = await crewMock.getCrewRoute(manilaToday(), true);
    return rows.slice(0, 2).map((r) => ({ ...STOP, householdId: r.household_id, routeId: r.route_id }));
  }

  async function addPhoto(checkId: string) {
    await db.outbox.update(checkId, { hasPhoto: true });
    const blob = new Blob(["jpeg"], { type: "image/jpeg" });
    await db.photos.put({ checkId, blob });
    // fake-indexeddb drops a Blob's type when it stores it (browsers keep it), so hand back the original
    const get = (key: string) => db.table<PhotoBlob, string>("photos").get(key);
    const withType = async (key: unknown) => {
      const row = await get(String(key));
      return row && key === checkId ? { checkId, blob } : row;
    };
    vi.spyOn(db.photos, "get").mockImplementation(withType as unknown as typeof db.photos.get);
  }

  it("logs a receipt only for checks with an SMS", async () => {
    const [a, b] = await signInMock();
    await logCheck(a!, "collected");
    const refused = await logCheck(b!, "refused", "HALO");
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);

    await sync();
    const receipts = await db.syncLog.where("type").equals("receipt").toArray();
    expect(receipts).toHaveLength(1);
    expect(receipts[0]).toMatchObject({
      checkId: refused.id,
      message: "Naka-sync • HALO • SMS naka-queue (isang beses lang)",
    });
  });

  it("uploads the photo before the row, so the insert carries its path", async () => {
    const [a] = await signInMock();
    const check = await logCheck(a!, "refused", "HALO");
    await addPhoto(check.id);
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);

    await sync();
    const path = `${check.crewId}/${check.id}.jpg`;
    expect(crewMock.storedChecks()[0]?.photo_path).toBe(path);
    expect(await db.outbox.get(check.id)).toMatchObject({ status: "synced", photoPath: path });
    expect(await db.photos.count()).toBe(0);
  });

  it("a photo whose upload failed is attached after the row with setCheckPhoto", async () => {
    const [a] = await signInMock();
    const check = await logCheck(a!, "refused", "HALO");
    await addPhoto(check.id);
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const setCheckPhoto = vi.spyOn(crewMock, "setCheckPhoto");
    crewMock.failNext(1); // only the first upload fails; the row still goes up without it

    await sync();

    const path = `${check.crewId}/${check.id}.jpg`;
    expect(setCheckPhoto).toHaveBeenCalledWith(check.id, path);
    expect(await db.outbox.get(check.id)).toMatchObject({ status: "synced", photoPath: path });
    expect(crewMock.storedChecks()[0]?.photo_path).toBe(path);
    expect(await db.photos.count()).toBe(0);
  });
});

describe("SALAMAT count (E8)", () => {
  async function signInMock() {
    crewMock.reset();
    const { crewId, crewCode } = await crewMock.signIn("TRUCK1", "000000");
    await db.meta.bulkPut([
      { key: "crewId", value: crewId },
      { key: "crewCode", value: crewCode },
      { key: "deviceId", value: "device-1" },
      { key: "routeDate", value: manilaToday() },
    ]);
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  }

  it("caches the count after a sync, even with nothing to push", async () => {
    await signInMock();
    crewMock.setThanks(2);
    await sync();
    expect(await readThanks()).toBe(2);

    crewMock.setThanks(0);
    await sync();
    expect(await readThanks()).toBe(0);
  });

  it("asks for the last 7 days", async () => {
    await signInMock();
    const spy = vi.spyOn(crewMock, "getCrewThanks");
    await sync();
    expect(spy).toHaveBeenCalledWith(7);
  });

  it("a failed refresh keeps the old count, logs it and leaves the sync status alone", async () => {
    await signInMock();
    crewMock.setThanks(2);
    await sync();
    vi.spyOn(crewMock, "getCrewThanks").mockRejectedValueOnce(new ApiError("network", "getCrewThanks: down"));

    await sync();
    expect(await readThanks()).toBe(2);
    const errors = await db.syncLog.where("type").equals("error").toArray();
    expect(errors.map((e) => e.message)).toContain("thanks: getCrewThanks: down");
    expect(getSyncStatus()).toMatchObject({ failures: 0, lastError: null });
  });

  it("is not refreshed when the push fails", async () => {
    await signInMock();
    await logCheck(STOP, "collected");
    crewMock.failNext(1);
    await expect(sync()).rejects.toBeTruthy();
    expect(await readThanks()).toBeNull();
  });
});

describe("SyncBadge", () => {
  async function signInMock(count: number): Promise<RouteStop[]> {
    crewMock.reset();
    const { crewId, crewCode } = await crewMock.signIn("TRUCK1", "000000");
    await db.meta.bulkPut([
      { key: "crewId", value: crewId },
      { key: "crewCode", value: crewCode },
      { key: "deviceId", value: "device-1" },
      { key: "routeDate", value: manilaToday() },
    ]);
    const rows = await crewMock.getCrewRoute(manilaToday(), true);
    return rows.slice(0, count).map((r) => ({ ...STOP, householdId: r.household_id, routeId: r.route_id }));
  }

  function renderBadge() {
    // createElement, not JSX: the card names this file sync.test.ts
    render(createElement(MemoryRouter, null, createElement(SyncBadge)));
  }

  afterEach(() => cleanup());

  it("counts 10 waiting offline, shows a failed sync, then counts down to Lahat naipadala na", async () => {
    const stops = await signInMock(10);
    for (const stop of stops) await logCheck(stop, "collected");
    renderBadge();
    expect(await screen.findByText("10 naghihintay ipadala")).toBeTruthy();

    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    crewMock.failNext(1);
    await act(() => syncNow().catch(() => undefined));
    expect(await screen.findByText(/^Hindi naipadala:/)).toBeTruthy();

    await act(() => syncNow());
    expect(await screen.findByText("Lahat naipadala na")).toBeTruthy();
    expect(screen.queryByText(/^Hindi naipadala:/)).toBeNull();
  });

  it("shows Mag-login ulit on an expired session", async () => {
    const [stop] = await signInMock(1);
    await logCheck(stop!, "refused", "HALO");
    await crewMock.signOut();
    renderBadge();
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);

    await act(() => syncNow().catch(() => undefined));
    expect(await screen.findByRole("button", { name: "Mag-login ulit" })).toBeTruthy();
  });
});

describe("logout while sync work runs", () => {
  async function signInMock(): Promise<RouteStop> {
    crewMock.reset();
    const { crewId, crewCode } = await crewMock.signIn("TRUCK1", "000000");
    await db.meta.bulkPut([
      { key: "crewId", value: crewId },
      { key: "crewCode", value: crewCode },
      { key: "deviceId", value: "device-1" },
      { key: "routeDate", value: manilaToday() },
    ]);
    const [row] = await crewMock.getCrewRoute(manilaToday(), true);
    if (!row) throw new Error("mock route is empty");
    return { ...STOP, householdId: row.household_id, routeId: row.route_id };
  }

  async function expectWiped() {
    for (const table of db.tables) expect({ table: table.name, rows: await table.count() }).toEqual({ table: table.name, rows: 0 });
  }

  /** A promise to hold some step open, and one that says the step was reached. */
  function hold() {
    let release = () => {};
    let reached = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const wasReached = new Promise<void>((r) => (reached = r));
    return { gate, release, reached, wasReached };
  }

  it("waits for a running sync, so its last route check writes nothing after the wipe", async () => {
    await signInMock();
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    // Hold the run at its photo cleanup, the step right before refreshRouteIfNeeded
    const step = hold();
    const transaction = db.transaction.bind(db) as unknown as (...args: unknown[]) => Promise<unknown>;
    vi.spyOn(db, "transaction").mockImplementation(((...args: unknown[]) => {
      if (args[1] === db.outbox && args[2] === db.photos) {
        step.reached();
        return step.gate.then(() => transaction(...args));
      }
      return transaction(...args);
    }) as unknown as typeof db.transaction);

    const run = sync();
    await step.wasReached;
    const logout = logoutCrew();
    await new Promise((r) => setTimeout(r, 20));
    step.release();
    await logout;
    await run;

    await expectWiped();
  });

  it("waits for a running route download, so the old route and routeDate don't come back", async () => {
    await signInMock();
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    // The server has answered, but the rows aren't saved yet
    const step = hold();
    const getCrewRoute = crewMock.getCrewRoute.bind(crewMock);
    vi.spyOn(crewMock, "getCrewRoute").mockImplementation(async (date, force) => {
      const rows = await getCrewRoute(date, force);
      step.reached();
      await step.gate;
      return rows;
    });

    const download = downloadRoute();
    await step.wasReached;
    const logout = logoutCrew();
    await new Promise((r) => setTimeout(r, 20));
    step.release();
    await logout;
    await download;

    await expectWiped();
  });

  it("a refused logout keeps sync running", async () => {
    const stop = await signInMock();
    const check = await logCheck(stop, "collected");

    await expect(logoutCrew()).rejects.toThrow(/unsynced/);
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    requestSync();
    await vi.waitFor(async () => expect((await db.outbox.get(check.id))?.status).toBe("synced"));
  });
});

describe("Sync log pruning (E6)", () => {
  async function addEntries(count: number) {
    await db.syncLog.bulkAdd(
      Array.from({ length: count }, (_, i) => ({ at: i, type: "queued" as const, message: `entry ${i}` })),
    );
  }

  it("keeps only the newest 200 entries, in order", async () => {
    await addEntries(250);
    await pruneSyncLog();
    const left = await db.syncLog.toArray();
    expect(left).toHaveLength(SYNC_LOG_KEEP);
    expect(left[0]?.message).toBe("entry 50");
    expect(left.at(-1)?.message).toBe("entry 249");
  });

  it("leaves a short log alone", async () => {
    await addEntries(3);
    await pruneSyncLog();
    expect(await db.syncLog.count()).toBe(3);
  });

  it("prunes after a sync run, also when the push fails", async () => {
    crewMock.reset();
    await crewMock.signIn("TRUCK1", "000000");
    await signIn();
    await logCheck(STOP, "collected");
    await addEntries(250);
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    crewMock.failNext(1);

    await expect(sync()).rejects.toThrow();
    expect(await db.syncLog.count()).toBe(SYNC_LOG_KEEP);
    // The failure that run just logged is among the entries kept
    expect((await db.syncLog.reverse().first())?.type).toBe("error");
  });
});
