import { beforeEach, describe, expect, it } from "vitest";
import { manilaToday } from "../dates";
import type { CheckInsert } from "../types";
import { photoPath } from "./crew";
import { createCrewMock, type CrewMock } from "./crewMock";
import { isApiError } from "./errors";
import { MOCK_DEMO_RECHECK } from "./mockData";

const MONDAY = "2026-12-14";
const TUESDAY = "2026-12-15";
// 08:00 Manila on that Monday
const MONDAY_MORNING = "2026-12-14T00:00:00.000Z";

let api: CrewMock;

beforeEach(() => {
  api = createCrewMock();
  api.reset();
});

async function signInTruck1() {
  return api.signIn("TRUCK1", "000000");
}

async function firstStop(date = MONDAY) {
  const route = await api.getCrewRoute(date);
  const stop = route[0];
  if (!stop) throw new Error("route is empty");
  return stop;
}

function check(stop: { route_id: string; household_id: string }, crewId: string, over: Partial<CheckInsert> = {}) {
  return {
    id: crypto.randomUUID(),
    household_id: stop.household_id,
    route_id: stop.route_id,
    crew_id: crewId,
    checked_at: MONDAY_MORNING,
    result: "collected" as const,
    reason: null,
    photo_path: null,
    device_id: "test-device",
    ...over,
  };
}

describe("crewMock", () => {
  it("signs in TRUCK1 with PIN 000000 and rejects a wrong PIN", async () => {
    await expect(api.signIn("TRUCK1", "123456")).rejects.toSatisfy((e) => isApiError(e, "bad_credentials"));
    const session = await api.signIn("truck1", "000000");
    expect(session.crewCode).toBe("TRUCK1");
  });

  it("needs a session", async () => {
    await expect(api.getCrewRoute(MONDAY)).rejects.toSatisfy((e) => isApiError(e, "session_expired"));
  });

  it("returns 600 stops grouped by purok on a collection day, none on other days unless forced", async () => {
    await signInTruck1();
    const route = await api.getCrewRoute(MONDAY);
    expect(route).toHaveLength(600);
    expect(route[0]).toMatchObject({ label: "P1-001", seq: 1, purok_name: "1", address_hint: "1 Narra St." });
    expect(new Set(route.map((s) => s.purok_name))).toEqual(new Set(["1", "2", "3"]));
    expect(await api.getCrewRoute(TUESDAY)).toEqual([]);
    expect(await api.getCrewRoute(TUESDAY, true)).toHaveLength(600);
  });

  it("stores a check pushed twice only once", async () => {
    const { crewId } = await signInTruck1();
    const row = check(await firstStop(), crewId);
    await api.pushChecks([row]);
    await api.pushChecks([row]);
    expect(api.storedChecks()).toHaveLength(1);
    expect((await firstStop()).last_result).toBe("collected");
  });

  it("returns receipts: refusals get a tag and a queued SMS, collections neither", async () => {
    const { crewId } = await signInTruck1();
    const route = await api.getCrewRoute(MONDAY);
    const collected = check(route[0]!, crewId);
    const refused = check(route[1]!, crewId, { result: "refused", reason: "HALO" });
    await api.pushChecks([collected, refused]);

    const receipts = await api.getSyncReceipts([collected.id, refused.id, crypto.randomUUID()]);
    expect(receipts).toHaveLength(2);
    expect(receipts.find((r) => r.check_id === collected.id)).toMatchObject({ oops_id: null, sms_status: null });
    expect(receipts.find((r) => r.check_id === refused.id)).toMatchObject({ is_recheck: false, sms_status: "queued" });
    expect(receipts.find((r) => r.check_id === refused.id)?.oops_id).toBeTruthy();
  });

  it("fails the next n calls with a network error, then recovers (failNext)", async () => {
    await signInTruck1();
    api.failNext(2);
    await expect(api.getCrewThanks()).rejects.toSatisfy((e) => isApiError(e, "network"));
    await expect(api.getCrewThanks()).rejects.toSatisfy((e) => isApiError(e, "network"));
    expect(await api.getCrewThanks()).toBe(0);
    api.setThanks(2);
    expect(await api.getCrewThanks(7)).toBe(2);
  });

  it("refuses rows for households not on the crew's route", async () => {
    const { crewId } = await signInTruck1();
    const stop = await firstStop();
    const foreign = check({ ...stop, household_id: crypto.randomUUID() }, crewId);
    await expect(api.pushChecks([foreign])).rejects.toSatisfy((e) => isApiError(e, "forbidden"));
    expect(api.storedChecks()).toHaveLength(0);
  });

  it("shows the demo re-check on TRUCK2 and resolves it when collected", async () => {
    const { crewId } = await api.signIn("TRUCK2", "000000");
    const route = await api.getCrewRoute(manilaToday(), true);
    const stop = route.find((s) => s.label === MOCK_DEMO_RECHECK.label);
    if (!stop) throw new Error("P5-031 missing from TRUCK2 route");
    expect(stop).toMatchObject({ is_recheck: true, recheck_reason: "KULAY" });

    const row = check(stop, crewId, { checked_at: new Date().toISOString() });
    await api.pushChecks([row]);
    const [receipt] = await api.getSyncReceipts([row.id]);
    expect(receipt).toMatchObject({ is_recheck: true, sms_status: null });
  });

  it("uploads a photo once and attaches it with setCheckPhoto", async () => {
    const { crewId } = await signInTruck1();
    const row = check(await firstStop(), crewId, { result: "refused", reason: "BENTA" });
    await api.pushChecks([row]);
    const path = photoPath(crewId, row.id);
    const blob = new Blob(["jpeg"], { type: "image/jpeg" });
    await api.uploadPhoto(path, blob);
    await expect(api.uploadPhoto(path, blob)).rejects.toSatisfy((e) => isApiError(e, "already_exists"));
    await api.setCheckPhoto(row.id, path);
    expect(api.storedChecks()[0]?.photo_path).toBe(path);
  });
});
