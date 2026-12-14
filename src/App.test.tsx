import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import App from "./App";
import { db } from "./crew/db";
import { adminMock } from "./lib/api/adminMock";
import { crewMock } from "./lib/api/crewMock";
import { signInCrew } from "./lib/auth";

// Use the mocks whatever VITE_USE_MOCKS says
vi.mock("./lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./lib/api")>()),
  adminApi: (await import("./lib/api/adminMock")).adminMock,
  crewApi: (await import("./lib/api/crewMock")).crewMock,
}));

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

beforeEach(async () => {
  crewMock.reset();
  await crewMock.signOut();
  await db.meta.clear();
});

afterEach(cleanup);

describe("App routes", () => {
  it("sends a signed-out phone from / to crew login", async () => {
    renderAt("/");
    expect(await screen.findByRole("heading", { name: "Mag-login" })).toBeTruthy();
  });

  it("renders every crew route for a signed-in crew", async () => {
    await signInCrew("TRUCK1", "000000");
    for (const [path, name] of [
      ["/", "Today"],
      ["/crew/sync", "Sync log"],
    ] as const) {
      renderAt(path);
      expect(await screen.findByRole("heading", { name: `${name} (placeholder)` })).toBeTruthy();
      cleanup();
    }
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
    expect(await screen.findByRole("heading", { name: "Today (placeholder)" })).toBeTruthy();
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
