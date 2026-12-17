import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useLiveQuery } from "dexie-react-hooks";
import { StopList, ThanksBanner } from "./CrewToday";
import { db, type RouteStop } from "./db";

afterEach(cleanup);

// 600 stops in 6 puroks, like the mock route; every 5th stop already recorded
function route(): RouteStop[] {
  return Array.from({ length: 600 }, (_, i) => ({
    householdId: `hh-${i + 1}`,
    routeId: "route-1",
    seq: i + 1,
    label: `Bahay ${i + 1}`,
    addressHint: null,
    purokName: String(Math.floor(i / 100) + 1),
    isRecheck: false,
    recheckReason: null,
    localResult: i % 5 === 0 ? (i % 10 === 0 ? "collected" : "refused") : null,
  }));
}

function openList() {
  return screen.getAllByRole("listitem").filter((li) => within(li).queryByRole("button", { name: "Nakolekta" }));
}

describe("StopList", () => {
  it("puts the next unrecorded stop first and renders 50 open stops", () => {
    render(<StopList stops={route()} />);
    const open = openList();
    expect(open).toHaveLength(50);
    expect(open[0]?.textContent).toContain("Bahay 2");
  });

  it("loads 50 more open stops with Ipakita pa", () => {
    render(<StopList stops={route()} />);
    const [showOpen] = screen.getAllByRole("button", { name: "Ipakita pa" });
    if (!showOpen) throw new Error("no Ipakita pa button");
    fireEvent.click(showOpen);
    expect(openList()).toHaveLength(100);
  });

  it("lists recorded stops under Tapos na with their result, 50 at a time", () => {
    render(<StopList stops={route()} />);
    const done = screen.getByRole("region", { name: "Tapos na · 120" });
    const items = within(done).getAllByRole("listitem");
    expect(items).toHaveLength(50);
    expect(items[0]?.textContent).toContain("Nakolekta");
    expect(items[1]?.textContent).toContain("Hindi");
    expect(within(done).queryByRole("button", { name: "Nakolekta" })).toBeNull();
  });

  it("counts the stops left in each purok, not just the ones shown", () => {
    render(<StopList stops={route()} />);
    expect(screen.getByRole("heading", { name: "Purok 1 · 80" })).toBeTruthy();
  });
});

// Like the Today screen: the list follows the Dexie route table
function LiveList() {
  const stops = useLiveQuery(() => db.route.orderBy("seq").toArray(), []);
  return stops ? <StopList stops={stops} /> : null;
}

async function setUpLive() {
  await Promise.all(db.tables.map((table) => table.clear()));
  await db.meta.bulkPut([
    { key: "crewId", value: "crew-1" },
    { key: "crewCode", value: "TRUCK1" },
    { key: "deviceId", value: "device-1" },
  ]);
  await db.route.bulkPut(route().slice(0, 4).map((s) => ({ ...s, localResult: null })));
  render(<LiveList />);
  await screen.findByText("Bahay 1");
}

function firstCard() {
  const [first] = screen.getAllByRole("listitem");
  if (!first) throw new Error("no cards");
  return first;
}

describe("logging and undo", () => {
  beforeEach(() => {
    // Offline, so logging a check starts no sync and the check stays pending (E5)
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("keeps a just-collected stop on top with I-undo for 10 s, then moves it to Tapos na", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], shouldAdvanceTime: true });
    await setUpLive();
    fireEvent.click(within(firstCard()).getByRole("button", { name: "Nakolekta" }));

    expect(await within(firstCard()).findByRole("button", { name: "I-undo" })).toBeTruthy();
    expect(firstCard().textContent).toContain("Bahay 1");
    expect(await db.outbox.count()).toBe(1);

    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(await screen.findByRole("region", { name: "Tapos na · 1" })).toBeTruthy();
    expect(firstCard().textContent).toContain("Bahay 2");
    expect(screen.queryByRole("button", { name: "I-undo" })).toBeNull();
  });

  it("I-undo puts the stop back and deletes the check", async () => {
    await setUpLive();
    fireEvent.click(within(firstCard()).getByRole("button", { name: "Nakolekta" }));
    fireEvent.click(await within(firstCard()).findByRole("button", { name: "I-undo" }));

    expect(await within(firstCard()).findByRole("button", { name: "Nakolekta" })).toBeTruthy();
    expect(await db.outbox.count()).toBe(0);
  });

  it("hides I-undo once the check has synced", async () => {
    await setUpLive();
    fireEvent.click(within(firstCard()).getByRole("button", { name: "Nakolekta" }));
    await within(firstCard()).findByRole("button", { name: "I-undo" });
    await db.outbox.toCollection().modify({ status: "synced" });

    await vi.waitFor(() => expect(screen.queryByRole("button", { name: "I-undo" })).toBeNull());
  });

  it("a swipe right logs collected; a short drag logs nothing", async () => {
    await setUpLive();
    const drag = (dx: number) => {
      fireEvent.mouseDown(firstCard(), { clientX: 100, clientY: 10 });
      fireEvent.mouseMove(document, { clientX: 100 + dx, clientY: 12 });
      fireEvent.mouseUp(document, { clientX: 100 + dx, clientY: 12 });
    };
    drag(40);
    await new Promise((r) => setTimeout(r, 50));
    expect(await db.outbox.count()).toBe(0);

    drag(150);
    await vi.waitFor(async () => expect(await db.outbox.count()).toBe(1));
    expect((await db.route.get("hh-1"))?.localResult).toBe("collected");
  });
});

describe("ThanksBanner", () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map((table) => table.clear()));
  });

  it("shows the cached count", async () => {
    await db.meta.put({ key: "thanks", value: 2 });
    render(<ThanksBanner />);
    expect(await screen.findByText("2 salamat ngayong linggo")).toBeTruthy();
  });

  it("hides at 0 and before the first refresh", async () => {
    render(<ThanksBanner />);
    await db.meta.put({ key: "thanks", value: 0 });
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText(/salamat ngayong linggo/)).toBeNull();
  });

  it("follows the cache when a sync updates it", async () => {
    await db.meta.put({ key: "thanks", value: 2 });
    render(<ThanksBanner />);
    await screen.findByText("2 salamat ngayong linggo");
    await db.meta.put({ key: "thanks", value: 3 });
    expect(await screen.findByText("3 salamat ngayong linggo")).toBeTruthy();
  });
});
