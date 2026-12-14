import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { db, type RouteStop } from "./db";
import ReasonSheet from "./ReasonSheet";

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

beforeEach(async () => {
  await Promise.all(db.tables.map((table) => table.clear()));
  await db.meta.bulkPut([
    { key: "crewId", value: "crew-1" },
    { key: "crewCode", value: "TRUCK1" },
    { key: "deviceId", value: "device-1" },
  ]);
  await db.route.put(STOP);
});

afterEach(cleanup);

describe("ReasonSheet", () => {
  it("shows the five reasons and keeps I-save off until one is picked", () => {
    render(<ReasonSheet stop={STOP} onLogged={vi.fn()} onClose={vi.fn()} />);
    const chips = screen.getAllByRole("radio");
    expect(chips.map((c) => c.textContent)).toEqual([
      "Halo-halo",
      "Maling supot",
      "May mabebenta",
      "Mapanganib",
      "Bubog / matulis",
    ]);
    expect((screen.getByRole("button", { name: "I-save" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("logs a refusal with the picked reason on I-save", async () => {
    const onLogged = vi.fn();
    const onClose = vi.fn();
    render(<ReasonSheet stop={STOP} onLogged={onLogged} onClose={onClose} />);
    fireEvent.click(screen.getByRole("radio", { name: "Maling supot" }));
    fireEvent.click(screen.getByRole("button", { name: "I-save" }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const rows = await db.outbox.toArray();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ householdId: "hh-1", result: "refused", reason: "KULAY", status: "pending" });
    expect(onLogged).toHaveBeenCalledWith(expect.objectContaining({ reason: "KULAY" }));
  });

  it("saves nothing on Kanselahin", async () => {
    const onClose = vi.fn();
    render(<ReasonSheet stop={STOP} onLogged={vi.fn()} onClose={onClose} />);
    fireEvent.click(screen.getByRole("radio", { name: "Halo-halo" }));
    fireEvent.click(screen.getByRole("button", { name: "Kanselahin" }));

    expect(onClose).toHaveBeenCalled();
    expect(await db.outbox.count()).toBe(0);
    expect((await db.route.get("hh-1"))?.localResult).toBeNull();
  });
});
