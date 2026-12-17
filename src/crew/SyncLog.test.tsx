import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { db, type OutboxCheck } from "./db";
import { entryTime, errorText, readLogRows, SyncLogList } from "./SyncLog";

afterEach(cleanup);

const check: OutboxCheck = {
  id: "check-1",
  householdId: "hh-1",
  routeId: "route-1",
  crewId: "crew-1",
  checkedAt: "2026-12-16T00:00:00.000Z",
  result: "refused",
  reason: "HALO",
  hasPhoto: false,
  photoPath: null,
  status: "synced",
  attempts: 0,
  lastError: null,
  createdAt: 1,
};

beforeEach(async () => {
  await Promise.all([db.syncLog.clear(), db.outbox.clear(), db.route.clear()]);
  await db.outbox.add(check);
  await db.route.add({
    householdId: "hh-1",
    routeId: "route-1",
    seq: 1,
    label: "Bahay 1",
    addressHint: null,
    purokName: "1",
    isRecheck: false,
    recheckReason: null,
    localResult: "refused",
  });
});

async function renderLog() {
  render(<SyncLogList rows={await readLogRows()} />);
  return screen.getAllByRole("listitem");
}

describe("SyncLog", () => {
  it("shows entries newest first, named by stop, with the reason chip", async () => {
    await db.syncLog.bulkAdd([
      { at: 1000, type: "queued", checkId: "check-1", message: "refused HALO" },
      { at: 2000, type: "synced", checkId: "check-1", message: "HALO" },
      { at: 2000, type: "receipt", checkId: "check-1", message: "Naka-sync • HALO • SMS naka-queue (isang beses lang)" },
    ]);
    const items = await renderLog();
    expect(items.map((li) => li.querySelector("p")?.textContent)).toEqual([
      "Naka-sync • Halo-halo • SMS naka-queue (isang beses lang)",
      "Naka-sync: Bahay 1",
      "Naghihintay: Bahay 1",
    ]);
    expect(within(items[1] as HTMLElement).getByText("Halo-halo")).toBeTruthy();
  });

  it("words errors in Filipino by kind and keeps the detail in the fold", async () => {
    await db.syncLog.bulkAdd([
      { at: 1, type: "error", message: "sync: Failed to fetch", kind: "network" },
      { at: 2, type: "error", message: "receipts: boom (XX000)", kind: "server" },
      { at: 3, type: "error", message: "Mag-login ulit: jwt expired", kind: "session_expired" },
      { at: 4, type: "error", message: "logout: old entry without kind" },
    ]);
    const items = await renderLog();
    expect(items.map((li) => li.querySelector("p")?.textContent)).toEqual([
      "Hindi naipadala: may problema sa server. Susubukan ulit.",
      "Mag-login ulit",
      "Hindi naipadala: may problema sa server. Susubukan ulit.",
      "Hindi naipadala: walang signal. Susubukan ulit.",
    ]);
    expect(items[3]?.className).toContain("text-red-800");
    expect(within(items[3] as HTMLElement).getByText("Detalye")).toBeTruthy();
    expect(within(items[3] as HTMLElement).getByText("sync: Failed to fetch")).toBeTruthy();
  });

  it("still lists a check whose stop is no longer in the route cache", async () => {
    await db.route.clear();
    await db.syncLog.add({ at: 1, type: "synced", checkId: "check-1", message: "HALO" });
    const [item] = await renderLog();
    expect(item?.querySelector("p")?.textContent).toBe("Naka-sync: —");
  });

  it("shows the crew label on a receipt saved with the reason code", async () => {
    await db.outbox.put({ ...check, id: "check-2", reason: "PANGANIB" });
    await db.syncLog.add({
      at: 1,
      type: "receipt",
      checkId: "check-2",
      message: "Naka-sync • PANGANIB • SMS naka-queue (isang beses lang)",
    });
    const [item] = await renderLog();
    expect(item?.querySelector("p")?.textContent).toBe("Naka-sync • Mapanganib • SMS naka-queue (isang beses lang)");
  });

  it("shows time only for today and the Manila date for earlier days", () => {
    // 2026-12-17 00:30 in Manila is still Dec 16 in UTC: the date must follow Manila
    const now = new Date("2026-12-16T16:30:00Z");
    expect(entryTime(Date.parse("2026-12-16T16:05:00Z"), now)).toBe("12:05:00 AM");
    expect(entryTime(Date.parse("2026-12-15T20:34:00Z"), now)).toBe("Dis 16, 4:34 AM");
  });

  it("errorText falls back to a server problem without a kind", () => {
    expect(errorText({ at: 1, type: "error", message: "x" })).toBe(
      "Hindi naipadala: may problema sa server. Susubukan ulit.",
    );
  });
});
