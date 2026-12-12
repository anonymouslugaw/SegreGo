import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import App from "./App";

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
    renderAt("/admin/disputes");
    expect(await screen.findByRole("heading", { name: "Disputes (placeholder)" })).toBeTruthy();
  });
});
