import "fake-indexeddb/auto";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { StopList } from "./CrewToday";
import type { RouteStop } from "./db";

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
