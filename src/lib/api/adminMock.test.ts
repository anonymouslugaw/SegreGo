import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { manilaToday } from "../dates";
import {
  BarangaySettingsSchema,
  PurokWeeklyRowSchema,
  ReasonCodeSchema,
  ResolutionWeeklyRowSchema,
} from "../types";
import {
  DisputeRowSchema,
  HouseholdRowSchema,
  OverviewKpisSchema,
  SmsLogRowSchema,
  weekStartOf,
  type HouseholdInput,
} from "./admin";
import { createAdminMock } from "./adminMock";
import { isApiError } from "./errors";

// The mock must return exactly the shapes the real API returns (ARCHITECTURE.md §11.3),
// so every result is checked with the same zod schemas admin.ts uses.

const MASKED = /^\+63 9\*\* \*\*\* \d{4}$/;

let api: ReturnType<typeof createAdminMock>;

beforeEach(async () => {
  api = createAdminMock();
  await api.signOut();
});

async function signIn() {
  await api.signIn("coordinator@example.com", "mock");
}

describe("adminMock sign-in", () => {
  it("lets the coordinator in and remembers it across a reload", async () => {
    expect(await api.getMyRole()).toBe(null);
    expect(await api.signIn("coordinator@example.com", "mock")).toEqual({ role: "coordinator" });
    expect(await createAdminMock().getMyRole()).toBe("coordinator");
  });

  it("refuses a crew account and a wrong password", async () => {
    await expect(api.signIn("truck1@crew.example.com", "000000")).rejects.toSatisfy(
      (e) => isApiError(e, "forbidden") && /Not a coordinator account/.test((e as Error).message),
    );
    await expect(api.signIn("coordinator@example.com", "nope")).rejects.toSatisfy((e) =>
      isApiError(e, "bad_credentials"),
    );
  });

  it("needs a session for data calls", async () => {
    await expect(api.getKpis()).rejects.toSatisfy((e) => isApiError(e, "session_expired"));
  });
});

describe("adminMock shapes", () => {
  it("returns weekly rows, KPIs and reason counts that add up", async () => {
    await signIn();
    const weekly = z.array(PurokWeeklyRowSchema).parse(await api.getPurokWeekly(4));
    expect(weekly).toHaveLength(24); // 6 puroks x 4 weeks
    z.array(ResolutionWeeklyRowSchema).parse(await api.getResolutionWeekly(4));

    const thisWeek = weekStartOf(manilaToday());
    const byReason = z
      .array(z.object({ reason: ReasonCodeSchema, count: z.int() }))
      .parse(await api.getRefusalsByReason(thisWeek));
    const firstPass = weekly.filter((r) => r.week_start === thisWeek).reduce((n, r) => n + r.first_pass_refusals, 0);
    expect(byReason.reduce((n, r) => n + r.count, 0)).toBe(firstPass);

    const kpis = OverviewKpisSchema.parse(await api.getKpis());
    expect(kpis.open_disputes).toBe(7);
    expect(kpis.overdue_disputes).toBe(2);
  });

  it("lists disputes and decides one only once", async () => {
    await signIn();
    const pending = z.array(DisputeRowSchema).parse(await api.listDisputes("pending"));
    const decided = z.array(DisputeRowSchema).parse(await api.listDisputes("decided"));
    expect(pending).toHaveLength(7);
    expect(decided.map((d) => d.decided_by).sort()).toEqual(["Auto", "Coordinator", "You"]);

    const first = pending[0];
    if (!first) throw new Error("no pending dispute");
    await api.decideDispute(first.id, "overturned", "  crew mistake ");
    await api.decideDispute(first.id, "upheld"); // already decided: ignored
    const after = await api.listDisputes("decided");
    expect(after.find((d) => d.id === first.id)).toMatchObject({
      status: "overturned",
      decided_by: "You",
      note: "crew mistake",
    });

    const photoPath = [...pending, ...decided].find((d) => d.photo_path)?.photo_path;
    if (!photoPath) throw new Error("no dispute with a photo");
    // jsdom can't make blob: links, so stand in for the browser's maker and check what it was given
    const createObjectURL = vi.fn<(blob: Blob) => string>(() => "blob:mock-photo");
    URL.createObjectURL = createObjectURL;
    expect(await api.getPhotoUrl(photoPath)).toBe("blob:mock-photo");
    expect(createObjectURL.mock.calls[0]?.[0].type).toBe("image/svg+xml");
  });

  it("lists and saves households with masked numbers only", async () => {
    await signIn();
    const page = z.array(HouseholdRowSchema).parse(await api.listHouseholds("", 0));
    expect(page).toHaveLength(50);
    const demo = z.array(HouseholdRowSchema).parse(await api.listHouseholds("p2-014", 0));
    expect(demo[0]?.phone_masked).toMatch(MASKED);

    const purokId = page[0]?.purok_id;
    if (!purokId) throw new Error("no household");
    const input: HouseholdInput = {
      id: crypto.randomUUID(),
      label: "P1-999",
      purok_id: purokId,
      address_hint: null,
      phone: "0917 123 4567",
      language: "fil",
      consent: true,
      consent_source: "paper form",
      sms_opt_out: false,
      scoreboard_opt_in: false,
    };
    await api.saveHousehold(input);
    await api.saveHousehold(input); // a retried save makes no duplicate
    const saved = await api.listHouseholds("P1-999", 0);
    expect(saved).toHaveLength(1);
    expect(saved[0]?.phone_masked).toBe("+63 9** *** 4567");

    await expect(api.saveHousehold({ ...input, id: crypto.randomUUID() })).rejects.toSatisfy((e) =>
      isApiError(e, "already_exists"),
    );
    await expect(api.saveHousehold({ ...input, phone: "12345" })).rejects.toSatisfy((e) =>
      isApiError(e, "invalid_response"),
    );
  });

  it("lists outgoing and incoming SMS with masked numbers", async () => {
    await signIn();
    const out = z.array(SmsLogRowSchema).parse(await api.listSms("out", 0));
    const inbound = z.array(SmsLogRowSchema).parse(await api.listSms("in", 0));
    expect(out.every((r) => r.direction === "out")).toBe(true);
    expect(inbound.every((r) => r.direction === "in")).toBe(true);
    expect([...out, ...inbound].every((r) => r.phone_masked === null || MASKED.test(r.phone_masked))).toBe(true);
  });

  it("saves valid settings and refuses invalid ones", async () => {
    await signIn();
    const settings = BarangaySettingsSchema.parse(await api.getSettings());
    await expect(api.saveSettings({ ...settings, dry_bag_color: settings.wet_bag_color })).rejects.toSatisfy((e) =>
      isApiError(e, "invalid_response"),
    );
    await api.saveSettings({ ...settings, dispute_hours: 24 });
    expect((await api.getSettings()).dispute_hours).toBe(24);
  });
});
