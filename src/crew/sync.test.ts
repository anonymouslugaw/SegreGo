import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { db, type RouteStop } from "./db";
import { logCheck, undoCheck } from "./sync";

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
  await Promise.all(db.tables.map((table) => table.clear()));
  await db.route.put(STOP);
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

  it("returns false for an unknown check", async () => {
    expect(await undoCheck("missing")).toBe(false);
  });
});
