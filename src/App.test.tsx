import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import App from "./App";
import { db } from "./crew/db";
import { resetRouteState } from "./crew/sync";
import { adminMock } from "./lib/api/adminMock";
import { crewMock } from "./lib/api/crewMock";
import { signInCrew } from "./lib/auth";

// Use the mocks whatever VITE_USE_MOCKS says
vi.mock("./lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./lib/api")>()),
  adminApi: (await import("./lib/api/adminMock")).adminMock,
  crewApi: (await import("./lib/api/crewMock")).crewMock,
}));

// 09:00 Manila. TRUCK1 collects on Monday and Thursday (mockData)
const MONDAY_MORNING = new Date("2026-12-14T01:00:00Z");
const TUESDAY_MORNING = new Date("2026-12-15T01:00:00Z");

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}

function typeLogin(code: string, pin: string) {
  fireEvent.change(screen.getByLabelText("Code ng truck"), { target: { value: code } });
  for (const digit of pin) fireEvent.click(screen.getByRole("button", { name: digit }));
  fireEvent.click(screen.getByRole("button", { name: "Pasok" }));
}

function setOnline(online: boolean) {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(online);
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(MONDAY_MORNING);
  crewMock.reset();
  await crewMock.signOut();
  await Promise.all(db.tables.map((table) => table.clear()));
  resetRouteState();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("App routes", () => {
  it("sends a signed-out phone from / to crew login", async () => {
    renderAt("/");
    expect(await screen.findByRole("heading", { name: "Mag-login" })).toBeTruthy();
  });

  it("renders the sync log route for a signed-in crew", async () => {
    await signInCrew("TRUCK1", "000000");
    renderAt("/crew/sync");
    expect(await screen.findByRole("link", { name: "Bumalik" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "I-sync ngayon" })).toBeTruthy();
  });

  it("loads admin routes lazily", async () => {
    await adminMock.signIn("coordinator@example.com", "mock");
    renderAt("/admin/disputes");
    expect(await screen.findByRole("heading", { name: "Disputes" })).toBeTruthy();
  });
});

describe("Crew login", () => {
  it("logs TRUCK1 in with PIN 000000 and remembers the crew", async () => {
    renderAt("/crew/login");
    typeLogin("truck1", "000000");
    expect(await screen.findByRole("heading", { name: "Purok 1 · 200" })).toBeTruthy();
    const crewCode = await db.meta.get("crewCode");
    expect(crewCode?.value).toBe("TRUCK1");
  });

  it("shows only 'Mali ang PIN' for a wrong PIN and clears the PIN", async () => {
    renderAt("/crew/login");
    typeLogin("TRUCK1", "123456");
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("Mali ang PIN");
    expect(screen.getByRole("button", { name: "Pasok" }).hasAttribute("disabled")).toBe(true);
    expect(await db.meta.get("crewId")).toBeUndefined();
  });

  it("shows the no-signal message when the network fails", async () => {
    crewMock.failNext(1);
    renderAt("/crew/login");
    typeLogin("TRUCK1", "000000");
    expect((await screen.findByRole("alert")).textContent).toBe("Kailangan ng signal para mag-login");
  });
});

describe("Route download", () => {
  it("downloads 600 stops and shows the first 50, grouped by purok, on a collection day", async () => {
    await signInCrew("TRUCK1", "000000");
    renderAt("/crew");
    // E3: only 50 stops render at a time (Ipakita pa loads more); the heading counts the whole purok
    expect(await screen.findByRole("heading", { name: "Purok 1 · 200" })).toBeTruthy();
    expect(screen.getAllByRole("listitem")).toHaveLength(50);
    expect(await db.route.count()).toBe(600);
    expect((await db.meta.get("routeDate"))?.value).toBe("2026-12-14");
  });

  it("shows no route on a non-collection day until the date is long-pressed", async () => {
    vi.setSystemTime(TUESDAY_MORNING);
    await signInCrew("TRUCK1", "000000");
    renderAt("/crew");
    expect(await screen.findByText("Walang ruta ngayon")).toBeTruthy();

    fireEvent.pointerDown(screen.getByRole("heading", { level: 1 }));
    expect(await screen.findByRole("heading", { name: "Purok 1 · 200" }, { timeout: 3000 })).toBeTruthy();
    expect((await db.meta.get("forceRoute"))?.value).toBe(true);
  });

  it("keeps showing the cached route offline after a reload", async () => {
    await signInCrew("TRUCK1", "000000");
    renderAt("/crew");
    await screen.findByRole("heading", { name: "Purok 1 · 200" });
    cleanup();

    setOnline(false);
    resetRouteState(); // a reload starts a fresh app
    renderAt("/crew");
    expect(await screen.findByRole("heading", { name: "Purok 1 · 200" })).toBeTruthy();
    expect(screen.getAllByRole("listitem")).toHaveLength(50);
  });

  it("shows the stale-route message offline with yesterday's cache", async () => {
    await signInCrew("TRUCK1", "000000");
    await db.meta.put({ key: "routeDate", value: "2026-12-13" });
    setOnline(false);
    renderAt("/crew");
    expect((await screen.findByRole("alert")).textContent).toBe("I-download muna ang ruta habang may signal");
    expect(screen.queryByRole("heading", { name: /^Purok/ })).toBeNull();
  });
});

describe("Logout", () => {
  it("clears the Dexie database and goes back to login", async () => {
    await signInCrew("TRUCK1", "000000");
    renderAt("/crew");
    await screen.findByRole("heading", { name: "Purok 1 · 200" });

    fireEvent.click(screen.getByRole("button", { name: "Mag-logout" }));
    expect(await screen.findByRole("heading", { name: "Mag-login" })).toBeTruthy();
    for (const table of db.tables) expect(await table.count()).toBe(0);
  });

  it("is disabled while checks are waiting to sync", async () => {
    await signInCrew("TRUCK1", "000000");
    await db.outbox.put({
      id: "00000000-0000-4000-8000-000000000001",
      householdId: "h",
      routeId: "r",
      crewId: "c",
      checkedAt: MONDAY_MORNING.toISOString(),
      result: "collected",
      reason: null,
      hasPhoto: false,
      photoPath: null,
      status: "pending",
      attempts: 0,
      lastError: null,
      createdAt: MONDAY_MORNING.getTime(),
    });
    renderAt("/crew");
    expect(await screen.findByText("1 naghihintay ipadala")).toBeTruthy();
    // SyncBadge and the logout button each load the count, so the text can show first
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Mag-logout" }).hasAttribute("disabled")).toBe(true),
    );
  });
});
