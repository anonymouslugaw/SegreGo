import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MOCK_SETTINGS } from "../lib/api/mockData";
import { db, type RouteStop } from "./db";
import ReasonSheet from "./ReasonSheet";

// jsdom has no canvas: compression is mocked (photo.test.ts covers its options)
const imageCompression = vi.hoisted(() => vi.fn());
vi.mock("browser-image-compression", () => ({ default: imageCompression }));
// jsdom has no object URLs either; the thumbnail only needs a string
URL.createObjectURL = () => "blob:thumbnail";
URL.revokeObjectURL = () => undefined;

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
  // Offline, so logging a check starts no sync and the check stays pending (E5)
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  await Promise.all(db.tables.map((table) => table.clear()));
  await db.meta.bulkPut([
    { key: "crewId", value: "crew-1" },
    { key: "crewCode", value: "TRUCK1" },
    { key: "deviceId", value: "device-1" },
    { key: "settings", value: MOCK_SETTINGS },
  ]);
  await db.route.put(STOP);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("ReasonSheet", () => {
  it("shows the five reasons and keeps I-save off until one is picked", async () => {
    render(<ReasonSheet stop={STOP} onLogged={vi.fn()} onClose={vi.fn()} />);
    const chips = await screen.findAllByRole("radio");
    expect(chips.map((c) => c.textContent)).toEqual([
      "Halo-halo",
      "Maling supotBasa: itim · Tuyo: puti",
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
    fireEvent.click(await screen.findByRole("radio", { name: /Maling supot/ }));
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
    fireEvent.click(await screen.findByRole("radio", { name: "Halo-halo" }));
    fireEvent.click(screen.getByRole("button", { name: "Kanselahin" }));

    expect(onClose).toHaveBeenCalled();
    expect(await db.outbox.count()).toBe(0);
    expect((await db.route.get("hh-1"))?.localResult).toBeNull();
  });

  it("shows only the reasons enabled in the cached settings", async () => {
    await db.meta.put({ key: "settings", value: { ...MOCK_SETTINGS, enabled_reasons: ["MATULIS", "HALO"] } });
    render(<ReasonSheet stop={STOP} onLogged={vi.fn()} onClose={vi.fn()} />);
    await waitFor(() =>
      expect(screen.getAllByRole("radio").map((c) => c.textContent)).toEqual(["Halo-halo", "Bubog / matulis"]),
    );
  });

  it("saves a taken photo with the refusal", async () => {
    const compressed = new Blob(["small"], { type: "image/jpeg" });
    imageCompression.mockResolvedValue(compressed);
    const onClose = vi.fn();
    render(<ReasonSheet stop={STOP} onLogged={vi.fn()} onClose={onClose} />);
    expect(screen.getByText("Litrato ng basura lang po")).toBeTruthy();
    const input = screen.getByTestId("photo-input") as HTMLInputElement;
    expect(input.accept).toBe("image/*");
    expect(input.getAttribute("capture")).toBe("environment");

    fireEvent.change(input, { target: { files: [new File(["raw"], "cam.jpg", { type: "image/jpeg" })] } });
    await waitFor(() => expect(screen.getByRole("button", { name: /Kunan ng litrato/ }).querySelector("img")).toBeTruthy());
    fireEvent.click(await screen.findByRole("radio", { name: "Halo-halo" }));
    fireEvent.click(screen.getByRole("button", { name: "I-save" }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const [row] = await db.outbox.toArray();
    expect(row).toMatchObject({ reason: "HALO", hasPhoto: true, photoPath: null });
    expect(await db.photos.get(row!.id)).toBeDefined();
  });

  it("shows the photo error, logs the detail and still saves without a photo", async () => {
    imageCompression.mockRejectedValue(new Error("The file given is not an image"));
    const onClose = vi.fn();
    render(<ReasonSheet stop={STOP} onLogged={vi.fn()} onClose={onClose} />);

    fireEvent.change(screen.getByTestId("photo-input"), {
      target: { files: [new File(["raw"], "cam.heic", { type: "image/heic" })] },
    });
    expect((await screen.findByRole("alert")).textContent).toBe("Hindi nakuha ang litrato. Subukan ulit.");
    const [entry] = await db.syncLog.toArray();
    expect(entry).toMatchObject({ type: "error", message: "photo: The file given is not an image" });

    fireEvent.click(await screen.findByRole("radio", { name: "Halo-halo" }));
    fireEvent.click(screen.getByRole("button", { name: "I-save" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(await db.outbox.toArray()).toEqual([expect.objectContaining({ hasPhoto: false })]);
    expect(await db.photos.count()).toBe(0);
  });

  it("shows the bag rule from settings on the KULAY chip", async () => {
    await db.meta.put({ key: "settings", value: { ...MOCK_SETTINGS, wet_bag_color: "green", dry_bag_color: "white" } });
    render(<ReasonSheet stop={STOP} onLogged={vi.fn()} onClose={vi.fn()} />);
    const chip = await screen.findByRole("radio", { name: /Maling supot/ });
    expect(chip.textContent).toContain("Basa: berde · Tuyo: puti");
  });
});
