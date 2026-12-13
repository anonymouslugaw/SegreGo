import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import App from "./App";
import { adminMock } from "./lib/api/adminMock";

// Admin pages need a signed-in coordinator; use the mock whatever VITE_USE_MOCKS says
vi.mock("./lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./lib/api")>()),
  adminApi: (await import("./lib/api/adminMock")).adminMock,
}));

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}

afterEach(cleanup);

describe("App routes", () => {
  it("sends / to the crew Today screen", () => {
    renderAt("/");
    expect(screen.getByRole("heading", { name: "Today (placeholder)" })).toBeTruthy();
  });

  it("renders every crew route", () => {
    for (const [path, name] of [
      ["/crew/login", "Login"],
      ["/crew/sync", "Sync log"],
    ] as const) {
      renderAt(path);
      expect(screen.getByRole("heading", { name: `${name} (placeholder)` })).toBeTruthy();
      cleanup();
    }
  });

  it("loads admin routes lazily", async () => {
    await adminMock.signIn("coordinator@example.com", "mock");
    renderAt("/admin/disputes");
    expect(await screen.findByRole("heading", { name: "Disputes (placeholder)" })).toBeTruthy();
  });
});
